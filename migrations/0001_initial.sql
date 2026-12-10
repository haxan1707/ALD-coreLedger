-- ALD CoreLedger Cloudflare D1 Initial Schema & Default Settings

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
  last_active_at TEXT NOT NULL DEFAULT '',
  device_info TEXT NOT NULL DEFAULT '',
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS rate_limits (
  rate_key TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  reset_at INTEGER NOT NULL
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

CREATE TABLE IF NOT EXISTS backups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  filename TEXT NOT NULL UNIQUE,
  backup_type TEXT NOT NULL CHECK (backup_type IN ('DAILY', 'MANUAL', 'PRE_RESTORE')),
  size_bytes INTEGER NOT NULL,
  payload_json TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_cases_client_id ON cases(client_id);
CREATE INDEX IF NOT EXISTS idx_case_prop_history_case_id ON case_property_history(case_id);
CREATE INDEX IF NOT EXISTS idx_tx_date ON transactions(tx_date);
CREATE INDEX IF NOT EXISTS idx_tx_case_id ON transactions(case_id);
CREATE INDEX IF NOT EXISTS idx_tx_status ON transactions(status);
CREATE INDEX IF NOT EXISTS idx_audit_performed_at ON audit_logs(performed_at);

INSERT OR IGNORE INTO settings (key, value, updated_by, updated_at)
VALUES (
  'financial_year_closing_date',
  '2027-06-30',
  'SYSTEM',
  '2026-01-01T00:00:00.000Z'
);

INSERT OR IGNORE INTO settings (key, value, updated_by, updated_at)
VALUES (
  'company_info',
  '{"companyName":"ALD CoreLedger Property & Land Transfer Services","registrationNumber":"","address":"","phone":"","email":""}',
  'SYSTEM',
  '2026-01-01T00:00:00.000Z'
);

INSERT OR IGNORE INTO settings (key, value, updated_by, updated_at)
VALUES (
  'system_settings',
  '{"currencyLabel":"PKR","inactivityTimeoutMinutes":2,"singleSessionPerUser":true,"dailyAutoBackup":true}',
  'SYSTEM',
  '2026-01-01T00:00:00.000Z'
);
