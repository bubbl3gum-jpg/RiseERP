import { Request, Response, NextFunction } from "express";
import { verifyAccessToken, hasPermission, canAccessStore, type TokenPayload } from "./authService";

// Extend Express Request type to include auth
declare global {
  namespace Express {
    interface Request {
      auth?: TokenPayload;
      storeId?: string; // The store the user is authorized to access
    }
  }
}

// ---------------------------------------------------------------------------
// Shared scope-check helpers (used by scopeToStore, requireStoreOwnership,
// and requireStockOpnameOwnership). These resolve the caller's scope from the
// JWT and decide whether they can read/write a specific store.
// Behaviour is identical to the inline expressions previously duplicated in
// the three middlewares — keep it that way.
// ---------------------------------------------------------------------------
type AuthContext = NonNullable<Request["auth"]>;
type Scope = "all" | "view_all_write_own" | "assigned" | "own";

function resolveScope(auth: AuthContext): Scope {
  const s = auth.scopeType || (auth.can_access_all_stores ? "all" : "own");
  return s as Scope;
}

export function callerCanAccessStore(auth: AuthContext, storeId: string, op: "read" | "write"): boolean {
  const scope = resolveScope(auth);
  if (scope === "all") return true;
  if (scope === "view_all_write_own" && op === "read") return true;
  const userStoreId = auth.store_id || auth.storeId || "";
  const assignedStores = auth.assignedStores || [];
  if (scope === "assigned") return assignedStores.includes(storeId);
  // 'own' and 'view_all_write_own' on writes
  return storeId === userStoreId;
}

function methodOp(req: Request): "read" | "write" {
  return req.method === "GET" || req.method === "HEAD" ? "read" : "write";
}

// Main authentication middleware
export function authenticate(req: Request, res: Response, next: NextFunction) {
  try {
    // Get token from header
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return res.status(401).json({ message: "No token provided" });
    }

    const token = authHeader.substring(7); // Remove "Bearer " prefix
    
    // Verify token
    const payload = verifyAccessToken(token);
    
    // Attach to request
    req.auth = payload;
    req.storeId = payload.store_id;
    
    next();
  } catch (error) {
    console.error("Authentication error:", error);
    return res.status(401).json({ message: "Invalid or expired token" });
  }
}

// Permission-based authorization middleware
export function authorize(...requiredPermissions: string[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.auth) {
      return res.status(401).json({ message: "Not authenticated" });
    }

    // Check if user has any of the required permissions
    const userPermissions = req.auth.perms || req.auth.permissions || [];
    const hasRequiredPermission = requiredPermissions.some(perm => 
      hasPermission(userPermissions, perm)
    );

    if (!hasRequiredPermission) {
      return res.status(403).json({ 
        message: "Insufficient permissions",
        required: requiredPermissions,
        userRole: req.auth.role
      });
    }

    next();
  };
}

// Store-scoped authorization middleware
export function authorizeStore(allowAdminOverride = true) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.auth) {
      return res.status(401).json({ message: "Not authenticated" });
    }

    // Get the store from the request (body, params, or query)
    const requestedStoreId = req.body.kodeGudang || 
                            req.params.storeId || 
                            req.query.storeId as string;

    // If no store specified, use the user's store
    const storeToCheck = requestedStoreId || req.auth.store_id;

    const userStoreId = req.auth.store_id || req.auth.storeId || '';
    const scopeType = req.auth.scopeType || (req.auth.can_access_all_stores ? 'all' : 'own');
    const assignedStores = req.auth.assignedStores || [];
    const hasAccess = canAccessStore(
      userStoreId,
      storeToCheck || '',
      allowAdminOverride && scopeType === 'all',
      assignedStores
    );

    if (!hasAccess) {
      return res.status(403).json({ 
        message: "Access denied to this store",
        userStore: req.auth.store_id,
        requestedStore: storeToCheck
      });
    }

    if (scopeType === 'all') {
      req.storeId = storeToCheck;
    } else {
      req.storeId = storeToCheck || req.auth.store_id;
    }

    next();
  };
}

// Combined auth and permission check
export function requireAuth(...permissions: string[]) {
  return [authenticate, authorize(...permissions)];
}

// Combined auth and store check
export function requireStoreAuth(...permissions: string[]) {
  if (permissions.length > 0) {
    return [authenticate, authorize(...permissions), authorizeStore()];
  }
  return [authenticate, authorizeStore()];
}

