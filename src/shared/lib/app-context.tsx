import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { dictionaries, getDirection, type Translations } from '../config/i18n';
import { ROUTE_PERMISSIONS, type RouteId } from '../config/navigation';
import type {
  AuthProviderType,
  Locale,
  ServiceHealthItem,
  TenantDTO,
  TenantMembershipDTO,
  ThemeMode,
  UserDTO,
  UserRole,
} from '../types/platform';
import { fetchPublicHealth } from '../api/client';
import {
  authFetch,
  clearSessionToken,
  getSessionToken,
  setActiveTenantHeader,
  setSessionToken,
  setUnauthorizedHandler,
} from './auth-token';

export interface ToastMessage {
  id: number;
  tone: 'info' | 'success' | 'warning' | 'error';
  text: string;
}

export interface AuthProviderInfo {
  id: AuthProviderType;
  label: string;
  configured: boolean;
  detail: string;
}

export interface AuthStatusInfo {
  adminUsername: string;
  adminConfigured: boolean;
  adminSetupRequired: boolean;
  envOverrideActive: boolean;
  postgresConfigured: boolean;
  ldapConfigured: boolean;
  providers: AuthProviderInfo[];
}

interface SessionResponse {
  token: string;
  expiresAt: string;
  user: UserDTO;
  isPlatformAdmin: boolean;
  memberships: TenantMembershipDTO[];
  error?: string;
}

interface AppContextValue {
  locale: Locale;
  dir: 'ltr' | 'rtl';
  t: Translations;
  setLocale: (locale: Locale) => void;
  theme: ThemeMode;
  toggleTheme: () => void;
  activeRoute: RouteId;
  navigate: (route: RouteId) => void;
  pendingDesignerPipelineId: number | null;
  openPipelineInDesigner: (pipelineId: number) => void;
  clearPendingDesignerPipelineId: () => void;
  aiContextPipelineId: number | null;
  setAiContextPipelineId: (pipelineId: number | null) => void;
  aiInitialPrompt: string | null;
  openMeridianAi: (opts?: { pipelineId?: number | null; initialPrompt?: string | null }) => void;
  clearAiInitialPrompt: () => void;
  globalSearch: string;
  setGlobalSearch: (q: string) => void;
  user: UserDTO | null;
  profile: UserDTO | null;
  profileReady: boolean;
  profileError: string | null;
  isPlatformAdmin: boolean;
  isTenantAdmin: boolean;
  activeRole: UserRole;
  permissions: string[];
  can: (permission: string) => boolean;
  canAccessRoute: (route: RouteId) => boolean;
  memberships: TenantMembershipDTO[];
  accessibleTenants: TenantDTO[];
  activeTenantId: number | 'all' | null;
  setActiveTenantId: (id: number | 'all' | null) => void;
  refreshProfile: () => Promise<void>;
  authReady: boolean;
  authStatus: AuthStatusInfo | null;
  refreshAuthStatus: () => Promise<void>;
  isLiveMode: boolean;
  infrastructure: ServiceHealthItem[];
  signInWithPassword: (username: string, password: string) => Promise<void>;
  setupInitialAdmin: (
    username: string,
    password: string,
    displayName?: string,
  ) => Promise<void>;
  signOut: () => Promise<void>;
  notify: (text: string, tone?: ToastMessage['tone']) => void;
  toasts: ToastMessage[];
  dismissToast: (id: number) => void;
}

