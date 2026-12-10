import { Hono } from 'hono';
import {
  defaultNoAccessPermissions,
  fullAdminPermissions,
} from '../../src/shared/financialEngine.ts';
import type { ModuleKey, PermissionsMap } from '../../src/shared/types.ts';
import {
  checkRateLimit,
  clearRateLimit,
  createSession,
  getActiveSessionForUser,
  INACTIVITY_TIMEOUT_MS,
  parseUserRow,
  prepareAuditLogStmt,
  recordFailedAttempt,
  requireAdmin,
  requireAuth,
  requirePermission,
  revokeUserSessions,
  writeAuditLog,
} from '../auth.ts';
import { hashSecret, hashToken, verifySecret } from '../crypto.ts';
import type { AppEnv, UserRow } from '../types.ts';

function getClientIp(headers: Headers): string {
  const cfIp = headers.get('cf-connecting-ip');
  if (cfIp) return cfIp.trim();
  const forwarded = headers.get('x-forwarded-for');
  if (forwarded) return forwarded.split(',')[0].trim();
  return 'unknown';
}

async function getSystemSettings(db: D1Database) {
  const fallback = {
    currencyLabel: 'PKR',
    inactivityTimeoutMinutes: 2,
    singleSessionPerUser: true,
    dailyAutoBackup: true,
  };
  const row = await db
    .prepare('SELECT value FROM settings WHERE key = ?')
    .bind('system_settings')
    .first<{ value: string }>();
  if (!row) return fallback;
  try {
    return { ...fallback, ...JSON.parse(row.value) };
  } catch {
    return fallback;
  }
}

