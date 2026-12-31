import { Router, type Request, type Response, type NextFunction } from "express";
import rateLimit, { ipKeyGenerator } from "express-rate-limit";
import { authenticateUser, validateCredentials, refreshAccessToken, hashPassword, evaluatePasswordPolicy, revokeJti, verifyAccessToken, verifyRefreshToken } from "./authService";
import { authenticate, optionalAuth } from "./authMiddleware";
import { storage } from "./storage";
import { hashId } from "./security";
import type { InsertStaff } from "@shared/schema";

export const authRouter = Router();

// Audit finding H-09: per-account login rate limit. Keyed on (ip, normalised
// email) so a single attacker IP can't iterate through accounts.
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 min
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req: Request, res: Response): string => {
    // Use ipKeyGenerator so IPv6 prefixes are normalised — without it, a
    // single attacker can rotate through /64 addresses to bypass the limit.
    const ipPart = ipKeyGenerator(req.ip ?? "");
    const body: any = req.body || {};
    const email = (body.email || body.username || body.user || body.staff_email || body.email_pegawai || "").toString().trim().toLowerCase();
    return `${ipPart}|${email}`;
  },
  message: { message: "Too many failed login attempts. Try again in 15 minutes." },
});

// Audit finding M-02: enforce custom origin / no-body-fallback on /api/auth/refresh.
function requireSameOrigin(req: Request, res: Response, next: NextFunction) {
  const origin = req.get("origin") || req.get("referer") || "";
  const host = req.get("host") || "";
  if (origin && host) {
    try {
      const u = new URL(origin);
      if (u.host !== host) {
        return res.status(403).json({ message: "Cross-origin request rejected" });
      }
    } catch {
      return res.status(400).json({ message: "Invalid Origin header" });
    }
  }
  next();
}

// Helper function to pick first present key from aliases
function pickAlias(body: any, aliases: string[]): any {
  for (const alias of aliases) {
    if (body[alias] !== undefined && body[alias] !== null && body[alias] !== '') {
      return body[alias];
    }
  }
  return undefined;
}

