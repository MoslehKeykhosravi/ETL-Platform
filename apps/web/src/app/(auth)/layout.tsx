import type { ReactNode } from 'react';
import { Layers } from 'lucide-react';
import Link from 'next/link';

export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-slate-50 px-4 py-12 dark:bg-slate-950">
      <div className="w-full max-w-md space-y-6">
        <Link
          href="/overview"
          className="flex items-center justify-center gap-3 text-slate-900 dark:text-slate-100"
        >
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-indigo-600 text-white shadow-sm">
            <Layers className="h-5 w-5" />
          </div>
          <div className="leading-tight">
            <div className="text-base font-semibold tracking-tight">Meridian DataOps</div>
            <div className="font-mono text-xs text-slate-500 dark:text-slate-400">
              Enterprise ETL Control Plane
            </div>
          </div>
        </Link>
        <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs sm:p-8 dark:border-slate-800 dark:bg-slate-900">
          {children}
        </div>
      </div>
    </div>
  );
}
