'use client';

import type { ReactNode } from 'react';
import { createContext, useContext, useEffect, useState } from 'react';

export type Locale = 'en' | 'fa';
export type ThemeMode = 'light' | 'dark';

interface UiPreferencesContextValue {
  locale: Locale;
  theme: ThemeMode;
  sidebarOpen: boolean;
  setSidebarOpen: (open: boolean) => void;
  toggleTheme: () => void;
  toggleLocale: () => void;
}

const UiPreferencesContext = createContext<UiPreferencesContextValue | null>(null);

export function UiPreferencesProvider({ children }: { children: ReactNode }) {
  const [locale, setLocale] = useState<Locale>('en');
  const [theme, setTheme] = useState<ThemeMode>('light');
  const [sidebarOpen, setSidebarOpen] = useState(false);

  useEffect(() => {
    try {
      const storedTheme = window.localStorage.getItem('meridian-theme');
      const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
      const initialTheme: ThemeMode =
        storedTheme === 'dark' || (!storedTheme && prefersDark) ? 'dark' : 'light';
      setTheme(initialTheme);
      document.documentElement.classList.toggle('dark', initialTheme === 'dark');

      const storedLang = window.localStorage.getItem('meridian-lang');
      const initialLocale: Locale = storedLang === 'fa' ? 'fa' : 'en';
      setLocale(initialLocale);
      document.documentElement.lang = initialLocale;
      document.documentElement.dir = initialLocale === 'fa' ? 'rtl' : 'ltr';
    } catch {
      // ignore storage access restrictions
    }
  }, []);

  const toggleTheme = () => {
    setTheme((prev) => {
      const next: ThemeMode = prev === 'dark' ? 'light' : 'dark';
      document.documentElement.classList.toggle('dark', next === 'dark');
      try {
        window.localStorage.setItem('meridian-theme', next);
      } catch {
        // ignore
      }
      return next;
    });
  };

  const toggleLocale = () => {
    setLocale((prev) => {
      const next: Locale = prev === 'en' ? 'fa' : 'en';
      document.documentElement.lang = next;
      document.documentElement.dir = next === 'fa' ? 'rtl' : 'ltr';
      try {
        window.localStorage.setItem('meridian-lang', next);
      } catch {
        // ignore
      }
      return next;
    });
  };

  return (
    <UiPreferencesContext.Provider
      value={{ locale, theme, sidebarOpen, setSidebarOpen, toggleTheme, toggleLocale }}
    >
      {children}
    </UiPreferencesContext.Provider>
  );
}

export function useUiPreferences(): UiPreferencesContextValue {
  const ctx = useContext(UiPreferencesContext);
  if (!ctx) {
    throw new Error('useUiPreferences must be used within UiPreferencesProvider');
  }
  return ctx;
}