const AppContext = createContext<AppContextValue | null>(null);

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>(() => {
    const saved = localStorage.getItem('meridian-locale');
    return saved === 'fa' ? 'fa' : 'en';
  });
  const [theme, setTheme] = useState<ThemeMode>(() => {
    const saved = localStorage.getItem('meridian-theme');
    return saved === 'dark' ? 'dark' : 'light';
  });
  const [activeRoute, setActiveRoute] = useState<RouteId>('dashboard');
  const [pendingDesignerPipelineId, setPendingDesignerPipelineId] = useState<number | null>(null);
  const [aiContextPipelineId, setAiContextPipelineId] = useState<number | null>(null);
  const [aiInitialPrompt, setAiInitialPrompt] = useState<string | null>(null);
  const [globalSearch, setGlobalSearch] = useState('');
  const [user, setUser] = useState<UserDTO | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authStatus, setAuthStatus] = useState<AuthStatusInfo | null>(null);
  const [profileReady, setProfileReady] = useState(true);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [isPlatformAdmin, setIsPlatformAdmin] = useState(false);
  const [memberships, setMemberships] = useState<TenantMembershipDTO[]>([]);
  const [accessibleTenants, setAccessibleTenants] = useState<TenantDTO[]>([]);
  const [activeTenantId, setActiveTenantIdState] = useState<number | 'all' | null>(null);
  const [infrastructure, setInfrastructure] = useState<ServiceHealthItem[]>([]);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const dir = getDirection(locale);

  useEffect(() => {
    document.documentElement.lang = locale;
    document.documentElement.dir = dir;
    localStorage.setItem('meridian-locale', locale);
  }, [locale, dir]);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    localStorage.setItem('meridian-theme', theme);
  }, [theme]);

  const notify = useCallback((text: string, tone: ToastMessage['tone'] = 'info') => {
    const id = Date.now() + Math.floor(Math.random() * 1000);
    setToasts((prev) => [...prev.slice(-3), { id, tone, text }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((item) => item.id !== id));
    }, 4500);
  }, []);

  const dismissToast = useCallback((id: number) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const clearClientSession = useCallback(() => {
    clearSessionToken();
    setActiveTenantHeader(null);
    setUser(null);
    setIsPlatformAdmin(false);
    setMemberships([]);
    setAccessibleTenants([]);
    setActiveTenantIdState(null);
    setProfileError(null);
    setProfileReady(true);
  }, []);

  const refreshAuthStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/v1/auth/status');
      if (res.ok) {
        const data = (await res.json()) as AuthStatusInfo;
        setAuthStatus(data);
      }
    } catch {
      // Leave authStatus null; login UI still renders local form gracefully.
    } finally {
      setAuthReady(true);
    }
  }, []);

  const loadTenantsForCurrentSession = useCallback(async (nextAdmin: boolean) => {
    try {
      const tenantsRes = await authFetch('/api/v1/tenants');
      if (!tenantsRes.ok) {
        setAccessibleTenants([]);
        return;
      }
      const tenantsBody = (await tenantsRes.json().catch(() => ({}))) as { tenants?: TenantDTO[] };
      const list = Array.isArray(tenantsBody.tenants) ? tenantsBody.tenants : [];
      setAccessibleTenants(list);
      setActiveTenantIdState((prev) => {
        let next: number | 'all' | null;
        if (nextAdmin) {
          if (prev === 'all') next = 'all';
          else if (typeof prev === 'number' && list.some((t) => t.id === prev)) next = prev;
          else next = 'all';
        } else if (list.length === 1) next = list[0].id;
        else if (typeof prev === 'number' && list.some((t) => t.id === prev)) next = prev;
        else next = list[0]?.id ?? null;
        setActiveTenantHeader(next);
        return next;
      });
    } catch {
      setAccessibleTenants([]);
    }
  }, []);

  const refreshProfile = useCallback(async () => {
    if (!getSessionToken()) {
      clearClientSession();
      return;
    }
    setProfileReady(false);
    setProfileError(null);
    try {
      const meRes = await authFetch('/api/v1/me');
      if (meRes.status === 401) {
        clearClientSession();
        return;
      }
      const meBody = (await meRes.json()) as {
        user?: UserDTO;
        isPlatformAdmin?: boolean;
        memberships?: TenantMembershipDTO[];
        error?: string;
      };
      if (!meRes.ok || !meBody.user) {
        setProfileError(meBody.error ?? 'Unable to verify your workspace access.');
        return;
      }
      const nextAdmin = Boolean(meBody.isPlatformAdmin);
      setUser(meBody.user);
      setIsPlatformAdmin(nextAdmin);
      setMemberships(Array.isArray(meBody.memberships) ? meBody.memberships : []);
      await loadTenantsForCurrentSession(nextAdmin);
    } catch (err) {
      setProfileError(err instanceof Error ? err.message : 'Failed to load user profile.');
    } finally {
      setProfileReady(true);
    }
  }, [clearClientSession, loadTenantsForCurrentSession]);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      clearClientSession();
    });
    return () => setUnauthorizedHandler(null);
  }, [clearClientSession]);

  useEffect(() => {
    void refreshAuthStatus();
  }, [refreshAuthStatus]);

  useEffect(() => {
    fetchPublicHealth()
      .then((res: { infrastructure?: ServiceHealthItem[] }) => {
        if (Array.isArray(res.infrastructure)) {
          setInfrastructure(res.infrastructure);
        }
      })
      .catch(() => {
        setInfrastructure([
          {
            id: 'api',
            name: 'Control Plane API',
            plane: 'Control Plane',
            status: 'unreachable',
            detail: 'Health probe failed to reach /api/v1/health.',
            configuredVia: 'runtime',
          },
        ]);
      });
  }, []);

  const applyAuthenticatedSession = useCallback(
    async (session: SessionResponse) => {
      setSessionToken(session.token);
      setUser(session.user);
      setIsPlatformAdmin(Boolean(session.isPlatformAdmin));
      setMemberships(Array.isArray(session.memberships) ? session.memberships : []);
      setProfileError(null);
      setProfileReady(false);
      await loadTenantsForCurrentSession(Boolean(session.isPlatformAdmin));
      setProfileReady(true);
    },
    [loadTenantsForCurrentSession],
  );

  const signInWithPassword = useCallback(
    async (username: string, password: string) => {
      const res = await fetch('/api/v1/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: username.trim(),
          password,
        }),
      });
      const body = (await res.json().catch(() => ({}))) as Partial<SessionResponse>;
      if (!res.ok || !body.token || !body.user) {
        throw new Error(body.error ?? 'Invalid username or password.');
      }
      await applyAuthenticatedSession(body as SessionResponse);
      notify(`Signed in as ${body.user.username}.`, 'success');
    },
    [applyAuthenticatedSession, notify],
  );

  const setupInitialAdmin = useCallback(
    async (username: string, password: string, displayName?: string) => {
      const res = await fetch('/api/v1/auth/setup-admin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: username.trim(),
          password,
          displayName: displayName?.trim() || 'Administrator',
        }),
      });
      const body = (await res.json().catch(() => ({}))) as Partial<SessionResponse>;
      if (!res.ok || !body.token || !body.user) {
        throw new Error(body.error ?? 'Failed to initialize administrator account.');
      }
      await applyAuthenticatedSession(body as SessionResponse);
      void refreshAuthStatus();
      notify(`Administrator account "${body.user.username}" initialized.`, 'success');
    },
    [applyAuthenticatedSession, notify, refreshAuthStatus],
  );

  const signOut = useCallback(async () => {
    try {
      if (getSessionToken()) {
        await authFetch('/api/v1/auth/logout', { method: 'POST' }).catch(() => undefined);
      }
    } finally {
      clearClientSession();
      setActiveRoute('dashboard');
      notify('Signed out.', 'info');
    }
  }, [clearClientSession, notify]);

  const setActiveTenantId = useCallback(
    (id: number | 'all' | null) => {
      if (id === 'all' && !isPlatformAdmin) return;
      if (typeof id === 'number' && !isPlatformAdmin && !accessibleTenants.some((t) => t.id === id)) return;
      setActiveTenantHeader(id);
      setActiveTenantIdState(id);
    },
    [isPlatformAdmin, accessibleTenants],
  );

  useEffect(() => {
    setActiveTenantHeader(activeTenantId);
  }, [activeTenantId]);

  const activeMembership =
    typeof activeTenantId === 'number'
      ? memberships.find((m) => m.tenantId === activeTenantId)
      : memberships[0];
  const activeRole: UserRole = isPlatformAdmin
    ? 'platform_admin'
    : activeMembership?.role ?? user?.role ?? 'data_analyst';
  const isTenantAdmin =
    !isPlatformAdmin &&
    (user?.role === 'tenant_admin' || memberships.some((m) => m.role === 'tenant_admin'));
  const permissions = isPlatformAdmin
    ? (user?.permissions ?? [])
    : typeof activeTenantId === 'number'
      ? (memberships.find((membership) => membership.tenantId === activeTenantId)?.permissions ?? [])
      : memberships.length
        ? Array.from(new Set(memberships.flatMap((membership) => membership.permissions ?? [])))
        : (user?.permissions ?? []);
  const can = (permission: string) =>
    isPlatformAdmin || permission === 'workspace:read' || permissions.includes(permission);
  const canAccessRoute = (route: RouteId) => {
    if (isPlatformAdmin) return true;
    const required = ROUTE_PERMISSIONS[route];
    if (!required) return true;
    return (Array.isArray(required) ? required : [required]).some((permission) => can(permission));
  };

  const value: AppContextValue = {
    locale,
    dir,
    t: dictionaries[locale],
    setLocale: setLocaleState,
    theme,
    toggleTheme: () => setTheme((prev) => (prev === 'light' ? 'dark' : 'light')),
    activeRoute,
    navigate: setActiveRoute,
    pendingDesignerPipelineId,
    openPipelineInDesigner: (pipelineId: number) => {
      setPendingDesignerPipelineId(pipelineId);
      setActiveRoute('designer');
    },
    clearPendingDesignerPipelineId: () => setPendingDesignerPipelineId(null),
    aiContextPipelineId,
    setAiContextPipelineId,
    aiInitialPrompt,
    openMeridianAi: (opts) => {
      if (opts?.pipelineId !== undefined) setAiContextPipelineId(opts.pipelineId);
      if (opts?.initialPrompt !== undefined) setAiInitialPrompt(opts.initialPrompt);
      setActiveRoute('meridian_ai');
    },
    clearAiInitialPrompt: () => setAiInitialPrompt(null),
    globalSearch,
    setGlobalSearch,
    user,
    profile: user,
    profileReady,
    profileError,
    isPlatformAdmin,
    isTenantAdmin,
    activeRole,
    permissions,
    can,
    canAccessRoute,
    memberships,
    accessibleTenants,
    activeTenantId,
    setActiveTenantId,
    refreshProfile,
    authReady,
    authStatus,
    refreshAuthStatus,
    isLiveMode: Boolean(user),
    infrastructure,
    signInWithPassword,
    setupInitialAdmin,
    signOut,
    notify,
    toasts,
    dismissToast,
  };

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
