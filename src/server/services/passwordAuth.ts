import crypto from 'node:crypto';
import { promisify } from 'node:util';

const scryptAsync = promisify(crypto.scrypt);

const SCRYPT_KEY_LEN = 64;
const SALT_BYTES = 16;
const SESSION_TOKEN_BYTES = 36;
export const SESSION_TOKEN_PREFIX = 'cx_';

// Fixed dummy hash used to prevent timing oracle when an account email does not exist
const DUMMY_SALT_HEX = '00112233445566778899aabbccddeeff';

export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

export async function hashPassword(password: string): Promise<string> {
  const saltHex = crypto.randomBytes(SALT_BYTES).toString('hex');
  const derived = (await scryptAsync(password, saltHex, SCRYPT_KEY_LEN)) as Buffer;
  return `scrypt$${saltHex}$${derived.toString('hex')}`;
}

export async function verifyPassword(password: string, storedHash: string | null): Promise<boolean> {
  if (!storedHash || !storedHash.startsWith('scrypt$')) {
    // Perform equivalent scrypt work so missing accounts don't return measurably faster
    await scryptAsync(password, DUMMY_SALT_HEX, SCRYPT_KEY_LEN);
    return false;
  }

  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt' || !parts[1] || !parts[2]) {
    await scryptAsync(password, DUMMY_SALT_HEX, SCRYPT_KEY_LEN);
    return false;
  }

  const [, saltHex, expectedHex] = parts;
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (expectedBuf.length !== SCRYPT_KEY_LEN) {
    return false;
  }

  const derived = (await scryptAsync(password, saltHex, SCRYPT_KEY_LEN)) as Buffer;
  if (derived.length !== expectedBuf.length) {
    return false;
  }

  return crypto.timingSafeEqual(derived, expectedBuf);
}

export function hashSessionToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken, 'utf8').digest('hex');
}

export function generateSessionToken(): { rawToken: string; tokenHash: string } {
  const secret = crypto.randomBytes(SESSION_TOKEN_BYTES).toString('base64url');
  const rawToken = `${SESSION_TOKEN_PREFIX}${secret}`;
  return {
    rawToken,
    tokenHash: hashSessionToken(rawToken),
  };
}
