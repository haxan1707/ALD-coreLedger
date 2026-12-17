import test from 'node:test';
import assert from 'node:assert/strict';
import {
  decryptClientSecret,
  encryptClientSecret,
  generateTokenHex,
  hashSecret,
  hashToken,
  verifySecret,
} from './crypto.ts';

test('hashSecret & verifySecret use PBKDF2-SHA256 and validate correctly', async () => {
  const hash1 = await hashSecret('StrongPass123!');
  const hash2 = await hashSecret('StrongPass123!');

  assert.ok(hash1.startsWith('pbkdf2$100000$'));
  assert.notEqual(hash1, hash2, 'Salts must be unique per hash');

  assert.equal(await verifySecret('StrongPass123!', hash1), true);
  assert.equal(await verifySecret('WrongPass!', hash1), false);
  assert.equal(await verifySecret('StrongPass123!', 'invalid-hash-format'), false);
});

test('generateTokenHex and hashToken produce deterministic SHA-256 digests', async () => {
  const tokA = generateTokenHex(32);
  const tokB = generateTokenHex(32);

  assert.equal(tokA.length, 64);
  assert.notEqual(tokA, tokB);

  const digest1 = await hashToken(tokA);
  const digest2 = await hashToken(tokA);
  assert.equal(digest1.length, 64);
  assert.equal(digest1, digest2);
  assert.notEqual(digest1, await hashToken(tokB));
});

test('encryptClientSecret & decryptClientSecret protect client informational passwords via AES-GCM', async () => {
  const master = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
  const enc1 = await encryptClientSecret('ClientPortal#99', master);
  const enc2 = await encryptClientSecret('ClientPortal#99', master);

  assert.ok(enc1.startsWith('aesgcm$1$'));
  assert.notEqual(enc1, enc2, 'IV must be unique per encryption');
  assert.equal(await decryptClientSecret(enc1, master), 'ClientPortal#99');
  assert.equal(await decryptClientSecret(enc2, master), 'ClientPortal#99');
  assert.equal(await decryptClientSecret(enc1, 'wrong-master-key'), '');
  assert.equal(await decryptClientSecret(null, master), '');
  assert.equal(await decryptClientSecret('invalid-cipher', master), '');
});
