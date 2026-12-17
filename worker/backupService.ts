import type { BackupFileInfo } from '../src/shared/types.ts';
import { prepareAuditLogStmt, writeAuditLog } from './auth.ts';
import { syncDailyBalancesSnapshot } from './ledgerService.ts';

interface BackupPayload {
  format: 'ald-coreledger-d1-backup-v1';
  createdAt: string;
  tables: {
    users: Record<string, unknown>[];
    clients: Record<string, unknown>[];
    cases: Record<string, unknown>[];
    case_property_history?: Record<string, unknown>[];
    transactions: Record<string, unknown>[];
    daily_balances?: Record<string, unknown>[];
    settings: Record<string, unknown>[];
    audit_logs: Record<string, unknown>[];
  };
}

function safeBackupFilename(filename: string): string {
  const clean = filename.trim();
  if (!/^[a-zA-Z0-9._-]+\.json$/.test(clean) || clean.includes('..')) {
    throw new Error('Invalid backup filename.');
  }
  return clean;
}

function decodeBase64Utf8(base64Data: string): string {
  const binStr = atob(base64Data);
  const bytes = new Uint8Array(binStr.length);
  for (let i = 0; i < binStr.length; i++) {
    bytes[i] = binStr.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

async function buildSnapshotPayload(
  db: D1Database
): Promise<{ payloadJson: string; sizeBytes: number; createdAt: string }> {
  const createdAt = new Date().toISOString();
  const [
    usersRes,
    clientsRes,
    casesRes,
    propHistRes,
    txRes,
    dailyBalRes,
    settingsRes,
    auditRes,
  ] = await Promise.all([
    db.prepare('SELECT * FROM users ORDER BY id ASC').all<Record<string, unknown>>(),
    db.prepare('SELECT * FROM clients ORDER BY created_at ASC').all<Record<string, unknown>>(),
    db.prepare('SELECT * FROM cases ORDER BY created_at ASC').all<Record<string, unknown>>(),
    db.prepare('SELECT * FROM case_property_history ORDER BY id ASC').all<Record<string, unknown>>(),
    db.prepare('SELECT * FROM transactions ORDER BY id ASC').all<Record<string, unknown>>(),
    db.prepare('SELECT * FROM daily_balances ORDER BY tx_date ASC').all<Record<string, unknown>>(),
    db.prepare('SELECT * FROM settings ORDER BY key ASC').all<Record<string, unknown>>(),
    db.prepare('SELECT * FROM audit_logs ORDER BY id ASC').all<Record<string, unknown>>(),
  ]);

  const payload: BackupPayload = {
    format: 'ald-coreledger-d1-backup-v1',
    createdAt,
    tables: {
      users: usersRes.results || [],
      clients: clientsRes.results || [],
      cases: casesRes.results || [],
      case_property_history: propHistRes.results || [],
      transactions: txRes.results || [],
      daily_balances: dailyBalRes.results || [],
      settings: settingsRes.results || [],
      audit_logs: auditRes.results || [],
    },
  };

  const payloadJson = JSON.stringify(payload);
  const sizeBytes = new TextEncoder().encode(payloadJson).byteLength;
  return { payloadJson, sizeBytes, createdAt };
}

function validateBackupPayload(rawText: string): BackupPayload {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error('Uploaded file is not a valid JSON database backup.');
  }

  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Invalid backup structure.');
  }
  const obj = parsed as Partial<BackupPayload>;
  if (obj.format !== 'ald-coreledger-d1-backup-v1' || !obj.tables || typeof obj.tables !== 'object') {
    throw new Error('Unsupported backup format. Please upload a valid ALD CoreLedger .json backup.');
  }

  const requiredTables = ['users', 'clients', 'cases', 'transactions', 'settings', 'audit_logs'] as const;
  for (const tbl of requiredTables) {
    if (!Array.isArray(obj.tables[tbl])) {
      throw new Error(`Invalid backup schema: missing "${tbl}" table array.`);
    }
  }
  return obj as BackupPayload;
}