// Admin-only middleware
// Accept both the legacy "Admin" alias and the canonical "System Administrator"
// jabatan that the JWT payload actually carries (audit finding M-04).
export function adminOnly(req: Request, res: Response, next: NextFunction) {
  if (!req.auth) {
    return res.status(401).json({ message: "Not authenticated" });
  }

  const role = req.auth.role;
  if (role !== "System Administrator" && role !== "Admin") {
    return res.status(403).json({
      message: "Admin access required",
      userRole: role,
    });
  }

  next();
}

// Middleware to enforce store scoping in queries.
// Note: this middleware *rewrites* req.body.kodeGudang / req.query.storeId
// rather than denying — its job is to force the caller into their lane, not
// to 403 them. So it uses resolveScope() but does NOT use
// callerCanAccessStore() (which is for explicit allow/deny checks).
export function scopeToStore(req: Request, res: Response, next: NextFunction) {
  if (!req.auth) {
    return res.status(401).json({ message: "Not authenticated" });
  }

  const scope = resolveScope(req.auth);
  const op = methodOp(req);

  if (scope === "own") {
    if (req.body) req.body.kodeGudang = req.auth.store_id;
    if (req.query) req.query.storeId = req.auth.store_id;
    req.storeId = req.auth.store_id;
  } else if (scope === "assigned") {
    const requestedStore = (req.query.storeId as string) || req.body?.kodeGudang;
    const assignedStores = req.auth.assignedStores || [];
    if (requestedStore && !assignedStores.includes(requestedStore)) {
      if (req.body) req.body.kodeGudang = assignedStores[0] || req.auth.store_id;
      if (req.query) req.query.storeId = assignedStores[0] || req.auth.store_id;
      req.storeId = assignedStores[0] || req.auth.store_id;
    }
  } else if (scope === "view_all_write_own") {
    // Audit finding M-11: SPG and similar roles can READ across stores but
    // MUTATIONS must always target their own store. Force kodeGudang on writes.
    if (op === "write") {
      if (req.body) req.body.kodeGudang = req.auth.store_id;
      if (req.query) req.query.storeId = req.auth.store_id;
      req.storeId = req.auth.store_id;
    }
  }

  next();
}

export function getStoreScope(req: Request): { scopeType: string; storeIds: string[]; allStores: boolean } {
  if (!req.auth) return { scopeType: 'own', storeIds: [], allStores: false };

  const scopeType = req.auth.scopeType || (req.auth.can_access_all_stores ? 'all' : 'own');

  if (scopeType === 'all' || scopeType === 'view_all_write_own') {
    return { scopeType, storeIds: [], allStores: true };
  } else if (scopeType === 'assigned') {
    const assignedStores = req.auth.assignedStores || [];
    return { scopeType, storeIds: assignedStores.length > 0 ? assignedStores : [req.auth.store_id || ''], allStores: false };
  } else {
    return { scopeType, storeIds: [req.auth.store_id || ''], allStores: false };
  }
}

/**
 * Audit finding M-12 / H-02 / H-03: helper that enforces store ownership
 * on any handler that operates on a single store-scoped resource.
 *
 * Usage:
 *   app.get('/api/sales/:id', authenticate, requireStoreOwnership(async (req) => {
 *     const sale = await storage.getSale(Number(req.params.id));
 *     return sale ? { kodeGudang: sale.kodeGudang, resource: sale } : null;
 *   }), async (req, res) => { res.json((req as any).resource); });
 *
 * The loader returns either null (404) or { kodeGudang, resource } where
 * kodeGudang is the store the resource lives in. The middleware compares
 * against the user's scope and either 403s or attaches `resource` to req
 * so the handler can avoid a second DB lookup.
 */