// Step 1: Validate credentials only (returns scope type and available stores)
// Audit H-09 follow-up: /api/auth/validate is the entry point of the 2-step
// login flow — same per-(ip, email) limiter as /api/auth/login so brute-force
// can't bypass step 2.
authRouter.post("/api/auth/validate", loginLimiter, async (req, res) => {
  const correlationId = `validate_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
  
  try {
    const emailAliases = ['email', 'username', 'user', 'staff_email', 'email_pegawai'];
    const passwordAliases = ['password', 'kata_sandi', 'sandi'];
    
    const email = pickAlias(req.body, emailAliases);
    const password = pickAlias(req.body, passwordAliases);
    
    if (!email || !password) {
      return res.status(400).json({ 
        message: "Username and password are required",
        error_code: "MISSING_FIELDS"
      });
    }
    
    const normalizedEmail = email.trim().toLowerCase();
    const normalizedPassword = password.trim();
    
    const result = await validateCredentials(normalizedEmail, normalizedPassword, correlationId);
    
    // For "all" scope, get all stores
    let availableStores: any[] = [];
    if (result.scopeType === 'all') {
      const allStores = await storage.getStores();
      availableStores = allStores.map(s => ({ kodeGudang: s.kodeGudang, namaGudang: s.namaGudang }));
    } else if (result.scopeType === 'assigned') {
      const allStores = await storage.getStores();
      availableStores = allStores
        .filter(s => result.assignedStores.includes(s.kodeGudang))
        .map(s => ({ kodeGudang: s.kodeGudang, namaGudang: s.namaGudang }));
    } else {
      // "own" scope - show default store if set
      if (result.defaultStore) {
        const store = await storage.getStoreByKode(result.defaultStore);
        if (store) {
          availableStores = [{ kodeGudang: store.kodeGudang, namaGudang: store.namaGudang }];
        }
      }
    }
    
    res.json({
      valid: true,
      scopeType: result.scopeType,
      availableStores,
      defaultStore: result.defaultStore,
      staffName: result.staff.namaLengkap,
      staffNik: result.staff.nik,
    });
    
  } catch (error: any) {
    console.error(`[${correlationId}] Validate error:`, error.message);
    
    const errorMap: Record<string, { status: number, message: string }> = {
      'USER_NOT_FOUND_OR_PASSWORD_INVALID': { status: 401, message: 'Invalid username or password.' },
    };
    
    const errorResponse = errorMap[error.code] || { status: 500, message: 'Validation failed' };
    return res.status(errorResponse.status).json({ 
      valid: false,
      message: errorResponse.message,
      error_code: error.code || 'VALIDATION_FAILED',
    });
  }
});

// Login endpoint with store authentication and multilingual field aliases
// Audit finding H-09: rate-limited per (ip, email).
authRouter.post("/api/auth/login", loginLimiter, async (req, res) => {
  const correlationId = `auth_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
  
  try {
    console.log(`[${correlationId}] Login attempt initiated`);
    
    // Field alias mapping (English and Bahasa Indonesia)
    const emailAliases = ['email', 'username', 'user', 'staff_email', 'email_pegawai'];
    const passwordAliases = ['password', 'kata_sandi', 'sandi'];
    const storeCodeAliases = ['store_code', 'store_id', 'kode_gudang', 'kode_toko', 'kode_store', 'gudang_id', 'id_toko'];
    const storePasswordAliases = ['store_password', 'password_gudang', 'sandi_gudang', 'pin_gudang'];
    
    // Extract fields using aliases
    const email = pickAlias(req.body, emailAliases);
    const password = pickAlias(req.body, passwordAliases);
    const storeCodeOrId = pickAlias(req.body, storeCodeAliases);
    const storePassword = pickAlias(req.body, storePasswordAliases);
    
    // Audit finding M-05: redact PII in logs.
    console.log(`[${correlationId}] Fields extracted - emailHash: ${hashId(email)}, storeCodeOrId: ${storeCodeOrId ? hashId(storeCodeOrId) : '(none)'}`);
    
    // Validate required fields (store is optional for all/assigned scope)
    if (!email || !password) {
      console.log(`[${correlationId}] Missing required fields`);
      return res.status(400).json({ 
        message: "Username and password are required",
        error_code: "MISSING_FIELDS"
      });
    }
    
    // Normalize fields (trim whitespace, lowercase email/store but NOT passwords)
    const normalizedEmail = email.trim().toLowerCase();
    const normalizedStoreCodeOrId = storeCodeOrId ? storeCodeOrId.trim().toUpperCase() : null;
    const normalizedPassword = password.trim();
    const normalizedStorePassword = storePassword ? storePassword.trim() : null;
    
    console.log(`[${correlationId}] Fields normalized - emailHash: ${hashId(normalizedEmail)}, storeHash: ${normalizedStoreCodeOrId ? hashId(normalizedStoreCodeOrId) : '(none)'}`);

    // Authenticate user with store
    const result = await authenticateUser(
      normalizedEmail, 
      normalizedPassword, 
      normalizedStoreCodeOrId, 
      normalizedStorePassword,
      correlationId
    );
    
    console.log(`[${correlationId}] Authentication successful, token issued`);

    // Set refresh token as httpOnly cookie
    res.cookie("refreshToken", result.tokens.refresh, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "strict",
      maxAge: 7 * 24 * 60 * 60 * 1000 // 7 days
    });

    // Return access token and user info
    res.json({
      access_token: result.tokens.access,
      user: result.user
    });

  } catch (error: any) {
    console.error(`[${correlationId}] Login error:`, error.message);
    
    // Return appropriate error message based on error code
    const errorMap: Record<string, { status: number, message: string }> = {
      'STORE_NOT_FOUND': { status: 404, message: 'Store code not found. Please check your Store Information.' },
      'STORE_PASSWORD_INVALID': { status: 401, message: 'Invalid store password. Please check your Store Information.' },
      'USER_NOT_FOUND_OR_PASSWORD_INVALID': { status: 401, message: 'Invalid user credentials. Please check your username and password in User Credentials.' },
      'USER_INACTIVE': { status: 403, message: 'User account is inactive' },
      'USER_NOT_AUTHORIZED_FOR_STORE': { status: 403, message: 'User not authorized for this store' }
    };
    
    const errorResponse = errorMap[error.code] || { status: 500, message: 'Login failed' };
    return res.status(errorResponse.status).json({ 
      message: errorResponse.message,
      error_code: error.code || 'LOGIN_FAILED',
      correlation_id: correlationId
    });
  }
});

// Get current user info
authRouter.get("/api/auth/me", authenticate, (req, res) => {
  res.json(req.auth);
});

// Legacy endpoint for compatibility (redirects to /api/auth/me)
authRouter.get("/api/auth/user", authenticate, (req, res) => {
  res.json(req.auth);
});

// Refresh access token
// Audit finding M-02: same-origin only, cookie-only (body fallback removed).
authRouter.post("/api/auth/refresh", requireSameOrigin, async (req, res) => {
  try {
    const refreshToken = req.cookies?.refreshToken;

    if (!refreshToken) {
      return res.status(401).json({ message: "Refresh token required" });
    }

    const result = await refreshAccessToken(refreshToken);

    res.json({
      access_token: result.access,
      user: result.user
    });

  } catch (error: any) {
    console.error("Refresh token error:", error);
    res.status(401).json({ message: "Invalid or expired refresh token" });
  }
});

// Logout endpoint (doesn't require valid authentication - allows graceful logout even with expired tokens)
// Audit finding M-03: revoke any presented access / refresh JTIs server-side.
authRouter.post("/api/auth/logout", (req, res) => {
  try {
    const auth = req.headers.authorization;
    if (auth && auth.startsWith("Bearer ")) {
      try {
        const decoded = verifyAccessToken(auth.substring(7));
        if ((decoded as any).jti && (decoded as any).exp) {
          revokeJti((decoded as any).jti, (decoded as any).exp);
        }
      } catch { /* expired/invalid is fine */ }
    }
    const refreshToken = req.cookies?.refreshToken;
    if (refreshToken) {
      try {
        const decoded = verifyRefreshToken(refreshToken);
        if (decoded.jti && decoded.exp) {
          revokeJti(decoded.jti, decoded.exp);
        }
      } catch { /* ignore */ }
    }
  } catch (e) {
    console.error("Logout revoke error:", e);
  }
  res.clearCookie("refreshToken");
  res.json({ message: "Logged out successfully" });
});

