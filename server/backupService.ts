import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';
import { backupsDir, db } from './db.ts';
import { writeAuditLog } from './auth.ts';
import type { BackupFileInfo } from '../src/shared/types.ts';

function safeBackupFilename(filename: string): string {
  const clean = path.basename(filename);
  if (!/^[a-zA-Z0-9._-]+\.db$/.test(clean)) {
    throw new Error('Invalid backup filename.');
  }
  const resolved = path.resolve(backupsDir, clean);
  if (!resolved.startsWith(backupsDir + path.sep)) {
    throw new Error('Invalid backup path.');
  }
  return resolved;
}

export async function createDatabaseBackup(
  type: 'DAILY' | 'MANUAL' | 'PRE_RESTORE',
  actor: string
): Promise<BackupFileInfo> {
  const now = new Date();
  const datePart = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
    now.getDate()
  ).padStart(2, '0')}`;
  const timePart = `${String(now.getHours()).padStart(2, '0')}${String(
    now.getMinutes()
  ).padStart(2, '0')}${String(now.getSeconds()).padStart(2, '0')}`;

  const filename =
    type === 'DAILY'
      ? `daily-${datePart}.db`
      : type === 'PRE_RESTORE'
        ? `pre-restore-${datePart}-${timePart}.db`
        : `manual-${datePart}-${timePart}.db`;

  const destPath = safeBackupFilename(filename);
  await db.backup(destPath);
  const stat = fs.statSync(destPath);

  if (type !== 'DAILY') {
    writeAuditLog({
      entityType: 'BACKUP',
      entityId: filename,
      action: 'BACKUP_CREATED',
      newValues: { filename, sizeBytes: stat.size, type },
      performedBy: actor,
    });
  }

  return {
    filename,
    sizeBytes: stat.size,
    createdAt: stat.mtime.toISOString(),
    type,
  };
}

export async function ensureDailyBackup(): Promise<void> {
  try {
    const settingRow = db
      .prepare('SELECT value FROM settings WHERE key = ?')
      .get('system_settings') as { value: string } | undefined;
    if (settingRow) {
      const parsed = JSON.parse(settingRow.value);
      if (parsed.dailyAutoBackup === false) return;
    }

    const now = new Date();
    const datePart = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
      now.getDate()
    ).padStart(2, '0')}`;
    const dailyPath = path.join(backupsDir, `daily-${datePart}.db`);
    if (!fs.existsSync(dailyPath)) {
      await db.backup(dailyPath);
      writeAuditLog({
        entityType: 'BACKUP',
        entityId: `daily-${datePart}.db`,
        action: 'DAILY_BACKUP_CREATED',
        performedBy: 'SYSTEM',
      });
    }
  } catch (err) {
    console.error('Daily backup check failed:', err);
  }
}

