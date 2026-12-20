'use client';

import type { ReactNode } from 'react';
import { createContext, useContext, useEffect, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { getFirebaseClientAuth, signOutClient } from '@/shared/lib/firebase-client';
import { apiRequest } from '@/shared/api/client';
import type { SessionUserDto } from '@/shared/types/domain';

interface AuthContextValue {
  firebaseUser: User | null;
  sessionUser: SessionUserDto | null;
  loading: boolean;
  error: string | null;
  refreshSession: () => Promise<void>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [sessionUser, setSessionUser] = useState<SessionUserDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadSessionProfile = async () => {
    try {
      const res = await apiRequest<{ user: SessionUserDto }>('/me');
      setSessionUser(res.user);
      setError(null);
    } catch (err) {
      setSessionUser(null);
      setError(err instanceof Error ? err.message : 'Unable to load session profile.');
    }
  };

  useEffect(() => {
    let mounted = true;
    const auth = getFirebaseClientAuth();
    const unsub = onAuthStateChanged(auth, async (user) => {
      if (!mounted) return;
      setFirebaseUser(user);
      if (user) {
        await loadSessionProfile();
      } else {
        setSessionUser(null);
        setError(null);
      }
      if (mounted) {
        setLoading(false);
      }
    });
    return () => {
      mounted = false;
      unsub();
    };
  }, []);

  const signOut = async () => {
    await signOutClient();
    setFirebaseUser(null);
    setSessionUser(null);
  };

  return (
    <AuthContext.Provider
      value={{
        firebaseUser,
        sessionUser,
        loading,
        error,
        refreshSession: loadSessionProfile,
        signOut,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within AuthProvider');
  }
  return ctx;
}
