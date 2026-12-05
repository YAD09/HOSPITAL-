import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut as fbSignOut, User } from 'firebase/auth';
import { auth, googleAuthProvider } from '../lib/firebase';
import type { SessionData } from '../types';

interface AuthContextValue {
  firebaseUser: User | null;
  session: SessionData | null;
  activeOrgId: string | null;
  loading: boolean;
  error: string | null;
  wsConnected: boolean;
  signInWithGoogle: () => Promise<void>;
  signOut: () => Promise<void>;
  switchOrganization: (orgId: string) => void;
  refreshSession: () => Promise<void>;
  apiFetch: <T = any>(path: string, init?: RequestInit) => Promise<T>;
  subscribeOrgUpdates: (listener: () => void) => () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [session, setSession] = useState<SessionData | null>(null);
  const [activeOrgId, setActiveOrgId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [wsConnected, setWsConnected] = useState(false);

  const listenersRef = useRef<Set<() => void>>(new Set());
  const wsRef = useRef<WebSocket | null>(null);
  const activeOrgIdRef = useRef<string | null>(null);
  activeOrgIdRef.current = activeOrgId;

  const getFreshToken = useCallback(async (user: User | null) => {
    if (!user) return null;
    return user.getIdToken();
  }, []);

  const apiFetch = useCallback(
    async <T = any>(path: string, init: RequestInit = {}): Promise<T> => {
      const user = auth.currentUser;
      const headers = new Headers(init.headers || {});
      if (!headers.has('Content-Type') && init.body && !(init.body instanceof FormData)) {
        headers.set('Content-Type', 'application/json');
      }
      if (user) {
        const idToken = await user.getIdToken();
        headers.set('Authorization', `Bearer ${idToken}`);
      }
      if (activeOrgIdRef.current && !headers.has('X-Organization-Id')) {
        headers.set('X-Organization-Id', activeOrgIdRef.current);
      }

      const res = await fetch(path, { ...init, headers });
      if (!res.ok) {
        let message = `Request failed (${res.status})`;
        try {
          const data = await res.json();
          if (data?.error) message = data.error;
        } catch {
          // ignore
        }
        throw new Error(message);
      }

      const contentType = res.headers.get('content-type') || '';
      if (contentType.includes('application/json')) {
        return (await res.json()) as T;
      }
      return (await res.text()) as unknown as T;
    },
    []
  );

  const loadSession = useCallback(
    async (user: User, preferredOrgId?: string | null) => {
      try {
        setError(null);
        const idToken = await user.getIdToken();
        const headers: Record<string, string> = {
          Authorization: `Bearer ${idToken}`,
        };
        if (preferredOrgId) {
          headers['X-Organization-Id'] = preferredOrgId;
        }
        const res = await fetch('/api/me', { headers });
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          throw new Error(data?.error || 'Could not load organization session');
        }
        const data = (await res.json()) as SessionData;
        setSession(data);
        const resolvedOrgId = data.activeOrganization?.id || data.organizations[0]?.id || null;
        setActiveOrgId(resolvedOrgId);
      } catch (err) {
        console.error('Session load error:', err);
        setError(err instanceof Error ? err.message : 'Unable to load session');
      } finally {
        setLoading(false);
      }
    },
    []
  );

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (user) => {
      setFirebaseUser(user);
      if (user) {
        setLoading(true);
        await loadSession(user, activeOrgIdRef.current);
      } else {
        setSession(null);
        setActiveOrgId(null);
        setLoading(false);
      }
    });
    return () => unsub();
  }, [loadSession]);

  // Real-time WebSocket connection scoped to active organization
  useEffect(() => {
    if (!firebaseUser || !activeOrgId) {
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
      setWsConnected(false);
      return;
    }

    let cancelled = false;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    const connect = async () => {
      if (cancelled) return;
      try {
        const idToken = await getFreshToken(firebaseUser);
        if (!idToken || cancelled) return;
        const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        const ws = new WebSocket(`${protocol}//${window.location.host}/ws`);
        wsRef.current = ws;

        ws.onopen = () => {
          setWsConnected(true);
          ws.send(
            JSON.stringify({
              type: 'subscribe:org',
              organizationId: activeOrgId,
              idToken,
            })
          );
        };

        ws.onmessage = (event) => {
          try {
            const msg = JSON.parse(event.data);
            if (msg?.type === 'queue:updated') {
              for (const fn of listenersRef.current) {
                fn();
              }
            }
          } catch {
            // ignore
          }
        };

        ws.onclose = () => {
          setWsConnected(false);
          if (!cancelled) {
            reconnectTimer = setTimeout(connect, 4000);
          }
        };
      } catch {
        setWsConnected(false);
      }
    };

    connect();

    return () => {
      cancelled = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
    };
  }, [firebaseUser, activeOrgId, getFreshToken]);

  const signInWithGoogle = useCallback(async () => {
    setError(null);
    try {
      await signInWithPopup(auth, googleAuthProvider);
    } catch (err: any) {
      if (err?.code !== 'auth/popup-closed-by-user') {
        setError(err?.message || 'Google sign-in failed. Please allow popups and try again.');
      }
    }
  }, []);

  const signOut = useCallback(async () => {
    await fbSignOut(auth);
    setSession(null);
    setActiveOrgId(null);
  }, []);

  const switchOrganization = useCallback(
    (orgId: string) => {
      setActiveOrgId(orgId);
      activeOrgIdRef.current = orgId;
      if (firebaseUser) {
        loadSession(firebaseUser, orgId);
      }
    },
    [firebaseUser, loadSession]
  );

  const refreshSession = useCallback(async () => {
    if (firebaseUser) {
      await loadSession(firebaseUser, activeOrgIdRef.current);
    }
  }, [firebaseUser, loadSession]);

  const subscribeOrgUpdates = useCallback((listener: () => void) => {
    listenersRef.current.add(listener);
    return () => {
      listenersRef.current.delete(listener);
    };
  }, []);

  return (
    <AuthContext.Provider
      value={{
        firebaseUser,
        session,
        activeOrgId,
        loading,
        error,
        wsConnected,
        signInWithGoogle,
        signOut,
        switchOrganization,
        refreshSession,
        apiFetch,
        subscribeOrgUpdates,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
