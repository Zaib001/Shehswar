'use client';

/**
 * SHEHSWAR ONE360 - Authentication & Permission Context
 *
 * Guarantees:
 * - Compact token persistence & automatic refresh-token rotation across browser refreshes
 * - Transparent self-healing of legacy oversized tokens without HTTP 431 crashes
 * - Immediate synchronization of authorized company context before workspace views mount
 * - Safe handling of transient network/server errors without prematurely destroying sessions
 */
import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { AuthUser, Action, Resource, SecurityContext } from '@shehswar/types';
import {
  ApiClient,
  ApiHttpError,
  TOKEN_STORAGE_KEY,
  REFRESH_TOKEN_STORAGE_KEY,
  ACTIVE_COMPANY_STORAGE_KEY,
  ACTIVE_COMPANY_NAME_STORAGE_KEY,
  isJwtExpired,
  isLegacyOversizedJwt,
} from '../lib/api-client';

interface AuthContextType {
  user: AuthUser | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  login: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  refreshSession: () => Promise<boolean>;
  can: (action: Action, resource: Resource, context?: SecurityContext) => boolean;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

function syncInitialActiveCompanyStorage(authUser: AuthUser): void {
  if (typeof window === 'undefined') return;
  const authorized = Array.isArray(authUser.authorizedCompanies) ? authUser.authorizedCompanies : [];
  const savedId = localStorage.getItem(ACTIVE_COMPANY_STORAGE_KEY);

  // Preserve saved active company if still authorized for this user
  if (savedId && savedId !== 'ALL' && authorized.some((c) => c.id === savedId)) {
    const match = authorized.find((c) => c.id === savedId)!;
    localStorage.setItem(ACTIVE_COMPANY_STORAGE_KEY, match.id);
    localStorage.setItem(ACTIVE_COMPANY_NAME_STORAGE_KEY, match.name);
    return;
  }

  // Otherwise resolve authoritative default company for this user and overwrite any stale ID
  const userCompanyId = authUser.companyId || authUser.company?.id || '';
  const isParentUser = Boolean(
    authUser.isSuperAdmin ||
      authUser.company?.isParent ||
      authUser.company?.code === 'COMP-SHEHSWAR' ||
      authUser.company?.companyType === 'PARENT_MANUFACTURING' ||
      authUser.permissions?.includes('company:cross_company_view'),
  );

  let defaultComp = isParentUser
    ? authorized.find((c) => c.isParent || c.code === 'COMP-SHEHSWAR') ||
      authorized.find((c) => c.id === userCompanyId) ||
      authorized[0]
    : authorized.find((c) => c.id === userCompanyId) || authorized[0];

  if (!defaultComp && authUser.company?.id) {
    defaultComp = authUser.company;
  }

  if (defaultComp?.id) {
    localStorage.setItem(ACTIVE_COMPANY_STORAGE_KEY, defaultComp.id);
    localStorage.setItem(ACTIVE_COMPANY_NAME_STORAGE_KEY, defaultComp.name || '');
  } else {
    localStorage.removeItem(ACTIVE_COMPANY_STORAGE_KEY);
    localStorage.removeItem(ACTIVE_COMPANY_NAME_STORAGE_KEY);
  }
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);

  const restoreSession = useCallback(async (): Promise<boolean> => {
    try {
      const token = localStorage.getItem(TOKEN_STORAGE_KEY);
      const refreshToken = localStorage.getItem(REFRESH_TOKEN_STORAGE_KEY);

      if (!token && !refreshToken) {
        setUser(null);
        return false;
      }

      // Self-heal expired or legacy oversized (> 4 KB / embedded permissions) tokens via refresh
      if (!token || isJwtExpired(token, 30) || isLegacyOversizedJwt(token)) {
        if (!refreshToken || isJwtExpired(refreshToken, 0)) {
          ApiClient.clearAuthStorage();
          setUser(null);
          return false;
        }
        const newToken = await ApiClient.refreshAccessToken();
        if (!newToken) {
          ApiClient.clearAuthStorage();
          setUser(null);
          return false;
        }
      }

      // Omit X-Company-ID when fetching identity so a stale company header can never block /auth/me
      const res = await ApiClient.get<AuthUser>('/api/v1/auth/me', undefined, {
        omitCompanyHeader: true,
      });

      if (res.success && res.data) {
        syncInitialActiveCompanyStorage(res.data);
        setUser(res.data);
        return true;
      }

      ApiClient.clearAuthStorage();
      setUser(null);
      return false;
    } catch (err: any) {
      const status = err instanceof ApiHttpError ? err.status : (err?.status ?? 0);
      if (status === 401 || status === 403 || status === 431) {
        ApiClient.clearAuthStorage();
        setUser(null);
      } else {
        // Transient network / 502 / 503 error: do NOT destroy valid persisted tokens
        console.warn('Transient error while restoring session:', err?.message || err);
        setUser(null);
      }
      return false;
    }
  }, []);