export function registerAuthAndUserRoutes(app: Hono<AppEnv>): void {
  app.get('/api/auth/bootstrap-status', async (c) => {
    const adminRow = await c.env.DB.prepare(
      `SELECT COUNT(*) as cnt FROM users WHERE role = 'ADMIN'`
    ).first<{ cnt: number }>();
    return c.json({ adminConfigured: (adminRow?.cnt ?? 0) > 0 });
  });

  app.post('/api/auth/setup-admin', async (c) => {
    const body = await c.req.json<Record<string, any>>().catch((): Record<string, any> => ({}));
    const { fullName, username, password, recoveryPin } = body || {};
    if (!fullName || !username || !password || !recoveryPin) {
      return c.json({ error: 'All fields are required for Admin setup.' }, 400);
    }

    const cleanUser = String(username).trim();
    const cleanName = String(fullName).trim();
    const cleanPass = String(password);
    const cleanPin = String(recoveryPin).trim();

    if (cleanUser.length < 3) {
      return c.json({ error: 'Username must be at least 3 characters.' }, 400);
    }
    if (cleanPass.length < 6) {
      return c.json({ error: 'Password must be at least 6 characters.' }, 400);
    }
    if (!/^\d{4}$/.test(cleanPin)) {
      return c.json({ error: 'Recovery PIN must be exactly 4 digits.' }, 400);
    }

    try {
      const now = new Date().toISOString();
      const permissions = fullAdminPermissions();
      const [passwordHash, recoveryPinHash] = await Promise.all([
        hashSecret(cleanPass),
        hashSecret(cleanPin),
      ]);

      // Atomic conditional insert: prevents race condition creating multiple Admins
      const insertRes = await c.env.DB.prepare(
        `INSERT INTO users (full_name, username, password_hash, recovery_pin_hash, role, status, permissions_json, created_at, updated_at)
         SELECT ?, ?, ?, ?, 'ADMIN', 'ACTIVE', ?, ?, ?
         WHERE NOT EXISTS (SELECT 1 FROM users WHERE role = 'ADMIN')`
      )
        .bind(
          cleanName,
          cleanUser,
          passwordHash,
          recoveryPinHash,
          JSON.stringify(permissions),
          now,
          now
        )
        .run();

      if ((insertRes.meta?.changes ?? 0) === 0) {
        return c.json(
          { error: 'Initial Admin setup has already been completed and is permanently locked.' },
          403
        );
      }

      const userRow = await c.env.DB.prepare('SELECT * FROM users WHERE username = ?')
        .bind(cleanUser)
        .first<UserRow>();
      if (!userRow) {
        return c.json({ error: 'Failed to retrieve created Administrator account.' }, 500);
      }

      await writeAuditLog(c.env.DB, {
        entityType: 'USER',
        entityId: cleanUser,
        action: 'INITIAL_ADMIN_SETUP',
        newValues: { fullName: cleanName, username: cleanUser, role: 'ADMIN' },
        performedBy: cleanUser,
      });

      const user = parseUserRow(userRow);
      const deviceInfo = String(c.req.header('user-agent') || 'Web Browser').slice(0, 120);
      const token = await createSession(c.env.DB, user.id, deviceInfo);
      return c.json({ token, user }, 201);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to create Admin.';
      return c.json({ error: msg }, 400);
    }
  });

  app.post('/api/auth/register', async (c) => {
    const body = await c.req.json<Record<string, any>>().catch((): Record<string, any> => ({}));
    const { fullName, username, password, confirmPassword } = body || {};
    if (!fullName || !username || !password || !confirmPassword) {
      return c.json(
        { error: 'Full Name, Username, Password, and Confirm Password are required.' },
        400
      );
    }

    const cleanName = String(fullName).trim();
    const cleanUser = String(username).trim();
    const cleanPass = String(password);
    const cleanConfirm = String(confirmPassword);

    if (cleanUser.length < 3) {
      return c.json({ error: 'Username must be at least 3 characters.' }, 400);
    }
    if (cleanPass.length < 6) {
      return c.json({ error: 'Password must be at least 6 characters.' }, 400);
    }
    if (cleanPass !== cleanConfirm) {
      return c.json({ error: 'Password and Confirm Password do not match.' }, 400);
    }

    const adminRow = await c.env.DB.prepare(
      `SELECT COUNT(*) as cnt FROM users WHERE role = 'ADMIN'`
    ).first<{ cnt: number }>();
    if ((adminRow?.cnt ?? 0) === 0) {
      return c.json({ error: 'Initial Admin must be configured before user registration.' }, 400);
    }

    const dup = await c.env.DB.prepare('SELECT id FROM users WHERE username = ?')
      .bind(cleanUser)
      .first<{ id: number }>();
    if (dup) {
      return c.json({ error: 'This username is already taken. Choose a unique username.' }, 409);
    }

    const now = new Date().toISOString();
    const defaultPerms = defaultNoAccessPermissions();
    const passwordHash = await hashSecret(cleanPass);

    await c.env.DB.batch([
      c.env.DB.prepare(
        `INSERT INTO users (full_name, username, password_hash, recovery_pin_hash, role, status, permissions_json, created_at, updated_at)
         VALUES (?, ?, ?, NULL, 'STAFF', 'PENDING_APPROVAL', ?, ?, ?)`
      ).bind(cleanName, cleanUser, passwordHash, JSON.stringify(defaultPerms), now, now),
      prepareAuditLogStmt(c.env.DB, {
        entityType: 'USER',
        entityId: cleanUser,
        action: 'USER_REGISTERED',
        newValues: { fullName: cleanName, username: cleanUser, status: 'PENDING_APPROVAL' },
        performedBy: cleanUser,
      }),
    ]);

    return c.json(
      {
        message:
          'Registration submitted. Your account is Pending Approval until an Administrator approves it.',
      },
      201
    );
  });

  app.post('/api/auth/login', async (c) => {
    const body = await c.req.json<Record<string, any>>().catch((): Record<string, any> => ({}));
    const { username, password, forceTakeover } = body || {};
    if (!username || !password) {
      return c.json({ error: 'Username and password are required.' }, 400);
    }

    const cleanUser = String(username).trim();
    const limitKey = `login:${getClientIp(c.req.raw.headers)}:${cleanUser.toLowerCase()}`;
    const limit = await checkRateLimit(c.env.DB, limitKey);
    if (!limit.allowed) {
      return c.json(
        {
          error: `Too many failed login attempts. Try again in ${limit.retryAfterSeconds} seconds.`,
        },
        429
      );
    }

    const row = await c.env.DB.prepare('SELECT * FROM users WHERE username = ?')
      .bind(cleanUser)
      .first<UserRow>();

    if (!row || !(await verifySecret(String(password), row.password_hash))) {
      await recordFailedAttempt(c.env.DB, limitKey);
      return c.json({ error: 'Invalid username or password.' }, 401);
    }

    if (row.status === 'PENDING_APPROVAL') {
      return c.json({ error: 'Your account is Pending Approval by the Administrator.' }, 403);
    }
    if (row.status === 'DISABLED') {
      return c.json(
        { error: 'Your account has been disabled. Contact the Administrator.' },
        403
      );
    }

    await clearRateLimit(c.env.DB, limitKey);
    const sysSettings = await getSystemSettings(c.env.DB);
    const activeSession = sysSettings.singleSessionPerUser
      ? await getActiveSessionForUser(c.env.DB, row.id)
      : null;

    if (activeSession && !forceTakeover) {
      return c.json(
        {
          error:
            'This account is already signed in on another device. Only one active device per user is allowed at a time.',
          code: 'ACTIVE_SESSION_EXISTS',
          activeDevice: activeSession.device_info || 'Another active browser session',
          lastActiveAt: activeSession.last_active_at,
        },
        409
      );
    }

    const user = parseUserRow(row);
    const deviceInfo = String(c.req.header('user-agent') || 'Web Browser').slice(0, 120);

    if (activeSession && forceTakeover) {
      await writeAuditLog(c.env.DB, {
        entityType: 'AUTH',
        entityId: user.username,
        action: 'SESSION_TAKEN_OVER',
        oldValues: {
          previousDevice: activeSession.device_info,
          lastActiveAt: activeSession.last_active_at,
        },
        newValues: { device: deviceInfo },
        performedBy: user.username,
      });
    }

    const token = await createSession(c.env.DB, user.id, deviceInfo);
    await writeAuditLog(c.env.DB, {
      entityType: 'AUTH',
      entityId: user.username,
      action: 'USER_LOGIN',
      newValues: { device: deviceInfo },
      performedBy: user.username,
    });

    return c.json({ token, user });
  });

  app.post('/api/auth/recover-admin', async (c) => {
    const body = await c.req.json<Record<string, any>>().catch((): Record<string, any> => ({}));
    const { username, recoveryPin, newPassword } = body || {};
    if (!username || !recoveryPin || !newPassword) {
      return c.json(
        { error: 'Username, 4-digit Recovery PIN, and New Password are required.' },
        400
      );
    }

    const cleanUser = String(username).trim();
    const cleanPin = String(recoveryPin).trim();
    const cleanPass = String(newPassword);

    const limitKey = `recover:${getClientIp(c.req.raw.headers)}:${cleanUser.toLowerCase()}`;
    const limit = await checkRateLimit(c.env.DB, limitKey);
    if (!limit.allowed) {
      return c.json(
        {
          error: `Too many recovery attempts. Try again in ${limit.retryAfterSeconds} seconds.`,
        },
        429
      );
    }

    if (!/^\d{4}$/.test(cleanPin)) {
      await recordFailedAttempt(c.env.DB, limitKey);
      return c.json({ error: 'Recovery PIN must be 4 digits.' }, 400);
    }
    if (cleanPass.length < 6) {
      return c.json({ error: 'New password must be at least 6 characters.' }, 400);
    }

    const row = await c.env.DB.prepare(
      `SELECT id, username, recovery_pin_hash FROM users WHERE username = ? AND role = 'ADMIN'`
    )
      .bind(cleanUser)
      .first<{ id: number; username: string; recovery_pin_hash: string | null }>();

    if (!row || !row.recovery_pin_hash || !(await verifySecret(cleanPin, row.recovery_pin_hash))) {
      await recordFailedAttempt(c.env.DB, limitKey);
      return c.json({ error: 'Invalid Admin username or Recovery PIN.' }, 401);
    }

    await clearRateLimit(c.env.DB, limitKey);
    const now = new Date().toISOString();
    const newHash = await hashSecret(cleanPass);

    await c.env.DB.batch([
      c.env.DB.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?').bind(
        newHash,
        now,
        row.id
      ),
      c.env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(row.id),
      prepareAuditLogStmt(c.env.DB, {
        entityType: 'USER',
        entityId: row.username,
        action: 'ADMIN_PASSWORD_RECOVERED',
        performedBy: row.username,
      }),
    ]);

    return c.json({ message: 'Admin password reset successfully. You may now log in.' });
  });

  app.get('/api/auth/me', requireAuth, (c) => {
    return c.json({ user: c.get('user') });
  });

  app.post('/api/auth/heartbeat', requireAuth, (c) => {
    return c.json({ ok: true, timeoutMs: INACTIVITY_TIMEOUT_MS, user: c.get('user') });
  });

  app.post('/api/auth/logout', requireAuth, async (c) => {
    const body = await c.req.json<Record<string, any>>().catch((): Record<string, any> => ({}));
    const reason =
      body?.reason === 'INACTIVITY_TIMEOUT' ? 'INACTIVITY_TIMEOUT_LOGOUT' : 'USER_LOGOUT';
    const tokenHash = c.get('sessionTokenHash');
    const user = c.get('user');

    const stmts: D1PreparedStatement[] = [];
    if (tokenHash) {
      stmts.push(c.env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(tokenHash));
    }
    if (user) {
      stmts.push(
        prepareAuditLogStmt(c.env.DB, {
          entityType: 'AUTH',
          entityId: user.username,
          action: reason,
          performedBy: user.username,
        })
      );
    }
    if (stmts.length > 0) {
      await c.env.DB.batch(stmts);
    }
    return c.json({ ok: true });
  });

  app.post('/api/auth/logout-beacon', async (c) => {
    try {
      const rawText = await c.req.text();
      const rawBody = rawText ? JSON.parse(rawText) : {};
      const token = String(rawBody?.token || '').trim();
      if (token) {
        const tokenHash = await hashToken(token);
        const sess = await c.env.DB.prepare(
          `SELECT s.token_hash, u.username FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?`
        )
          .bind(tokenHash)
          .first<{ token_hash: string; username: string }>();
        if (sess) {
          await c.env.DB.batch([
            c.env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(tokenHash),
            prepareAuditLogStmt(c.env.DB, {
              entityType: 'AUTH',
              entityId: sess.username,
              action: 'SESSION_RELEASED_ON_CLOSE',
              performedBy: sess.username,
            }),
          ]);
        }
      }
    } catch {
      // ignore beacon parse errors
    }
    return c.body(null, 204);
  });

  // ---------------- USER MANAGEMENT ROUTES ----------------

  app.get('/api/users', requireAuth, requirePermission('userManagement', 'View'), async (c) => {
    const { results } = await c.env.DB.prepare(
      'SELECT * FROM users ORDER BY created_at DESC'
    ).all<UserRow>();
    return c.json({ users: (results || []).map(parseUserRow) });
  });

  app.patch('/api/users/:id/permissions', requireAuth, requireAdmin, async (c) => {
    const userId = Number(c.req.param('id'));
    const body = await c.req.json<Record<string, any>>().catch((): Record<string, any> => ({}));
    const { permissions, status, expectedUpdatedAt } = body || {};

    const target = await c.env.DB.prepare('SELECT * FROM users WHERE id = ?')
      .bind(userId)
      .first<UserRow>();
    if (!target) {
      return c.json({ error: 'User not found.' }, 404);
    }
    if (target.role === 'ADMIN') {
      return c.json({ error: 'Administrator permissions cannot be restricted.' }, 400);
    }
    if (expectedUpdatedAt && target.updated_at !== expectedUpdatedAt) {
      return c.json(
        { error: 'User permissions were modified elsewhere. Refresh the user list before saving.' },
        409
      );
    }

    const validLevels = new Set(['View', 'Add', 'No Access']);
    const validStatuses = new Set(['PENDING_APPROVAL', 'ACTIVE', 'DISABLED']);
    const basePerms = defaultNoAccessPermissions();
    const nextPerms: PermissionsMap = { ...basePerms };

    if (permissions && typeof permissions === 'object') {
      for (const key of Object.keys(basePerms) as ModuleKey[]) {
        const val = permissions[key];
        if (validLevels.has(val)) {
          nextPerms[key] = val;
        }
      }
    } else {
      Object.assign(nextPerms, JSON.parse(target.permissions_json));
    }

    const nextStatus = validStatuses.has(status) ? status : target.status;
    const now = new Date().toISOString();
    const actor = c.get('user')!.username;

    const stmts: D1PreparedStatement[] = [
      c.env.DB.prepare(
        'UPDATE users SET permissions_json = ?, status = ?, updated_at = ? WHERE id = ?'
      ).bind(JSON.stringify(nextPerms), nextStatus, now, userId),
    ];

    if (nextStatus !== 'ACTIVE') {
      stmts.push(c.env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(userId));
    }

    stmts.push(
      prepareAuditLogStmt(c.env.DB, {
        entityType: 'USER',
        entityId: target.username,
        action: 'USER_PERMISSIONS_UPDATED',
        oldValues: { status: target.status, permissions: JSON.parse(target.permissions_json) },
        newValues: { status: nextStatus, permissions: nextPerms },
        performedBy: actor,
      })
    );

    await c.env.DB.batch(stmts);
    const updated = await c.env.DB.prepare('SELECT * FROM users WHERE id = ?')
      .bind(userId)
      .first<UserRow>();
    return c.json({ user: parseUserRow(updated!) });
  });

  app.post('/api/users/:id/reset-password', requireAuth, requireAdmin, async (c) => {
    const userId = Number(c.req.param('id'));
    const body = await c.req.json<Record<string, any>>().catch((): Record<string, any> => ({}));
    const { newPassword } = body || {};
    if (!newPassword || String(newPassword).length < 6) {
      return c.json({ error: 'New password must be at least 6 characters.' }, 400);
    }

    const target = await c.env.DB.prepare('SELECT id, username FROM users WHERE id = ?')
      .bind(userId)
      .first<{ id: number; username: string }>();
    if (!target) {
      return c.json({ error: 'User not found.' }, 404);
    }

    const now = new Date().toISOString();
    const newHash = await hashSecret(String(newPassword));
    await c.env.DB.batch([
      c.env.DB.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?').bind(
        newHash,
        now,
        userId
      ),
      c.env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(userId),
      prepareAuditLogStmt(c.env.DB, {
        entityType: 'USER',
        entityId: target.username,
        action: 'PASSWORD_RESET_BY_ADMIN',
        performedBy: c.get('user')!.username,
      }),
    ]);

    return c.json({ message: `Password reset for ${target.username}.` });
  });
}
