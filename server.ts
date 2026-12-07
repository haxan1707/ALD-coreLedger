import express from 'express';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { db, initDatabase } from './server/db.ts';
import {
  type AuthenticatedRequest,
  checkRateLimit,
  clearRateLimit,
  createSession,
  getActiveSessionForUser,
  hasModulePermission,
  hashSecret,
  hashToken,
  INACTIVITY_TIMEOUT_MS,
  parseUserRow,
  recordFailedAttempt,
  requireAdmin,
  requireAuth,
  requirePermission,
  revokeUserSessions,
  verifySecret,
  writeAuditLog,
} from './server/auth.ts';
import {
  createDatabaseBackup,
  ensureDailyBackup,
  listBackups,
  resolveBackupDownloadPath,
  restoreFromBackupFile,
  restoreUploadedBackupBase64,
} from './server/backupService.ts';
import {
  computeGlobalAccountBalances,
  generateNextCaseId,
  getAllActiveTransactions,
  getAllTransactions,
  getCasePropertyHistory,
  mapCaseRow,
  mapClientRow,
  mapTxRow,
  recomputeAndValidateCaseLedger,
  syncDailyBalancesSnapshot,
} from './server/ledgerService.ts';
import {
  calculateCaseValuation,
  calculatePropertyChangeImpact,
  computeDailyBalanceSummary,
  computeDailyGainHistory,
  defaultNoAccessPermissions,
  formatCNICDisplay,
  formatMobileDisplay,
  fullAdminPermissions,
  getCaseChargePayableInfo,
  hasFinancialAccess,
  isValidCNIC,
  isValidPakistaniMobile,
  normalizeDigits,
  roundMoney,
  validateCaseChargePayment,
  validateOfficeAccountBalance,
  validateOfficeCashBankRunningBalances,
} from './src/shared/financialEngine.ts';
import type {
  CompanyInfo,
  ExpenseType,
  IncomeEntryType,
  ModuleKey,
  PermissionsMap,
  SystemSettings,
} from './src/shared/types.ts';

initDatabase();
syncDailyBalancesSnapshot();
void ensureDailyBackup();

function getSettingJson<T>(key: string, fallback: T): T {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as
    | { value: string }
    | undefined;
  if (!row) return fallback;
  try {
    return { ...fallback, ...JSON.parse(row.value) };
  } catch {
    return fallback;
  }
}

function getCompanyInfo(): CompanyInfo {
  return getSettingJson<CompanyInfo>('company_info', {
    companyName: 'ALD CoreLedger Property & Land Transfer Services',
    registrationNumber: '',
    address: '',
    phone: '',
    email: '',
  });
}

function getSystemSettings(): SystemSettings {
  return getSettingJson<SystemSettings>('system_settings', {
    currencyLabel: 'PKR',
    inactivityTimeoutMinutes: 2,
    singleSessionPerUser: true,
    dailyAutoBackup: true,
  });
}

const app = express();
app.use(express.json({ limit: '25mb' }));

function todayISO(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getClientIp(req: express.Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.length > 0) {
    return forwarded.split(',')[0].trim();
  }
  return req.ip || 'unknown';
}

// ---------------- AUTH & SETUP ROUTES ----------------

app.get('/api/auth/bootstrap-status', (_req, res) => {
  const adminCount = db
    .prepare(`SELECT COUNT(*) as cnt FROM users WHERE role = 'ADMIN'`)
    .get() as { cnt: number };
  res.json({ adminConfigured: adminCount.cnt > 0 });
});

app.post('/api/auth/setup-admin', (req, res) => {
  const { fullName, username, password, recoveryPin } = req.body || {};
  if (!fullName || !username || !password || !recoveryPin) {
    res.status(400).json({ error: 'All fields are required for Admin setup.' });
    return;
  }
  const cleanUser = String(username).trim();
  const cleanName = String(fullName).trim();
  const cleanPass = String(password);
  const cleanPin = String(recoveryPin).trim();

  if (cleanUser.length < 3) {
    res.status(400).json({ error: 'Username must be at least 3 characters.' });
    return;
  }
  if (cleanPass.length < 6) {
    res.status(400).json({ error: 'Password must be at least 6 characters.' });
    return;
  }
  if (!/^\d{4}$/.test(cleanPin)) {
    res.status(400).json({ error: 'Recovery PIN must be exactly 4 digits.' });
    return;
  }

  try {
    const result = db.transaction(() => {
      const existing = db
        .prepare(`SELECT COUNT(*) as cnt FROM users WHERE role = 'ADMIN'`)
        .get() as { cnt: number };
      if (existing.cnt > 0) {
        return { locked: true as const };
      }

      const now = new Date().toISOString();
      const permissions = fullAdminPermissions();
      const info = db
        .prepare(
          `INSERT INTO users (full_name, username, password_hash, recovery_pin_hash, role, status, permissions_json, created_at, updated_at)
           VALUES (?, ?, ?, ?, 'ADMIN', 'ACTIVE', ?, ?, ?)`
        )
        .run(
          cleanName,
          cleanUser,
          hashSecret(cleanPass),
          hashSecret(cleanPin),
          JSON.stringify(permissions),
          now,
          now
        );

      const userRow = db.prepare('SELECT * FROM users WHERE id = ?').get(info.lastInsertRowid);
      writeAuditLog({
        entityType: 'USER',
        entityId: cleanUser,
        action: 'INITIAL_ADMIN_SETUP',
        newValues: { fullName: cleanName, username: cleanUser, role: 'ADMIN' },
        performedBy: cleanUser,
      });
      return { locked: false as const, userRow };
    })();

    if (result.locked) {
      res.status(403).json({
        error: 'Initial Admin setup has already been completed and is permanently locked.',
      });
      return;
    }

    const user = parseUserRow(result.userRow as never);
    const token = createSession(user.id, String(req.headers['user-agent'] || 'Web Browser'));
    res.status(201).json({ token, user });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Failed to create Admin.';
    res.status(400).json({ error: msg });
  }
});

app.post('/api/auth/register', (req, res) => {
  const { fullName, username, password, confirmPassword } = req.body || {};
  if (!fullName || !username || !password || !confirmPassword) {
    res.status(400).json({ error: 'Full Name, Username, Password, and Confirm Password are required.' });
    return;
  }
  const cleanName = String(fullName).trim();
  const cleanUser = String(username).trim();
  const cleanPass = String(password);
  const cleanConfirm = String(confirmPassword);

  if (cleanUser.length < 3) {
    res.status(400).json({ error: 'Username must be at least 3 characters.' });
    return;
  }
  if (cleanPass.length < 6) {
    res.status(400).json({ error: 'Password must be at least 6 characters.' });
    return;
  }
  if (cleanPass !== cleanConfirm) {
    res.status(400).json({ error: 'Password and Confirm Password do not match.' });
    return;
  }

  const adminExists = db
    .prepare(`SELECT COUNT(*) as cnt FROM users WHERE role = 'ADMIN'`)
    .get() as { cnt: number };
  if (adminExists.cnt === 0) {
    res.status(400).json({ error: 'Initial Admin must be configured before user registration.' });
    return;
  }

  const dup = db
    .prepare('SELECT id FROM users WHERE username = ?')
    .get(cleanUser) as { id: number } | undefined;
  if (dup) {
    res.status(409).json({ error: 'This username is already taken. Choose a unique username.' });
    return;
  }

  const now = new Date().toISOString();
  const defaultPerms = defaultNoAccessPermissions();
  db.prepare(
    `INSERT INTO users (full_name, username, password_hash, recovery_pin_hash, role, status, permissions_json, created_at, updated_at)
     VALUES (?, ?, ?, NULL, 'STAFF', 'PENDING_APPROVAL', ?, ?, ?)`
  ).run(cleanName, cleanUser, hashSecret(cleanPass), JSON.stringify(defaultPerms), now, now);

  writeAuditLog({
    entityType: 'USER',
    entityId: cleanUser,
    action: 'USER_REGISTERED',
    newValues: { fullName: cleanName, username: cleanUser, status: 'PENDING_APPROVAL' },
    performedBy: cleanUser,
  });

  res.status(201).json({
    message: 'Registration submitted. Your account is Pending Approval until an Administrator approves it.',
  });
});

app.post('/api/auth/login', (req, res) => {
  const { username, password, forceTakeover } = req.body || {};
  if (!username || !password) {
    res.status(400).json({ error: 'Username and password are required.' });
    return;
  }

  const cleanUser = String(username).trim();
  const limitKey = `login:${getClientIp(req)}:${cleanUser.toLowerCase()}`;
  const limit = checkRateLimit(limitKey);
  if (!limit.allowed) {
    res.status(429).json({
      error: `Too many failed login attempts. Try again in ${limit.retryAfterSeconds} seconds.`,
    });
    return;
  }

  const row = db.prepare('SELECT * FROM users WHERE username = ?').get(cleanUser) as
    | {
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
    | undefined;

  if (!row || !verifySecret(String(password), row.password_hash)) {
    recordFailedAttempt(limitKey);
    res.status(401).json({ error: 'Invalid username or password.' });
    return;
  }

  if (row.status === 'PENDING_APPROVAL') {
    res.status(403).json({ error: 'Your account is Pending Approval by the Administrator.' });
    return;
  }

  if (row.status === 'DISABLED') {
    res.status(403).json({ error: 'Your account has been disabled. Contact the Administrator.' });
    return;
  }

  clearRateLimit(limitKey);
  const sysSettings = getSystemSettings();
  const activeSession = sysSettings.singleSessionPerUser
    ? getActiveSessionForUser(row.id)
    : null;

  if (activeSession && !forceTakeover) {
    res.status(409).json({
      error:
        'This account is already signed in on another device. Only one active device per user is allowed at a time.',
      code: 'ACTIVE_SESSION_EXISTS',
      activeDevice: activeSession.device_info || 'Another active browser session',
      lastActiveAt: activeSession.last_active_at,
    });
    return;
  }

  const user = parseUserRow(row);
  if (activeSession && forceTakeover) {
    writeAuditLog({
      entityType: 'AUTH',
      entityId: user.username,
      action: 'SESSION_TAKEN_OVER',
      oldValues: {
        previousDevice: activeSession.device_info,
        lastActiveAt: activeSession.last_active_at,
      },
      newValues: { device: String(req.headers['user-agent'] || 'Web Browser').slice(0, 120) },
      performedBy: user.username,
    });
  }

  const deviceInfo = String(req.headers['user-agent'] || 'Web Browser').slice(0, 120);
  const token = createSession(user.id, deviceInfo);
  writeAuditLog({
    entityType: 'AUTH',
    entityId: user.username,
    action: 'USER_LOGIN',
    newValues: { device: deviceInfo },
    performedBy: user.username,
  });

  res.json({ token, user });
});

app.post('/api/auth/recover-admin', (req, res) => {
  const { username, recoveryPin, newPassword } = req.body || {};
  if (!username || !recoveryPin || !newPassword) {
    res.status(400).json({ error: 'Username, 4-digit Recovery PIN, and New Password are required.' });
    return;
  }
  const cleanUser = String(username).trim();
  const cleanPin = String(recoveryPin).trim();
  const cleanPass = String(newPassword);

  const limitKey = `recover:${getClientIp(req)}:${cleanUser.toLowerCase()}`;
  const limit = checkRateLimit(limitKey);
  if (!limit.allowed) {
    res.status(429).json({
      error: `Too many recovery attempts. Try again in ${limit.retryAfterSeconds} seconds.`,
    });
    return;
  }

  if (!/^\d{4}$/.test(cleanPin)) {
    recordFailedAttempt(limitKey);
    res.status(400).json({ error: 'Recovery PIN must be 4 digits.' });
    return;
  }
  if (cleanPass.length < 6) {
    res.status(400).json({ error: 'New password must be at least 6 characters.' });
    return;
  }

  const row = db
    .prepare(`SELECT * FROM users WHERE username = ? AND role = 'ADMIN'`)
    .get(cleanUser) as { id: number; username: string; recovery_pin_hash: string | null } | undefined;

  if (!row || !row.recovery_pin_hash || !verifySecret(cleanPin, row.recovery_pin_hash)) {
    recordFailedAttempt(limitKey);
    res.status(401).json({ error: 'Invalid Admin username or Recovery PIN.' });
    return;
  }

  clearRateLimit(limitKey);
  const now = new Date().toISOString();
  db.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?').run(
    hashSecret(cleanPass),
    now,
    row.id
  );
  revokeUserSessions(row.id);
  writeAuditLog({
    entityType: 'USER',
    entityId: row.username,
    action: 'ADMIN_PASSWORD_RECOVERED',
    performedBy: row.username,
  });

  res.json({ message: 'Admin password reset successfully. You may now log in.' });
});

app.get('/api/auth/me', requireAuth, (req: AuthenticatedRequest, res) => {
  res.json({ user: req.user });
});

app.post('/api/auth/heartbeat', requireAuth, (req: AuthenticatedRequest, res) => {
  res.json({ ok: true, timeoutMs: INACTIVITY_TIMEOUT_MS, user: req.user });
});

app.post('/api/auth/logout', requireAuth, (req: AuthenticatedRequest, res) => {
  const reason = req.body?.reason === 'INACTIVITY_TIMEOUT' ? 'INACTIVITY_TIMEOUT_LOGOUT' : 'USER_LOGOUT';
  if (req.sessionTokenHash) {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(req.sessionTokenHash);
  }
  if (req.user) {
    writeAuditLog({
      entityType: 'AUTH',
      entityId: req.user.username,
      action: reason,
      performedBy: req.user.username,
    });
  }
  res.json({ ok: true });
});

app.post('/api/auth/logout-beacon', express.text({ type: '*/*' }), (req, res) => {
  try {
    const rawBody = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {};
    const token = String(rawBody.token || '').trim();
    if (token) {
      const tokenHash = hashToken(token);
      const sess = db
        .prepare(
          `SELECT s.token_hash, u.username FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?`
        )
        .get(tokenHash) as { token_hash: string; username: string } | undefined;
      if (sess) {
        db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
        writeAuditLog({
          entityType: 'AUTH',
          entityId: sess.username,
          action: 'SESSION_RELEASED_ON_CLOSE',
          performedBy: sess.username,
        });
      }
    }
  } catch {
    // ignore beacon parse errors
  }
  res.status(204).end();
});

// ---------------- USER MANAGEMENT ROUTES (ADMIN / USER MANAGEMENT) ----------------

app.get('/api/users', requireAuth, requirePermission('userManagement', 'View'), (_req, res) => {
  const rows = db.prepare('SELECT * FROM users ORDER BY created_at DESC').all() as never[];
  res.json({ users: rows.map(parseUserRow) });
});

app.patch('/api/users/:id/permissions', requireAuth, requireAdmin, (req: AuthenticatedRequest, res) => {
  const userId = Number(req.params.id);
  const { permissions, status, expectedUpdatedAt } = req.body || {};

  const target = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as
    | {
        id: number;
        username: string;
        role: string;
        status: string;
        permissions_json: string;
        updated_at: string;
      }
    | undefined;
  if (!target) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }
  if (target.role === 'ADMIN') {
    res.status(400).json({ error: 'Administrator permissions cannot be restricted.' });
    return;
  }
  if (expectedUpdatedAt && target.updated_at !== expectedUpdatedAt) {
    res.status(409).json({
      error: 'User permissions were modified elsewhere. Refresh the user list before saving.',
    });
    return;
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

  db.prepare(
    'UPDATE users SET permissions_json = ?, status = ?, updated_at = ? WHERE id = ?'
  ).run(JSON.stringify(nextPerms), nextStatus, now, userId);

  if (nextStatus !== 'ACTIVE') {
    revokeUserSessions(userId);
  }

  writeAuditLog({
    entityType: 'USER',
    entityId: target.username,
    action: 'USER_PERMISSIONS_UPDATED',
    oldValues: { status: target.status, permissions: JSON.parse(target.permissions_json) },
    newValues: { status: nextStatus, permissions: nextPerms },
    performedBy: req.user!.username,
  });

  const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
  res.json({ user: parseUserRow(updated as never) });
});

app.post('/api/users/:id/reset-password', requireAuth, requireAdmin, (req: AuthenticatedRequest, res) => {
  const userId = Number(req.params.id);
  const { newPassword } = req.body || {};
  if (!newPassword || String(newPassword).length < 6) {
    res.status(400).json({ error: 'New password must be at least 6 characters.' });
    return;
  }

  const target = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as
    | { id: number; username: string }
    | undefined;
  if (!target) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }

  const now = new Date().toISOString();
  db.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?').run(
    hashSecret(String(newPassword)),
    now,
    userId
  );
  revokeUserSessions(userId);

  writeAuditLog({
    entityType: 'USER',
    entityId: target.username,
    action: 'PASSWORD_RESET_BY_ADMIN',
    performedBy: req.user!.username,
  });

  res.json({ message: `Password reset for ${target.username}.` });
});

