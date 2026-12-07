import crypto from 'crypto';
import type { Request, Response, NextFunction } from 'express';
import { db } from './db.ts';
import type { ModuleKey, PermissionLevel, PermissionsMap, UserProfile } from '../src/shared/types.ts';
import { fullAdminPermissions } from '../src/shared/financialEngine.ts';

export const INACTIVITY_TIMEOUT_MS = 2 * 60 * 1000; // 2 minutes

export interface AuthenticatedRequest extends Request {
  user?: UserProfile;
  sessionTokenHash?: string;
}

interface UserRow {
  id: number;
  full_name: string;
  username: string;
  password_hash: string;
  recovery_pin_hash: string | null;
  role: 'ADMIN' | 'STAFF';
  status: 'PENDING_APPROVAL' | 'ACTIVE' | 'DISABLED';
  permissions_json: string;
  created_at: string;
  updated_at: string;
}

export function hashSecret(secret: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(secret, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifySecret(secret: string, stored: string): boolean {
  const parts = stored.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  const derived = crypto.scryptSync(secret, salt, 64);
  const storedBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== storedBuf.length) return false;
  return crypto.timingSafeEqual(derived, storedBuf);
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function parseUserRow(row: UserRow): UserProfile {
  let permissions: PermissionsMap;
  try {
    permissions = JSON.parse(row.permissions_json) as PermissionsMap;
  } catch {
    permissions = fullAdminPermissions();
  }
  if (row.role === 'ADMIN') {
    permissions = fullAdminPermissions();
  }
  return {
    id: row.id,
    fullName: row.full_name,
    username: row.username,
    role: row.role,
    status: row.status,
    permissions,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

// In-memory rate limiter for login and admin recovery attempts
interface RateBucket {
  count: number;
  resetAt: number;
}
const loginAttempts = new Map<string, RateBucket>();
const MAX_ATTEMPTS = 5;
const WINDOW_MS = 15 * 60 * 1000;

export function checkRateLimit(key: string): { allowed: boolean; retryAfterSeconds?: number } {
  const now = Date.now();
  const bucket = loginAttempts.get(key);
  if (!bucket || now > bucket.resetAt) {
    return { allowed: true };
  }
  if (bucket.count >= MAX_ATTEMPTS) {
    return {
      allowed: false,
      retryAfterSeconds: Math.ceil((bucket.resetAt - now) / 1000),
    };
  }
  return { allowed: true };
}

export function recordFailedAttempt(key: string): void {
  const now = Date.now();
  const bucket = loginAttempts.get(key);
  if (!bucket || now > bucket.resetAt) {
    loginAttempts.set(key, { count: 1, resetAt: now + WINDOW_MS });
  } else {
    bucket.count += 1;
  }
}

export function clearRateLimit(key: string): void {
  loginAttempts.delete(key);
}

export function purgeExpiredSessions(): void {
  const now = Date.now();
  const cutoffIso = new Date(now - INACTIVITY_TIMEOUT_MS).toISOString();
  const nowIso = new Date(now).toISOString();
  db.prepare(
    `DELETE FROM sessions WHERE expires_at < ? OR (last_active_at != '' AND last_active_at < ?)`
  ).run(nowIso, cutoffIso);
}

export function getActiveSessionForUser(userId: number): {
  token_hash: string;
  device_info: string;
  last_active_at: string;
} | null {
  purgeExpiredSessions();
  const row = db
    .prepare(
      `SELECT token_hash, device_info, last_active_at FROM sessions WHERE user_id = ? LIMIT 1`
    )
    .get(userId) as
    | { token_hash: string; device_info: string; last_active_at: string }
    | undefined;
  return row || null;
}

export function createSession(userId: number, deviceInfo = ''): string {
  // Guarantee one active session per user
  revokeUserSessions(userId);
  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashToken(rawToken);
  const now = new Date();
  const nowIso = now.toISOString();
  const expires = new Date(now.getTime() + 12 * 60 * 60 * 1000);
  db.prepare(
    `INSERT INTO sessions (token_hash, user_id, last_active_at, device_info, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(tokenHash, userId, nowIso, deviceInfo.slice(0, 120), expires.toISOString(), nowIso);
  return rawToken;
}

export function touchSessionHeartbeat(tokenHash: string): void {
  const nowIso = new Date().toISOString();
  db.prepare('UPDATE sessions SET last_active_at = ? WHERE token_hash = ?').run(nowIso, tokenHash);
}

export function revokeUserSessions(userId: number): void {
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
}

export function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  const token = authHeader.slice(7).trim();
  if (!token) {
    res.status(401).json({ error: 'Authentication token missing.' });
    return;
  }
  const tokenHash = hashToken(token);
  const session = db
    .prepare('SELECT user_id, last_active_at, expires_at FROM sessions WHERE token_hash = ?')
    .get(tokenHash) as
    | { user_id: number; last_active_at: string; expires_at: string }
    | undefined;

  if (!session) {
    res.status(401).json({ error: 'Session expired or signed in on another device.' });
    return;
  }

  const now = Date.now();
  if (new Date(session.expires_at).getTime() < now) {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
    res.status(401).json({ error: 'Session expired. Please log in again.' });
    return;
  }

  if (session.last_active_at) {
    const idleMs = now - new Date(session.last_active_at).getTime();
    if (idleMs > INACTIVITY_TIMEOUT_MS) {
      db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
      res.status(401).json({
        error: 'Session timed out after 2 minutes of inactivity. Please sign in again.',
      });
      return;
    }
  }

  const userRow = db.prepare('SELECT * FROM users WHERE id = ?').get(session.user_id) as
    | UserRow
    | undefined;
  if (!userRow || userRow.status !== 'ACTIVE') {
    res.status(403).json({ error: 'Account is disabled or pending approval.' });
    return;
  }

  // Update heartbeat timestamp on valid authenticated activity (except explicit passive checks if needed)
  touchSessionHeartbeat(tokenHash);
  req.user = parseUserRow(userRow);
  req.sessionTokenHash = tokenHash;
  next();
}

export function requireAdmin(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  if (!req.user || req.user.role !== 'ADMIN') {
    res.status(403).json({ error: 'Administrator authority is required for this action.' });
    return;
  }
  next();
}

export function hasModulePermission(
  user: UserProfile,
  module: ModuleKey,
  required: 'View' | 'Add'
): boolean {
  if (user.role === 'ADMIN') return true;
  const level: PermissionLevel = user.permissions[module] || 'No Access';
  if (required === 'View') {
    return level === 'View' || level === 'Add';
  }
  return level === 'Add';
}

export function requirePermission(module: ModuleKey, required: 'View' | 'Add') {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (!hasModulePermission(req.user, module, required)) {
      res.status(403).json({
        error: `Access denied. Required permission: ${module} (${required}).`,
      });
      return;
    }
    next();
  };
}

export function writeAuditLog(params: {
  entityType: string;
  entityId: string;
  action: string;
  oldValues?: unknown;
  newValues?: unknown;
  performedBy: string;
}): void {
  db.prepare(
    `INSERT INTO audit_logs (entity_type, entity_id, action, old_values, new_values, performed_by, performed_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(
    params.entityType,
    params.entityId,
    params.action,
    params.oldValues !== undefined ? JSON.stringify(params.oldValues) : null,
    params.newValues !== undefined ? JSON.stringify(params.newValues) : null,
    params.performedBy,
    new Date().toISOString()
  );
}
