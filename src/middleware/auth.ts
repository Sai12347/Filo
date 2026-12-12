import type { Request, Response, NextFunction } from 'express';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { adminAuth } from '../lib/firebase-admin.ts';
import { getOrCreateUser, verifyUserSessionToken, type SafeDbUser } from '../db/users.ts';
import { SESSION_TOKEN_PREFIX } from '../server/services/passwordAuth.ts';

export interface AuthRequest extends Request {
  user?: DecodedIdToken;
  dbUser?: SafeDbUser;
}

export const requireAuth = async (req: AuthRequest, res: Response, next: NextFunction) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required. Please sign in.' });
    return;
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    res.status(401).json({ error: 'Authentication required. Missing bearer token.' });
    return;
  }

  // 1) Database-backed email/password session token
  if (token.startsWith(SESSION_TOKEN_PREFIX)) {
    const dbUser = await verifyUserSessionToken(token);
    if (!dbUser) {
      res.status(401).json({ error: 'Your session has expired. Please sign in again.' });
      return;
    }
    req.dbUser = dbUser;
    next();
    return;
  }

  // 2) Firebase Google Sign-In ID token
  try {
    const decodedToken = await adminAuth.verifyIdToken(token);
    req.user = decodedToken;
    const dbUser = await getOrCreateUser(
      decodedToken.uid,
      decodedToken.email || `${decodedToken.uid}@users.complexity.local`,
      decodedToken.name ?? null
    );
    req.dbUser = dbUser;
    next();
  } catch (error) {
    console.error('Error verifying authentication token:', error);
    res.status(401).json({ error: 'Invalid or expired authentication token.' });
  }
};
