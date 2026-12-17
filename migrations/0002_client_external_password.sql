-- Migration 0002: Encrypted informational external password per client profile
ALTER TABLE clients ADD COLUMN external_password_enc TEXT;
