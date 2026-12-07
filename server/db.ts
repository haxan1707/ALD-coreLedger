import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';

const dataDir = path.resolve(process.cwd(), 'data');
if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
}

export const dbPath = path.join(dataDir, 'ald_coreledger.db');
export const backupsDir = path.join(dataDir, 'backups');
if (!fs.existsSync(backupsDir)) {
  fs.mkdirSync(backupsDir, { recursive: true });
}

export const db = new Database(dbPath);

db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

export function initDatabase(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      full_name TEXT NOT NULL,
      username TEXT NOT NULL UNIQUE COLLATE NOCASE,
      password_hash TEXT NOT NULL,
      recovery_pin_hash TEXT,
      role TEXT NOT NULL CHECK (role IN ('ADMIN', 'STAFF')),
      status TEXT NOT NULL CHECK (status IN ('PENDING_APPROVAL', 'ACTIVE', 'DISABLED')),
      permissions_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      last_active_at TEXT NOT NULL,
      device_info TEXT NOT NULL DEFAULT '',
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS clients (
      client_id TEXT PRIMARY KEY,
      client_name TEXT NOT NULL,
      contact_number TEXT NOT NULL,
      address TEXT NOT NULL,
      remarks TEXT NOT NULL DEFAULT '',
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_by TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS cases (
      case_id TEXT PRIMARY KEY,
      application_id TEXT NOT NULL UNIQUE COLLATE NOCASE,
      client_id TEXT NOT NULL REFERENCES clients(client_id),
      reference_name TEXT NOT NULL DEFAULT '',
      reference_mobile TEXT NOT NULL DEFAULT '',
      seller_name TEXT NOT NULL DEFAULT '',
      seller_cnic TEXT NOT NULL DEFAULT '',
      seller_mobile TEXT NOT NULL DEFAULT '',
      seller_relation TEXT NOT NULL DEFAULT '',
      seller_address TEXT NOT NULL DEFAULT '',
      purchaser_name TEXT NOT NULL DEFAULT '',
      purchaser_cnic TEXT NOT NULL DEFAULT '',
      purchaser_mobile TEXT NOT NULL DEFAULT '',
      purchaser_relation TEXT NOT NULL DEFAULT '',
      purchaser_address TEXT NOT NULL DEFAULT '',
      mouza TEXT NOT NULL,
      rate_per_marla REAL NOT NULL,
      total_land REAL NOT NULL,
      total_property_value REAL NOT NULL,
      seller_status TEXT NOT NULL CHECK (seller_status IN ('Filer', 'Non-Filer')),
      purchaser_status TEXT NOT NULL CHECK (purchaser_status IN ('Filer', 'Non-Filer')),
      seller_gain_tax REAL NOT NULL,
      purchaser_advance_tax REAL NOT NULL,
      stamp_duty REAL NOT NULL,
      registration_fee REAL NOT NULL DEFAULT 0,
      application_fee REAL NOT NULL DEFAULT 0,
      verification_fee REAL NOT NULL DEFAULT 0,
      other_charges REAL NOT NULL DEFAULT 0,
      other_charges_description TEXT NOT NULL DEFAULT '',
      original_grand_total REAL NOT NULL,
      budgeted_optional_fees REAL,
      seller_gain_tax_psid TEXT NOT NULL DEFAULT '',
      purchaser_advance_tax_psid TEXT NOT NULL DEFAULT '',
      stamp_duty_number TEXT NOT NULL DEFAULT '',
      case_status TEXT NOT NULL DEFAULT 'OPEN' CHECK (case_status IN ('OPEN', 'COMPLETED')),
      completed_by TEXT NOT NULL DEFAULT '',
      completed_at TEXT NOT NULL DEFAULT '',
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_by TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS case_property_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      case_id TEXT NOT NULL REFERENCES cases(case_id),
      change_status TEXT NOT NULL CHECK (change_status IN ('APPLIED', 'PENDING_APPROVAL', 'REJECTED')),
      old_mouza TEXT NOT NULL,
      new_mouza TEXT NOT NULL,
      old_rate_per_marla REAL NOT NULL,
      new_rate_per_marla REAL NOT NULL,
      old_total_land REAL NOT NULL,
      new_total_land REAL NOT NULL,
      old_total_property_value REAL NOT NULL,
      new_total_property_value REAL NOT NULL,
      old_seller_gain_tax REAL NOT NULL,
      new_seller_gain_tax REAL NOT NULL,
      old_purchaser_advance_tax REAL NOT NULL,
      new_purchaser_advance_tax REAL NOT NULL,
      old_stamp_duty REAL NOT NULL,
      new_stamp_duty REAL NOT NULL,
      old_grand_total REAL NOT NULL,
      new_grand_total REAL NOT NULL,
      financial_impact_confirmed INTEGER NOT NULL DEFAULT 0,
      reason TEXT NOT NULL DEFAULT '',
      requested_by TEXT NOT NULL,
      requested_at TEXT NOT NULL,
      reviewed_by TEXT,
      reviewed_at TEXT
    );

    CREATE TABLE IF NOT EXISTS transactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tx_date TEXT NOT NULL,
      direction TEXT NOT NULL CHECK (direction IN ('INCOME', 'EXPENSE', 'TRANSFER')),
      entry_type TEXT NOT NULL,
      client_id TEXT REFERENCES clients(client_id),
      client_name TEXT,
      walkin_name TEXT,
      case_id TEXT REFERENCES cases(case_id),
      application_id TEXT,
      description TEXT NOT NULL,
      other_charges_description TEXT,
      amount REAL NOT NULL,
      paid_by TEXT,
      client_account_portion REAL NOT NULL DEFAULT 0,
      company_account_portion REAL NOT NULL DEFAULT 0,
      company_account_type TEXT,
      payment_method TEXT NOT NULL CHECK (payment_method IN ('Cash', 'Bank', 'Direct')),
      account_affected TEXT NOT NULL,
      receivable_created REAL NOT NULL DEFAULT 0,
      receivable_recovered REAL NOT NULL DEFAULT 0,
      reference_number TEXT,
      remarks TEXT,
      payment_purpose TEXT,
      additional_charges REAL NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'CORRECTED', 'DELETED')),
      correction_details TEXT,
      parent_tx_id INTEGER,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      modified_by TEXT,
      modified_at TEXT
    );

    CREATE TABLE IF NOT EXISTS daily_balances (
      tx_date TEXT PRIMARY KEY,
      opening_balance REAL NOT NULL,
      closing_balance REAL NOT NULL,
      total_receipts REAL NOT NULL,
      total_expenses REAL NOT NULL,
      daily_net_gain REAL NOT NULL,
      cash_opening REAL NOT NULL,
      cash_closing REAL NOT NULL,
      bank_opening REAL NOT NULL,
      bank_closing REAL NOT NULL,
      transaction_count INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_by TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      action TEXT NOT NULL,
      old_values TEXT,
      new_values TEXT,
      performed_by TEXT NOT NULL,
      performed_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_cases_client_id ON cases(client_id);
    CREATE INDEX IF NOT EXISTS idx_case_prop_history_case_id ON case_property_history(case_id);
    CREATE INDEX IF NOT EXISTS idx_tx_date ON transactions(tx_date);
    CREATE INDEX IF NOT EXISTS idx_tx_case_id ON transactions(case_id);
    CREATE INDEX IF NOT EXISTS idx_tx_status ON transactions(status);
    CREATE INDEX IF NOT EXISTS idx_audit_performed_at ON audit_logs(performed_at);
  `);

  // Safe migration for existing sessions table if missing columns
  const sessionCols = db.prepare(`PRAGMA table_info(sessions)`).all() as Array<{ name: string }>;
  const colNames = new Set(sessionCols.map((c) => c.name));
  if (!colNames.has('last_active_at')) {
    db.exec(`ALTER TABLE sessions ADD COLUMN last_active_at TEXT NOT NULL DEFAULT ''`);
  }
  if (!colNames.has('device_info')) {
    db.exec(`ALTER TABLE sessions ADD COLUMN device_info TEXT NOT NULL DEFAULT ''`);
  }

  // Safe migrations for existing cases table
  const caseCols = db.prepare(`PRAGMA table_info(cases)`).all() as Array<{ name: string }>;
  const caseColNames = new Set(caseCols.map((c) => c.name));
  const newCaseTextCols = [
    'reference_name',
    'reference_mobile',
    'seller_name',
    'seller_cnic',
    'seller_mobile',
    'seller_relation',
    'seller_address',
    'purchaser_name',
    'purchaser_cnic',
    'purchaser_mobile',
    'purchaser_relation',
    'purchaser_address',
    'completed_by',
    'completed_at',
  ];
  for (const col of newCaseTextCols) {
    if (!caseColNames.has(col)) {
      db.exec(`ALTER TABLE cases ADD COLUMN ${col} TEXT NOT NULL DEFAULT ''`);
    }
  }
  if (!caseColNames.has('case_status')) {
    db.exec(`ALTER TABLE cases ADD COLUMN case_status TEXT NOT NULL DEFAULT 'OPEN'`);
  }
  if (!caseColNames.has('budgeted_optional_fees')) {
    db.exec(`ALTER TABLE cases ADD COLUMN budgeted_optional_fees REAL`);
  }
  db.exec(`
    UPDATE cases
    SET budgeted_optional_fees = MAX(0, ROUND(original_grand_total - seller_gain_tax - purchaser_advance_tax - stamp_duty, 2))
    WHERE budgeted_optional_fees IS NULL
  `);

  // Safe migration for existing transactions table
  const txCols = db.prepare(`PRAGMA table_info(transactions)`).all() as Array<{ name: string }>;
  const txColNames = new Set(txCols.map((c) => c.name));
  if (!txColNames.has('walkin_name')) {
    db.exec(`ALTER TABLE transactions ADD COLUMN walkin_name TEXT`);
  }
  if (!txColNames.has('payment_purpose')) {
    db.exec(`ALTER TABLE transactions ADD COLUMN payment_purpose TEXT`);
  }
  if (!txColNames.has('additional_charges')) {
    db.exec(`ALTER TABLE transactions ADD COLUMN additional_charges REAL NOT NULL DEFAULT 0`);
  }

  const now = new Date().toISOString();
  const ensureSetting = (key: string, value: string) => {
    const existing = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
    if (!existing) {
      db.prepare('INSERT INTO settings (key, value, updated_by, updated_at) VALUES (?, ?, ?, ?)').run(
        key,
        value,
        'SYSTEM',
        now
      );
    }
  };

  ensureSetting('financial_year_closing_date', '2027-06-30');
  ensureSetting(
    'company_info',
    JSON.stringify({
      companyName: 'ALD CoreLedger Property & Land Transfer Services',
      registrationNumber: '',
      address: '',
      phone: '',
      email: '',
    })
  );
  ensureSetting(
    'system_settings',
    JSON.stringify({
      currencyLabel: 'PKR',
      inactivityTimeoutMinutes: 2,
      singleSessionPerUser: true,
      dailyAutoBackup: true,
    })
  );
}
