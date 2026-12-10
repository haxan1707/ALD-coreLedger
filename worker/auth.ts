import type { Context, Next } from 'hono';
import type { ModuleKey, PermissionLevel, PermissionsMap, UserProfile } from '../src/shared/types.ts';
import { fullAdminPermissions } from '../src/shared/financialEngine.ts';
import { generateTokenHex, hashToken } from './crypto.ts';
import type { AppEnv, UserRow } from './types.ts';

export const INACTIVITY_TIMEOUT_MS = 2 * 60 * 1000; // 2 minutes per Section 26

const MAX_ATTEMPTS = 5;
const WINDOW_MS = 15 * 60 * 1000;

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

export async function checkRateLimit(
  db: D1Database,
  key: string
): Promise<{ allowed: boolean; retryAfterSeconds?: number }> {
  const now = Date.now();
  const bucket = await db
    .prepare('SELECT count, reset_at FROM rate_limits WHERE rate_key = ?')
    .bind(key)
    .first<{ count: number; reset_at: number }>();

  if (!bucket || now > bucket.reset_at) {
    return { allowed: true };
  }
  if (bucket.count >= MAX_ATTEMPTS) {
    return {
      allowed: false,
      retryAfterSeconds: Math.max(1, Math.ceil((bucket.reset_at - now) / 1000)),
    };
  }
  return { allowed: true };
}

export async function recordFailedAttempt(db: D1Database, key: string): Promise<void> {
  const now = Date.now();
  const bucket = await db
    .prepare('SELECT count, reset_at FROM rate_limits WHERE rate_key = ?')
    .bind(key)
    .first<{ count: number; reset_at: number }>();

  if (!bucket || now > bucket.reset_at) {
    await db
      .prepare(
        `INSERT INTO rate_limits (rate_key, count, reset_at)
         VALUES (?, 1, ?)
         ON CONFLICT(rate_key) DO UPDATE SET count = 1, reset_at = excluded.reset_at`
      )
      .bind(key, now + WINDOW_MS)
      .run();
  } else {
    await db
      .prepare('UPDATE rate_limits SET count = count + 1 WHERE rate_key = ?')
      .bind(key)
      .run();
  }
}

export async function clearRateLimit(db: D1Database, key: string): Promise<void> {
  await db.prepare('DELETE FROM rate_limits WHERE rate_key = ?').bind(key).run();
}

export async function purgeExpiredSessions(db: D1Database): Promise<void> {
  const now = Date.now();
  const cutoffIso = new Date(now - INACTIVITY_TIMEOUT_MS).toISOString();
  const nowIso = new Date(now).toISOString();
  await db
    .prepare(
      `DELETE FROM sessions WHERE expires_at < ? OR (last_active_at != '' AND last_active_at < ?)`
    )
    .bind(nowIso, cutoffIso)
    .run();
}

export async function getActiveSessionForUser(
  db: D1Database,
  userId: number
): Promise<{
  token_hash: string;
  device_info: string;
  last_active_at: string;
} | null> {
  await purgeExpiredSessions(db);
  const row = await db
    .prepare(
      `SELECT token_hash, device_info, last_active_at FROM sessions WHERE user_id = ? LIMIT 1`
    )
    .bind(userId)
    .first<{ token_hash: string; device_info: string; last_active_at: string }>();
  return row || null;
}