// Store switch endpoint (requires re-authentication)
authRouter.post("/api/auth/switch-store", authenticate, async (req, res) => {
  try {
    const { password, store_id, store_password } = req.body;
    
    if (!password || !store_id) {
      return res.status(400).json({ 
        message: "Password and store ID are required" 
      });
    }

    const scopeType = req.auth!.scopeType || (req.auth!.can_access_all_stores ? 'all' : 'own');

    // Check if user can switch stores based on scope
    if (scopeType === 'own') {
      return res.status(403).json({ 
        message: "You don't have permission to switch stores" 
      });
    }
    
    if (scopeType === 'assigned') {
      const assignedStores = req.auth!.assignedStores || [];
      if (!assignedStores.includes(store_id)) {
        return res.status(403).json({ 
          message: "You don't have permission to switch to this store" 
        });
      }
    }

    // Re-authenticate with new store
    if (!req.auth!.email) {
      return res.status(400).json({ message: "Email not found in token" });
    }
    const result = await authenticateUser(req.auth!.email, password, store_id, store_password || null);

    // Update refresh token
    res.cookie("refreshToken", result.tokens.refresh, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "strict",
      maxAge: 7 * 24 * 60 * 60 * 1000 // 7 days
    });

    res.json({
      access_token: result.tokens.access,
      user: result.user
    });

  } catch (error: any) {
    console.error("Store switch error:", error);
    
    const errorMap: Record<string, { status: number, message: string }> = {
      'STORE_NOT_FOUND': { status: 404, message: 'Store not found' },
      'STORE_PASSWORD_INVALID': { status: 401, message: 'Invalid store credentials' },
      'USER_NOT_FOUND_OR_PASSWORD_INVALID': { status: 401, message: 'Invalid password' },
      'USER_NOT_AUTHORIZED_FOR_STORE': { status: 403, message: 'Not authorized for this store' },
    };
    
    const errorResponse = errorMap[error.code] || { status: 500, message: 'Store switch failed' };
    res.status(errorResponse.status).json({ message: errorResponse.message });
  }
});

// Check permissions endpoint
authRouter.get("/api/auth/permissions", authenticate, (req, res) => {
  res.json({
    role: req.auth!.role,
    permissions: req.auth!.perms,
    store_id: req.auth!.store_id,
    can_access_all_stores: req.auth!.can_access_all_stores
  });
});

// Register new staff member (admin only)
authRouter.post("/api/auth/register-staff", authenticate, async (req, res) => {
  try {
    // Check if user is admin (audit finding M-04: role is "System Administrator" in JWT)
    const role = req.auth!.role;
    if (role !== "System Administrator" && role !== "Admin") {
      return res.status(403).json({ message: "Only administrators can register new staff" });
    }

    const { 
      nik, 
      email, 
      password, 
      namaLengkap, 
      kota, 
      alamat, 
      noHp, 
      tempatLahir, 
      tanggalLahir, 
      tanggalMasuk, 
      jabatan 
    } = req.body;

    // Validate required fields
    if (!nik || !email || !password || !namaLengkap || !jabatan) {
      return res.status(400).json({
        message: "NIK, email, password, full name, and position are required"
      });
    }
    // Audit finding M-06: enforce password policy on registration.
    const policy = evaluatePasswordPolicy(password);
    if (!policy.ok) {
      return res.status(400).json({ message: policy.reason });
    }

    // Check if staff already exists
    const existingByNik = await storage.getStaffByNik(nik);
    if (existingByNik) {
      return res.status(400).json({ message: "Staff with this NIK already exists" });
    }

    const existingByEmail = await storage.getStaffByEmail(email);
    if (existingByEmail) {
      return res.status(400).json({ message: "Staff with this email already exists" });
    }

    // Hash password
    const hashedPassword = await hashPassword(password);

    // Create staff
    const staffData: InsertStaff = {
      nik,
      email,
      password: hashedPassword,
      namaLengkap,
      kota: kota || "",
      alamat: alamat || "",
      noHp: noHp || "",
      tempatLahir: tempatLahir || "",
      tanggalLahir: tanggalLahir || new Date().toISOString().split('T')[0],
      tanggalMasuk: tanggalMasuk || new Date().toISOString().split('T')[0],
      jabatan
    };

    const newStaff = await storage.createStaff(staffData);

    // Return staff without password
    const { password: _, ...staffWithoutPassword } = newStaff;
    res.status(201).json(staffWithoutPassword);

  } catch (error) {
    console.error("Staff registration error:", error);
    res.status(500).json({ message: "Failed to register staff" });
  }
});