// ---------------- CLIENT MANAGEMENT ROUTES ----------------

app.get('/api/clients', requireAuth, (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const canViewClients =
    hasModulePermission(user, 'clientProfiles', 'View') ||
    hasModulePermission(user, 'accounts', 'Add') ||
    hasModulePermission(user, 'addCase', 'Add');

  if (!canViewClients) {
    res.status(403).json({ error: 'Access denied to Client Profiles.' });
    return;
  }

  const query = String(req.query.q || '').trim();
  let rows;
  if (query) {
    const like = `%${query}%`;
    rows = db
      .prepare(
        `SELECT DISTINCT cl.*
         FROM clients cl
         LEFT JOIN cases cs ON cs.client_id = cl.client_id
         WHERE cl.client_id LIKE ?
            OR cl.client_name LIKE ?
            OR cs.case_id LIKE ?
            OR cs.application_id LIKE ?
         ORDER BY cl.created_at DESC`
      )
      .all(like, like, like, like);
  } else {
    rows = db.prepare('SELECT * FROM clients ORDER BY created_at DESC').all();
  }

  const clients = (rows as Parameters<typeof mapClientRow>[0][]).map((r) => {
    const countRow = db
      .prepare('SELECT COUNT(*) as cnt FROM cases WHERE client_id = ?')
      .get(r.client_id) as { cnt: number };
    return {
      ...mapClientRow(r),
      caseCount: countRow.cnt,
    };
  });

  res.json({ clients });
});

app.post(
  '/api/clients',
  requireAuth,
  requirePermission('addClient', 'Add'),
  (req: AuthenticatedRequest, res) => {
    const { clientId, clientName, contactNumber, address, remarks } = req.body || {};
    const cleanId = formatCNICDisplay(String(clientId || '').trim());
    const cleanName = String(clientName || '').trim();
    const cleanContact = formatMobileDisplay(String(contactNumber || '').trim());
    const cleanAddress = String(address || '').trim();
    const cleanRemarks = String(remarks || '').trim();

    if (!isValidCNIC(cleanId)) {
      res.status(400).json({ error: 'Client ID must be a valid 13-digit Pakistani CNIC (XXXXX-XXXXXXX-X).' });
      return;
    }
    if (!isValidPakistaniMobile(cleanContact)) {
      res.status(400).json({ error: 'Contact Number must be a valid Pakistani mobile number (03XX-XXXXXXX).' });
      return;
    }
    if (!cleanName || !cleanAddress) {
      res.status(400).json({ error: 'Client Name, Contact Number, and Address are required.' });
      return;
    }

    const existing = db.prepare('SELECT client_id FROM clients WHERE client_id = ?').get(cleanId);
    if (existing) {
      res.status(409).json({ error: `A Client Profile with CNIC ${cleanId} already exists.` });
      return;
    }

    const now = new Date().toISOString();
    const actor = req.user!.username;
    db.prepare(
      `INSERT INTO clients (client_id, client_name, contact_number, address, remarks, created_by, created_at, updated_by, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(cleanId, cleanName, cleanContact, cleanAddress, cleanRemarks, actor, now, actor, now);

    writeAuditLog({
      entityType: 'CLIENT',
      entityId: cleanId,
      action: 'CLIENT_CREATED',
      newValues: { clientId: cleanId, clientName: cleanName, contactNumber: cleanContact },
      performedBy: actor,
    });

    const created = db.prepare('SELECT * FROM clients WHERE client_id = ?').get(cleanId);
    res.status(201).json({ client: mapClientRow(created as never) });
  }
);

app.get('/api/clients/:clientId', requireAuth, (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const canViewProfile =
    hasModulePermission(user, 'clientProfiles', 'View') ||
    hasModulePermission(user, 'accounts', 'Add') ||
    hasModulePermission(user, 'caseAccess', 'View');
  if (!canViewProfile) {
    res.status(403).json({ error: 'Access denied to Client Profile.' });
    return;
  }

  const clientRow = db
    .prepare('SELECT * FROM clients WHERE client_id = ?')
    .get(req.params.clientId);
  if (!clientRow) {
    res.status(404).json({ error: 'Client profile not found.' });
    return;
  }

  const canViewCases =
    hasModulePermission(user, 'caseAccess', 'View') ||
    hasModulePermission(user, 'clientProfiles', 'View') ||
    hasModulePermission(user, 'accounts', 'Add');
  const includeFinancials = hasFinancialAccess(user.permissions, user.role);

  let cases: ReturnType<typeof mapCaseRow>[] = [];
  if (canViewCases) {
    const caseRows = db
      .prepare(
        `SELECT c.*, cl.client_name
         FROM cases c
         JOIN clients cl ON c.client_id = cl.client_id
         WHERE c.client_id = ?
         ORDER BY c.created_at DESC`
      )
      .all(req.params.clientId) as never[];
    cases = caseRows.map((row) => mapCaseRow(row, includeFinancials));
  }

  res.json({
    client: mapClientRow(clientRow as never),
    cases,
    financialsVisible: includeFinancials,
  });
});

app.patch('/api/clients/:clientId', requireAuth, (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const canEditClient =
    user.role === 'ADMIN' ||
    hasModulePermission(user, 'addClient', 'Add') ||
    hasModulePermission(user, 'clientProfiles', 'Add');
  if (!canEditClient) {
    res.status(403).json({ error: 'Not authorized to edit Client Profiles.' });
    return;
  }

  const currentClientId = String(req.params.clientId || '').trim();
  const existing = db.prepare('SELECT * FROM clients WHERE client_id = ?').get(currentClientId) as
    | {
        client_id: string;
        client_name: string;
        contact_number: string;
        address: string;
        remarks: string;
        created_by: string;
        created_at: string;
        updated_by: string;
        updated_at: string;
      }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Client profile not found.' });
    return;
  }

  const expectedUpdatedAt = req.body?.expectedUpdatedAt;
  if (expectedUpdatedAt && existing.updated_at !== expectedUpdatedAt) {
    res.status(409).json({
      error: 'Client profile was modified in another session. Please reload before saving.',
    });
    return;
  }

  const nextIdRaw = req.body?.clientId !== undefined ? String(req.body.clientId) : existing.client_id;
  const nextClientId = formatCNICDisplay(nextIdRaw.trim());
  const nextName = String(req.body?.clientName ?? '').trim();
  const nextContact = formatMobileDisplay(String(req.body?.contactNumber ?? '').trim());
  const nextAddress = String(req.body?.address ?? '').trim();
  const nextRemarks = String(req.body?.remarks ?? '').trim();

  if (!isValidCNIC(nextClientId)) {
    res.status(400).json({
      error: 'CNIC must contain exactly 13 numeric digits formatted as XXXXX-XXXXXXX-X.',
    });
    return;
  }
  if (!isValidPakistaniMobile(nextContact)) {
    res.status(400).json({
      error: 'Mobile Number must contain exactly 11 numeric digits starting with 03 (03XX-XXXXXXX).',
    });
    return;
  }
  if (!nextName || !nextAddress) {
    res.status(400).json({ error: 'Client Name, Mobile Number, and Address are required.' });
    return;
  }

  const idChanged = nextClientId !== existing.client_id;
  if (idChanged) {
    const duplicate = db.prepare('SELECT client_id FROM clients WHERE client_id = ?').get(nextClientId);
    if (duplicate) {
      res.status(409).json({ error: `A Client Profile with CNIC ${nextClientId} already exists.` });
      return;
    }
  }

  const actor = user.username;
  const now = new Date().toISOString();

  db.transaction(() => {
    if (idChanged) {
      // Insert new primary row, move FK references without modifying case financials or historical tx snapshots, delete old row
      db.prepare(
        `INSERT INTO clients (client_id, client_name, contact_number, address, remarks, created_by, created_at, updated_by, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        nextClientId,
        nextName,
        nextContact,
        nextAddress,
        nextRemarks,
        existing.created_by,
        existing.created_at,
        actor,
        now
      );
      db.prepare('UPDATE cases SET client_id = ? WHERE client_id = ?').run(nextClientId, existing.client_id);
      db.prepare('UPDATE transactions SET client_id = ? WHERE client_id = ?').run(nextClientId, existing.client_id);
      db.prepare('DELETE FROM clients WHERE client_id = ?').run(existing.client_id);
    } else {
      db.prepare(
        `UPDATE clients
         SET client_name = ?, contact_number = ?, address = ?, remarks = ?, updated_by = ?, updated_at = ?
         WHERE client_id = ?`
      ).run(nextName, nextContact, nextAddress, nextRemarks, actor, now, existing.client_id);
    }

    writeAuditLog({
      entityType: 'CLIENT',
      entityId: nextClientId,
      action: 'CLIENT_UPDATED',
      oldValues: {
        clientId: existing.client_id,
        clientName: existing.client_name,
        contactNumber: existing.contact_number,
        address: existing.address,
        remarks: existing.remarks || '',
      },
      newValues: {
        clientId: nextClientId,
        clientName: nextName,
        contactNumber: nextContact,
        address: nextAddress,
        remarks: nextRemarks,
      },
      performedBy: actor,
    });
  })();

  const updatedRow = db.prepare('SELECT * FROM clients WHERE client_id = ?').get(nextClientId);
  res.json({ client: mapClientRow(updatedRow as never) });
});

// ---------------- CASE MANAGEMENT ROUTES ----------------

app.get('/api/cases', requireAuth, (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const canViewCases =
    hasModulePermission(user, 'caseAccess', 'View') ||
    hasModulePermission(user, 'accounts', 'Add') ||
    hasModulePermission(user, 'reports', 'View') ||
    hasModulePermission(user, 'financialAccounts', 'View');

  if (!canViewCases) {
    res.status(403).json({ error: 'Access denied to Cases.' });
    return;
  }

  const q = String(req.query.q || '').trim();
  const clientId = String(req.query.clientId || '').trim();
  const includeFinancials = hasFinancialAccess(user.permissions, user.role);

  let rows;
  if (clientId) {
    rows = db
      .prepare(
        `SELECT c.*, cl.client_name FROM cases c JOIN clients cl ON c.client_id = cl.client_id WHERE c.client_id = ? ORDER BY c.created_at DESC`
      )
      .all(clientId);
  } else if (q) {
    const like = `%${q}%`;
    const digitsQ = normalizeDigits(q);
    const digitsLike = digitsQ ? `%${digitsQ}%` : like;
    rows = db
      .prepare(
        `SELECT c.*, cl.client_name
         FROM cases c
         JOIN clients cl ON c.client_id = cl.client_id
         WHERE c.case_id LIKE ?
            OR c.application_id LIKE ?
            OR c.client_id LIKE ?
            OR cl.client_name LIKE ?
            OR c.reference_name LIKE ?
            OR c.reference_mobile LIKE ?
            OR c.seller_name LIKE ?
            OR c.seller_cnic LIKE ?
            OR c.seller_mobile LIKE ?
            OR c.seller_relation LIKE ?
            OR c.seller_address LIKE ?
            OR c.purchaser_name LIKE ?
            OR c.purchaser_cnic LIKE ?
            OR c.purchaser_mobile LIKE ?
            OR c.purchaser_relation LIKE ?
            OR c.purchaser_address LIKE ?
         ORDER BY c.created_at DESC`
      )
      .all(
        like,
        like,
        like,
        like,
        like,
        digitsLike,
        like,
        digitsLike,
        digitsLike,
        like,
        like,
        like,
        digitsLike,
        digitsLike,
        like,
        like
      );
  } else {
    rows = db
      .prepare(
        `SELECT c.*, cl.client_name FROM cases c JOIN clients cl ON c.client_id = cl.client_id ORDER BY c.created_at DESC`
      )
      .all();
  }

  res.json({
    cases: (rows as never[]).map((r) => mapCaseRow(r, includeFinancials)),
    financialsVisible: includeFinancials,
  });
});

