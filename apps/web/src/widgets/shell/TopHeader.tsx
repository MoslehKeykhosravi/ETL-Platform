'use client';

import Link from 'next/link';
import { Globe, LogIn, LogOut, Menu, Moon, Sun } from 'lucide-react';
import { useAuth } from './AuthProvider';
import { useUiPreferences } from './UiPreferencesProvider';

export function TopHeader() {
  const { locale, theme, setSidebarOpen, toggleLocale, toggleTheme } = useUiPreferences();
  const { firebaseUser, sessionUser, signOut } = useAuth();

  return (
    <header className="sticky top-0 z-30 flex h-16 items-center justify-between border-b border-slate-200 bg-white/90 px-4 backdrop-blur-md sm:px-6 lg:px-8 dark:border-slate-800 dark:bg-slate-900/90">
      <div className="flex min-w-0 items-center gap-3">
        <button
          type="button"
          onClick={() => setSidebarOpen(true)}
          aria-label="Open navigation"
          className="rounded-md p-2 text-slate-600 hover:bg-slate-100 lg:hidden dark:text-slate-300 dark:hover:bg-slate-800"
        >
          <Menu className="h-5 w-5" />
        </button>
        <div className="min-w-0">
          <div className="truncate text-sm font-semibold text-slate-900 dark:text-slate-100">
            {locale === 'fa' ? 'کنترل‌پلین داده مریدین' : 'Meridian DataOps Control Plane'}
          </div>
          <div className="truncate text-xs text-slate-500 dark:text-slate-400">
            {locale === 'fa'
              ? 'فاز ۷ — هدرهای امنیتی، محدودیت نرخ، Docker Compose، CI و OpenTelemetry'
              : 'Phase 7 — Security headers, rate limiting, Docker Compose, CI & OpenTelemetry'}
          </div>
        </div>
      </div>

      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={toggleLocale}
          className="inline-flex h-9 items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          title="Toggle EN (LTR) / FA (RTL)"
        >
          <Globe className="h-3.5 w-3.5" />
          <span>{locale === 'en' ? 'FA' : 'EN'}</span>
        </button>

        <button
          type="button"
          onClick={toggleTheme}
          aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
          className="inline-flex h-9 w-9 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
        >
          {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
        </button>

        {firebaseUser ? (
          <div className="flex items-center gap-2">
            <div className="hidden text-end leading-tight sm:block">
              <div className="max-w-[160px] truncate text-xs font-medium text-slate-800 dark:text-slate-100">
                {sessionUser?.email ?? firebaseUser.email}
              </div>
              <div className="font-mono text-[10px] text-slate-500 dark:text-slate-400">
                {sessionUser?.role ?? 'verifying'}
              </div>
            </div>
            <button
              type="button"
              onClick={() => void signOut()}
              className="inline-flex h-9 items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">{locale === 'fa' ? 'خروج' : 'Sign Out'}</span>
            </button>
          </div>
        ) : (
          <Link
            href="/login"
            className="inline-flex h-9 items-center gap-1.5 rounded-md bg-slate-900 px-3 text-xs font-medium text-white transition-colors hover:bg-slate-800 dark:bg-indigo-600 dark:hover:bg-indigo-500"
          >
            <LogIn className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">{locale === 'fa' ? 'ورود' : 'Sign In'}</span>
          </Link>
        )}
      </div>
    </header>
  );
}
