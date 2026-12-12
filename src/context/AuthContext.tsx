import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut } from 'firebase/auth';
import { auth, googleAuthProvider } from '../lib/firebase';

export interface AuthUser {
  id?: number;
  uid: string;
  email: string;
  displayName: string | null;
  authProvider: 'password' | 'google';
}

interface AuthContextValue {
  user: AuthUser | null;
  authLoading: boolean;
  authError: string | null;
  sandboxSessionId: string;
  registerWithEmail: (fullName: string, email: string, password: string) => Promise<void>;
  loginWithEmail: (email: string, password: string) => Promise<void>;
  signInWithGoogle: () => Promise<void>;
  signOutUser: () => Promise<void>;
  getIdToken: () => Promise<string | null>;
  clearAuthError: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function generateSessionId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `sess_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

async function parseAuthApiError(res: Response): Promise<string> {
  try {
    const data = await res.json();
    if (typeof data?.error === 'string' && data.error) {
      return data.error;
    }
  } catch {
    // ignore JSON parse errors
  }
  return `Authentication failed (${res.status})`;
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);
  // Database session bearer token held strictly in memory (never in localStorage/sessionStorage)
  const sessionTokenRef = useRef<string | null>(null);
  const sessionIdRef = useRef<string>(generateSessionId());

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (fbUser) => {
      // Do not overwrite an active database email/password session when Firebase reports null
      if (sessionTokenRef.current) {
        setAuthLoading(false);
        return;
      }
      if (fbUser) {
        setUser({
          uid: fbUser.uid,
          email: fbUser.email || `${fbUser.uid}@users.complexity.local`,
          displayName: fbUser.displayName ?? null,
          authProvider: 'google',
        });
      } else {
        setUser(null);
      }
      setAuthLoading(false);
    });
    return () => unsubscribe();
  }, []);

  const registerWithEmail = useCallback(
    async (fullName: string, email: string, password: string) => {
      setAuthError(null);
      const res = await fetch('/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ fullName, email, password }),
      });
      if (!res.ok) {
        const msg = await parseAuthApiError(res);
        setAuthError(msg);
        throw new Error(msg);
      }
      const data = (await res.json()) as {
        token: string;
        user: { id: number; uid: string; email: string; displayName: string | null };
      };
      sessionTokenRef.current = data.token;
      setUser({
        id: data.user.id,
        uid: data.user.uid,
        email: data.user.email,
        displayName: data.user.displayName,
        authProvider: 'password',
      });
    },
    []
  );

  const loginWithEmail = useCallback(async (email: string, password: string) => {
    setAuthError(null);
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    if (!res.ok) {
      const msg = await parseAuthApiError(res);
      setAuthError(msg);
      throw new Error(msg);
    }
    const data = (await res.json()) as {
      token: string;
      user: { id: number; uid: string; email: string; displayName: string | null };
    };
    sessionTokenRef.current = data.token;
    setUser({
      id: data.user.id,
      uid: data.user.uid,
      email: data.user.email,
      displayName: data.user.displayName,
      authProvider: 'password',
    });
  }, []);

  const signInWithGoogle = useCallback(async () => {
    setAuthError(null);
    try {
      sessionTokenRef.current = null;
      await signInWithPopup(auth, googleAuthProvider);
    } catch (error: unknown) {
      const code = (error as { code?: string })?.code;
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        return;
      }
      const message =
        error instanceof Error ? error.message : 'Unable to complete Google sign-in.';
      setAuthError(message);
    }
  }, []);

  const signOutUser = useCallback(async () => {
    setAuthError(null);
    const token = sessionTokenRef.current;
    sessionTokenRef.current = null;
    try {
      if (token) {
        await fetch('/api/auth/logout', {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
        }).catch(() => undefined);
      }
      if (auth.currentUser) {
        await signOut(auth);
      }
      setUser(null);
    } catch (error: unknown) {
      setAuthError(error instanceof Error ? error.message : 'Failed to sign out.');
    }
  }, []);

  const getIdToken = useCallback(async (): Promise<string | null> => {
    if (sessionTokenRef.current) {
      return sessionTokenRef.current;
    }
    if (!auth.currentUser) return null;
    try {
      return await auth.currentUser.getIdToken();
    } catch {
      return null;
    }
  }, []);

  const clearAuthError = useCallback(() => setAuthError(null), []);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      authLoading,
      authError,
      sandboxSessionId: sessionIdRef.current,
      registerWithEmail,
      loginWithEmail,
      signInWithGoogle,
      signOutUser,
      getIdToken,
      clearAuthError,
    }),
    [
      user,
      authLoading,
      authError,
      registerWithEmail,
      loginWithEmail,
      signInWithGoogle,
      signOutUser,
      getIdToken,
      clearAuthError,
    ]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