app.post(
  '/api/cases',
  requireAuth,
  requirePermission('addCase', 'Add'),
  (req: AuthenticatedRequest, res) => {
    const {
      applicationId,
      clientId,
      referenceName,
      referenceMobile,
      sellerName,
      sellerCnic,
      sellerMobile,
      sellerRelation,
      sellerAddress,
      purchaserName,
      purchaserCnic,
      purchaserMobile,
      purchaserRelation,
      purchaserAddress,
      mouza,
      ratePerMarla,
      totalLand,
      sellerStatus,
      purchaserStatus,
      registrationFee,
      applicationFee,
      verificationFee,
      otherCharges,
      otherChargesDescription,
      sellerGainTaxPsid,
      purchaserAdvanceTaxPsid,
      stampDutyNumber,
    } = req.body || {};

    const cleanAppId = String(applicationId || '').trim();
    const cleanClientId = String(clientId || '').trim();
    const cleanRefName = String(referenceName || '').trim();
    const cleanRefMobile = String(referenceMobile || '').trim();
    const cleanSellerName = String(sellerName || '').trim();
    const cleanSellerCnic = String(sellerCnic || '').trim();
    const cleanSellerMobile = String(sellerMobile || '').trim();
    const cleanSellerRelation = String(sellerRelation || '').trim();
    const cleanSellerAddress = String(sellerAddress || '').trim();
    const cleanPurchaserName = String(purchaserName || '').trim();
    const cleanPurchaserCnic = String(purchaserCnic || '').trim();
    const cleanPurchaserMobile = String(purchaserMobile || '').trim();
    const cleanPurchaserRelation = String(purchaserRelation || '').trim();
    const cleanPurchaserAddress = String(purchaserAddress || '').trim();
    const cleanMouza = String(mouza || '').trim();
    const cleanOtherDesc = String(otherChargesDescription || '').trim();
    const cleanSellerPsid = String(sellerGainTaxPsid || '').trim();
    const cleanPurchaserPsid = String(purchaserAdvanceTaxPsid || '').trim();
    const cleanStampNo = String(stampDutyNumber || '').trim();

    if (cleanRefMobile && !isValidPakistaniMobile(cleanRefMobile)) {
      res.status(400).json({
        error: 'Reference Mobile Number must follow valid Pakistani mobile format (03XX-XXXXXXX).',
      });
      return;
    }

    if (!cleanSellerName || !cleanSellerCnic || !cleanSellerMobile) {
      res.status(400).json({
        error: 'Seller Name, Seller CNIC, and Seller Mobile Number are mandatory.',
      });
      return;
    }
    if (!isValidCNIC(cleanSellerCnic)) {
      res.status(400).json({
        error: 'Seller CNIC must be a valid 13-digit CNIC (XXXXX-XXXXXXX-X).',
      });
      return;
    }
    if (!isValidPakistaniMobile(cleanSellerMobile)) {
      res.status(400).json({
        error: 'Seller Mobile Number must follow valid Pakistani mobile format (03XX-XXXXXXX).',
      });
      return;
    }

    if (!cleanPurchaserName || !cleanPurchaserCnic || !cleanPurchaserMobile) {
      res.status(400).json({
        error: 'Purchaser Name, Purchaser CNIC, and Purchaser Mobile Number are mandatory.',
      });
      return;
    }
    if (!isValidCNIC(cleanPurchaserCnic)) {
      res.status(400).json({
        error: 'Purchaser CNIC must be a valid 13-digit CNIC (XXXXX-XXXXXXX-X).',
      });
      return;
    }
    if (!isValidPakistaniMobile(cleanPurchaserMobile)) {
      res.status(400).json({
        error: 'Purchaser Mobile Number must follow valid Pakistani mobile format (03XX-XXXXXXX).',
      });
      return;
    }

    if (!cleanAppId || !cleanClientId || !cleanMouza) {
      res.status(400).json({ error: 'Application ID, Client ID, and Mouza are required.' });
      return;
    }

    const rate = Number(ratePerMarla);
    const land = Number(totalLand);
    if (!Number.isFinite(rate) || rate <= 0 || !Number.isFinite(land) || land <= 0) {
      res.status(400).json({ error: 'Rate per Marla and Total Land must be positive numbers.' });
      return;
    }

    if (sellerStatus !== 'Filer' && sellerStatus !== 'Non-Filer') {
      res.status(400).json({ error: 'Seller Status must be Filer or Non-Filer.' });
      return;
    }
    if (purchaserStatus !== 'Filer' && purchaserStatus !== 'Non-Filer') {
      res.status(400).json({ error: 'Purchaser Status must be Filer or Non-Filer.' });
      return;
    }

    const regFee = Number(registrationFee) || 0;
    const appFee = Number(applicationFee) || 0;
    const verFee = Number(verificationFee) || 0;
    const othFee = Number(otherCharges) || 0;
    if (regFee < 0 || appFee < 0 || verFee < 0 || othFee < 0) {
      res.status(400).json({ error: 'Optional charges cannot be negative.' });
      return;
    }

    const client = db.prepare('SELECT * FROM clients WHERE client_id = ?').get(cleanClientId);
    if (!client) {
      res.status(404).json({ error: `Client Profile ${cleanClientId} not found.` });
      return;
    }

    const dupApp = db
      .prepare('SELECT case_id FROM cases WHERE application_id = ?')
      .get(cleanAppId) as { case_id: string } | undefined;
    if (dupApp) {
      res.status(409).json({
        error: `Application ID "${cleanAppId}" already exists on case ${dupApp.case_id}. Application ID must be unique.`,
      });
      return;
    }

    const valuation = calculateCaseValuation({
      ratePerMarla: rate,
      totalLand: land,
      sellerStatus,
      purchaserStatus,
      registrationFee: regFee,
      applicationFee: appFee,
      verificationFee: verFee,
      otherCharges: othFee,
    });

    const caseId = generateNextCaseId();
    const now = new Date().toISOString();
    const actor = req.user!.username;

    const normRefMobile = cleanRefMobile ? normalizeDigits(cleanRefMobile) : '';
    const normSellerCnic = normalizeDigits(cleanSellerCnic);
    const normSellerMobile = normalizeDigits(cleanSellerMobile);
    const normPurchaserCnic = normalizeDigits(cleanPurchaserCnic);
    const normPurchaserMobile = normalizeDigits(cleanPurchaserMobile);

    const budgetedOptionalFees = roundMoney(
      valuation.registrationFee +
        valuation.applicationFee +
        valuation.verificationFee +
        valuation.otherCharges
    );

    db.prepare(
      `INSERT INTO cases (
        case_id, application_id, client_id,
        reference_name, reference_mobile,
        seller_name, seller_cnic, seller_mobile, seller_relation, seller_address,
        purchaser_name, purchaser_cnic, purchaser_mobile, purchaser_relation, purchaser_address,
        mouza, rate_per_marla, total_land, total_property_value,
        seller_status, purchaser_status, seller_gain_tax, purchaser_advance_tax, stamp_duty,
        registration_fee, application_fee, verification_fee, other_charges, other_charges_description,
        original_grand_total, budgeted_optional_fees,
        seller_gain_tax_psid, purchaser_advance_tax_psid, stamp_duty_number,
        case_status, completed_by, completed_at,
        created_by, created_at, updated_by, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'OPEN', '', '', ?, ?, ?, ?)`
    ).run(
      caseId,
      cleanAppId,
      cleanClientId,
      cleanRefName,
      normRefMobile,
      cleanSellerName,
      normSellerCnic,
      normSellerMobile,
      cleanSellerRelation,
      cleanSellerAddress,
      cleanPurchaserName,
      normPurchaserCnic,
      normPurchaserMobile,
      cleanPurchaserRelation,
      cleanPurchaserAddress,
      cleanMouza,
      roundMoney(rate),
      roundMoney(land),
      valuation.totalPropertyValue,
      sellerStatus,
      purchaserStatus,
      valuation.sellerGainTax,
      valuation.purchaserAdvanceTax,
      valuation.stampDuty,
      valuation.registrationFee,
      valuation.applicationFee,
      valuation.verificationFee,
      valuation.otherCharges,
      othFee > 0 ? cleanOtherDesc : '',
      valuation.grandTotal,
      budgetedOptionalFees,
      cleanSellerPsid,
      cleanPurchaserPsid,
      cleanStampNo,
      actor,
      now,
      actor,
      now
    );

    writeAuditLog({
      entityType: 'CASE',
      entityId: caseId,
      action: 'CASE_CREATED',
      newValues: {
        caseId,
        applicationId: cleanAppId,
        clientId: cleanClientId,
        referenceName: cleanRefName,
        referenceMobile: cleanRefMobile,
        sellerName: cleanSellerName,
        sellerCnic: cleanSellerCnic,
        sellerMobile: cleanSellerMobile,
        sellerRelation: cleanSellerRelation,
        sellerAddress: cleanSellerAddress,
        purchaserName: cleanPurchaserName,
        purchaserCnic: cleanPurchaserCnic,
        purchaserMobile: cleanPurchaserMobile,
        purchaserRelation: cleanPurchaserRelation,
        purchaserAddress: cleanPurchaserAddress,
        mouza: cleanMouza,
        grandTotal: valuation.grandTotal,
        otherChargesDescription: othFee > 0 ? cleanOtherDesc : '',
        sellerGainTaxPsid: cleanSellerPsid,
        purchaserAdvanceTaxPsid: cleanPurchaserPsid,
        stampDutyNumber: cleanStampNo,
        caseStatus: 'OPEN',
      },
      performedBy: actor,
    });

    const created = db
      .prepare(
        `SELECT c.*, cl.client_name FROM cases c JOIN clients cl ON c.client_id = cl.client_id WHERE c.case_id = ?`
      )
      .get(caseId);
    const includeFinancials = hasFinancialAccess(req.user!.permissions, req.user!.role);
    res.status(201).json({ case: mapCaseRow(created as never, includeFinancials) });
  }
);

app.get('/api/cases/:caseId', requireAuth, (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const canViewCase =
    hasModulePermission(user, 'caseAccess', 'View') ||
    hasModulePermission(user, 'accounts', 'Add') ||
    hasModulePermission(user, 'reports', 'View') ||
    hasModulePermission(user, 'financialAccounts', 'View');

  if (!canViewCase) {
    res.status(403).json({ error: 'Access denied to Case Details.' });
    return;
  }

  const row = db
    .prepare(
      `SELECT c.*, cl.client_name FROM cases c JOIN clients cl ON c.client_id = cl.client_id WHERE c.case_id = ?`
    )
    .get(req.params.caseId);
  if (!row) {
    res.status(404).json({ error: 'Case not found.' });
    return;
  }

  const includeFinancials = hasFinancialAccess(user.permissions, user.role);
  const caseData = mapCaseRow(row as never, includeFinancials);

  let transactions: ReturnType<typeof mapTxRow>[] = [];
  if (includeFinancials) {
    const txRows = db
      .prepare(
        `SELECT * FROM transactions WHERE case_id = ? ORDER BY tx_date DESC, id DESC`
      )
      .all(req.params.caseId) as never[];
    transactions = txRows.map(mapTxRow);
  }

  const rawHistory = getCasePropertyHistory(req.params.caseId);
  const propertyHistory = includeFinancials
    ? rawHistory
    : rawHistory.map((h) => ({
        ...h,
        oldSellerGainTax: 0,
        newSellerGainTax: 0,
        oldPurchaserAdvanceTax: 0,
        newPurchaserAdvanceTax: 0,
        oldStampDuty: 0,
        newStampDuty: 0,
        oldGrandTotal: 0,
        newGrandTotal: 0,
      }));

  res.json({
    case: caseData,
    transactions,
    propertyHistory,
    financialsVisible: includeFinancials,
  });
});

app.patch('/api/cases/:caseId/references', requireAuth, (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const canEditRefs =
    user.role === 'ADMIN' ||
    hasModulePermission(user, 'caseAccess', 'Add') ||
    hasModulePermission(user, 'accounts', 'Add');
  if (!canEditRefs) {
    res.status(403).json({ error: 'Not authorized to edit Tax & Fee References.' });
    return;
  }

  const existing = db.prepare('SELECT * FROM cases WHERE case_id = ?').get(req.params.caseId) as
    | {
        case_id: string;
        case_status: string;
        seller_gain_tax_psid: string;
        purchaser_advance_tax_psid: string;
        stamp_duty_number: string;
        updated_at: string;
      }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Case not found.' });
    return;
  }
  if (existing.case_status === 'COMPLETED') {
    res.status(403).json({
      error: 'Tax & Fee References are locked because this case is marked Completed.',
    });
    return;
  }

  const expectedUpdatedAt = req.body?.expectedUpdatedAt;
  if (expectedUpdatedAt && existing.updated_at !== expectedUpdatedAt) {
    res.status(409).json({
      error: 'Tax & Fee References were modified in another session. Please reload this case before saving.',
    });
    return;
  }

  const sellerGainTaxPsid = String(req.body?.sellerGainTaxPsid ?? '').trim();
  const purchaserAdvanceTaxPsid = String(req.body?.purchaserAdvanceTaxPsid ?? '').trim();
  const stampDutyNumber = String(req.body?.stampDutyNumber ?? '').trim();
  const now = new Date().toISOString();

  db.prepare(
    `UPDATE cases
     SET seller_gain_tax_psid = ?, purchaser_advance_tax_psid = ?, stamp_duty_number = ?, updated_by = ?, updated_at = ?
     WHERE case_id = ?`
  ).run(
    sellerGainTaxPsid,
    purchaserAdvanceTaxPsid,
    stampDutyNumber,
    user.username,
    now,
    req.params.caseId
  );

  writeAuditLog({
    entityType: 'CASE_REFERENCES',
    entityId: req.params.caseId,
    action: 'TAX_REFERENCES_UPDATED',
    oldValues: {
      sellerGainTaxPsid: existing.seller_gain_tax_psid,
      purchaserAdvanceTaxPsid: existing.purchaser_advance_tax_psid,
      stampDutyNumber: existing.stamp_duty_number,
    },
    newValues: {
      sellerGainTaxPsid,
      purchaserAdvanceTaxPsid,
      stampDutyNumber,
    },
    performedBy: user.username,
  });

  const updated = db
    .prepare(
      `SELECT c.*, cl.client_name FROM cases c JOIN clients cl ON c.client_id = cl.client_id WHERE c.case_id = ?`
    )
    .get(req.params.caseId);
  const includeFinancials = hasFinancialAccess(user.permissions, user.role);
  res.json({ case: mapCaseRow(updated as never, includeFinancials) });
});

app.patch('/api/cases/:caseId/fees', requireAuth, (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const canEditFees =
    user.role === 'ADMIN' ||
    hasModulePermission(user, 'caseAccess', 'Add') ||
    hasModulePermission(user, 'addCase', 'Add') ||
    hasModulePermission(user, 'accounts', 'Add');
  if (!canEditFees) {
    res.status(403).json({ error: 'Not authorized to edit Additional Fees and Charges.' });
    return;
  }

  const existing = db.prepare('SELECT * FROM cases WHERE case_id = ?').get(req.params.caseId) as
    | {
        case_id: string;
        case_status: string;
        registration_fee: number;
        application_fee: number;
        verification_fee: number;
        other_charges: number;
        other_charges_description: string;
        updated_at: string;
      }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Case not found.' });
    return;
  }

  const expectedUpdatedAt = req.body?.expectedUpdatedAt;
  if (expectedUpdatedAt && existing.updated_at !== expectedUpdatedAt) {
    res.status(409).json({
      error: 'Additional Fees were modified in another session. Please reload this case before saving.',
    });
    return;
  }

  const nextRegFee = roundMoney(Number(req.body?.registrationFee ?? 0));
  const nextAppFee = roundMoney(Number(req.body?.applicationFee ?? 0));
  const nextVerFee = roundMoney(Number(req.body?.verificationFee ?? 0));
  const nextOtherCharges = roundMoney(Number(req.body?.otherCharges ?? 0));
  const nextOtherDesc = String(req.body?.otherChargesDescription ?? '').trim();
  const cleanReason = String(req.body?.reason ?? '').trim();

  if (
    !Number.isFinite(nextRegFee) ||
    !Number.isFinite(nextAppFee) ||
    !Number.isFinite(nextVerFee) ||
    !Number.isFinite(nextOtherCharges) ||
    nextRegFee < 0 ||
    nextAppFee < 0 ||
    nextVerFee < 0 ||
    nextOtherCharges < 0
  ) {
    res.status(400).json({ error: 'Additional fees and charges cannot be negative.' });
    return;
  }

  const effectiveOtherDesc = nextOtherCharges > 0 ? nextOtherDesc : '';
  const changed =
    Math.abs(nextRegFee - roundMoney(existing.registration_fee)) > 0.001 ||
    Math.abs(nextAppFee - roundMoney(existing.application_fee)) > 0.001 ||
    Math.abs(nextVerFee - roundMoney(existing.verification_fee)) > 0.001 ||
    Math.abs(nextOtherCharges - roundMoney(existing.other_charges)) > 0.001 ||
    effectiveOtherDesc !== (existing.other_charges_description || '');

  if (!changed) {
    res.status(400).json({ error: 'No changes detected in Additional Fees & Charges.' });
    return;
  }

  const actor = user.username;
  const now = new Date().toISOString();

  // Preserve original_grand_total, Seller Gain Tax, Purchaser Advance Tax, Stamp Duty, and Property Information untouched.
  db.prepare(
    `UPDATE cases
     SET registration_fee = ?,
         application_fee = ?,
         verification_fee = ?,
         other_charges = ?,
         other_charges_description = ?,
         updated_by = ?,
         updated_at = ?
     WHERE case_id = ?`
  ).run(
    nextRegFee,
    nextAppFee,
    nextVerFee,
    nextOtherCharges,
    effectiveOtherDesc,
    actor,
    now,
    req.params.caseId
  );

  writeAuditLog({
    entityType: 'CASE_FEES',
    entityId: req.params.caseId,
    action: 'ADDITIONAL_FEES_UPDATED',
    oldValues: {
      caseStatus: existing.case_status,
      registrationFee: roundMoney(existing.registration_fee),
      applicationFee: roundMoney(existing.application_fee),
      verificationFee: roundMoney(existing.verification_fee),
      otherCharges: roundMoney(existing.other_charges),
      otherChargesDescription: existing.other_charges_description || '',
    },
    newValues: {
      caseStatus: existing.case_status,
      registrationFee: nextRegFee,
      applicationFee: nextAppFee,
      verificationFee: nextVerFee,
      otherCharges: nextOtherCharges,
      otherChargesDescription: effectiveOtherDesc,
      reason: cleanReason || undefined,
    },
    performedBy: actor,
  });

  const updated = db
    .prepare(
      `SELECT c.*, cl.client_name FROM cases c JOIN clients cl ON c.client_id = cl.client_id WHERE c.case_id = ?`
    )
    .get(req.params.caseId);
  const includeFinancials = hasFinancialAccess(user.permissions, user.role);
  res.json({ case: mapCaseRow(updated as never, includeFinancials) });
});

