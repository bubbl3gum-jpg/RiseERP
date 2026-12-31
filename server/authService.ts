import { scrypt, randomBytes, timingSafeEqual } from "crypto";
import { promisify } from "util";
import jwt from "jsonwebtoken";
import bcrypt from "bcrypt";
import { storage } from "./storage";
import type { Staff } from "@shared/schema";

const scryptAsync = promisify(scrypt);

// Audit findings H-01 / M-09: distinct refresh secret, no deterministic
// fallback. In production both must be set explicitly.
const getJWTSecret = () => {
  const secret = process.env.JWT_SECRET || process.env.SESSION_SECRET;
  if (!secret) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('JWT_SECRET environment variable must be set in production');
    }
    console.warn('⚠️  Using insecure JWT secret in development. Set JWT_SECRET environment variable for production.');
    return "dev-secret-change-in-production";
  }
  return secret;
};
const getJWTRefreshSecret = () => {
  const secret = process.env.JWT_REFRESH_SECRET;
  if (!secret) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('JWT_REFRESH_SECRET environment variable must be set in production (must differ from JWT_SECRET)');
    }
    console.warn('⚠️  JWT_REFRESH_SECRET not set; using a development-only fallback distinct from JWT_SECRET.');
    return "dev-refresh-secret-change-in-production";
  }
  return secret;
};

const JWT_SECRET = getJWTSecret();
const JWT_REFRESH_SECRET = getJWTRefreshSecret();

// Token expiration times
const ACCESS_TOKEN_EXPIRY = "15m"; // 15 minutes
const REFRESH_TOKEN_EXPIRY = "7d"; // 7 days

// Audit finding M-03: in-memory revocation set for jti-stamped tokens.
// In a multi-instance deployment, replace this with a shared store (Redis).
const revokedJtis = new Map<string, number>(); // jti -> exp epoch seconds
function gcRevoked() {
  const now = Math.floor(Date.now() / 1000);
  revokedJtis.forEach((exp, jti) => {
    if (exp < now) revokedJtis.delete(jti);
  });
}
export function revokeJti(jti: string, expSeconds: number) {
  if (!jti) return;
  revokedJtis.set(jti, expSeconds);
  gcRevoked();
}
export function isJtiRevoked(jti?: string): boolean {
  if (!jti) return false;
  gcRevoked();
  return revokedJtis.has(jti);
}

// Build permissions array from position database record
function buildPermissionsFromPosition(position: any): { permissions: string[]; canAccessAllStores: boolean; scopeType: string } {
  const perms: string[] = [];
  
  if (position.canAccessDashboard) perms.push("dashboard:read");
  if (position.canAccessAnalytics) perms.push("analytics:read");
  if (position.canAccessSalesEntry) perms.push("sales:create", "sales:read");
  if (position.canAccessSettlements) perms.push("settlement:create", "settlement:read");
  if (position.canAccessPriceLists) perms.push("pricelist:read", "pricelist:update");
  if (position.canAccessDiscounts) perms.push("discount:read", "discount:update");
  if (position.canAccessReferenceSheet) perms.push("reference:read");
  if (position.canAccessStoreInventory) perms.push("inventory:read", "stock:opname");
  if (position.canAccessStockOpname) perms.push("stock:read", "stock:opname");
  if (position.canAccessTransfers) perms.push("transfer:create", "transfer:read");
  if (position.canAccessPaymentMethods) perms.push("payment:read");
  if (position.canAccessReceivables) perms.push("receivables:read");
  perms.push("hr_letters:read");
  if (position.canAccessHrLetters) perms.push("hr_letters:create");
  if (position.canAccessAdminSettings) perms.push("admin:settings", "admin:all");
  
  if (position.canCreateSales) perms.push("sales:create");
  if (position.canEditSales) perms.push("sales:update");
  if (position.canDeleteSales) perms.push("sales:delete");
  if (position.canManageStock) perms.push("stock:update");
  if (position.canApproveSettlements) perms.push("settlement:update", "settlement:delete");
  if (position.canManageStaff) perms.push("store:config");
  
  if (position.canAccessAdminSettings) {
    perms.push("store:overview", "store:switch", "store:config",
      "reference:read", "payment:read", "receivables:read",
      "analytics:read", "inventory:read", "hr_letters:read", "hr_letters:create");
  }
  
  const unique = Array.from(new Set(perms));
  const scopeType = position.scopeType || (position.scopeAllStores ? 'all' : 'own');
  return { permissions: unique, canAccessAllStores: scopeType === 'all', scopeType };
}