export async function createDatabaseBackup(
  db: D1Database,
  type: 'DAILY' | 'MANUAL' | 'PRE_RESTORE',
  actor: string
): Promise<BackupFileInfo> {
  const now = new Date();
  const datePart = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}-${String(
    now.getUTCDate()
  ).padStart(2, '0')}`;
  const timePart = `${String(now.getUTCHours()).padStart(2, '0')}${String(
    now.getUTCMinutes()
  ).padStart(2, '0')}${String(now.getUTCSeconds()).padStart(2, '0')}`;

  const filename =
    type === 'DAILY'
      ? `daily-${datePart}.json`
      : type === 'PRE_RESTORE'
        ? `pre-restore-${datePart}-${timePart}.json`
        : `manual-${datePart}-${timePart}.json`;

  const { payloadJson, sizeBytes, createdAt } = await buildSnapshotPayload(db);

  await db
    .prepare(
      `INSERT INTO backups (filename, backup_type, size_bytes, payload_json, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(filename) DO UPDATE SET
         backup_type = excluded.backup_type,
         size_bytes = excluded.size_bytes,
         payload_json = excluded.payload_json,
         created_by = excluded.created_by,
         created_at = excluded.created_at`
    )
    .bind(filename, type, sizeBytes, payloadJson, actor, createdAt)
    .run();

  if (type !== 'DAILY') {
    await writeAuditLog(db, {
      entityType: 'BACKUP',
      entityId: filename,
      action: 'BACKUP_CREATED',
      newValues: { filename, sizeBytes, type },
      performedBy: actor,
    });
  }

  return {
    filename,
    sizeBytes,
    createdAt,
    type,
  };
}

export async function ensureDailyBackup(db: D1Database): Promise<void> {
  try {
    const settingRow = await db
      .prepare('SELECT value FROM settings WHERE key = ?')
      .bind('system_settings')
      .first<{ value: string }>();
    if (settingRow) {
      const parsed = JSON.parse(settingRow.value);
      if (parsed.dailyAutoBackup === false) return;
    }

    const now = new Date();
    const datePart = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}-${String(
      now.getUTCDate()
    ).padStart(2, '0')}`;
    const filename = `daily-${datePart}.json`;
    const existing = await db
      .prepare('SELECT id FROM backups WHERE filename = ?')
      .bind(filename)
      .first<{ id: number }>();

    if (!existing) {
      const { payloadJson, sizeBytes, createdAt } = await buildSnapshotPayload(db);
      await db.batch([
        db
          .prepare(
            `INSERT OR IGNORE INTO backups (filename, backup_type, size_bytes, payload_json, created_by, created_at)
             VALUES (?, 'DAILY', ?, ?, 'SYSTEM', ?)`
          )
          .bind(filename, sizeBytes, payloadJson, createdAt),
        prepareAuditLogStmt(db, {
          entityType: 'BACKUP',
          entityId: filename,
          action: 'DAILY_BACKUP_CREATED',
          performedBy: 'SYSTEM',
        }),
      ]);
    }
  } catch (err) {
    console.error('Daily backup check failed:', err);
  }
}

export async function listBackups(db: D1Database): Promise<BackupFileInfo[]> {
  const { results } = await db
    .prepare(
      `SELECT filename, backup_type, size_bytes, created_at
       FROM backups
       ORDER BY created_at DESC, id DESC`
    )
    .all<{
      filename: string;
      backup_type: 'DAILY' | 'MANUAL' | 'PRE_RESTORE';
      size_bytes: number;
      created_at: string;
    }>();

  return (results || []).map((r) => ({
    filename: r.filename,
    sizeBytes: r.size_bytes,
    createdAt: r.created_at,
    type: r.backup_type,
  }));
}

export async function getBackupDownloadPayload(
  db: D1Database,
  filename: string
): Promise<{ filename: string; payloadJson: string }> {
  const clean = safeBackupFilename(filename);
  const row = await db
    .prepare('SELECT filename, payload_json FROM backups WHERE filename = ?')
    .bind(clean)
    .first<{ filename: string; payload_json: string }>();
  if (!row) {
    throw new Error('Backup file not found.');
  }
  return { filename: row.filename, payloadJson: row.payload_json };
}