app.patch('/api/cases/:caseId/details', requireAuth, (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const canEditDetails =
    user.role === 'ADMIN' ||
    hasModulePermission(user, 'caseAccess', 'Add') ||
    hasModulePermission(user, 'addCase', 'Add');
  if (!canEditDetails) {
    res.status(403).json({ error: 'Not authorized to edit Case Party & Reference Details.' });
    return;
  }

  const existing = db.prepare('SELECT * FROM cases WHERE case_id = ?').get(req.params.caseId) as
    | {
        case_id: string;
        case_status: string;
        reference_name: string;
        reference_mobile: string;
        seller_name: string;
        seller_cnic: string;
        seller_mobile: string;
        seller_relation: string;
        seller_address: string;
        purchaser_name: string;
        purchaser_cnic: string;
        purchaser_mobile: string;
        purchaser_relation: string;
        purchaser_address: string;
        updated_at: string;
      }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Case not found.' });
    return;
  }
  if (existing.case_status === 'COMPLETED') {
    res.status(403).json({
      error: 'Party & Reference Details are locked because this case is marked Completed.',
    });
    return;
  }

  const expectedUpdatedAt = req.body?.expectedUpdatedAt;
  if (expectedUpdatedAt && existing.updated_at !== expectedUpdatedAt) {
    res.status(409).json({
      error: 'Case details were modified in another session. Please reload this case before saving.',
    });
    return;
  }

  const cleanRefName = String(req.body?.referenceName ?? '').trim();
  const cleanRefMobile = String(req.body?.referenceMobile ?? '').trim();
  const cleanSellerName = String(req.body?.sellerName ?? '').trim();
  const cleanSellerCnic = String(req.body?.sellerCnic ?? '').trim();
  const cleanSellerMobile = String(req.body?.sellerMobile ?? '').trim();
  const cleanSellerRelation = String(req.body?.sellerRelation ?? '').trim();
  const cleanSellerAddress = String(req.body?.sellerAddress ?? '').trim();
  const cleanPurchaserName = String(req.body?.purchaserName ?? '').trim();
  const cleanPurchaserCnic = String(req.body?.purchaserCnic ?? '').trim();
  const cleanPurchaserMobile = String(req.body?.purchaserMobile ?? '').trim();
  const cleanPurchaserRelation = String(req.body?.purchaserRelation ?? '').trim();
  const cleanPurchaserAddress = String(req.body?.purchaserAddress ?? '').trim();

  if (cleanRefMobile && !isValidPakistaniMobile(cleanRefMobile)) {
    res.status(400).json({
      error: 'Reference Mobile Number must follow valid Pakistani mobile format (03XX-XXXXXXX).',
    });
    return;
  }
  if (!cleanSellerName || !cleanSellerCnic || !cleanSellerMobile) {
    res.status(400).json({
      error: 'Seller Name, Seller CNIC, and Seller Mobile Number are mandatory.',
    });
    return;
  }
  if (!isValidCNIC(cleanSellerCnic) || !isValidPakistaniMobile(cleanSellerMobile)) {
    res.status(400).json({
      error: 'Seller CNIC (XXXXX-XXXXXXX-X) and Mobile (03XX-XXXXXXX) must be valid.',
    });
    return;
  }
  if (!cleanPurchaserName || !cleanPurchaserCnic || !cleanPurchaserMobile) {
    res.status(400).json({
      error: 'Purchaser Name, Purchaser CNIC, and Purchaser Mobile Number are mandatory.',
    });
    return;
  }
  if (!isValidCNIC(cleanPurchaserCnic) || !isValidPakistaniMobile(cleanPurchaserMobile)) {
    res.status(400).json({
      error: 'Purchaser CNIC (XXXXX-XXXXXXX-X) and Mobile (03XX-XXXXXXX) must be valid.',
    });
    return;
  }

  const normRefMobile = cleanRefMobile ? normalizeDigits(cleanRefMobile) : '';
  const normSellerCnic = normalizeDigits(cleanSellerCnic);
  const normSellerMobile = normalizeDigits(cleanSellerMobile);
  const normPurchaserCnic = normalizeDigits(cleanPurchaserCnic);
  const normPurchaserMobile = normalizeDigits(cleanPurchaserMobile);
  const now = new Date().toISOString();

  db.prepare(
    `UPDATE cases
     SET reference_name = ?, reference_mobile = ?,
         seller_name = ?, seller_cnic = ?, seller_mobile = ?, seller_relation = ?, seller_address = ?,
         purchaser_name = ?, purchaser_cnic = ?, purchaser_mobile = ?, purchaser_relation = ?, purchaser_address = ?,
         updated_by = ?, updated_at = ?
     WHERE case_id = ?`
  ).run(
    cleanRefName,
    normRefMobile,
    cleanSellerName,
    normSellerCnic,
    normSellerMobile,
    cleanSellerRelation,
    cleanSellerAddress,
    cleanPurchaserName,
    normPurchaserCnic,
    normPurchaserMobile,
    cleanPurchaserRelation,
    cleanPurchaserAddress,
    user.username,
    now,
    req.params.caseId
  );

  writeAuditLog({
    entityType: 'CASE_DETAILS',
    entityId: req.params.caseId,
    action: 'CASE_PARTY_DETAILS_UPDATED',
    oldValues: {
      referenceName: existing.reference_name,
      referenceMobile: existing.reference_mobile ? formatMobileDisplay(existing.reference_mobile) : '',
      sellerName: existing.seller_name,
      sellerCnic: existing.seller_cnic ? formatCNICDisplay(existing.seller_cnic) : '',
      sellerMobile: existing.seller_mobile ? formatMobileDisplay(existing.seller_mobile) : '',
      sellerRelation: existing.seller_relation || '',
      sellerAddress: existing.seller_address || '',
      purchaserName: existing.purchaser_name,
      purchaserCnic: existing.purchaser_cnic ? formatCNICDisplay(existing.purchaser_cnic) : '',
      purchaserMobile: existing.purchaser_mobile ? formatMobileDisplay(existing.purchaser_mobile) : '',
      purchaserRelation: existing.purchaser_relation || '',
      purchaserAddress: existing.purchaser_address || '',
    },
    newValues: {
      referenceName: cleanRefName,
      referenceMobile: cleanRefMobile,
      sellerName: cleanSellerName,
      sellerCnic: cleanSellerCnic,
      sellerMobile: cleanSellerMobile,
      sellerRelation: cleanSellerRelation,
      sellerAddress: cleanSellerAddress,
      purchaserName: cleanPurchaserName,
      purchaserCnic: cleanPurchaserCnic,
      purchaserMobile: cleanPurchaserMobile,
      purchaserRelation: cleanPurchaserRelation,
      purchaserAddress: cleanPurchaserAddress,
    },
    performedBy: user.username,
  });

  const updated = db
    .prepare(
      `SELECT c.*, cl.client_name FROM cases c JOIN clients cl ON c.client_id = cl.client_id WHERE c.case_id = ?`
    )
    .get(req.params.caseId);
  const includeFinancials = hasFinancialAccess(user.permissions, user.role);
  res.json({ case: mapCaseRow(updated as never, includeFinancials) });
});