// Role to permissions mapping
const ROLE_PERMISSIONS = {
  "System Administrator": {
    role: "Admin",
    permissions: [
      "dashboard:read", "analytics:read",
      "sales:create", "sales:read", "sales:update", "sales:delete",
      "settlement:create", "settlement:read", "settlement:update", "settlement:delete",
      "stock:read", "stock:update", "stock:opname", "inventory:read",
      "transfer:create", "transfer:read", "transfer:update", "transfer:delete",
      "pricelist:read", "pricelist:update",
      "discount:read", "discount:update",
      "reference:read", "payment:read", "receivables:read",
      "store:overview", "store:switch", "store:config",
      "admin:settings", "admin:all"
    ],
    canAccessAllStores: true
  },
  "SPG": {
    role: "SPG",
    permissions: [
      "dashboard:read",
      "sales:create", "sales:read",
      "settlement:create", "settlement:read",
      "transfer:create", "transfer:read",
      "stock:read", "stock:opname", "inventory:read",
      "hr_letters:read"
    ],
    canAccessAllStores: false,
    scopeType: "view_all_write_own"
  },
  "HRD": {
    role: "HRD",
    permissions: [
      "dashboard:read",
      "hr_letters:read", "hr_letters:create",
      "store:overview"
    ],
    canAccessAllStores: true
  },
  "Supervisor": {
    role: "Supervisor", 
    permissions: [
      "dashboard:read", "analytics:read",
      "sales:create", "sales:read",
      "settlement:create", "settlement:read", 
      "transfer:create", "transfer:read",
      "pricelist:read",
      "stock:opname", "inventory:read",
      "discount:read",
      "store:overview", "store:config"
    ],
    canAccessAllStores: false
  },
  "Stockist": {
    role: "Stockist",
    permissions: [
      "dashboard:read",
      "stock:read", "stock:update", "stock:opname", "inventory:read",
      "transfer:create", "transfer:read", "transfer:update",
      "reference:read"
    ],
    canAccessAllStores: false
  },
  "Sales Administrator": {
    role: "Sales Administrator",
    permissions: [
      "dashboard:read", "analytics:read",
      "sales:create", "sales:read", "sales:update",
      "settlement:create", "settlement:read", "settlement:update",
      "pricelist:read", "pricelist:update",
      "discount:read", "discount:update",
      "receivables:read"
    ],
    canAccessAllStores: false
  },
  "Finance": {
    role: "Finance",
    permissions: [
      "dashboard:read", "analytics:read",
      "sales:read",
      "settlement:read", "settlement:update",
      "receivables:read",
      "store:overview"
    ],
    canAccessAllStores: false
  }
};

// Custom error class for auth errors
export class AuthError extends Error {
  code: string;

  constructor(message: string, code: string) {
    super(message);
    this.code = code;
    this.name = 'AuthError';
  }
}

// Audit finding M-06: minimum complexity policy for new / changed passwords.
const PASSWORD_MIN_LENGTH = 12;
const COMMON_WEAK = new Set([
  "password", "password1", "password123", "admin", "admin123", "letmein",
  "qwerty", "qwerty123", "12345678", "123456789", "1234567890",
  "iloveyou", "welcome", "monkey", "dragon", "salescompass", "rise",
]);