export function listBackups(): BackupFileInfo[] {
  if (!fs.existsSync(backupsDir)) return [];
  const files = fs.readdirSync(backupsDir).filter((f) => f.endsWith('.db'));
  return files
    .map((filename) => {
      const fullPath = path.join(backupsDir, filename);
      const stat = fs.statSync(fullPath);
      const type: BackupFileInfo['type'] = filename.startsWith('daily-')
        ? 'DAILY'
        : filename.startsWith('pre-restore-')
          ? 'PRE_RESTORE'
          : 'MANUAL';
      return {
        filename,
        sizeBytes: stat.size,
        createdAt: stat.mtime.toISOString(),
        type,
      };
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function resolveBackupDownloadPath(filename: string): string {
  const fullPath = safeBackupFilename(filename);
  if (!fs.existsSync(fullPath)) {
    throw new Error('Backup file not found.');
  }
  return fullPath;
}

export function validateBackupFile(filePath: string): void {
  const fd = fs.openSync(filePath, 'r');
  try {
    const header = Buffer.alloc(16);
    fs.readSync(fd, header, 0, 16, 0);
    if (!header.toString('utf8').startsWith('SQLite format 3')) {
      throw new Error('Uploaded file is not a valid SQLite database backup.');
    }
  } finally {
    fs.closeSync(fd);
  }

  const testDb = new Database(filePath, { readonly: true });
  try {
    const integrity = testDb.pragma('integrity_check') as Array<{ integrity_check: string }>;
    if (!integrity[0] || integrity[0].integrity_check !== 'ok') {
      throw new Error('Backup integrity check failed.');
    }
    const tables = testDb
      .prepare(`SELECT name FROM sqlite_master WHERE type = 'table'`)
      .all() as Array<{ name: string }>;
    const names = new Set(tables.map((t) => t.name));
    for (const reqTable of ['users', 'clients', 'cases', 'transactions', 'settings', 'audit_logs']) {
      if (!names.has(reqTable)) {
        throw new Error(`Invalid backup schema: missing "${reqTable}" table.`);
      }
    }
  } finally {
    testDb.close();
  }
}

export async function restoreFromBackupFile(
  sourcePath: string,
  backupLabel: string,
  actor: string,
  currentSessionTokenHash?: string
): Promise<void> {
  validateBackupFile(sourcePath);

  // Save a pre-restore safety backup before mutating live database
  await createDatabaseBackup('PRE_RESTORE', actor);

  // Preserve current admin session row so the Admin remains authenticated cleanly
  const currentSession = currentSessionTokenHash
    ? (db.prepare('SELECT * FROM sessions WHERE token_hash = ?').get(currentSessionTokenHash) as
        | {
            token_hash: string;
            user_id: number;
            last_active_at: string;
            device_info: string;
            expires_at: string;
            created_at: string;
          }
        | undefined)
    : undefined;

  const escapedPath = sourcePath.replace(/'/g, "''");
  db.exec(`ATTACH DATABASE '${escapedPath}' AS restore_src;`);
  try {
    db.transaction(() => {
      db.pragma('foreign_keys = OFF');
      db.exec(`
        DELETE FROM sessions;
        DELETE FROM transactions;
        DELETE FROM cases;
        DELETE FROM clients;
        DELETE FROM settings;
        DELETE FROM audit_logs;
        DELETE FROM users;

        INSERT INTO users SELECT * FROM restore_src.users;
        INSERT INTO clients SELECT * FROM restore_src.clients;
        INSERT INTO cases SELECT * FROM restore_src.cases;
        INSERT INTO transactions SELECT * FROM restore_src.transactions;
        INSERT INTO settings SELECT * FROM restore_src.settings;
        INSERT INTO audit_logs SELECT * FROM restore_src.audit_logs;
      `);

      // Sync sqlite_sequence if present
      const seqExists = db
        .prepare(
          `SELECT name FROM restore_src.sqlite_master WHERE type = 'table' AND name = 'sqlite_sequence'`
        )
        .get();
      if (seqExists) {
        db.exec(`
          DELETE FROM sqlite_sequence;
          INSERT INTO sqlite_sequence SELECT * FROM restore_src.sqlite_sequence;
        `);
      }

      if (currentSession) {
        const userExists = db
          .prepare('SELECT id FROM users WHERE id = ?')
          .get(currentSession.user_id);
        if (userExists) {
          db.prepare(
            `INSERT OR REPLACE INTO sessions (token_hash, user_id, last_active_at, device_info, expires_at, created_at)
             VALUES (?, ?, ?, ?, ?, ?)`
          ).run(
            currentSession.token_hash,
            currentSession.user_id,
            new Date().toISOString(),
            currentSession.device_info,
            currentSession.expires_at,
            currentSession.created_at
          );
        }
      }

      writeAuditLog({
        entityType: 'BACKUP',
        entityId: backupLabel,
        action: 'BACKUP_RESTORED',
        newValues: { source: backupLabel },
        performedBy: actor,
      });
      db.pragma('foreign_keys = ON');
    })();
  } finally {
    db.exec('DETACH DATABASE restore_src;');
  }
}

export async function restoreUploadedBackupBase64(
  base64Data: string,
  filename: string,
  actor: string,
  currentSessionTokenHash?: string
): Promise<void> {
  const cleanName = path.basename(filename || 'uploaded-backup.db').replace(/[^a-zA-Z0-9._-]/g, '_');
  const tempPath = path.join(backupsDir, `.upload-${Date.now()}-${cleanName}`);
  const buffer = Buffer.from(base64Data, 'base64');
  if (buffer.length < 1024) {
    throw new Error('Uploaded backup file is empty or too small.');
  }
  fs.writeFileSync(tempPath, buffer);
  try {
    await restoreFromBackupFile(tempPath, cleanName, actor, currentSessionTokenHash);
  } finally {
    if (fs.existsSync(tempPath)) {
      fs.unlinkSync(tempPath);
    }
  }
}