app.patch('/api/cases/:caseId/property', requireAuth, (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const canEditProperty =
    user.role === 'ADMIN' ||
    hasModulePermission(user, 'caseAccess', 'Add') ||
    hasModulePermission(user, 'addCase', 'Add');
  if (!canEditProperty) {
    res.status(403).json({ error: 'Not authorized to edit Property Information.' });
    return;
  }

  const existing = db.prepare('SELECT * FROM cases WHERE case_id = ?').get(req.params.caseId) as
    | {
        case_id: string;
        case_status: string;
        mouza: string;
        rate_per_marla: number;
        total_land: number;
        total_property_value: number;
        seller_status: 'Filer' | 'Non-Filer';
        purchaser_status: 'Filer' | 'Non-Filer';
        seller_gain_tax: number;
        purchaser_advance_tax: number;
        stamp_duty: number;
        registration_fee: number;
        application_fee: number;
        verification_fee: number;
        other_charges: number;
        original_grand_total: number;
        updated_at: string;
      }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Case not found.' });
    return;
  }
  if (existing.case_status === 'COMPLETED') {
    res.status(403).json({
      error: 'Property Information is locked because this case is marked Completed.',
    });
    return;
  }

  const expectedUpdatedAt = req.body?.expectedUpdatedAt;
  if (expectedUpdatedAt && existing.updated_at !== expectedUpdatedAt) {
    res.status(409).json({
      error: 'Case property information was modified in another session. Please reload this case before saving.',
    });
    return;
  }

  const cleanMouza = String(req.body?.mouza ?? '').trim();
  const nextRate = roundMoney(Number(req.body?.ratePerMarla));
  const nextLand = roundMoney(Number(req.body?.totalLand));
  const cleanReason = String(req.body?.reason ?? '').trim();
  const confirmFinancialImpact = Boolean(req.body?.confirmFinancialImpact);

  if (!cleanMouza) {
    res.status(400).json({ error: 'Mouza cannot be empty.' });
    return;
  }
  if (!Number.isFinite(nextRate) || nextRate <= 0 || !Number.isFinite(nextLand) || nextLand <= 0) {
    res.status(400).json({ error: 'Rate per Marla and Total Land (Marla) must be positive numbers.' });
    return;
  }

  const caseWithFin = mapCaseRow(existing as never, true);
  const impact = calculatePropertyChangeImpact({
    oldMouza: existing.mouza,
    oldRatePerMarla: existing.rate_per_marla,
    oldTotalLand: existing.total_land,
    oldTotalPropertyValue: existing.total_property_value,
    oldSellerGainTax: existing.seller_gain_tax,
    oldPurchaserAdvanceTax: existing.purchaser_advance_tax,
    oldStampDuty: existing.stamp_duty,
    oldGrandTotal: existing.original_grand_total,
    newMouza: cleanMouza,
    newRatePerMarla: nextRate,
    newTotalLand: nextLand,
    sellerStatus: existing.seller_status,
    purchaserStatus: existing.purchaser_status,
    registrationFee: existing.registration_fee,
    applicationFee: existing.application_fee,
    verificationFee: existing.verification_fee,
    otherCharges: existing.other_charges,
    financials: caseWithFin.financials,
  });

  if (!impact.hasChanges) {
    res.status(400).json({ error: 'No changes detected in Mouza, Rate per Marla, or Total Land.' });
    return;
  }

  if (impact.hasFinancialImpact && user.role === 'ADMIN' && !confirmFinancialImpact) {
    res.status(400).json({
      error:
        'Updating Rate per Marla or Total Land changes Property Value, Taxes, and Grand Total. Review the financial impact and confirm before saving.',
    });
    return;
  }

  const pendingRow = db
    .prepare(
      `SELECT id FROM case_property_history WHERE case_id = ? AND change_status = 'PENDING_APPROVAL'`
    )
    .get(req.params.caseId) as { id: number } | undefined;
  if (pendingRow) {
    res.status(409).json({
      error:
        'A pending Property Information change request is already awaiting Administrator approval on this case. Review it before making another property change.',
    });
    return;
  }

  const now = new Date().toISOString();
  const actor = user.username;
  const includeFinancials = hasFinancialAccess(user.permissions, user.role);

  const txResult = db.transaction(() => {
    const applyImmediately = !impact.hasFinancialImpact || (user.role === 'ADMIN' && confirmFinancialImpact);

    if (applyImmediately) {
      db.prepare(
        `UPDATE cases
         SET mouza = ?,
             rate_per_marla = ?,
             total_land = ?,
             total_property_value = ?,
             seller_gain_tax = ?,
             purchaser_advance_tax = ?,
             stamp_duty = ?,
             original_grand_total = ?,
             updated_by = ?,
             updated_at = ?
         WHERE case_id = ?`
      ).run(
        cleanMouza,
        nextRate,
        nextLand,
        impact.newPropertyValue,
        impact.newSellerGainTax,
        impact.newPurchaserAdvanceTax,
        impact.newStampDuty,
        impact.newGrandTotal,
        actor,
        now,
        req.params.caseId
      );

      db.prepare(
        `INSERT INTO case_property_history (
          case_id, change_status,
          old_mouza, new_mouza,
          old_rate_per_marla, new_rate_per_marla,
          old_total_land, new_total_land,
          old_total_property_value, new_total_property_value,
          old_seller_gain_tax, new_seller_gain_tax,
          old_purchaser_advance_tax, new_purchaser_advance_tax,
          old_stamp_duty, new_stamp_duty,
          old_grand_total, new_grand_total,
          financial_impact_confirmed, reason,
          requested_by, requested_at, reviewed_by, reviewed_at
        ) VALUES (?, 'APPLIED', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        req.params.caseId,
        existing.mouza,
        cleanMouza,
        roundMoney(existing.rate_per_marla),
        nextRate,
        roundMoney(existing.total_land),
        nextLand,
        impact.oldPropertyValue,
        impact.newPropertyValue,
        impact.oldSellerGainTax,
        impact.newSellerGainTax,
        impact.oldPurchaserAdvanceTax,
        impact.newPurchaserAdvanceTax,
        impact.oldStampDuty,
        impact.newStampDuty,
        impact.oldGrandTotal,
        impact.newGrandTotal,
        impact.hasFinancialImpact ? 1 : 0,
        cleanReason,
        actor,
        now,
        actor,
        now
      );

      writeAuditLog({
        entityType: 'CASE_PROPERTY',
        entityId: req.params.caseId,
        action: impact.hasFinancialImpact
          ? 'PROPERTY_AND_FINANCIAL_IMPACT_UPDATED'
          : 'PROPERTY_INFO_UPDATED',
        oldValues: {
          mouza: existing.mouza,
          ratePerMarla: roundMoney(existing.rate_per_marla),
          totalLand: roundMoney(existing.total_land),
          totalPropertyValue: impact.oldPropertyValue,
          sellerGainTax: impact.oldSellerGainTax,
          purchaserAdvanceTax: impact.oldPurchaserAdvanceTax,
          stampDuty: impact.oldStampDuty,
          grandTotal: impact.oldGrandTotal,
        },
        newValues: {
          mouza: cleanMouza,
          ratePerMarla: nextRate,
          totalLand: nextLand,
          totalPropertyValue: impact.newPropertyValue,
          sellerGainTax: impact.newSellerGainTax,
          purchaserAdvanceTax: impact.newPurchaserAdvanceTax,
          stampDuty: impact.newStampDuty,
          grandTotal: impact.newGrandTotal,
          reason: cleanReason,
          financialImpactConfirmed: impact.hasFinancialImpact,
        },
        performedBy: actor,
      });

      return { status: 'APPLIED' as const };
    }

    // Staff submitted a property edit with financial impact -> store PENDING_APPROVAL request
    db.prepare(
      `INSERT INTO case_property_history (
        case_id, change_status,
        old_mouza, new_mouza,
        old_rate_per_marla, new_rate_per_marla,
        old_total_land, new_total_land,
        old_total_property_value, new_total_property_value,
        old_seller_gain_tax, new_seller_gain_tax,
        old_purchaser_advance_tax, new_purchaser_advance_tax,
        old_stamp_duty, new_stamp_duty,
        old_grand_total, new_grand_total,
        financial_impact_confirmed, reason,
        requested_by, requested_at, reviewed_by, reviewed_at
      ) VALUES (?, 'PENDING_APPROVAL', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, NULL, NULL)`
    ).run(
      req.params.caseId,
      existing.mouza,
      cleanMouza,
      roundMoney(existing.rate_per_marla),
      nextRate,
      roundMoney(existing.total_land),
      nextLand,
      impact.oldPropertyValue,
      impact.newPropertyValue,
      impact.oldSellerGainTax,
      impact.newSellerGainTax,
      impact.oldPurchaserAdvanceTax,
      impact.newPurchaserAdvanceTax,
      impact.oldStampDuty,
      impact.newStampDuty,
      impact.oldGrandTotal,
      impact.newGrandTotal,
      cleanReason,
      actor,
      now
    );

    writeAuditLog({
      entityType: 'CASE_PROPERTY',
      entityId: req.params.caseId,
      action: 'PROPERTY_CHANGE_REQUESTED',
      oldValues: {
        mouza: existing.mouza,
        ratePerMarla: roundMoney(existing.rate_per_marla),
        totalLand: roundMoney(existing.total_land),
        totalPropertyValue: impact.oldPropertyValue,
        grandTotal: impact.oldGrandTotal,
      },
      newValues: {
        mouza: cleanMouza,
        ratePerMarla: nextRate,
        totalLand: nextLand,
        totalPropertyValue: impact.newPropertyValue,
        grandTotal: impact.newGrandTotal,
        reason: cleanReason,
      },
      performedBy: actor,
    });

    return { status: 'PENDING_APPROVAL' as const };
  })();

  const updated = db
    .prepare(
      `SELECT c.*, cl.client_name FROM cases c JOIN clients cl ON c.client_id = cl.client_id WHERE c.case_id = ?`
    )
    .get(req.params.caseId);
  const rawHistory = getCasePropertyHistory(req.params.caseId);
  const propertyHistory = includeFinancials
    ? rawHistory
    : rawHistory.map((h) => ({
        ...h,
        oldSellerGainTax: 0,
        newSellerGainTax: 0,
        oldPurchaserAdvanceTax: 0,
        newPurchaserAdvanceTax: 0,
        oldStampDuty: 0,
        newStampDuty: 0,
        oldGrandTotal: 0,
        newGrandTotal: 0,
      }));

  res.status(txResult.status === 'PENDING_APPROVAL' ? 202 : 200).json({
    status: txResult.status,
    case: mapCaseRow(updated as never, includeFinancials),
    propertyHistory,
  });
});

app.post(
  '/api/cases/:caseId/property-changes/:changeId/review',
  requireAuth,
  requireAdmin,
  (req: AuthenticatedRequest, res) => {
    const changeId = Number(req.params.changeId);
    const { decision, reviewNotes } = req.body || {};
    if (decision !== 'APPROVE' && decision !== 'REJECT') {
      res.status(400).json({ error: 'Decision must be APPROVE or REJECT.' });
      return;
    }

    const changeRow = db
      .prepare(`SELECT * FROM case_property_history WHERE id = ? AND case_id = ?`)
      .get(changeId, req.params.caseId) as
      | {
          id: number;
          case_id: string;
          change_status: string;
          old_mouza: string;
          new_mouza: string;
          old_rate_per_marla: number;
          new_rate_per_marla: number;
          old_total_land: number;
          new_total_land: number;
          old_total_property_value: number;
          new_total_property_value: number;
          old_grand_total: number;
          new_grand_total: number;
          reason: string;
          requested_by: string;
        }
      | undefined;
    if (!changeRow) {
      res.status(404).json({ error: 'Property change request not found.' });
      return;
    }
    if (changeRow.change_status !== 'PENDING_APPROVAL') {
      res.status(400).json({ error: 'This property change request has already been reviewed.' });
      return;
    }

    const caseRow = db.prepare('SELECT * FROM cases WHERE case_id = ?').get(req.params.caseId) as
      | {
          case_id: string;
          case_status: string;
          seller_status: 'Filer' | 'Non-Filer';
          purchaser_status: 'Filer' | 'Non-Filer';
          registration_fee: number;
          application_fee: number;
          verification_fee: number;
          other_charges: number;
        }
      | undefined;
    if (!caseRow) {
      res.status(404).json({ error: 'Case not found.' });
      return;
    }
    if (decision === 'APPROVE' && caseRow.case_status === 'COMPLETED') {
      res.status(403).json({
        error: 'Cannot approve property changes while the case is marked Completed.',
      });
      return;
    }

    const actor = req.user!.username;
    const now = new Date().toISOString();
    const cleanNotes = String(reviewNotes || '').trim();

    db.transaction(() => {
      if (decision === 'REJECT') {
        db.prepare(
          `UPDATE case_property_history
           SET change_status = 'REJECTED', reviewed_by = ?, reviewed_at = ?
           WHERE id = ?`
        ).run(actor, now, changeId);

        writeAuditLog({
          entityType: 'CASE_PROPERTY',
          entityId: req.params.caseId,
          action: 'PROPERTY_CHANGE_REJECTED',
          oldValues: {
            changeId,
            requestedBy: changeRow.requested_by,
            proposedMouza: changeRow.new_mouza,
            proposedRatePerMarla: changeRow.new_rate_per_marla,
            proposedTotalLand: changeRow.new_total_land,
            proposedGrandTotal: changeRow.new_grand_total,
          },
          newValues: {
            status: 'REJECTED',
            reviewNotes: cleanNotes,
          },
          performedBy: actor,
        });
        return;
      }

      const valuation = calculateCaseValuation({
        ratePerMarla: changeRow.new_rate_per_marla,
        totalLand: changeRow.new_total_land,
        sellerStatus: caseRow.seller_status,
        purchaserStatus: caseRow.purchaser_status,
        registrationFee: caseRow.registration_fee,
        applicationFee: caseRow.application_fee,
        verificationFee: caseRow.verification_fee,
        otherCharges: caseRow.other_charges,
      });

      db.prepare(
        `UPDATE cases
         SET mouza = ?,
             rate_per_marla = ?,
             total_land = ?,
             total_property_value = ?,
             seller_gain_tax = ?,
             purchaser_advance_tax = ?,
             stamp_duty = ?,
             original_grand_total = ?,
             updated_by = ?,
             updated_at = ?
         WHERE case_id = ?`
      ).run(
        changeRow.new_mouza,
        roundMoney(changeRow.new_rate_per_marla),
        roundMoney(changeRow.new_total_land),
        valuation.totalPropertyValue,
        valuation.sellerGainTax,
        valuation.purchaserAdvanceTax,
        valuation.stampDuty,
        valuation.grandTotal,
        actor,
        now,
        req.params.caseId
      );

      db.prepare(
        `UPDATE case_property_history
         SET change_status = 'APPLIED',
             financial_impact_confirmed = 1,
             new_total_property_value = ?,
             new_seller_gain_tax = ?,
             new_purchaser_advance_tax = ?,
             new_stamp_duty = ?,
             new_grand_total = ?,
             reviewed_by = ?,
             reviewed_at = ?
         WHERE id = ?`
      ).run(
        valuation.totalPropertyValue,
        valuation.sellerGainTax,
        valuation.purchaserAdvanceTax,
        valuation.stampDuty,
        valuation.grandTotal,
        actor,
        now,
        changeId
      );

      writeAuditLog({
        entityType: 'CASE_PROPERTY',
        entityId: req.params.caseId,
        action: 'PROPERTY_CHANGE_APPROVED',
        oldValues: {
          mouza: changeRow.old_mouza,
          ratePerMarla: changeRow.old_rate_per_marla,
          totalLand: changeRow.old_total_land,
          totalPropertyValue: changeRow.old_total_property_value,
          grandTotal: changeRow.old_grand_total,
        },
        newValues: {
          mouza: changeRow.new_mouza,
          ratePerMarla: changeRow.new_rate_per_marla,
          totalLand: changeRow.new_total_land,
          totalPropertyValue: valuation.totalPropertyValue,
          grandTotal: valuation.grandTotal,
          requestedBy: changeRow.requested_by,
          reviewNotes: cleanNotes,
        },
        performedBy: actor,
      });
    })();

    const updated = db
      .prepare(
        `SELECT c.*, cl.client_name FROM cases c JOIN clients cl ON c.client_id = cl.client_id WHERE c.case_id = ?`
      )
      .get(req.params.caseId);
    res.json({
      case: mapCaseRow(updated as never, true),
      propertyHistory: getCasePropertyHistory(req.params.caseId),
    });
  }
);

app.patch('/api/cases/:caseId/status', requireAuth, (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const { status, reason, expectedUpdatedAt } = req.body || {};
  if (status !== 'OPEN' && status !== 'COMPLETED') {
    res.status(400).json({ error: 'Case status must be OPEN or COMPLETED.' });
    return;
  }

  const existing = db.prepare('SELECT * FROM cases WHERE case_id = ?').get(req.params.caseId) as
    | {
        case_id: string;
        case_status: string;
        completed_by: string;
        completed_at: string;
        updated_at: string;
      }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Case not found.' });
    return;
  }
  if (expectedUpdatedAt && existing.updated_at !== expectedUpdatedAt) {
    res.status(409).json({
      error: 'Case status was modified elsewhere. Please reload this case first.',
    });
    return;
  }

  const cleanReason = String(reason || '').trim();
  const now = new Date().toISOString();
  const actor = user.username;

  if (status === 'COMPLETED') {
    const canComplete =
      user.role === 'ADMIN' ||
      hasModulePermission(user, 'caseAccess', 'Add') ||
      hasModulePermission(user, 'addCase', 'Add');
    if (!canComplete) {
      res.status(403).json({ error: 'Not authorized to mark cases as Completed.' });
      return;
    }
    if (existing.case_status === 'COMPLETED') {
      res.status(400).json({ error: 'This case is already marked Completed.' });
      return;
    }
    const pendingProp = db
      .prepare(
        `SELECT id FROM case_property_history WHERE case_id = ? AND change_status = 'PENDING_APPROVAL'`
      )
      .get(req.params.caseId);
    if (pendingProp) {
      res.status(409).json({
        error:
          'Resolve the pending Property Information approval request before marking this case Completed.',
      });
      return;
    }

    db.prepare(
      `UPDATE cases
       SET case_status = 'COMPLETED', completed_by = ?, completed_at = ?, updated_by = ?, updated_at = ?
       WHERE case_id = ?`
    ).run(actor, now, actor, now, req.params.caseId);

    writeAuditLog({
      entityType: 'CASE',
      entityId: req.params.caseId,
      action: 'CASE_MARKED_COMPLETED',
      oldValues: { caseStatus: existing.case_status || 'OPEN' },
      newValues: { caseStatus: 'COMPLETED', completedBy: actor, reason: cleanReason || undefined },
      performedBy: actor,
    });
  } else {
    // Exceptional Administrative Unlock
    if (user.role !== 'ADMIN') {
      res.status(403).json({
        error: 'Only an Administrator can exceptionally reopen a Completed case.',
      });
      return;
    }
    if (existing.case_status !== 'COMPLETED') {
      res.status(400).json({ error: 'This case is already Open.' });
      return;
    }
    if (!cleanReason) {
      res.status(400).json({
        error: 'An Audit Log reason is required for exceptional Administrative reopening of a Completed case.',
      });
      return;
    }

    db.prepare(
      `UPDATE cases
       SET case_status = 'OPEN', completed_by = '', completed_at = '', updated_by = ?, updated_at = ?
       WHERE case_id = ?`
    ).run(actor, now, req.params.caseId);

    writeAuditLog({
      entityType: 'CASE',
      entityId: req.params.caseId,
      action: 'CASE_EXCEPTIONAL_REOPEN',
      oldValues: {
        caseStatus: 'COMPLETED',
        completedBy: existing.completed_by,
        completedAt: existing.completed_at,
      },
      newValues: { caseStatus: 'OPEN', reopenedBy: actor, reason: cleanReason },
      performedBy: actor,
    });
  }

  const updated = db
    .prepare(
      `SELECT c.*, cl.client_name FROM cases c JOIN clients cl ON c.client_id = cl.client_id WHERE c.case_id = ?`
    )
    .get(req.params.caseId);
  const includeFinancials = hasFinancialAccess(user.permissions, user.role);
  res.json({ case: mapCaseRow(updated as never, includeFinancials) });
});

// ---------------- TRANSACTIONS & LEDGER ROUTES ----------------

app.get('/api/accounts/balances', requireAuth, (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  if (
    !hasModulePermission(user, 'accounts', 'View') &&
    !hasModulePermission(user, 'financialAccounts', 'View') &&
    !hasModulePermission(user, 'dashboard', 'View')
  ) {
    res.status(403).json({ error: 'Not authorized to view account balances.' });
    return;
  }
  const asOfDate = req.query.date ? String(req.query.date).trim() : undefined;
  const balances = computeGlobalAccountBalances(asOfDate || undefined);
  res.json({ balances });
});

app.post(
  '/api/transactions/income',
  requireAuth,
  requirePermission('accounts', 'Add'),
  (req: AuthenticatedRequest, res) => {
    const {
      txDate,
      entryType,
      clientId,
      caseId,
      walkinName,
      description,
      amount,
      paymentMethod,
      paymentPurpose,
      referenceNumber,
      remarks,
    } = req.body || {};

    const validTypes: IncomeEntryType[] = [
      'Client Payment',
      'Walking Client Income',
      'Filer Fee Received',
      'Other Company Income',
      'CEO Funds Received',
      'Manager Funds Received',
    ];
    if (!validTypes.includes(entryType)) {
      res.status(400).json({ error: 'Invalid Income Entry Type.' });
      return;
    }

    const cleanDate = String(txDate || todayISO()).trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
      res.status(400).json({ error: 'Valid Date (YYYY-MM-DD) is required.' });
      return;
    }

    const cleanAmt = roundMoney(Number(amount));
    if (!Number.isFinite(cleanAmt) || cleanAmt <= 0) {
      res.status(400).json({ error: 'Amount must be greater than zero.' });
      return;
    }

    if (paymentMethod !== 'Cash' && paymentMethod !== 'Bank') {
      res.status(400).json({ error: 'Received In must be Cash or Bank.' });
      return;
    }

    const cleanDesc = String(description || '').trim();
    if (!cleanDesc) {
      res.status(400).json({ error: 'Description is required.' });
      return;
    }

    const cleanWalkinName = walkinName ? String(walkinName).trim() : null;
    const cleanRef = referenceNumber ? String(referenceNumber).trim() : null;
    const cleanRemarks = remarks ? String(remarks).trim() : null;

    if (cleanRef) {
      const dupRef = db
        .prepare(
          `SELECT id FROM transactions WHERE reference_number = ? AND status != 'DELETED'`
        )
        .get(cleanRef) as { id: number } | undefined;
      if (dupRef) {
        res.status(409).json({
          error: `Duplicate Reference/Transaction Number "${cleanRef}" already exists on transaction #${dupRef.id}.`,
        });
        return;
      }
    }

    let linkedClientId: string | null = null;
    let linkedClientName: string | null = null;
    let linkedCaseId: string | null = null;
    let linkedAppId: string | null = null;
    let effectivePaymentPurpose: 'ORIGINAL_GRAND_TOTAL' | 'ADDITIONAL_EXPENSE' | null = null;

    if (entryType === 'Client Payment') {
      if (!clientId || !caseId) {
        res.status(400).json({ error: 'Client ID and Case ID are mandatory for Client Payment.' });
        return;
      }
      const caseRow = db
        .prepare(
          `SELECT c.*, cl.client_name
           FROM cases c
           JOIN clients cl ON c.client_id = cl.client_id
           WHERE c.case_id = ? AND c.client_id = ?`
        )
        .get(String(caseId).trim(), String(clientId).trim()) as
        | {
            case_id: string;
            application_id: string;
            client_id: string;
            case_status: string;
            client_name: string;
          }
        | undefined;
      if (!caseRow) {
        res.status(400).json({
          error: 'Selected Case ID does not belong to the selected Client ID.',
        });
        return;
      }

      const caseWithFin = mapCaseRow(caseRow as never, true);
      const requestedPurpose =
        paymentPurpose === 'ADDITIONAL_EXPENSE' ? 'ADDITIONAL_EXPENSE' : 'ORIGINAL_GRAND_TOTAL';

      if (caseRow.case_status === 'COMPLETED') {
        if (requestedPurpose !== 'ADDITIONAL_EXPENSE') {
          res.status(403).json({
            error: `Case ${caseRow.case_id} is marked Completed and locked for original case payments. You may only record Client Payment against unpaid Additional Client Expenses.`,
          });
          return;
        }
        const remainingAdditional = roundMoney(caseWithFin.financials?.additionalExpenseBalance || 0);
        if (remainingAdditional <= 0) {
          res.status(400).json({
            error: `Case ${caseRow.case_id} has no unpaid Additional Client Expenses remaining.`,
          });
          return;
        }
        if (cleanAmt > remainingAdditional + 0.001) {
          res.status(400).json({
            error: `Payment amount (PKR ${cleanAmt}) exceeds unpaid Additional Client Expense balance (PKR ${remainingAdditional}) on Completed case ${caseRow.case_id}.`,
          });
          return;
        }
      }

      effectivePaymentPurpose = requestedPurpose;
      linkedClientId = caseRow.client_id;
      linkedClientName = caseRow.client_name;
      linkedCaseId = caseRow.case_id;
      linkedAppId = caseRow.application_id;
    } else if (clientId) {
      const cl = db
        .prepare('SELECT client_id, client_name FROM clients WHERE client_id = ?')
        .get(String(clientId).trim()) as { client_id: string; client_name: string } | undefined;
      if (cl) {
        linkedClientId = cl.client_id;
        linkedClientName = cl.client_name;
      }
      if (caseId) {
        const cs = db
          .prepare('SELECT case_id, application_id, case_status FROM cases WHERE case_id = ? AND client_id = ?')
          .get(String(caseId).trim(), linkedClientId) as
          | { case_id: string; application_id: string; case_status: string }
          | undefined;
        if (cs) {
          if (cs.case_status === 'COMPLETED') {
            res.status(403).json({
              error: `Case ${cs.case_id} is marked Completed and locked.`,
            });
            return;
          }
          linkedCaseId = cs.case_id;
          linkedAppId = cs.application_id;
        }
      }
    }

    const dupTx = db
      .prepare(
        `SELECT id FROM transactions
         WHERE status != 'DELETED'
           AND tx_date = ?
           AND direction = 'INCOME'
           AND entry_type = ?
           AND COALESCE(case_id, '') = COALESCE(?, '')
           AND COALESCE(walkin_name, '') = COALESCE(?, '')
           AND amount = ?
           AND payment_method = ?
           AND description = ?`
      )
      .get(cleanDate, entryType, linkedCaseId, cleanWalkinName, cleanAmt, paymentMethod, cleanDesc) as
      | { id: number }
      | undefined;
    if (dupTx && !req.body?.confirmDuplicate) {
      res.status(409).json({
        error: `Potential duplicate transaction detected (matches #${dupTx.id}). Add a distinct Reference Number or adjust description if intentional.`,
      });
      return;
    }

    let accountAffected = `Office ${paymentMethod}`;
    if (entryType === 'CEO Funds Received') accountAffected = `Office ${paymentMethod} + CEO Payable`;
    else if (entryType === 'Manager Funds Received') accountAffected = `Office ${paymentMethod} + Manager Payable`;

    const actor = req.user!.username;
    const now = new Date().toISOString();

    const createdTx = db.transaction(() => {
      const info = db
        .prepare(
          `INSERT INTO transactions (
            tx_date, direction, entry_type, client_id, client_name, walkin_name, case_id, application_id,
            description, other_charges_description, amount, paid_by, client_account_portion,
            company_account_portion, company_account_type, payment_method, account_affected,
            receivable_created, receivable_recovered, reference_number, remarks, payment_purpose, status,
            created_by, created_at
          ) VALUES (?, 'INCOME', ?, ?, ?, ?, ?, ?, ?, NULL, ?, NULL, 0, 0, NULL, ?, ?, 0, 0, ?, ?, ?, 'ACTIVE', ?, ?)`
        )
        .run(
          cleanDate,
          entryType,
          linkedClientId,
          linkedClientName,
          cleanWalkinName,
          linkedCaseId,
          linkedAppId,
          cleanDesc,
          cleanAmt,
          paymentMethod,
          accountAffected,
          cleanRef,
          cleanRemarks,
          effectivePaymentPurpose,
          actor,
          now
        );

      if (linkedCaseId) {
        recomputeAndValidateCaseLedger(linkedCaseId);
      }
      syncDailyBalancesSnapshot();

      const saved = db.prepare('SELECT * FROM transactions WHERE id = ?').get(info.lastInsertRowid);
      writeAuditLog({
        entityType: 'TRANSACTION',
        entityId: String(info.lastInsertRowid),
        action: 'INCOME_RECORDED',
        newValues: mapTxRow(saved as never),
        performedBy: actor,
      });
      return mapTxRow(saved as never);
    })();

    res.status(201).json({ transaction: createdTx });
  }
);

