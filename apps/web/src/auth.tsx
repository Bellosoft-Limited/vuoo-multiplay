import type { SignInRequest, SignUpRequest, UserProfile } from '@vuoo/contracts';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { Navigate, useLocation } from 'react-router';

import { ApiError, type AdminApi } from './api.js';
import { useT } from './i18n.js';

// User session in the app (ADR-0005): the HttpOnly cookie is the source of truth; the app only asks
// the server who is signed in and returns to sign-in when any call answers 401.

/** `ciatec`: a CIATEC account (ADR-0005); `local`: an account created by `pnpm admin:create` (ADR-0005). */
export type SignInProvider = 'ciatec' | 'local';

type SessionState =
  { status: 'loading' } | { status: 'anonymous' } | { status: 'authenticated'; user: UserProfile };

interface AuthContextValue {
  api: AdminApi;
  session: SessionState;
  signIn: (provider: SignInProvider, input: SignInRequest) => Promise<void>;
  signUp: (input: SignUpRequest) => Promise<void>;
  logout: () => Promise<void>;
  /** Handles call errors: a 401 ends the local session and goes to login. */
  handleError: (error: unknown) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ api, children }: { api: AdminApi; children: ReactNode }) {
  const [session, setSession] = useState<SessionState>({ status: 'loading' });

  useEffect(() => {
    let active = true;
    api.getSession().then(
      (response) => {
        if (active) setSession({ status: 'authenticated', user: response.user });
      },
      () => {
        if (active) setSession({ status: 'anonymous' });
      },
    );
    return () => {
      active = false;
    };
  }, [api]);

  const signIn = useCallback(
    async (provider: SignInProvider, input: SignInRequest) => {
      const response = provider === 'local' ? await api.login(input) : await api.signIn(input);
      setSession({ status: 'authenticated', user: response.user });
    },
    [api],
  );

  const signUp = useCallback(
    async (input: SignUpRequest) => {
      const response = await api.signUp(input);
      setSession({ status: 'authenticated', user: response.user });
    },
    [api],
  );

  const logout = useCallback(async () => {
    try {
      await api.logout();
    } finally {
      setSession({ status: 'anonymous' });
    }
  }, [api]);

  const handleError = useCallback((error: unknown) => {
    if (error instanceof ApiError && error.code === 'UNAUTHENTICATED') {
      setSession({ status: 'anonymous' });
    }
  }, []);

  const value = useMemo(
    () => ({ api, session, signIn, signUp, logout, handleError }),
    [api, session, signIn, signUp, logout, handleError],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth outside AuthProvider');
  return context;
}

/** Routes that require a session; without one, goes to sign-in and returns afterwards to where it was. */
export function RequireAuth({ children }: { children: ReactNode }) {
  const { session } = useAuth();
  const location = useLocation();
  const t = useT();
  if (session.status === 'loading') {
    return (
      <p role="status" className="p-6 text-muted-foreground">
        {t('common.status.loading')}
      </p>
    );
  }
  if (session.status === 'anonymous') {
    return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  }
  return children;
}

export function useSessionUser(): UserProfile {
  const { session } = useAuth();
  if (session.status !== 'authenticated') throw new Error('useSessionUser without a session');
  return session.user;
}