export interface PasswordPolicyResult {
  ok: boolean;
  reason?: string;
}

export function evaluatePasswordPolicy(password: unknown): PasswordPolicyResult {
  if (typeof password !== "string") return { ok: false, reason: "Password must be a string" };
  if (password.length < PASSWORD_MIN_LENGTH) {
    return { ok: false, reason: `Password must be at least ${PASSWORD_MIN_LENGTH} characters long` };
  }
  if (password.length > 256) {
    return { ok: false, reason: "Password is too long (max 256 characters)" };
  }
  const lower = password.toLowerCase();
  if (COMMON_WEAK.has(lower)) {
    return { ok: false, reason: "Password is on the common-weak list" };
  }
  // Require at least three of: lowercase, uppercase, digit, symbol.
  let classes = 0;
  if (/[a-z]/.test(password)) classes++;
  if (/[A-Z]/.test(password)) classes++;
  if (/[0-9]/.test(password)) classes++;
  if (/[^A-Za-z0-9]/.test(password)) classes++;
  if (classes < 3) {
    return { ok: false, reason: "Password must include at least three of: lowercase, uppercase, digit, symbol" };
  }
  return { ok: true };
}

// Password hashing functions
export async function hashPassword(password: string): Promise<string> {
  // Audit finding M-06: enforce policy before hashing.
  const policy = evaluatePasswordPolicy(password);
  if (!policy.ok) {
    throw new AuthError(policy.reason || "Password does not meet complexity policy", "WEAK_PASSWORD");
  }
  const salt = randomBytes(16).toString("hex");
  const buf = (await scryptAsync(password, salt, 64)) as Buffer;
  return `${buf.toString("hex")}.${salt}`;
}

export async function comparePasswords(supplied: string, stored: string): Promise<boolean> {
  try {
    // Check if it's a bcrypt hash (starts with $2b$ or $2a$)
    if (stored.startsWith('$2b$') || stored.startsWith('$2a$')) {
      return await bcrypt.compare(supplied, stored);
    }
    
    // Check if it's a legacy scrypt method (contains a ".")
    if (stored.includes('.')) {
      const [hashed, salt] = stored.split(".");
      if (!hashed || !salt) return false;
      
      const hashedBuf = Buffer.from(hashed, "hex");
      const suppliedBuf = (await scryptAsync(supplied, salt, 64)) as Buffer;
      return timingSafeEqual(hashedBuf, suppliedBuf);
    }
    
    // Audit finding L-01: removed the development-only plaintext fallback.
    // All passwords must be bcrypt or legacy-scrypt hashed.
    console.error("Unknown password format — must be bcrypt or scrypt hashed");
    return false;
  } catch (error) {
    console.error("Password comparison error:", error);
    return false;
  }
}

// Token generation
export interface TokenPayload {
  sub: string; // user id (nik)
  username: string;
  displayName?: string;
  email?: string;
  role: string;
  storeId?: string;
  storeName?: string;
  store_id?: string; // Alias for compatibility
  store_name?: string; // Alias for compatibility
  permissions?: string[];
  perms?: string[]; // Alias for compatibility
  canAccessAllStores?: boolean;
  can_access_all_stores?: boolean; // Alias for compatibility
  scopeType?: string; // "all" | "assigned" | "own"
  assignedStores?: string[]; // store codes for assigned scope
  iat?: number;
  exp?: number;
}

function newJti(): string {
  return randomBytes(16).toString("hex");
}

export function generateAccessToken(payload: TokenPayload): string {
  // Audit finding M-03: stamp every token with a jti so individual sessions
  // can be revoked on logout / password change.
  return jwt.sign({ ...payload, jti: newJti() }, JWT_SECRET, {
    expiresIn: ACCESS_TOKEN_EXPIRY,
    issuer: "salesstock-erp",
  });
}