app.post(
  '/api/transactions/expense',
  requireAuth,
  requirePermission('accounts', 'Add'),
  (req: AuthenticatedRequest, res) => {
    const {
      txDate,
      entryType,
      clientId,
      caseId,
      walkinName,
      expenseScope,
      paymentPurpose,
      description,
      otherChargesDescription,
      amount,
      additionalCharges,
      paidBy,
      paymentMethod,
      referenceNumber,
      remarks,
      authorizedAdjustment,
      adjustmentReason,
    } = req.body || {};

    const mandatoryTaxCaseTypes: ExpenseType[] = ['Gain Tax', 'Advance Tax'];
    const additionalFeeCaseTypes: ExpenseType[] = [
      'Registration Fee',
      'Application Fee',
      'Verification Fee',
      'Other Charges',
    ];
    const companyOrFlexibleTypes: ExpenseType[] = [
      'Stamp Duty',
      'Filer Fee',
      'Office Expense',
      'CEO Repayment',
      'Manager Repayment',
      'Other Expense',
    ];
    const validTypes = [
      ...mandatoryTaxCaseTypes,
      ...additionalFeeCaseTypes,
      ...companyOrFlexibleTypes,
    ];
    if (!validTypes.includes(entryType)) {
      res.status(400).json({ error: 'Invalid Expense Type.' });
      return;
    }

    const cleanDate = String(txDate || todayISO()).trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
      res.status(400).json({ error: 'Valid Date (YYYY-MM-DD) is required.' });
      return;
    }

    const cleanAmt = roundMoney(Number(amount));
    if (!Number.isFinite(cleanAmt) || cleanAmt <= 0) {
      res.status(400).json({ error: 'Amount must be greater than zero.' });
      return;
    }

    const rawExtra =
      entryType === 'Stamp Duty' && additionalCharges !== undefined && additionalCharges !== ''
        ? Number(additionalCharges)
        : 0;
    const cleanAdditionalCharges = roundMoney(rawExtra);
    if (!Number.isFinite(cleanAdditionalCharges) || cleanAdditionalCharges < 0) {
      res.status(400).json({ error: 'Additional Charges cannot be negative.' });
      return;
    }
    const baseChargeAmount =
      entryType === 'Stamp Duty' ? roundMoney(cleanAmt - cleanAdditionalCharges) : cleanAmt;
    if (entryType === 'Stamp Duty' && baseChargeAmount <= 0) {
      res.status(400).json({ error: 'Stamp Duty base amount must be greater than zero.' });
      return;
    }

    const cleanDesc = String(description || '').trim();
    if (!cleanDesc) {
      res.status(400).json({ error: 'Description is required.' });
      return;
    }

    const cleanWalkinName = walkinName ? String(walkinName).trim() : null;
    const cleanRef = referenceNumber ? String(referenceNumber).trim() : null;
    const cleanRemarks = remarks ? String(remarks).trim() : null;
    const cleanOtherDesc = otherChargesDescription ? String(otherChargesDescription).trim() : null;

    if (cleanRef) {
      const dupRef = db
        .prepare(
          `SELECT id FROM transactions WHERE reference_number = ? AND status != 'DELETED'`
        )
        .get(cleanRef) as { id: number } | undefined;
      if (dupRef) {
        res.status(409).json({
          error: `Duplicate Reference/Receipt Number "${cleanRef}" already exists on transaction #${dupRef.id}.`,
        });
        return;
      }
    }

    const validSources = ['Office Account', 'CEO Account', 'Manager Account'];
    if (!validSources.includes(paidBy)) {
      res.status(400).json({
        error: 'Paid By must be Office Account, CEO Account, or Manager Account.',
      });
      return;
    }

    if ((entryType === 'CEO Repayment' || entryType === 'Manager Repayment') && paidBy !== 'Office Account') {
      res.status(400).json({ error: `${entryType} must be paid from Office Account (Cash or Bank).` });
      return;
    }

    const effectiveMethod: 'Cash' | 'Bank' | 'Direct' =
      paidBy === 'CEO Account' || paidBy === 'Manager Account'
        ? 'Direct'
        : paymentMethod === 'Cash' || paymentMethod === 'Bank'
          ? paymentMethod
          : (null as never);

    if (!effectiveMethod) {
      res.status(400).json({ error: 'Payment Method (Cash or Bank) is required for Office Account.' });
      return;
    }

    const isRegisteredStampDuty =
      entryType === 'Stamp Duty' &&
      expenseScope !== 'WALKIN' &&
      (expenseScope === 'REGISTERED' || Boolean(clientId || caseId));
    const isRegisteredFilerFee =
      entryType === 'Filer Fee' && expenseScope === 'REGISTERED' && Boolean(clientId || caseId);
    const isAdditionalFeeCaseType = additionalFeeCaseTypes.includes(entryType);
    const isCaseLinkedExpense =
      mandatoryTaxCaseTypes.includes(entryType) ||
      isAdditionalFeeCaseType ||
      isRegisteredStampDuty ||
      isRegisteredFilerFee;

    let linkedClientId: string | null = null;
    let linkedClientName: string | null = null;
    let linkedCaseId: string | null = null;
    let linkedAppId: string | null = null;
    let effectivePaymentPurpose: 'ORIGINAL_GRAND_TOTAL' | 'ADDITIONAL_EXPENSE' | null = null;

    if (isCaseLinkedExpense) {
      if (!clientId || !caseId) {
        res.status(400).json({
          error: `Client ID and Case ID are mandatory for ${entryType}.`,
        });
        return;
      }
      const caseRow = db
        .prepare(
          `SELECT c.*, cl.client_name
           FROM cases c
           JOIN clients cl ON c.client_id = cl.client_id
           WHERE c.case_id = ? AND c.client_id = ?`
        )
        .get(String(caseId).trim(), String(clientId).trim()) as
        | {
            case_id: string;
            application_id: string;
            client_id: string;
            case_status: string;
            budgeted_optional_fees?: number | null;
            client_name: string;
          }
        | undefined;
      if (!caseRow) {
        res.status(400).json({
          error: 'Selected Case ID does not belong to the selected Client ID.',
        });
        return;
      }

      const isLockedMandatoryTaxOrFiler =
        mandatoryTaxCaseTypes.includes(entryType) ||
        isRegisteredStampDuty ||
        isRegisteredFilerFee;
      if (caseRow.case_status === 'COMPLETED' && isLockedMandatoryTaxOrFiler) {
        res.status(403).json({
          error: `Case ${caseRow.case_id} is marked Completed. ${entryType} is permanently locked on Completed cases.`,
        });
        return;
      }

      if (isAdditionalFeeCaseType) {
        if (caseRow.case_status === 'COMPLETED') {
          effectivePaymentPurpose = 'ADDITIONAL_EXPENSE';
        } else if (paymentPurpose === 'ADDITIONAL_EXPENSE') {
          effectivePaymentPurpose = 'ADDITIONAL_EXPENSE';
        } else if (paymentPurpose === 'ORIGINAL_GRAND_TOTAL') {
          effectivePaymentPurpose = 'ORIGINAL_GRAND_TOTAL';
        } else {
          // Auto-classify when omitted: if original case had zero budgeted optional fees, treat as Additional Client Expense
          const budgetedOpt = roundMoney(caseRow.budgeted_optional_fees ?? 0);
          effectivePaymentPurpose = budgetedOpt <= 0 ? 'ADDITIONAL_EXPENSE' : 'ORIGINAL_GRAND_TOTAL';
        }
      }

      linkedClientId = caseRow.client_id;
      linkedClientName = caseRow.client_name;
      linkedCaseId = caseRow.case_id;
      linkedAppId = caseRow.application_id;
    } else if (entryType === 'Filer Fee' && !cleanWalkinName) {
      res.status(400).json({
        error: 'Person Name / Short Identification is required for Walk-in / Unregistered Filer Fee.',
      });
      return;
    }

    // Duplicate transaction check
    const dupTx = db
      .prepare(
        `SELECT id FROM transactions
         WHERE status != 'DELETED'
           AND tx_date = ?
           AND direction = 'EXPENSE'
           AND entry_type = ?
           AND COALESCE(case_id, '') = COALESCE(?, '')
           AND COALESCE(walkin_name, '') = COALESCE(?, '')
           AND amount = ?
           AND payment_method = ?
           AND description = ?`
      )
      .get(
        cleanDate,
        entryType,
        linkedCaseId,
        cleanWalkinName,
        cleanAmt,
        effectiveMethod,
        cleanDesc
      ) as { id: number } | undefined;
    if (dupTx) {
      res.status(409).json({
        error: `Potential duplicate expense detected (matches #${dupTx.id}).`,
      });
      return;
    }

    const actor = req.user!.username;
    const now = new Date().toISOString();

    try {
      const createdTx = db.transaction(() => {
        // Section 11: Validate available Office Cash / Office Bank balance before recording
        const balancesAsOfDate = computeGlobalAccountBalances(cleanDate);
        const currentBalances = computeGlobalAccountBalances();

        if (paidBy === 'Office Account') {
          const balCheck = validateOfficeAccountBalance({
            paidBy,
            paymentMethod: effectiveMethod,
            amount: cleanAmt,
            availableCash: Math.min(balancesAsOfDate.officeCash, currentBalances.officeCash),
            availableBank: Math.min(balancesAsOfDate.officeBank, currentBalances.officeBank),
          });
          if (!balCheck.ok) {
            throw new Error(balCheck.error);
          }
        }

        let accountAffected =
          paidBy === 'Office Account' ? `Office Account (${effectiveMethod})` : paidBy;

        const shouldValidateCasePayable =
          mandatoryTaxCaseTypes.includes(entryType) ||
          isRegisteredStampDuty ||
          isAdditionalFeeCaseType;

        if (shouldValidateCasePayable && linkedCaseId) {
          const caseWithFin = mapCaseRow(
            db
              .prepare(
                `SELECT c.*, cl.client_name FROM cases c JOIN clients cl ON c.client_id = cl.client_id WHERE c.case_id = ?`
              )
              .get(linkedCaseId) as never,
            true
          );
          const payableInfo = getCaseChargePayableInfo(caseWithFin, entryType);
          let adjustmentAuditMeta: Record<string, unknown> | null = null;
          if (payableInfo) {
            const chargeCheck = validateCaseChargePayment({
              payableInfo,
              amount: baseChargeAmount,
              isAdmin: req.user!.role === 'ADMIN',
              authorizedAdjustment: Boolean(authorizedAdjustment),
              adjustmentReason: adjustmentReason ? String(adjustmentReason) : '',
            });
            if (!chargeCheck.ok) {
              throw new Error(chargeCheck.error);
            }
            if (
              chargeCheck.isAdjustment ||
              (payableInfo.isMandatoryTax &&
                Math.abs(baseChargeAmount - payableInfo.remainingBalance) > 0.001)
            ) {
              adjustmentAuditMeta = {
                caseId: linkedCaseId,
                entryType,
                recordedCaseAmount: payableInfo.recordedAmount,
                alreadyPaidBefore: payableInfo.alreadyPaid,
                remainingBalanceBefore: payableInfo.remainingBalance,
                submittedAmount: baseChargeAmount,
                additionalCharges: cleanAdditionalCharges,
                totalPayment: cleanAmt,
                authorizedAdjustment: chargeCheck.isAdjustment,
                reason: adjustmentReason
                  ? String(adjustmentReason).trim()
                  : 'Partial payment adjustment from auto-retrieved balance',
              };
            }
          }

          if (adjustmentAuditMeta) {
            writeAuditLog({
              entityType: 'TRANSACTION',
              entityId: linkedCaseId,
              action: Boolean(authorizedAdjustment)
                ? 'AUTHORIZED_TAX_ADJUSTMENT'
                : 'TAX_AMOUNT_MODIFIED',
              oldValues: {
                recordedCaseAmount: adjustmentAuditMeta.recordedCaseAmount,
                alreadyPaidBefore: adjustmentAuditMeta.alreadyPaidBefore,
                expectedPayableRemaining: adjustmentAuditMeta.remainingBalanceBefore,
              },
              newValues: adjustmentAuditMeta,
              performedBy: actor,
            });
          }
        } else {
          if (entryType === 'CEO Repayment') {
            if (cleanAmt > currentBalances.ceoPayable + 0.001) {
              throw new Error(
                `CEO Repayment (PKR ${cleanAmt}) exceeds outstanding CEO Payable Balance (PKR ${currentBalances.ceoPayable}).`
              );
            }
            accountAffected = `Office ${effectiveMethod} → CEO Payable`;
          } else if (entryType === 'Manager Repayment') {
            if (cleanAmt > currentBalances.managerPayable + 0.001) {
              throw new Error(
                `Manager Repayment (PKR ${cleanAmt}) exceeds outstanding Manager Payable Balance (PKR ${currentBalances.managerPayable}).`
              );
            }
            accountAffected = `Office ${effectiveMethod} → Manager Payable`;
          } else if (paidBy === 'Office Account') {
            accountAffected = `Office ${effectiveMethod}`;
          }
        }

        const info = db
          .prepare(
            `INSERT INTO transactions (
              tx_date, direction, entry_type, client_id, client_name, walkin_name, case_id, application_id,
              description, other_charges_description, amount, paid_by, client_account_portion,
              company_account_portion, company_account_type, payment_method, account_affected,
              receivable_created, receivable_recovered, reference_number, remarks, payment_purpose,
              additional_charges, status, created_by, created_at
            ) VALUES (?, 'EXPENSE', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, 0, 0, ?, ?, ?, ?, 'ACTIVE', ?, ?)`
          )
          .run(
            cleanDate,
            entryType,
            linkedClientId,
            linkedClientName,
            cleanWalkinName,
            linkedCaseId,
            linkedAppId,
            cleanDesc,
            entryType === 'Other Charges' ? cleanOtherDesc : null,
            cleanAmt,
            paidBy,
            cleanAmt,
            paidBy,
            effectiveMethod,
            accountAffected,
            cleanRef,
            cleanRemarks,
            effectivePaymentPurpose,
            cleanAdditionalCharges,
            actor,
            now
          );

        const timelineCheck = validateOfficeCashBankRunningBalances(getAllActiveTransactions());
        if (!timelineCheck.ok) {
          throw new Error(timelineCheck.error);
        }

        if (linkedCaseId) {
          recomputeAndValidateCaseLedger(linkedCaseId);
        }
        syncDailyBalancesSnapshot();

        const saved = db.prepare('SELECT * FROM transactions WHERE id = ?').get(info.lastInsertRowid);
        writeAuditLog({
          entityType: 'TRANSACTION',
          entityId: String(info.lastInsertRowid),
          action: 'EXPENSE_RECORDED',
          newValues: mapTxRow(saved as never),
          performedBy: actor,
        });
        const updatedCaseRow = linkedCaseId
          ? db
              .prepare(
                `SELECT c.*, cl.client_name FROM cases c JOIN clients cl ON c.client_id = cl.client_id WHERE c.case_id = ?`
              )
              .get(linkedCaseId)
          : undefined;
        return {
          transaction: mapTxRow(saved as never),
          updatedCase: updatedCaseRow
            ? mapCaseRow(updatedCaseRow as never, hasFinancialAccess(req.user!.permissions, req.user!.role))
            : undefined,
        };
      })();

      res.status(201).json(createdTx);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to record expense.';
      res.status(400).json({ error: msg });
    }
  }
);

