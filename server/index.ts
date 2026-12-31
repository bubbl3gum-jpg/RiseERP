import "dotenv/config";
import express, { type Request, Response, NextFunction } from "express";
import compression from "compression";
import rateLimit from "express-rate-limit";
import cookieParser from "cookie-parser";
import multer from "multer";
import { registerRoutes } from "./routes";
import { setupVite, serveStatic, log } from "./vite";

const app = express();
// Audit finding M-02: cookie-parser is required for the httpOnly refreshToken
// cookie to be read on /api/auth/refresh. Previously req.cookies was undefined
// because cookie-parser was never installed; the route silently fell back to
// reading the token from the request body.
app.use(cookieParser());

// Performance optimizations
app.use(compression({
  filter: (req: Request, res: Response) => {
    if (req.headers['x-no-compression']) {
      return false;
    }
    return compression.filter(req, res);
  },
  level: 6, // Balanced compression level
  threshold: 1024, // Only compress responses > 1KB
}));

// Rate limiting for API endpoints.
// Production stays at the original 1000 req / 15 min / IP. Development gets
// a much higher ceiling so heavy local testing (audits, page sweeps, SSE
// reconnections, hot-reload retries) doesn't trip the limiter and leave the
// dev server returning blanket 429s. The per-account login limiter
// (`server/authRoutes.ts` H-09) is unchanged in both environments.
const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: process.env.NODE_ENV === 'production' ? 1000 : 10000,
  message: { error: "Too many requests, please try again later" },
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => !req.path.startsWith('/api'), // Only apply to API routes
});

app.use(apiLimiter);

// Security and performance headers
// Audit finding M-01: add CSP, HSTS (prod), Referrer-Policy, Permissions-Policy.
// X-XSS-Protection is intentionally NOT set — modern browsers ignore it and
// some legacy implementations actually weakened the page (deprecated by Chrome).
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(self), microphone=(), geolocation=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');

  if (process.env.NODE_ENV === 'production') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }

  // CSP: same-origin scripts/styles, data: URLs allowed for inlined images
  // (signatures are stored as data:image/(png|jpeg|webp) — see security.ts).
  // In development, Vite injects an inline React-Refresh preamble and uses
  // eval-style HMR; we relax script-src and connect-src for dev so the page
  // actually boots. Production keeps the strict policy.
  if (!req.path.startsWith('/api/')) {
    const isDev = process.env.NODE_ENV !== 'production';
    const scriptSrc = isDev
      ? "script-src 'self' 'unsafe-inline' 'unsafe-eval'"
      : "script-src 'self'";
    const connectSrc = isDev
      ? "connect-src 'self' ws: wss:"
      : "connect-src 'self'";
    res.setHeader(
      'Content-Security-Policy',
      [
        "default-src 'self'",
        scriptSrc,
        "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
        "img-src 'self' data: blob:",
        "font-src 'self' data: https://fonts.gstatic.com",
        connectSrc,
        "frame-ancestors 'none'",
        "base-uri 'self'",
        "form-action 'self'",
        "object-src 'none'",
      ].join('; '),
    );
  }

  // Cache static assets for 1 year
  if (req.path.match(/\.(css|js|png|jpg|jpeg|gif|ico|svg|woff|woff2|ttf|eot)$/)) {
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  }

  next();
});

// Audit finding L-04: BREACH mitigation — auth responses are typically tiny
// and not worth compressing; the global compression middleware already skips
// responses < 1024 B (threshold above), which covers /api/auth/login bodies.

// Body parsing
app.use(express.json({ 
  limit: '10mb',
}));
app.use(express.urlencoded({ 
  extended: false, 
  limit: '10mb',
  parameterLimit: 1000 // Prevent parameter pollution
}));

app.use((req, res, next) => {
  const start = Date.now();
  // Keep credentials, access tokens, sales and staff details out of request logs.
  res.on("finish", () => {
    if (req.path.startsWith("/api")) {
      log(`${req.method} ${req.route?.path ?? "/api"} ${res.statusCode} in ${Date.now() - start}ms`);
    }
  });

  next();
});

// Global server instance for graceful shutdown
let httpServer: any = null;

// Graceful shutdown handler
const gracefulShutdown = (signal: string) => {
  log(`Received ${signal}. Starting graceful shutdown...`);
  
  if (httpServer) {
    httpServer.close((err: any) => {
      if (err) {
        log(`Error during server shutdown: ${err.message}`);
        process.exit(1);
      }
      log('HTTP server closed.');
      process.exit(0);
    });

    // Force close after 10 seconds
    setTimeout(() => {
      log('Forcing server shutdown after timeout');
      process.exit(1);
    }, 10000);
  } else {
    process.exit(0);
  }
};

// Register shutdown handlers
process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));

// Handle uncaught exceptions and rejections
process.on('uncaughtException', (err) => {
  log(`Uncaught Exception: ${err.message}`);
  log(err.stack || '');
  gracefulShutdown('uncaughtException');
});

process.on('unhandledRejection', (reason, promise) => {
  log(`Unhandled Rejection at: ${promise}, reason: ${reason}`);
  gracefulShutdown('unhandledRejection');
});

(async () => {
  try {
    const server = await registerRoutes(app);

    // IMP-11 (audit follow-up): multer errors (e.g. LIMIT_FIELD_COUNT,
    // LIMIT_FILE_SIZE, LIMIT_PART_COUNT) are *client* errors — the request
    // exceeded a documented multer constraint. Without this handler they
    // fall through to the global 500 handler below, which is misleading.
    // We translate them into a 400 with the multer code/message intact.
    app.use((err: any, _req: Request, res: Response, next: NextFunction) => {
      if (err instanceof multer.MulterError) {
        return res.status(400).json({
          message: err.message,
          code: err.code,
        });
      }
      next(err);
    });

    app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
      const status = err.status || err.statusCode || 500;
      const message = err.message || "Internal Server Error";
      
      // Log server errors but don't crash
      if (status >= 500) {
        log(`Server Error ${status}: ${message}`);
        if (err.stack) {
          log(err.stack);
        }
      }

      res.status(status).json({ message });
      // Don't throw the error - this prevents server crashes
    });

    // importantly only setup vite in development and after
    // setting up all the other routes so the catch-all route
    // doesn't interfere with the other routes
    if (app.get("env") === "development") {
      await setupVite(app, server);
    } else {
      serveStatic(app);
    }

    // ALWAYS serve the app on the port specified in the environment variable PORT
    // Other ports are firewalled. Default to 5000 if not specified.
    // this serves both the API and the client.
    // It is the only port that is not firewalled.
    const port = parseInt(process.env.PORT || '5000', 10);
    
    // Validate port number
    if (isNaN(port) || port < 1 || port > 65535) {
      throw new Error(`Invalid port number: ${process.env.PORT}. Using default port 5000.`);
    }
    
    httpServer = server.listen({
      port,
      host: process.env.NODE_ENV === "demo" ? "127.0.0.1" : "0.0.0.0",
    }, () => {
      log(`Server successfully started on port ${port}`);
      log(`Environment: ${process.env.NODE_ENV || 'development'}`);
    });

    // Handle server errors
    httpServer.on('error', (err: any) => {
      if (err.code === 'EADDRINUSE') {
        log(`Port ${port} is already in use. Attempting graceful shutdown...`);
        gracefulShutdown('EADDRINUSE');
      } else {
        log(`Server error: ${err.message}`);
        gracefulShutdown('serverError');
      }
    });
    
  } catch (error: any) {
    log(`Failed to start server: ${error.message}`);
    process.exit(1);
  }
})();