export function generateRefreshToken(userId: string, storeId: string): string {
  // Audit finding H-01: refresh tokens are signed with a distinct secret.
  return jwt.sign(
    { sub: userId, store_id: storeId, jti: newJti() },
    JWT_REFRESH_SECRET,
    {
      expiresIn: REFRESH_TOKEN_EXPIRY,
      issuer: "salesstock-erp",
    },
  );
}

export function verifyAccessToken(token: string): TokenPayload {
  try {
    const decoded = jwt.verify(token, JWT_SECRET, { issuer: "salesstock-erp" }) as TokenPayload & { jti?: string };
    if (isJtiRevoked(decoded.jti)) {
      throw new Error("Token revoked");
    }
    return decoded;
  } catch (error) {
    throw new Error("Invalid or expired token");
  }
}

export function verifyRefreshToken(token: string): { sub: string; store_id: string; jti?: string; exp?: number } {
  try {
    const decoded = jwt.verify(token, JWT_REFRESH_SECRET, { issuer: "salesstock-erp" }) as { sub: string; store_id: string; jti?: string; exp?: number };
    if (isJtiRevoked(decoded.jti)) {
      throw new Error("Refresh token revoked");
    }
    return decoded;
  } catch (error) {
    throw new Error("Invalid or expired refresh token");
  }
}

// Step 1: Validate user credentials only (no store needed)
export async function validateCredentials(
  username: string,
  password: string,
  correlationId?: string
): Promise<{ 
  staff: Staff; 
  scopeType: string; 
  assignedStores: string[];
  defaultStore?: string;
  permissions: string[];
  canAccessAllStores: boolean;
}> {
  const logPrefix = correlationId ? `[${correlationId}]` : '';
  
  // Find staff by email or NIK
  let staffMember: Staff | undefined;
  if (username.includes('@')) {
    staffMember = await storage.getStaffByEmail(username);
  }
  if (!staffMember) {
    staffMember = await storage.getStaffByNik(username);
  }
  
  if (!staffMember) {
    throw new AuthError("User not found or invalid password", "USER_NOT_FOUND_OR_PASSWORD_INVALID");
  }

  // Verify password
  const passwordValid = await comparePasswords(password, staffMember.password);
  if (!passwordValid) {
    throw new AuthError("User not found or invalid password", "USER_NOT_FOUND_OR_PASSWORD_INVALID");
  }

  // Get position and scope
  const position = await storage.getPositionByName(staffMember.jabatan);
  let permissions: string[];
  let canAccessAllStores: boolean;
  let scopeType = 'own';
  
  if (position) {
    const dbPerms = buildPermissionsFromPosition(position);
    permissions = dbPerms.permissions;
    canAccessAllStores = dbPerms.canAccessAllStores;
    scopeType = dbPerms.scopeType;
  } else {
    const roleConfig = ROLE_PERMISSIONS[staffMember.jabatan as keyof typeof ROLE_PERMISSIONS] || ROLE_PERMISSIONS["SPG"];
    permissions = roleConfig.permissions;
    canAccessAllStores = roleConfig.canAccessAllStores;
    scopeType = (roleConfig as any).scopeType || (canAccessAllStores ? 'all' : 'own');
  }

  if (staffMember.jabatan === 'System Administrator') {
    canAccessAllStores = true;
    scopeType = 'all';
  }

  // Get assigned stores for "assigned" scope
  let assignedStores: string[] = [];
  if (scopeType === 'assigned') {
    const staffStoreRecords = await storage.getStaffStores(staffMember.nik);
    assignedStores = staffStoreRecords.map(ss => ss.kodeGudang);
  }

  console.log(`${logPrefix} Credentials validated for ${staffMember.nik}, scopeType: ${scopeType}, assignedStores: ${assignedStores.length}`);

  return {
    staff: staffMember,
    scopeType,
    assignedStores,
    defaultStore: staffMember.kodeGudang || undefined,
    permissions,
    canAccessAllStores,
  };
}