app.post('/api/transactions/transfer', requireAuth, (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  if (
    !hasModulePermission(user, 'financialAccounts', 'Add') &&
    !hasModulePermission(user, 'accounts', 'Add')
  ) {
    res.status(403).json({ error: 'Not authorized to record Cash / Bank transfers.' });
    return;
  }

  const { txDate, transferType, amount, referenceNumber, remarks } = req.body || {};
  if (transferType !== 'Cash to Bank' && transferType !== 'Bank to Cash') {
    res.status(400).json({ error: 'Transfer Type must be Cash to Bank or Bank to Cash.' });
    return;
  }

  const cleanDate = String(txDate || todayISO()).trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
    res.status(400).json({ error: 'Valid Date (YYYY-MM-DD) is required.' });
    return;
  }
  const cleanAmt = roundMoney(Number(amount));
  if (!Number.isFinite(cleanAmt) || cleanAmt <= 0) {
    res.status(400).json({ error: 'Transfer amount must be greater than zero.' });
    return;
  }

  const balancesAsOfDate = computeGlobalAccountBalances(cleanDate);
  const currentBalances = computeGlobalAccountBalances();
  const availCash = Math.min(balancesAsOfDate.officeCash, currentBalances.officeCash);
  const availBank = Math.min(balancesAsOfDate.officeBank, currentBalances.officeBank);

  if (transferType === 'Cash to Bank' && cleanAmt > availCash + 0.001) {
    res.status(400).json({
      error: `Insufficient Office Cash balance for transfer. Available: PKR ${availCash}, Required: PKR ${cleanAmt}.`,
    });
    return;
  }
  if (transferType === 'Bank to Cash' && cleanAmt > availBank + 0.001) {
    res.status(400).json({
      error: `Insufficient Office Bank balance for transfer. Available: PKR ${availBank}, Required: PKR ${cleanAmt}.`,
    });
    return;
  }

  const cleanRef = referenceNumber ? String(referenceNumber).trim() : null;
  if (cleanRef) {
    const dupRef = db
      .prepare(`SELECT id FROM transactions WHERE reference_number = ? AND status != 'DELETED'`)
      .get(cleanRef);
    if (dupRef) {
      res.status(409).json({ error: `Duplicate Reference Number "${cleanRef}".` });
      return;
    }
  }

  const now = new Date().toISOString();
  const actor = user.username;
  const desc =
    transferType === 'Cash to Bank'
      ? 'Internal Transfer: Office Cash deposited to Office Bank'
      : 'Internal Transfer: Office Bank withdrawn to Office Cash';

  try {
    const savedTx = db.transaction(() => {
      const info = db
        .prepare(
          `INSERT INTO transactions (
            tx_date, direction, entry_type, client_id, client_name, walkin_name, case_id, application_id,
            description, other_charges_description, amount, paid_by, client_account_portion,
            company_account_portion, company_account_type, payment_method, account_affected,
            receivable_created, receivable_recovered, reference_number, remarks, status,
            created_by, created_at
          ) VALUES (?, 'TRANSFER', ?, NULL, NULL, NULL, NULL, NULL, ?, NULL, ?, NULL, 0, 0, NULL, 'Direct', ?, 0, 0, ?, ?, 'ACTIVE', ?, ?)`
        )
        .run(
          cleanDate,
          transferType,
          desc,
          cleanAmt,
          transferType === 'Cash to Bank' ? 'Office Cash → Office Bank' : 'Office Bank → Office Cash',
          cleanRef,
          remarks ? String(remarks).trim() : null,
          actor,
          now
        );

      const timelineCheck = validateOfficeCashBankRunningBalances(getAllActiveTransactions());
      if (!timelineCheck.ok) {
        throw new Error(timelineCheck.error);
      }
      syncDailyBalancesSnapshot();

      const saved = db.prepare('SELECT * FROM transactions WHERE id = ?').get(info.lastInsertRowid);
      writeAuditLog({
        entityType: 'TRANSACTION',
        entityId: String(info.lastInsertRowid),
        action: 'INTERNAL_TRANSFER_RECORDED',
        newValues: mapTxRow(saved as never),
        performedBy: actor,
      });
      return mapTxRow(saved as never);
    })();

    res.status(201).json({ transaction: savedTx });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Internal transfer failed.' });
  }
});

app.get(
  '/api/transactions',
  requireAuth,
  requirePermission('transactionLedger', 'View'),
  (req: AuthenticatedRequest, res) => {
    const q = String(req.query.q || '').trim().toLowerCase();
    const date = String(req.query.date || '').trim();
    const includeDeleted = req.query.includeDeleted !== 'false';

    let txs = getAllTransactions(includeDeleted);
    if (date) {
      txs = txs.filter((t) => t.txDate === date);
    }
    if (q) {
      txs = txs.filter(
        (t) =>
          (t.clientId || '').toLowerCase().includes(q) ||
          (t.clientName || '').toLowerCase().includes(q) ||
          (t.walkinName || '').toLowerCase().includes(q) ||
          (t.caseId || '').toLowerCase().includes(q) ||
          (t.applicationId || '').toLowerCase().includes(q) ||
          t.description.toLowerCase().includes(q) ||
          t.entryType.toLowerCase().includes(q) ||
          (t.referenceNumber || '').toLowerCase().includes(q)
      );
    }

    res.json({ transactions: txs });
  }
);

// Admin-only Transaction Correction
app.patch('/api/transactions/:id', requireAuth, requireAdmin, (req: AuthenticatedRequest, res) => {
  const txId = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM transactions WHERE id = ?').get(txId);
  if (!existing) {
    res.status(404).json({ error: 'Transaction not found.' });
    return;
  }

  const oldMapped = mapTxRow(existing as never);
  if (oldMapped.status === 'DELETED') {
    res.status(400).json({ error: 'Cannot edit a soft-deleted transaction.' });
    return;
  }
  if (oldMapped.caseId) {
    const linkedCase = db
      .prepare('SELECT case_status FROM cases WHERE case_id = ?')
      .get(oldMapped.caseId) as { case_status: string } | undefined;
    if (
      linkedCase?.case_status === 'COMPLETED' &&
      oldMapped.paymentPurpose !== 'ADDITIONAL_EXPENSE'
    ) {
      res.status(403).json({
        error: `Transaction belongs to Completed case ${oldMapped.caseId} and is locked. An Administrator must perform an exceptional reopen on the case before modifying its original tax or grand total entries.`,
      });
      return;
    }
  }

  const {
    txDate,
    amount,
    additionalCharges,
    description,
    otherChargesDescription,
    paymentMethod,
    referenceNumber,
    remarks,
    reason,
    expectedModifiedAt,
  } = req.body || {};

  const currentVersion = oldMapped.modifiedAt || oldMapped.createdAt;
  if (expectedModifiedAt && currentVersion !== expectedModifiedAt) {
    res.status(409).json({
      error: 'This transaction was modified elsewhere. Refresh the ledger before applying corrections.',
    });
    return;
  }

  const cleanReason = String(reason || '').trim();
  if (!cleanReason) {
    res.status(400).json({ error: 'A correction reason is required for the audit log.' });
    return;
  }

  const nextDate = txDate ? String(txDate).trim() : oldMapped.txDate;
  const nextAmount = amount !== undefined ? roundMoney(Number(amount)) : oldMapped.amount;
  const nextAdditionalCharges =
    oldMapped.entryType === 'Stamp Duty'
      ? additionalCharges !== undefined
        ? roundMoney(Number(additionalCharges || 0))
        : roundMoney(oldMapped.additionalCharges || 0)
      : 0;
  const nextDesc = description !== undefined ? String(description).trim() : oldMapped.description;
  const nextOtherDesc =
    otherChargesDescription !== undefined
      ? String(otherChargesDescription || '').trim() || null
      : oldMapped.otherChargesDescription;
  const nextMethod =
    paymentMethod && oldMapped.paymentMethod !== 'Direct'
      ? (paymentMethod as 'Cash' | 'Bank')
      : oldMapped.paymentMethod;
  const nextRef =
    referenceNumber !== undefined ? String(referenceNumber || '').trim() || null : oldMapped.referenceNumber;
  const nextRemarks =
    remarks !== undefined ? String(remarks || '').trim() || null : oldMapped.remarks;

  if (!Number.isFinite(nextAmount) || nextAmount <= 0) {
    res.status(400).json({ error: 'Amount must be greater than zero.' });
    return;
  }
  if (!Number.isFinite(nextAdditionalCharges) || nextAdditionalCharges < 0) {
    res.status(400).json({ error: 'Additional Charges cannot be negative.' });
    return;
  }
  if (oldMapped.entryType === 'Stamp Duty' && roundMoney(nextAmount - nextAdditionalCharges) <= 0) {
    res.status(400).json({ error: 'Stamp Duty base amount must remain greater than zero.' });
    return;
  }
  if (!nextDesc) {
    res.status(400).json({ error: 'Description cannot be empty.' });
    return;
  }

  if (nextRef) {
    const dupRef = db
      .prepare(
        `SELECT id FROM transactions WHERE reference_number = ? AND id != ? AND status != 'DELETED'`
      )
      .get(nextRef, txId) as { id: number } | undefined;
    if (dupRef) {
      res.status(409).json({ error: `Duplicate Reference Number "${nextRef}" on #${dupRef.id}.` });
      return;
    }
  }

  const addChgNote =
    oldMapped.entryType === 'Stamp Duty' &&
    Math.abs((oldMapped.additionalCharges || 0) - nextAdditionalCharges) > 0.001
      ? `, Add'l Charges: ${oldMapped.additionalCharges || 0} → ${nextAdditionalCharges}`
      : '';
  const correctionSummary = `Reason: ${cleanReason} (Amount: ${oldMapped.amount} → ${nextAmount}${addChgNote}, Date: ${oldMapped.txDate} → ${nextDate})`;
  const actor = req.user!.username;
  const now = new Date().toISOString();

  try {
    const updatedTx = db.transaction(() => {
      db.prepare(
        `UPDATE transactions
         SET tx_date = ?, amount = ?, additional_charges = ?, description = ?, other_charges_description = ?,
             payment_method = ?, reference_number = ?, remarks = ?, status = 'CORRECTED',
             correction_details = ?, modified_by = ?, modified_at = ?
         WHERE id = ?`
      ).run(
        nextDate,
        nextAmount,
        nextAdditionalCharges,
        nextDesc,
        nextOtherDesc,
        nextMethod,
        nextRef,
        nextRemarks,
        correctionSummary,
        actor,
        now,
        txId
      );

      if (oldMapped.caseId) {
        recomputeAndValidateCaseLedger(oldMapped.caseId);
      }

      const timelineCheck = validateOfficeCashBankRunningBalances(getAllActiveTransactions());
      if (!timelineCheck.ok) {
        throw new Error(timelineCheck.error);
      }
      syncDailyBalancesSnapshot();

      const newRow = db.prepare('SELECT * FROM transactions WHERE id = ?').get(txId);
      const newMapped = mapTxRow(newRow as never);
      writeAuditLog({
        entityType: 'TRANSACTION',
        entityId: String(txId),
        action: 'TRANSACTION_CORRECTED',
        oldValues: oldMapped,
        newValues: newMapped,
        performedBy: actor,
      });
      return newMapped;
    })();

    res.json({ transaction: updatedTx });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Correction failed.';
    res.status(400).json({ error: msg });
  }
});

// Admin-only Soft Delete
app.delete('/api/transactions/:id', requireAuth, requireAdmin, (req: AuthenticatedRequest, res) => {
  const txId = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM transactions WHERE id = ?').get(txId);
  if (!existing) {
    res.status(404).json({ error: 'Transaction not found.' });
    return;
  }

  const oldMapped = mapTxRow(existing as never);
  if (oldMapped.status === 'DELETED') {
    res.status(400).json({ error: 'Transaction is already deleted.' });
    return;
  }
  if (oldMapped.caseId) {
    const linkedCase = db
      .prepare('SELECT case_status FROM cases WHERE case_id = ?')
      .get(oldMapped.caseId) as { case_status: string } | undefined;
    if (
      linkedCase?.case_status === 'COMPLETED' &&
      oldMapped.paymentPurpose !== 'ADDITIONAL_EXPENSE'
    ) {
      res.status(403).json({
        error: `Transaction belongs to Completed case ${oldMapped.caseId} and is locked. An Administrator must perform an exceptional reopen on the case before voiding its original tax or grand total entries.`,
      });
      return;
    }
  }

  const expectedModifiedAt = req.body?.expectedModifiedAt;
  const currentVersion = oldMapped.modifiedAt || oldMapped.createdAt;
  if (expectedModifiedAt && currentVersion !== expectedModifiedAt) {
    res.status(409).json({
      error: 'This transaction was modified elsewhere. Refresh the ledger before deleting.',
    });
    return;
  }

  const reason = String(req.body?.reason || req.query.reason || 'Voided by Administrator').trim();
  const actor = req.user!.username;
  const now = new Date().toISOString();

  try {
    const deletedTx = db.transaction(() => {
      db.prepare(
        `UPDATE transactions
         SET status = 'DELETED',
             correction_details = ?,
             modified_by = ?,
             modified_at = ?
         WHERE id = ?`
      ).run(`Soft Deleted: ${reason}`, actor, now, txId);

      if (oldMapped.caseId) {
        recomputeAndValidateCaseLedger(oldMapped.caseId);
      }

      const timelineCheck = validateOfficeCashBankRunningBalances(getAllActiveTransactions());
      if (!timelineCheck.ok) {
        throw new Error(timelineCheck.error);
      }
      syncDailyBalancesSnapshot();

      const updatedRow = db.prepare('SELECT * FROM transactions WHERE id = ?').get(txId);
      const newMapped = mapTxRow(updatedRow as never);
      writeAuditLog({
        entityType: 'TRANSACTION',
        entityId: String(txId),
        action: 'TRANSACTION_SOFT_DELETED',
        oldValues: oldMapped,
        newValues: newMapped,
        performedBy: actor,
      });
      return newMapped;
    })();

    res.json({ transaction: deletedTx });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Soft delete failed.';
    res.status(400).json({ error: msg });
  }
});

// ---------------- DASHBOARD, FINANCIAL ACCOUNTS & REPORTS ----------------

app.get(
  '/api/dashboard',
  requireAuth,
  requirePermission('dashboard', 'View'),
  (req: AuthenticatedRequest, res) => {
    const targetDate = String(req.query.date || todayISO()).trim();
    const user = req.user!;
    const includeFinancials = hasFinancialAccess(user.permissions, user.role);

    const txs = getAllActiveTransactions();
    const dailyBalance = computeDailyBalanceSummary(targetDate, txs);
    const gainHistory = computeDailyGainHistory(txs);
    const balances = computeGlobalAccountBalances();

    const todaysTxs = getAllTransactions(true).filter((t) => t.txDate === targetDate);

    // Cash + Bank combined receipts, expenses, and Today's Net Gain (excluding internal transfers & non-cash/bank direct entries)
    const todaysTotalReceipts = dailyBalance.totalReceipts;
    const todaysTotalExpenses = dailyBalance.totalPayments;
    const todaysNetGain = dailyBalance.netGain;
    const totalGainAllDays = gainHistory.totalGainAllDays;

    const caseRows = db
      .prepare(
        `SELECT c.*, cl.client_name FROM cases c JOIN clients cl ON c.client_id = cl.client_id ORDER BY c.created_at DESC`
      )
      .all() as never[];

    const mappedCases = caseRows.map((r) => mapCaseRow(r, true));

    const clientOutstandingList = mappedCases
      .filter((c) => c.financials && c.financials.clientBalance > 0)
      .map((c) => ({
        clientId: c.clientId,
        clientName: c.clientName,
        caseId: c.caseId,
        applicationId: c.applicationId,
        grandTotal: c.financials!.latestGrandTotal,
        originalClientPaid: c.financials!.originalClientPaid,
        additionalClientExpenses: c.financials!.additionalClientExpenses,
        additionalExpensePaid: c.financials!.additionalExpensePaid,
        clientPaid: c.financials!.clientPaid,
        clientBalance: c.financials!.clientBalance,
      }));

    const recentActivities = db
      .prepare('SELECT * FROM audit_logs ORDER BY id DESC LIMIT 15')
      .all()
      .map((a: any) => ({
        id: a.id,
        entityType: a.entity_type,
        entityId: a.entity_id,
        action: a.action,
        oldValues: a.old_values,
        newValues: a.new_values,
        performedBy: a.performed_by,
        performedAt: a.performed_at,
      }));

    res.json({
      date: targetDate,
      financialsVisible: includeFinancials,
      kpis: includeFinancials
        ? {
            todaysTotalReceipts,
            todaysTotalExpenses,
            todaysNetGain,
            totalGainAllDays,
            totalClientOutstanding: balances.totalClientOutstanding,
            officeCashBalance: balances.officeCash,
            officeBankBalance: balances.officeBank,
            combinedCashBankBalance: roundMoney(balances.officeCash + balances.officeBank),
            ceoPayableBalance: balances.ceoPayable,
            managerPayableBalance: balances.managerPayable,
          }
        : null,
      dailyBalance: includeFinancials ? dailyBalance : null,
      clientOutstandingList: includeFinancials ? clientOutstandingList : [],
      todaysTransactions: includeFinancials ? todaysTxs : [],
      recentActivities,
    });
  }
);