export async function createSession(
  db: D1Database,
  userId: number,
  deviceInfo = ''
): Promise<string> {
  await revokeUserSessions(db, userId);
  const rawToken = generateTokenHex(32);
  const tokenHash = await hashToken(rawToken);
  const now = new Date();
  const nowIso = now.toISOString();
  const expires = new Date(now.getTime() + 12 * 60 * 60 * 1000);

  await db
    .prepare(
      `INSERT INTO sessions (token_hash, user_id, last_active_at, device_info, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
    .bind(tokenHash, userId, nowIso, deviceInfo.slice(0, 120), expires.toISOString(), nowIso)
    .run();

  return rawToken;
}

export async function touchSessionHeartbeat(db: D1Database, tokenHash: string): Promise<void> {
  const nowIso = new Date().toISOString();
  await db
    .prepare('UPDATE sessions SET last_active_at = ? WHERE token_hash = ?')
    .bind(nowIso, tokenHash)
    .run();
}

export async function revokeUserSessions(db: D1Database, userId: number): Promise<void> {
  await db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(userId).run();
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

export async function requireAuth(c: Context<AppEnv>, next: Next): Promise<Response | void> {
  const authHeader = c.req.header('authorization');
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return c.json({ error: 'Authentication required.' }, 401);
  }
  const token = authHeader.slice(7).trim();
  if (!token) {
    return c.json({ error: 'Authentication token missing.' }, 401);
  }

  const tokenHash = await hashToken(token);
  const session = await c.env.DB.prepare(
    'SELECT user_id, last_active_at, expires_at FROM sessions WHERE token_hash = ?'
  )
    .bind(tokenHash)
    .first<{ user_id: number; last_active_at: string; expires_at: string }>();

  if (!session) {
    return c.json({ error: 'Session expired or signed in on another device.' }, 401);
  }

  const now = Date.now();
  if (new Date(session.expires_at).getTime() < now) {
    await c.env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(tokenHash).run();
    return c.json({ error: 'Session expired. Please log in again.' }, 401);
  }

  if (session.last_active_at) {
    const idleMs = now - new Date(session.last_active_at).getTime();
    if (idleMs > INACTIVITY_TIMEOUT_MS) {
      await c.env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(tokenHash).run();
      return c.json(
        { error: 'Session timed out after 2 minutes of inactivity. Please sign in again.' },
        401
      );
    }
  }

  const userRow = await c.env.DB.prepare('SELECT * FROM users WHERE id = ?')
    .bind(session.user_id)
    .first<UserRow>();
  if (!userRow || userRow.status !== 'ACTIVE') {
    return c.json({ error: 'Account is disabled or pending approval.' }, 403);
  }

  await touchSessionHeartbeat(c.env.DB, tokenHash);
  c.set('user', parseUserRow(userRow));
  c.set('sessionTokenHash', tokenHash);
  await next();
}

export async function requireAdmin(c: Context<AppEnv>, next: Next): Promise<Response | void> {
  const user = c.get('user');
  if (!user || user.role !== 'ADMIN') {
    return c.json({ error: 'Administrator authority is required for this action.' }, 403);
  }
  await next();
}

export function requirePermission(module: ModuleKey, required: 'View' | 'Add') {
  return async (c: Context<AppEnv>, next: Next): Promise<Response | void> => {
    const user = c.get('user');
    if (!user) {
      return c.json({ error: 'Authentication required.' }, 401);
    }
    if (!hasModulePermission(user, module, required)) {
      return c.json(
        { error: `Access denied. Required permission: ${module} (${required}).` },
        403
      );
    }
    await next();
  };
}

export function prepareAuditLogStmt(
  db: D1Database,
  params: {
    entityType: string;
    entityId: string;
    action: string;
    oldValues?: unknown;
    newValues?: unknown;
    performedBy: string;
    performedAt?: string;
  }
): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO audit_logs (entity_type, entity_id, action, old_values, new_values, performed_by, performed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      params.entityType,
      params.entityId,
      params.action,
      params.oldValues !== undefined ? JSON.stringify(params.oldValues) : null,
      params.newValues !== undefined ? JSON.stringify(params.newValues) : null,
      params.performedBy,
      params.performedAt || new Date().toISOString()
    );
}

export async function writeAuditLog(
  db: D1Database,
  params: {
    entityType: string;
    entityId: string;
    action: string;
    oldValues?: unknown;
    newValues?: unknown;
    performedBy: string;
  }
): Promise<void> {
  await prepareAuditLogStmt(db, params).run();
}

export async function ensureDefaultSettings(db: D1Database): Promise<void> {
  const now = new Date().toISOString();
  await db.batch([
    db
      .prepare(
        `INSERT OR IGNORE INTO settings (key, value, updated_by, updated_at)
         VALUES ('financial_year_closing_date', '2027-06-30', 'SYSTEM', ?)`
      )
      .bind(now),
    db
      .prepare(
        `INSERT OR IGNORE INTO settings (key, value, updated_by, updated_at)
         VALUES ('company_info', ?, 'SYSTEM', ?)`
      )
      .bind(
        JSON.stringify({
          companyName: 'ALD CoreLedger Property & Land Transfer Services',
          registrationNumber: '',
          address: '',
          phone: '',
          email: '',
        }),
        now
      ),
    db
      .prepare(
        `INSERT OR IGNORE INTO settings (key, value, updated_by, updated_at)
         VALUES ('system_settings', ?, 'SYSTEM', ?)`
      )
      .bind(
        JSON.stringify({
          currencyLabel: 'PKR',
          inactivityTimeoutMinutes: 2,
          singleSessionPerUser: true,
          dailyAutoBackup: true,
        }),
        now
      ),
  ]);
}