export async function authenticateUser(
  username: string,
  password: string,
  storeCodeOrId: string | null,
  storePassword: string | null,
  correlationId?: string
): Promise<{ tokens: { access: string; refresh: string }, user: TokenPayload }> {
  const logPrefix = correlationId ? `[${correlationId}]` : '';
  console.log(`${logPrefix} Login attempt for store: ${storeCodeOrId || '(none)'} by user: ${username}`);
  
  // Step 1: Validate user credentials and get scope info first
  const validated = await validateCredentials(username, password, correlationId);
  const staffMember = validated.staff;

  // Step 2: Resolve store based on scope type
  let store: any = null;

  if (validated.scopeType === 'all' || validated.scopeType === 'assigned' || validated.scopeType === 'view_all_write_own') {
    if (storeCodeOrId) {
      store = await storage.getStoreByKode(storeCodeOrId);
    }
    if (!store) {
      if (staffMember.kodeGudang) {
        store = await storage.getStoreByKode(staffMember.kodeGudang);
      }
      if (!store) {
        const allStores = await storage.getStores();
        store = allStores.length > 0 ? allStores[0] : null;
      }
    }
  } else {
    if (!storeCodeOrId) {
      throw new AuthError("Store code is required for own-scope login", "MISSING_STORE_CODE");
    }
    store = await storage.getStoreByKode(storeCodeOrId);
    if (!store) {
      throw new AuthError("Store not found", "STORE_NOT_FOUND");
    }
  }

  const storeCode = store?.kodeGudang || '';
  const storeName = store?.namaGudang || '';

  // Step 3: Verify store password only for "own" scope (not view_all_write_own).
  // Audit finding C-01: store passwords are now hashed at rest. We accept both
  // legacy plaintext rows (auto-rehashed on first successful login) and bcrypt
  // hashes; new rows are written hashed by the staff/store endpoints.
  if (validated.scopeType === 'own') {
    if (!storePassword) {
      throw new AuthError("Store password is required", "STORE_PASSWORD_REQUIRED");
    }
    console.log(`${logPrefix} Verifying store password for own-scope user`);

    const stored = String(store.storePassword ?? "");
    let storePasswordValid = false;
    if (stored.startsWith("$2a$") || stored.startsWith("$2b$") || stored.startsWith("$2y$")) {
      storePasswordValid = await bcrypt.compare(storePassword, stored);
    } else if (stored.length > 0) {
      // Legacy plaintext — compare in constant time, then re-hash on success.
      const a = Buffer.from(stored);
      const b = Buffer.from(storePassword);
      storePasswordValid = a.length === b.length && timingSafeEqual(a, b);
      if (storePasswordValid) {
        try {
          const newHash = await bcrypt.hash(storePassword, 10);
          await storage.updateStorePassword(store.kodeGudang, newHash);
          console.log(`${logPrefix} Auto-rehashed legacy plaintext store password for ${store.kodeGudang}`);
        } catch (e) {
          // Rehash failures must not block the legitimate login.
          console.error(`${logPrefix} Failed to rehash store password:`, e);
        }
      }
    }
    if (!storePasswordValid) {
      throw new AuthError("Invalid store password", "STORE_PASSWORD_INVALID");
    }
  }

  // Step 4: Verify user-store authorization based on scope
  if (validated.scopeType === 'assigned' && storeCodeOrId) {
    const isAuthorized = validated.assignedStores.includes(storeCodeOrId);
    if (!isAuthorized) {
      throw new AuthError("User not authorized for this store", "USER_NOT_AUTHORIZED_FOR_STORE");
    }
  }

  // Step 5: Create token payload with proper claims
  const payload: TokenPayload = {
    sub: staffMember.nik,
    username: staffMember.namaLengkap || staffMember.email,
    displayName: staffMember.namaLengkap,
    email: staffMember.email,
    role: staffMember.jabatan,
    storeId: storeCode,
    storeName: storeName,
    store_id: storeCode,
    store_name: storeName,
    permissions: validated.permissions,
    perms: validated.permissions,
    canAccessAllStores: validated.canAccessAllStores,
    can_access_all_stores: validated.canAccessAllStores,
    scopeType: validated.scopeType,
    assignedStores: validated.assignedStores,
  };
  
  console.log(`${logPrefix} Token issued: yes`);

  const accessToken = generateAccessToken(payload);
  const refreshToken = generateRefreshToken(payload.sub, storeCode);

  return {
    tokens: {
      access: accessToken,
      refresh: refreshToken
    },
    user: payload
  };
}

