'use client';

import type { ReactNode } from 'react';
import { X } from 'lucide-react';
import Link from 'next/link';
import { ShieldAlert, Clock } from 'lucide-react';
import { useUiPreferences } from '@/widgets/shell/UiPreferencesProvider';

export function Dialog({
  open,
  title,
  description,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  description?: string;
  onClose: () => void;
  children: ReactNode;
}) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="fixed inset-0 bg-slate-950/55 backdrop-blur-xs" onClick={onClose} />
      <div className="relative z-10 max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-xl border border-slate-200 bg-white shadow-xl dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 px-6 py-4 dark:border-slate-800">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">{title}</h2>
            {description && (
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{description}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="p-6">{children}</div>
      </div>
    </div>
  );
}

export function AuthRequiredState({ message }: { message?: string }) {
  const { locale } = useUiPreferences();
  const isFa = locale === 'fa';

  return (
    <div className="flex flex-col items-start gap-4 rounded-lg border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
      <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
        <ShieldAlert className="h-4 w-4 text-amber-600 dark:text-amber-400" />
        {isFa ? 'نیاز به احراز هویت' : 'Authentication Required'}
      </div>
      <p className="max-w-xl text-sm leading-relaxed text-slate-600 dark:text-slate-400">
        {message ??
          (isFa
            ? 'این ماژول داده‌های واقعی را از مسیرهای محافظت‌شده /api/v1/* می‌خواند. برای دسترسی، با حساب Google خود وارد شوید.'
            : 'This module reads and mutates tenant-scoped records via protected Next.js /api/v1/* Route Handlers. Sign in with Google to access live operational data.')}
      </p>
      <Link
        href="/login"
        className="inline-flex h-9 items-center rounded-md bg-indigo-600 px-4 text-sm font-medium text-white transition-colors hover:bg-indigo-500"
      >
        {isFa ? 'ورود به کنترل‌پلین' : 'Sign in to Control Plane'}
      </Link>
    </div>
  );
}

export function DeferredModuleState({
  moduleName,
  description,
  plannedApiEndpoints,
}: {
  moduleName: string;
  description: string;
  plannedApiEndpoints: string[];
}) {
  return (
    <div className="space-y-4 rounded-lg border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
      <div className="flex items-center gap-2 font-mono text-xs font-medium text-amber-700 dark:text-amber-400">
        <Clock className="h-3.5 w-3.5" />
        Scheduled for Phase 1E Backend API Parity
      </div>
      <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">{moduleName}</h2>
      <p className="max-w-2xl text-sm leading-relaxed text-slate-600 dark:text-slate-400">
        {description} To keep this migration truthful with zero mock data, this view awaits its
        corresponding Next.js API Route Handlers. Full functionality remains available on the
        preserved Vite + Express fallback (`npm run dev`).
      </p>
      <div className="border-t border-slate-100 pt-4 dark:border-slate-800">
        <div className="mb-2 text-xs font-medium text-slate-500 dark:text-slate-400">
          Pending API Endpoints (Phase 1E):
        </div>
        <div className="flex flex-wrap gap-2">
          {plannedApiEndpoints.map((ep) => (
            <code
              key={ep}
              className="rounded bg-slate-100 px-2 py-1 font-mono text-[11px] text-slate-700 dark:bg-slate-800 dark:text-slate-300"
            >
              {ep}
            </code>
          ))}
        </div>
      </div>
    </div>
  );
}

export function ErrorBanner({ message }: { message: string }) {
  return (
    <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200">
      {message}
    </div>
  );
}