async function applyBackupPayload(
  db: D1Database,
  payload: BackupPayload,
  backupLabel: string,
  actor: string,
  currentSessionTokenHash?: string
): Promise<void> {
  // Create a pre-restore safety snapshot before modifying live D1 tables
  await createDatabaseBackup(db, 'PRE_RESTORE', actor);

  const currentSession = currentSessionTokenHash
    ? await db
        .prepare('SELECT * FROM sessions WHERE token_hash = ?')
        .bind(currentSessionTokenHash)
        .first<{
          token_hash: string;
          user_id: number;
          last_active_at: string;
          device_info: string;
          expires_at: string;
          created_at: string;
        }>()
    : null;

  const existingMasterKey = await db
    .prepare('SELECT value, updated_by, updated_at FROM settings WHERE key = ?')
    .bind('client_secret_master_key')
    .first<{ value: string; updated_by: string; updated_at: string }>();

  const stmts: D1PreparedStatement[] = [
    db.prepare('DELETE FROM sessions'),
    db.prepare('DELETE FROM case_property_history'),
    db.prepare('DELETE FROM transactions'),
    db.prepare('DELETE FROM cases'),
    db.prepare('DELETE FROM clients'),
    db.prepare('DELETE FROM daily_balances'),
    db.prepare('DELETE FROM settings'),
    db.prepare('DELETE FROM audit_logs'),
    db.prepare('DELETE FROM users'),
  ];

  for (const u of payload.tables.users) {
    stmts.push(
      db
        .prepare(
          `INSERT INTO users (id, full_name, username, password_hash, recovery_pin_hash, role, status, permissions_json, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          u.id,
          u.full_name,
          u.username,
          u.password_hash,
          u.recovery_pin_hash ?? null,
          u.role,
          u.status,
          u.permissions_json,
          u.created_at,
          u.updated_at
        )
    );
  }

  for (const cl of payload.tables.clients) {
    stmts.push(
      db
        .prepare(
          `INSERT INTO clients (client_id, client_name, contact_number, address, remarks, external_password_enc, created_by, created_at, updated_by, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          cl.client_id,
          cl.client_name,
          cl.contact_number,
          cl.address,
          cl.remarks ?? '',
          cl.external_password_enc ?? null,
          cl.created_by,
          cl.created_at,
          cl.updated_by,
          cl.updated_at
        )
    );
  }

  for (const cs of payload.tables.cases) {
    stmts.push(
      db
        .prepare(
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
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          cs.case_id,
          cs.application_id,
          cs.client_id,
          cs.reference_name ?? '',
          cs.reference_mobile ?? '',
          cs.seller_name ?? '',
          cs.seller_cnic ?? '',
          cs.seller_mobile ?? '',
          cs.seller_relation ?? '',
          cs.seller_address ?? '',
          cs.purchaser_name ?? '',
          cs.purchaser_cnic ?? '',
          cs.purchaser_mobile ?? '',
          cs.purchaser_relation ?? '',
          cs.purchaser_address ?? '',
          cs.mouza,
          cs.rate_per_marla,
          cs.total_land,
          cs.total_property_value,
          cs.seller_status,
          cs.purchaser_status,
          cs.seller_gain_tax,
          cs.purchaser_advance_tax,
          cs.stamp_duty,
          cs.registration_fee ?? 0,
          cs.application_fee ?? 0,
          cs.verification_fee ?? 0,
          cs.other_charges ?? 0,
          cs.other_charges_description ?? '',
          cs.original_grand_total,
          cs.budgeted_optional_fees ?? null,
          cs.seller_gain_tax_psid ?? '',
          cs.purchaser_advance_tax_psid ?? '',
          cs.stamp_duty_number ?? '',
          cs.case_status ?? 'OPEN',
          cs.completed_by ?? '',
          cs.completed_at ?? '',
          cs.created_by,
          cs.created_at,
          cs.updated_by,
          cs.updated_at
        )
    );
  }

  for (const ph of payload.tables.case_property_history || []) {
    stmts.push(
      db
        .prepare(
          `INSERT INTO case_property_history (
            id, case_id, change_status,
            old_mouza, new_mouza, old_rate_per_marla, new_rate_per_marla,
            old_total_land, new_total_land, old_total_property_value, new_total_property_value,
            old_seller_gain_tax, new_seller_gain_tax, old_purchaser_advance_tax, new_purchaser_advance_tax,
            old_stamp_duty, new_stamp_duty, old_grand_total, new_grand_total,
            financial_impact_confirmed, reason, requested_by, requested_at, reviewed_by, reviewed_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          ph.id,
          ph.case_id,
          ph.change_status,
          ph.old_mouza,
          ph.new_mouza,
          ph.old_rate_per_marla,
          ph.new_rate_per_marla,
          ph.old_total_land,
          ph.new_total_land,
          ph.old_total_property_value,
          ph.new_total_property_value,
          ph.old_seller_gain_tax,
          ph.new_seller_gain_tax,
          ph.old_purchaser_advance_tax,
          ph.new_purchaser_advance_tax,
          ph.old_stamp_duty,
          ph.new_stamp_duty,
          ph.old_grand_total,
          ph.new_grand_total,
          ph.financial_impact_confirmed ?? 0,
          ph.reason ?? '',
          ph.requested_by,
          ph.requested_at,
          ph.reviewed_by ?? null,
          ph.reviewed_at ?? null
        )
    );
  }

  for (const tx of payload.tables.transactions) {
    stmts.push(
      db
        .prepare(
          `INSERT INTO transactions (
            id, tx_date, direction, entry_type, client_id, client_name, walkin_name, case_id, application_id,
            description, other_charges_description, amount, paid_by, client_account_portion,
            company_account_portion, company_account_type, payment_method, account_affected,
            receivable_created, receivable_recovered, reference_number, remarks, payment_purpose,
            additional_charges, status, correction_details, parent_tx_id, created_by, created_at,
            modified_by, modified_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          tx.id,
          tx.tx_date,
          tx.direction,
          tx.entry_type,
          tx.client_id ?? null,
          tx.client_name ?? null,
          tx.walkin_name ?? null,
          tx.case_id ?? null,
          tx.application_id ?? null,
          tx.description,
          tx.other_charges_description ?? null,
          tx.amount,
          tx.paid_by ?? null,
          tx.client_account_portion ?? 0,
          tx.company_account_portion ?? 0,
          tx.company_account_type ?? null,
          tx.payment_method,
          tx.account_affected,
          tx.receivable_created ?? 0,
          tx.receivable_recovered ?? 0,
          tx.reference_number ?? null,
          tx.remarks ?? null,
          tx.payment_purpose ?? null,
          tx.additional_charges ?? 0,
          tx.status ?? 'ACTIVE',
          tx.correction_details ?? null,
          tx.parent_tx_id ?? null,
          tx.created_by,
          tx.created_at,
          tx.modified_by ?? null,
          tx.modified_at ?? null
        )
    );
  }

  for (const s of payload.tables.settings) {
    stmts.push(
      db
        .prepare(
          `INSERT INTO settings (key, value, updated_by, updated_at) VALUES (?, ?, ?, ?)`
        )
        .bind(s.key, s.value, s.updated_by, s.updated_at)
    );
  }
  const hasMasterKeyInBackup = payload.tables.settings.some(
    (s) => String(s.key) === 'client_secret_master_key'
  );
  if (!hasMasterKeyInBackup && existingMasterKey?.value) {
    stmts.push(
      db
        .prepare(
          `INSERT INTO settings (key, value, updated_by, updated_at) VALUES (?, ?, ?, ?)`
        )
        .bind(
          'client_secret_master_key',
          existingMasterKey.value,
          existingMasterKey.updated_by,
          existingMasterKey.updated_at
        )
    );
  }

  for (const a of payload.tables.audit_logs) {
    stmts.push(
      db
        .prepare(
          `INSERT INTO audit_logs (id, entity_type, entity_id, action, old_values, new_values, performed_by, performed_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          a.id,
          a.entity_type,
          a.entity_id,
          a.action,
          a.old_values ?? null,
          a.new_values ?? null,
          a.performed_by,
          a.performed_at
        )
    );
  }

  if (currentSession) {
    const userExists = payload.tables.users.some((u) => Number(u.id) === Number(currentSession.user_id));
    if (userExists) {
      stmts.push(
        db
          .prepare(
            `INSERT OR REPLACE INTO sessions (token_hash, user_id, last_active_at, device_info, expires_at, created_at)
             VALUES (?, ?, ?, ?, ?, ?)`
          )
          .bind(
            currentSession.token_hash,
            currentSession.user_id,
            new Date().toISOString(),
            currentSession.device_info,
            currentSession.expires_at,
            currentSession.created_at
          )
      );
    }
  }

  stmts.push(
    prepareAuditLogStmt(db, {
      entityType: 'BACKUP',
      entityId: backupLabel,
      action: 'BACKUP_RESTORED',
      newValues: { source: backupLabel },
      performedBy: actor,
    })
  );

  await db.batch(stmts);
  await syncDailyBalancesSnapshot(db);
}

export async function restoreFromBackupFilename(
  db: D1Database,
  filename: string,
  actor: string,
  currentSessionTokenHash?: string
): Promise<void> {
  const { payloadJson } = await getBackupDownloadPayload(db, filename);
  const payload = validateBackupPayload(payloadJson);
  await applyBackupPayload(db, payload, filename, actor, currentSessionTokenHash);
}

export async function restoreUploadedBackupBase64(
  db: D1Database,
  base64Data: string,
  filename: string,
  actor: string,
  currentSessionTokenHash?: string
): Promise<void> {
  const cleanName = (filename || 'uploaded-backup.json').replace(/[^a-zA-Z0-9._-]/g, '_');
  let rawJson: string;
  try {
    rawJson = decodeBase64Utf8(base64Data);
  } catch {
    throw new Error('Failed to decode uploaded backup file.');
  }
  if (rawJson.length < 32) {
    throw new Error('Uploaded backup file is empty or invalid.');
  }
  const payload = validateBackupPayload(rawJson);
  await applyBackupPayload(db, payload, cleanName, actor, currentSessionTokenHash);
}
