import crypto from 'node:crypto';
import { and, eq, gt, sql } from 'drizzle-orm';
import { db } from './index.ts';
import { userSessions, users } from './schema.ts';
import {
  generateSessionToken,
  hashSessionToken,
  normalizeEmail,
} from '../server/services/passwordAuth.ts';

export interface SafeDbUser {
  id: number;
  uid: string;
  email: string;
  displayName: string | null;
  authProvider: string;
}

const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

function toSafeDbUser(row: typeof users.$inferSelect): SafeDbUser {
  return {
    id: row.id,
    uid: row.uid,
    email: row.email,
    displayName: row.displayName,
    authProvider: row.authProvider,
  };
}

export async function getOrCreateUser(
  uid: string,
  email: string,
  displayName?: string | null
): Promise<SafeDbUser> {
  const cleanEmail = normalizeEmail(email);
  try {
    // If an account already exists with this email, link Google sign-in to that user record
    const existingByEmail = await findUserRecordByEmail(cleanEmail);
    if (existingByEmail && existingByEmail.uid !== uid) {
      const updated = await db
        .update(users)
        .set({
          displayName: existingByEmail.displayName || displayName || null,
        })
        .where(eq(users.id, existingByEmail.id))
        .returning();
      return toSafeDbUser(updated[0]);
    }

    const result = await db
      .insert(users)
      .values({
        uid,
        email: cleanEmail,
        displayName: displayName ?? null,
        authProvider: 'google',
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: {
          email: cleanEmail,
          displayName: displayName ?? null,
        },
      })
      .returning();

    return toSafeDbUser(result[0]);
  } catch (error) {
    console.error('Database query failed in getOrCreateUser:', error);
    throw new Error('Failed to synchronize user account.', { cause: error });
  }
}

export async function findUserRecordByEmail(email: string) {
  const cleanEmail = normalizeEmail(email);
  try {
    const rows = await db
      .select()
      .from(users)
      .where(sql`lower(${users.email}) = ${cleanEmail}`)
      .limit(1);
    return rows[0] ?? null;
  } catch (error) {
    console.error('Database query failed in findUserRecordByEmail:', error);
    throw new Error('Failed to look up user account.', { cause: error });
  }
}

export async function registerPasswordUser(
  email: string,
  passwordHash: string,
  displayName: string
): Promise<SafeDbUser> {
  const cleanEmail = normalizeEmail(email);
  const existing = await findUserRecordByEmail(cleanEmail);
  if (existing) {
    throw new Error('An account with this email address already exists.');
  }

  try {
    const uid = `local_${crypto.randomUUID()}`;
    const inserted = await db
      .insert(users)
      .values({
        uid,
        email: cleanEmail,
        displayName: displayName.trim(),
        passwordHash,
        authProvider: 'password',
      })
      .returning();
    return toSafeDbUser(inserted[0]);
  } catch (error) {
    console.error('Database insert failed in registerPasswordUser:', error);
    throw new Error('Failed to create user account.', { cause: error });
  }
}

export async function createUserSession(
  userId: number
): Promise<{ rawToken: string; expiresAt: Date }> {
  const { rawToken, tokenHash } = generateSessionToken();
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);

  try {
    await db.insert(userSessions).values({
      userId,
      tokenHash,
      expiresAt,
    });
    return { rawToken, expiresAt };
  } catch (error) {
    console.error('Database insert failed in createUserSession:', error);
    throw new Error('Failed to start user session.', { cause: error });
  }
}

export async function verifyUserSessionToken(rawToken: string): Promise<SafeDbUser | null> {
  const tokenHash = hashSessionToken(rawToken);
  const now = new Date();
  try {
    const rows = await db
      .select({
        user: users,
      })
      .from(userSessions)
      .innerJoin(users, eq(userSessions.userId, users.id))
      .where(and(eq(userSessions.tokenHash, tokenHash), gt(userSessions.expiresAt, now)))
      .limit(1);

    if (!rows[0]) return null;
    return toSafeDbUser(rows[0].user);
  } catch (error) {
    console.error('Database query failed in verifyUserSessionToken:', error);
    return null;
  }
}

export async function revokeUserSessionToken(rawToken: string): Promise<void> {
  const tokenHash = hashSessionToken(rawToken);
  try {
    await db.delete(userSessions).where(eq(userSessions.tokenHash, tokenHash));
  } catch (error) {
    console.warn('Database delete failed in revokeUserSessionToken:', error);
  }
}

export async function getUserByUid(uid: string): Promise<SafeDbUser | null> {
  try {
    const rows = await db.select().from(users).where(eq(users.uid, uid)).limit(1);
    return rows[0] ? toSafeDbUser(rows[0]) : null;
  } catch (error) {
    console.error('Database query failed in getUserByUid:', error);
    throw new Error('Failed to look up user account.', { cause: error });
  }
}
