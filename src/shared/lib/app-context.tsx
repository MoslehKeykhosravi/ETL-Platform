import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { auth, logOut, signInWithGoogle } from '../../lib/firebase';
import { dictionaries, getDirection, type Translations } from '../config/i18n';
import type { RouteId } from '../config/navigation';
import type { Locale, ServiceHealthItem, ThemeMode } from '../types/platform';
import { fetchPublicHealth } from '../api/client';

export interface ToastMessage {
  id: number;
  tone: 'info' | 'success' | 'warning' | 'error';
  text: string;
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
  globalSearch: string;
  setGlobalSearch: (q: string) => void;
  user: User | null;
  authReady: boolean;
  isLiveMode: boolean;
  infrastructure: ServiceHealthItem[];
  signIn: () => Promise<void>;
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
  const [globalSearch, setGlobalSearch] = useState('');
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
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

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (firebaseUser) => {
      setUser(firebaseUser);
      setAuthReady(true);
    });
    return () => unsub();
  }, []);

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

  const signIn = useCallback(async () => {
    try {
      await signInWithGoogle();
      notify('Signed in. Workspace switched to live PostgreSQL mode.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Sign-in cancelled.', 'warning');
    }
  }, [notify]);

  const signOut = useCallback(async () => {
    await logOut();
    notify('Signed out. Showing read-only sample preview.', 'info');
  }, [notify]);

  const value: AppContextValue = {
    locale,
    dir,
    t: dictionaries[locale],
    setLocale: setLocaleState,
    theme,
    toggleTheme: () => setTheme((prev) => (prev === 'light' ? 'dark' : 'light')),
    activeRoute,
    navigate: setActiveRoute,
    globalSearch,
    setGlobalSearch,
    user,
    authReady,
    isLiveMode: Boolean(user),
    infrastructure,
    signIn,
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
