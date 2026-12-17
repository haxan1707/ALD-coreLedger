const PBKDF2_ITERATIONS = 100_000;
const SALT_BYTES = 16;
const DERIVED_BITS = 256;

const textEncoder = new TextEncoder();

function toHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

function fromHex(hex: string): Uint8Array | null {
  if (!hex || hex.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(hex)) {
    return null;
  }
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

async function derivePbkdf2(
  secret: string,
  salt: Uint8Array,
  iterations: number
): Promise<Uint8Array> {
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    textEncoder.encode(secret),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const derivedBuffer = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: salt as BufferSource,
      iterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    DERIVED_BITS
  );
  return new Uint8Array(derivedBuffer);
}

export async function hashSecret(secret: string): Promise<string> {
  const salt = new Uint8Array(SALT_BYTES);
  crypto.getRandomValues(salt);
  const derived = await derivePbkdf2(secret, salt, PBKDF2_ITERATIONS);
  return `pbkdf2$${PBKDF2_ITERATIONS}$${toHex(salt)}$${toHex(derived)}`;
}

export async function verifySecret(secret: string, stored: string): Promise<boolean> {
  if (!stored) return false;
  const parts = stored.split('$');
  if (parts.length !== 4 || parts[0] !== 'pbkdf2') {
    return false;
  }
  const iterations = Number(parts[1]);
  if (!Number.isInteger(iterations) || iterations < 10_000 || iterations > 1_000_000) {
    return false;
  }
  const salt = fromHex(parts[2]);
  const expected = fromHex(parts[3]);
  if (!salt || !expected) return false;

  const actual = await derivePbkdf2(secret, salt, iterations);
  return constantTimeEqual(actual, expected);
}

export function generateTokenHex(byteLength = 32): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return toHex(bytes);
}

export async function hashToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', textEncoder.encode(token));
  return toHex(new Uint8Array(digest));
}

const textDecoder = new TextDecoder();

async function importAesKeyFromMaterial(rawSecret: string): Promise<CryptoKey> {
  const digest = await crypto.subtle.digest('SHA-256', textEncoder.encode(rawSecret));
  return crypto.subtle.importKey('raw', digest, { name: 'AES-GCM' }, false, [
    'encrypt',
    'decrypt',
  ]);
}

export async function resolveClientEncryptionSecret(
  db: D1Database,
  envSecret?: string
): Promise<string> {
  const trimmedEnv = String(envSecret || '').trim();
  if (trimmedEnv) {
    return trimmedEnv;
  }

  const settingKey = 'client_secret_master_key';
  const existing = await db
    .prepare('SELECT value FROM settings WHERE key = ?')
    .bind(settingKey)
    .first<{ value: string }>();
  if (existing?.value) {
    return existing.value;
  }

  const generated = generateTokenHex(32);
  const now = new Date().toISOString();
  await db
    .prepare(
      `INSERT OR IGNORE INTO settings (key, value, updated_by, updated_at) VALUES (?, ?, 'SYSTEM', ?)`
    )
    .bind(settingKey, generated, now)
    .run();

  const finalRow = await db
    .prepare('SELECT value FROM settings WHERE key = ?')
    .bind(settingKey)
    .first<{ value: string }>();
  return finalRow?.value || generated;
}

export async function encryptClientSecret(plaintext: string, masterSecret: string): Promise<string> {
  const key = await importAesKeyFromMaterial(masterSecret);
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const cipherBuffer = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv as BufferSource },
    key,
    textEncoder.encode(plaintext)
  );
  return `aesgcm$1$${toHex(iv)}$${toHex(new Uint8Array(cipherBuffer))}`;
}

export async function decryptClientSecret(
  encrypted: string | null | undefined,
  masterSecret: string
): Promise<string> {
  if (!encrypted) return '';
  const parts = String(encrypted).split('$');
  if (parts.length !== 4 || parts[0] !== 'aesgcm' || parts[1] !== '1') {
    return '';
  }
  const iv = fromHex(parts[2]);
  const cipherBytes = fromHex(parts[3]);
  if (!iv || !cipherBytes) return '';
  try {
    const key = await importAesKeyFromMaterial(masterSecret);
    const plainBuffer = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: iv as BufferSource },
      key,
      cipherBytes as BufferSource
    );
    return textDecoder.decode(plainBuffer);
  } catch {
    return '';
  }
}

