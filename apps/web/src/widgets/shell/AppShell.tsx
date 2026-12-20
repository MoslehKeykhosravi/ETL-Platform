'use client';

import type { ReactNode } from 'react';
import { AuthProvider } from './AuthProvider';
import { Sidebar } from './Sidebar';
import { TopHeader } from './TopHeader';
import { UiPreferencesProvider } from './UiPreferencesProvider';

export function AppShell({ children }: { children: ReactNode }) {
  return (
    <UiPreferencesProvider>
      <AuthProvider>
        <div className="flex min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
          <Sidebar />
          <div className="flex min-w-0 flex-1 flex-col">
            <TopHeader />
            <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-8 sm:px-6 lg:px-8">
              {children}
            </main>
          </div>
        </div>
      </AuthProvider>
    </UiPreferencesProvider>
  );
}