// Refresh token service
export async function refreshAccessToken(refreshToken: string): Promise<{ access: string; user: TokenPayload }> {
  // Verify refresh token
  const decoded = verifyRefreshToken(refreshToken);
  
  // Get staff and store
  const staff = await storage.getStaffByNik(decoded.sub);
  if (!staff) {
    throw new Error("User not found");
  }

  const store = await storage.getStoreByKode(decoded.store_id);
  if (!store) {
    throw new Error("Store not found");
  }

  // Get role permissions - prefer DB position, fallback to hardcoded
  const position = await storage.getPositionByName(staff.jabatan);
  let permissions: string[];
  let canAccessAllStores: boolean;
  let scopeType = 'own';
  
  if (position) {
    const dbPerms = buildPermissionsFromPosition(position);
    permissions = dbPerms.permissions;
    canAccessAllStores = dbPerms.canAccessAllStores;
    scopeType = dbPerms.scopeType;
  } else {
    const roleConfig = ROLE_PERMISSIONS[staff.jabatan as keyof typeof ROLE_PERMISSIONS] || ROLE_PERMISSIONS["SPG"];
    permissions = roleConfig.permissions;
    canAccessAllStores = roleConfig.canAccessAllStores;
    scopeType = (roleConfig as any).scopeType || (canAccessAllStores ? 'all' : 'own');
  }

  if (staff.jabatan === 'System Administrator') {
    canAccessAllStores = true;
    scopeType = 'all';
  }

  // Get assigned stores for "assigned" scope
  let assignedStores: string[] = [];
  if (scopeType === 'assigned') {
    const staffStoreRecords = await storage.getStaffStores(staff.nik);
    assignedStores = staffStoreRecords.map(ss => ss.kodeGudang);
  }
  
  const tokenPayload: TokenPayload = {
    sub: staff.nik,
    username: staff.namaLengkap || staff.email,
    displayName: staff.namaLengkap,
    email: staff.email,
    role: staff.jabatan,
    storeId: decoded.store_id,
    storeName: store.namaGudang || "",
    store_id: decoded.store_id,
    store_name: store.namaGudang || "",
    permissions: permissions,
    perms: permissions,
    canAccessAllStores: canAccessAllStores,
    can_access_all_stores: canAccessAllStores,
    scopeType,
    assignedStores,
  };

  // Generate new access token
  const accessToken = generateAccessToken(tokenPayload);

  return {
    access: accessToken,
    user: tokenPayload
  };
}

// Permission checking
export function hasPermission(userPerms: string[], requiredPerm: string): boolean {
  // Admin has all permissions
  if (userPerms.includes("admin:all")) {
    return true;
  }
  
  // Check specific permission
  return userPerms.includes(requiredPerm);
}

// Store access checking
export function canAccessStore(userStoreId: string, requestedStoreId: string, canAccessAllStores: boolean, assignedStores?: string[]): boolean {
  if (canAccessAllStores) {
    return true;
  }

  if (assignedStores && assignedStores.length > 0) {
    return assignedStores.includes(requestedStoreId);
  }

  return userStoreId === requestedStoreId;
}