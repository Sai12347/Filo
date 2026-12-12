import test from 'node:test';
import assert from 'node:assert/strict';
import {
  generateSessionToken,
  hashPassword,
  hashSessionToken,
  normalizeEmail,
  SESSION_TOKEN_PREFIX,
  verifyPassword,
} from './passwordAuth';

test('normalizeEmail trims whitespace and lowercases email addresses', () => {
  assert.equal(normalizeEmail('  Alice.Smith@Example.COM  '), 'alice.smith@example.com');
});

test('hashPassword and verifyPassword produce salted scrypt hashes and verify accurately', async () => {
  const hash1 = await hashPassword('CorrectHorseBattery9!');
  const hash2 = await hashPassword('CorrectHorseBattery9!');

  assert.ok(hash1.startsWith('scrypt$'));
  assert.notEqual(hash1, hash2, 'Each password hash must use a unique random salt');
  assert.equal(await verifyPassword('CorrectHorseBattery9!', hash1), true);
  assert.equal(await verifyPassword('WrongPassword123!', hash1), false);
  assert.equal(await verifyPassword('anything', null), false);
  assert.equal(await verifyPassword('anything', 'invalid-format'), false);
});

test('generateSessionToken creates prefixed opaque tokens with deterministic SHA-256 digests', () => {
  const t1 = generateSessionToken();
  const t2 = generateSessionToken();

  assert.ok(t1.rawToken.startsWith(SESSION_TOKEN_PREFIX));
  assert.notEqual(t1.rawToken, t2.rawToken);
  assert.equal(t1.tokenHash, hashSessionToken(t1.rawToken));
  assert.equal(t1.tokenHash.length, 64);
});