  // Restore session on initial mount & monitor token health proactively
  useEffect(() => {
    let mounted = true;

    const initAuth = async () => {
      try {
        await restoreSession();
      } finally {
        if (mounted) {
          setIsLoading(false);
        }
      }
    };

    initAuth();

    const handleExpiredEvent = () => {
      setUser(null);
    };
    window.addEventListener('shehswar:auth:expired', handleExpiredEvent);

    // Synchronize logout across browser tabs cleanly
    const handleStorageChange = (e: StorageEvent) => {
      if (e.key === TOKEN_STORAGE_KEY && !e.newValue) {
        setUser(null);
      }
    };
    window.addEventListener('storage', handleStorageChange);

    // Proactive token health monitor: silently refresh before expiry (or if oversized)
    const checkTokenHealth = async () => {
      const token = localStorage.getItem(TOKEN_STORAGE_KEY);
      const refreshToken = localStorage.getItem(REFRESH_TOKEN_STORAGE_KEY);
      if (!token && !refreshToken) return;

      const needsRefresh =
        !token || isJwtExpired(token, 300) || isLegacyOversizedJwt(token);

      if (!needsRefresh) return;

      if (refreshToken && !isJwtExpired(refreshToken, 0)) {
        try {
          const refreshed = await ApiClient.refreshAccessToken();
          if (refreshed) return;
        } catch {
          // Transient network error during background check; retry on next tick
          return;
        }
      }

      if (!token || isJwtExpired(token, 0) || isLegacyOversizedJwt(token)) {
        ApiClient.handleUnauthorized(undefined, isLegacyOversizedJwt(token) ? 'token_oversized' : 'expired');
        setUser(null);
      }
    };

    const intervalId = setInterval(() => {
      void checkTokenHealth();
    }, 60000);
    const onFocus = () => {
      void checkTokenHealth();
    };
    window.addEventListener('focus', onFocus);

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void checkTokenHealth();
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      mounted = false;
      window.removeEventListener('shehswar:auth:expired', handleExpiredEvent);
      window.removeEventListener('storage', handleStorageChange);
      clearInterval(intervalId);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [restoreSession]);

  const login = async (email: string, password: string) => {
    setIsLoading(true);
    try {
      ApiClient.resetRedirectGuard();

      const res = await ApiClient.post<{
        tokens: { accessToken: string; refreshToken?: string; expiresIn?: number };
        user: AuthUser;
      }>('/api/v1/auth/login', { email, password }, undefined, {
        omitCompanyHeader: true,
        skipAuthRefresh: true,
      });

      if (res.data?.tokens?.accessToken) {
        localStorage.setItem(TOKEN_STORAGE_KEY, res.data.tokens.accessToken);
        if (res.data.tokens.refreshToken) {
          localStorage.setItem(REFRESH_TOKEN_STORAGE_KEY, res.data.tokens.refreshToken);
        }

        // Hydrate full context (including authorizedCompanies & marketAssignments) immediately
        let resolvedUser = res.data.user;
        try {
          const meRes = await ApiClient.get<AuthUser>('/api/v1/auth/me', undefined, {
            omitCompanyHeader: true,
          });
          if (meRes.success && meRes.data) {
            resolvedUser = meRes.data;
          }
        } catch {
          // Fallback to rich login user payload if /auth/me encounters a transient blip
        }

        syncInitialActiveCompanyStorage(resolvedUser);
        setUser(resolvedUser);
      }
    } finally {
      setIsLoading(false);
    }
  };

  const logout = async () => {
    try {
      await ApiClient.post('/api/v1/auth/logout', {}, undefined, {
        omitCompanyHeader: true,
        skipAuthRefresh: true,
      });
    } catch {
      // Ignored on logout
    } finally {
      ApiClient.clearAuthStorage();
      ApiClient.resetRedirectGuard();
      setUser(null);
      if (typeof window !== 'undefined' && window.location.pathname !== '/login') {
        window.location.replace('/login');
      }
    }
  };

  const can = (action: Action, resource: Resource, context?: SecurityContext): boolean => {
    if (!user) return false;
    if (user.isSuperAdmin) return true;

    if (context?.organizationId && context.organizationId !== user.organizationId) {
      return false;
    }

    const specificPerm = `${resource}:${action}`;
    const wildcardPerm = `${resource}:*`;
    return (user.permissions || []).includes(specificPerm) || (user.permissions || []).includes(wildcardPerm);
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        isAuthenticated: !!user,
        isLoading,
        login,
        logout,
        refreshSession: restoreSession,
        can,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