app.get(
  '/api/dashboard/gain-history',
  requireAuth,
  requirePermission('dashboard', 'View'),
  (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const includeFinancials = hasFinancialAccess(user.permissions, user.role);
    if (!includeFinancials) {
      res.status(403).json({ error: 'Financial permissions are required to view Daily Gain History.' });
      return;
    }

    const { days, totalGainAllDays } = syncDailyBalancesSnapshot();
    const balances = computeGlobalAccountBalances();

    res.json({
      days,
      totalGainAllDays,
      currentCashBalance: balances.officeCash,
      currentBankBalance: balances.officeBank,
      combinedBalance: roundMoney(balances.officeCash + balances.officeBank),
    });
  }
);

app.get(
  '/api/dashboard/gain-history/:date',
  requireAuth,
  requirePermission('dashboard', 'View'),
  (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const includeFinancials = hasFinancialAccess(user.permissions, user.role);
    if (!includeFinancials) {
      res.status(403).json({ error: 'Financial permissions are required to view Daily Gain details.' });
      return;
    }

    const targetDate = String(req.params.date || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(targetDate)) {
      res.status(400).json({ error: 'Valid Date (YYYY-MM-DD) is required.' });
      return;
    }

    const active = getAllActiveTransactions();
    const dailyBalance = computeDailyBalanceSummary(targetDate, active);
    const transactions = getAllTransactions(true).filter((t) => t.txDate === targetDate);

    res.json({
      date: targetDate,
      dailyBalance,
      transactions,
    });
  }
);

app.get(
  '/api/financial-accounts',
  requireAuth,
  requirePermission('financialAccounts', 'View'),
  (_req, res) => {
    const balances = computeGlobalAccountBalances();
    const caseRows = db
      .prepare(
        `SELECT c.*, cl.client_name FROM cases c JOIN clients cl ON c.client_id = cl.client_id ORDER BY c.created_at DESC`
      )
      .all() as never[];
    const caseLedgers = caseRows.map((r) => {
      const c = mapCaseRow(r, true);
      return {
        caseId: c.caseId,
        applicationId: c.applicationId,
        clientId: c.clientId,
        clientName: c.clientName,
        mouza: c.mouza,
        grandTotal: c.financials!.latestGrandTotal,
        originalClientPaid: c.financials!.originalClientPaid,
        additionalClientExpenses: c.financials!.additionalClientExpenses,
        additionalExpensePaid: c.financials!.additionalExpensePaid,
        clientPaid: c.financials!.clientPaid,
        expensesPaidByOffice: c.financials!.totalExpensesPaid,
        companyProfit: c.financials!.companyProfit,
        clientBalance: c.financials!.clientBalance,
      };
    });

    const txs = getAllTransactions(false);
    const fySetting = db
      .prepare('SELECT value FROM settings WHERE key = ?')
      .get('financial_year_closing_date') as { value: string } | undefined;

    res.json({
      balances,
      caseLedgers,
      financialYearClosingDate: fySetting?.value || '2027-06-30',
      ceoLedger: txs.filter(
        (t) =>
          t.entryType === 'CEO Funds Received' ||
          t.entryType === 'CEO Repayment' ||
          t.paidBy === 'CEO Account' ||
          t.companyAccountType === 'CEO Account'
      ),
      managerLedger: txs.filter(
        (t) =>
          t.entryType === 'Manager Funds Received' ||
          t.entryType === 'Manager Repayment' ||
          t.paidBy === 'Manager Account' ||
          t.companyAccountType === 'Manager Account'
      ),
      officeCashBankLedger: txs.filter(
        (t) => t.paymentMethod === 'Cash' || t.paymentMethod === 'Bank' || t.direction === 'TRANSFER'
      ),
    });
  }
);

// ---------------- PRINTABLE REPORTS ----------------

app.get(
  '/api/reports/daily',
  requireAuth,
  requirePermission('reports', 'View'),
  (req, res) => {
    const targetDate = String(req.query.date || todayISO()).trim();
    const allActive = getAllActiveTransactions();
    const allIncludingCorrectedAndDeleted = getAllTransactions(true).filter(
      (t) => t.txDate === targetDate
    );

    const activeForDate = allActive.filter((t) => t.txDate === targetDate);
    const dailyBalance = computeDailyBalanceSummary(targetDate, allActive);

    const clientFundsReceived = activeForDate.filter(
      (t) => t.direction === 'INCOME' && t.entryType === 'Client Payment'
    );
    const companyIncome = activeForDate.filter(
      (t) =>
        t.direction === 'INCOME' &&
        (t.entryType === 'Walking Client Income' ||
          t.entryType === 'Filer Fee Received' ||
          t.entryType === 'Other Company Income')
    );
    const officeExpenses = activeForDate.filter(
      (t) =>
        t.direction === 'EXPENSE' &&
        (t.entryType === 'Office Expense' ||
          t.entryType === 'Other Expense' ||
          t.entryType === 'Filer Fee')
    );
    const taxesAndFeesPaid = activeForDate.filter(
      (t) =>
        t.direction === 'EXPENSE' &&
        [
          'Gain Tax',
          'Advance Tax',
          'Stamp Duty',
          'Registration Fee',
          'Application Fee',
          'Verification Fee',
          'Other Charges',
        ].includes(t.entryType)
    );
    const ceoActivity = activeForDate.filter(
      (t) =>
        t.entryType === 'CEO Funds Received' ||
        t.entryType === 'CEO Repayment' ||
        t.paidBy === 'CEO Account' ||
        t.companyAccountType === 'CEO Account'
    );
    const managerActivity = activeForDate.filter(
      (t) =>
        t.entryType === 'Manager Funds Received' ||
        t.entryType === 'Manager Repayment' ||
        t.paidBy === 'Manager Account' ||
        t.companyAccountType === 'Manager Account'
    );
    const internalTransfers = activeForDate.filter((t) => t.direction === 'TRANSFER');

    res.json({
      date: targetDate,
      companyInfo: getCompanyInfo(),
      dailyBalance,
      dailyFinancialReceipt: {
        clientFundsReceived,
        companyIncome,
        officeExpenses,
        taxesAndFeesPaid,
        ceoActivity,
        managerActivity,
        internalTransfers,
        totals: {
          clientFundsReceivedTotal: roundMoney(
            clientFundsReceived.reduce((s, t) => s + t.amount, 0)
          ),
          companyIncomeTotal: roundMoney(companyIncome.reduce((s, t) => s + t.amount, 0)),
          officeExpensesTotal: roundMoney(officeExpenses.reduce((s, t) => s + t.amount, 0)),
          taxesAndFeesPaidTotal: roundMoney(taxesAndFeesPaid.reduce((s, t) => s + t.amount, 0)),
        },
      },
      dailyReportTransactions: allIncludingCorrectedAndDeleted,
    });
  }
);

// ---------------- SETTINGS, AUDIT LOG & BACKUP/RESTORE ----------------

app.get(
  '/api/settings',
  requireAuth,
  requirePermission('settings', 'View'),
  (req: AuthenticatedRequest, res) => {
    const fy = db
      .prepare('SELECT value, updated_by, updated_at FROM settings WHERE key = ?')
      .get('financial_year_closing_date') as
      | { value: string; updated_by: string; updated_at: string }
      | undefined;

    const q = String(req.query.q || '').trim().toLowerCase();
    const entityType = String(req.query.entityType || '').trim();

    let auditRows = db
      .prepare('SELECT * FROM audit_logs ORDER BY id DESC LIMIT 250')
      .all() as Array<{
      id: number;
      entity_type: string;
      entity_id: string;
      action: string;
      old_values: string | null;
      new_values: string | null;
      performed_by: string;
      performed_at: string;
    }>;

    if (entityType) {
      auditRows = auditRows.filter((a) => a.entity_type === entityType);
    }
    if (q) {
      auditRows = auditRows.filter(
        (a) =>
          a.action.toLowerCase().includes(q) ||
          a.entity_type.toLowerCase().includes(q) ||
          a.entity_id.toLowerCase().includes(q) ||
          a.performed_by.toLowerCase().includes(q) ||
          (a.old_values || '').toLowerCase().includes(q) ||
          (a.new_values || '').toLowerCase().includes(q)
      );
    }

    const auditLogs = auditRows.map((a) => ({
      id: a.id,
      entityType: a.entity_type,
      entityId: a.entity_id,
      action: a.action,
      oldValues: a.old_values,
      newValues: a.new_values,
      performedBy: a.performed_by,
      performedAt: a.performed_at,
    }));

    res.json({
      financialYearClosingDate: fy?.value || '2027-06-30',
      updatedBy: fy?.updated_by || 'SYSTEM',
      updatedAt: fy?.updated_at || '',
      companyInfo: getCompanyInfo(),
      systemSettings: getSystemSettings(),
      auditLogs,
      backups: req.user!.role === 'ADMIN' ? listBackups() : [],
    });
  }
);

app.put('/api/settings/financial-year', requireAuth, requireAdmin, (req: AuthenticatedRequest, res) => {
  const { closingDate } = req.body || {};
  const cleanDate = String(closingDate || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
    res.status(400).json({ error: 'Financial year closing date must be YYYY-MM-DD.' });
    return;
  }

  const prev = db
    .prepare('SELECT value FROM settings WHERE key = ?')
    .get('financial_year_closing_date') as { value: string } | undefined;
  const now = new Date().toISOString();

  db.prepare(
    `INSERT INTO settings (key, value, updated_by, updated_at)
     VALUES ('financial_year_closing_date', ?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at`
  ).run(cleanDate, req.user!.username, now);

  writeAuditLog({
    entityType: 'SETTINGS',
    entityId: 'financial_year_closing_date',
    action: 'FINANCIAL_YEAR_CLOSING_DATE_UPDATED',
    oldValues: { closingDate: prev?.value },
    newValues: { closingDate: cleanDate },
    performedBy: req.user!.username,
  });

  res.json({ financialYearClosingDate: cleanDate });
});

app.put('/api/settings/company', requireAuth, requireAdmin, (req: AuthenticatedRequest, res) => {
  const { companyName, registrationNumber, address, phone, email } = req.body || {};
  const cleanName = String(companyName || '').trim();
  if (!cleanName) {
    res.status(400).json({ error: 'Company Name is required.' });
    return;
  }

  const prev = getCompanyInfo();
  const next: CompanyInfo = {
    companyName: cleanName,
    registrationNumber: String(registrationNumber || '').trim(),
    address: String(address || '').trim(),
    phone: String(phone || '').trim(),
    email: String(email || '').trim(),
  };

  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO settings (key, value, updated_by, updated_at)
     VALUES ('company_info', ?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at`
  ).run(JSON.stringify(next), req.user!.username, now);

  writeAuditLog({
    entityType: 'SETTINGS',
    entityId: 'company_info',
    action: 'COMPANY_INFO_UPDATED',
    oldValues: prev,
    newValues: next,
    performedBy: req.user!.username,
  });

  res.json({ companyInfo: next });
});

app.put('/api/settings/system', requireAuth, requireAdmin, (req: AuthenticatedRequest, res) => {
  const { currencyLabel, singleSessionPerUser, dailyAutoBackup } = req.body || {};
  const prev = getSystemSettings();
  const next: SystemSettings = {
    currencyLabel: String(currencyLabel || prev.currencyLabel || 'PKR').trim() || 'PKR',
    inactivityTimeoutMinutes: 2, // Strictly enforced per Section 26
    singleSessionPerUser:
      typeof singleSessionPerUser === 'boolean' ? singleSessionPerUser : prev.singleSessionPerUser,
    dailyAutoBackup:
      typeof dailyAutoBackup === 'boolean' ? dailyAutoBackup : prev.dailyAutoBackup,
  };

  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO settings (key, value, updated_by, updated_at)
     VALUES ('system_settings', ?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at`
  ).run(JSON.stringify(next), req.user!.username, now);

  writeAuditLog({
    entityType: 'SETTINGS',
    entityId: 'system_settings',
    action: 'SYSTEM_SETTINGS_UPDATED',
    oldValues: prev,
    newValues: next,
    performedBy: req.user!.username,
  });

  res.json({ systemSettings: next });
});

app.post('/api/settings/change-password', requireAuth, (req: AuthenticatedRequest, res) => {
  const { currentPassword, newPassword, confirmPassword } = req.body || {};
  if (!currentPassword || !newPassword || !confirmPassword) {
    res.status(400).json({ error: 'Current password, new password, and confirmation are required.' });
    return;
  }
  if (String(newPassword).length < 6) {
    res.status(400).json({ error: 'New password must be at least 6 characters.' });
    return;
  }
  if (String(newPassword) !== String(confirmPassword)) {
    res.status(400).json({ error: 'New password and confirmation do not match.' });
    return;
  }

  const row = db.prepare('SELECT id, username, password_hash FROM users WHERE id = ?').get(req.user!.id) as
    | { id: number; username: string; password_hash: string }
    | undefined;
  if (!row || !verifySecret(String(currentPassword), row.password_hash)) {
    res.status(401).json({ error: 'Current password is incorrect.' });
    return;
  }

  const now = new Date().toISOString();
  db.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?').run(
    hashSecret(String(newPassword)),
    now,
    row.id
  );

  writeAuditLog({
    entityType: 'USER',
    entityId: row.username,
    action: 'OWN_PASSWORD_CHANGED',
    performedBy: row.username,
  });

  res.json({ message: 'Your password has been updated successfully.' });
});

app.get('/api/settings/backups', requireAuth, requireAdmin, (_req, res) => {
  res.json({ backups: listBackups() });
});

app.post('/api/settings/backups', requireAuth, requireAdmin, async (req: AuthenticatedRequest, res) => {
  try {
    const backup = await createDatabaseBackup('MANUAL', req.user!.username);
    res.status(201).json({ backup, backups: listBackups() });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to create backup.' });
  }
});

app.get('/api/settings/backups/:filename/download', requireAuth, requireAdmin, (req, res) => {
  try {
    const filePath = resolveBackupDownloadPath(req.params.filename);
    res.download(filePath, path.basename(filePath));
  } catch (err) {
    res.status(404).json({ error: err instanceof Error ? err.message : 'Backup not found.' });
  }
});

app.post(
  '/api/settings/backups/:filename/restore',
  requireAuth,
  requireAdmin,
  async (req: AuthenticatedRequest, res) => {
    try {
      const filePath = resolveBackupDownloadPath(req.params.filename);
      await restoreFromBackupFile(
        filePath,
        req.params.filename,
        req.user!.username,
        req.sessionTokenHash
      );
      res.json({
        message: `Database restored successfully from ${req.params.filename}. A safety pre-restore backup was saved.`,
        backups: listBackups(),
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Restore failed.' });
    }
  }
);

app.post(
  '/api/settings/backups/upload-restore',
  requireAuth,
  requireAdmin,
  async (req: AuthenticatedRequest, res) => {
    const { filename, base64Data } = req.body || {};
    if (!base64Data || typeof base64Data !== 'string') {
      res.status(400).json({ error: 'Backup file data is required.' });
      return;
    }
    try {
      await restoreUploadedBackupBase64(
        base64Data,
        String(filename || 'uploaded.db'),
        req.user!.username,
        req.sessionTokenHash
      );
      res.json({
        message: `Database restored successfully from uploaded file (${filename || 'backup.db'}).`,
        backups: listBackups(),
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Uploaded backup restore failed.' });
    }
  }
);

// ---------------- START SERVER & VITE MIDDLEWARE ----------------

async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const PORT = 3000;
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`ALD CoreLedger running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