export function requireStoreOwnership(
  loader: (req: Request) => Promise<{
    kodeGudang?: string | null | undefined;
    kodeGudangs?: Array<string | null | undefined>;
    resource: any;
  } | null>,
) {
  return async (req: Request, res: Response, next: NextFunction) => {
    if (!req.auth) {
      return res.status(401).json({ message: "Not authenticated" });
    }
    let loaded;
    try {
      loaded = await loader(req);
    } catch (e: any) {
      console.error("requireStoreOwnership loader error:", e);
      return res.status(500).json({ message: "Failed to verify resource ownership" });
    }
    if (!loaded) {
      return res.status(404).json({ message: "Resource not found" });
    }

    const candidateStores: string[] = [];
    if (loaded.kodeGudang) candidateStores.push(loaded.kodeGudang);
    if (Array.isArray(loaded.kodeGudangs)) {
      for (const s of loaded.kodeGudangs) if (s) candidateStores.push(s);
    }

    const op = methodOp(req);
    // Empty-candidate fallback (e.g. resource has neither kodeGudang nor
    // kodeGudangs populated): only scopes whose check ignores storeId — 'all',
    // and 'view_all_write_own' on reads — should pass. callerCanAccessStore
    // with an empty string preserves that semantic.
    const passes = candidateStores.length === 0
      ? callerCanAccessStore(req.auth, "", op)
      : candidateStores.some(s => callerCanAccessStore(req.auth!, s, op));

    if (!passes) {
      return res.status(403).json({
        message: "Access denied: this resource belongs to a store you don't have access to",
      });
    }
    (req as any).resource = loaded.resource;
    return next();
  };
}

/**
 * IDOR guard for /api/stock-opname-items writes.
 *
 * The so_itemlist row carries only `soId` — no kodeGudang of its own — so the
 * generic `scopeToStore` middleware (which rewrites req.body.kodeGudang) is a
 * no-op here. Without this guard, a `view_all_write_own` SPG could attach
 * inventory-impacting items to another store's stock-opname header.
 *
 * Resolves soId (URL params take precedence over body), fetches the parent
 * stock-opname header, and applies the same scope check as
 * `requireStoreOwnership`. The resolved header is stashed at
 * `req.resolvedStockOpname` so the handler doesn't re-fetch.
 */
export function requireStockOpnameOwnership(
  storage: { getStockOpnameById: (id: number) => Promise<{ soId: number; kodeGudang: string | null; tanggal: string | null } | undefined> },
) {
  return async (req: Request, res: Response, next: NextFunction) => {
    if (!req.auth) {
      return res.status(401).json({ message: "Not authenticated" });
    }
    const rawId = (req.params && req.params.soId) || (req.body && req.body.soId);
    const soId = Number(rawId);
    if (!Number.isInteger(soId) || soId <= 0) {
      return res.status(400).json({ message: "Invalid or missing soId" });
    }
    let header;
    try {
      header = await storage.getStockOpnameById(soId);
    } catch (e: any) {
      console.error("requireStockOpnameOwnership lookup error:", e);
      return res.status(500).json({ message: "Failed to verify stock-opname ownership" });
    }
    if (!header) {
      return res.status(404).json({ message: "Stock opname not found" });
    }

    if (!callerCanAccessStore(req.auth, header.kodeGudang || "", methodOp(req))) {
      return res.status(403).json({
        message: "Access denied: this stock-opname belongs to a store you don't have access to",
      });
    }
    (req as any).resolvedStockOpname = header;
    return next();
  };
}

/**
 * Validate-don't-rewrite scope guard for routes whose body MAY carry a
 * `kodeGudang` but where rewriting it (a la `scopeToStore`) would break
 * dual-identity semantics — settlements being the canonical case (store
 * settlement vs bazar settlement, only one of which carries kodeGudang).
 *
 * - If `req.body.kodeGudang` is null/undefined/empty: pass through. The
 *   handler decides what null kodeGudang means.
 * - If present: 403 unless `callerCanAccessStore(auth, kodeGudang, 'write')`
 *   accepts it. This surfaces a spoof attempt instead of silently coercing.
 *
 * Does not touch `req.body.kodeGudang`. Combine with role gates upstream
 * and `requireStoreOwnership` if there's a pre-existing row to load.
 */
export function requireBodyKodeGudangScope() {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.auth) {
      return res.status(401).json({ message: "Not authenticated" });
    }
    const target = req.body?.kodeGudang;
    if (target === undefined || target === null || target === "") {
      return next();
    }
    if (!callerCanAccessStore(req.auth, String(target), "write")) {
      return res.status(403).json({
        message: "Access denied: this settlement targets a store you don't have access to",
      });
    }
    return next();
  };
}

// Optional auth middleware (for public endpoints that can use auth if available)
export function optionalAuth(req: Request, res: Response, next: NextFunction) {
  try {
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith("Bearer ")) {
      const token = authHeader.substring(7);
      const payload = verifyAccessToken(token);
      req.auth = payload;
      req.storeId = payload.store_id;
    }
  } catch (error) {
    // Ignore errors for optional auth
    console.debug("Optional auth failed:", error);
  }
  
  next();
}