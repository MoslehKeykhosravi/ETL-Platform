'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { LucideIcon } from 'lucide-react';
import {
  Activity,
  Bell,
  Building2,
  CalendarClock,
  Database,
  FileCode2,
  GitBranch,
  GitMerge,
  Layers,
  LayoutDashboard,
  Network,
  PlayCircle,
  Plug,
  Server,
  Settings,
  ShieldCheck,
  Sparkles,
  Users,
  Workflow,
  X,
} from 'lucide-react';
import { NAV_GROUPS, type NavItemConfig } from '@/shared/config/navigation';
import { useUiPreferences } from './UiPreferencesProvider';

const ICON_MAP: Record<NavItemConfig['iconKey'], LucideIcon> = {
  'layout-dashboard': LayoutDashboard,
  'building-2': Building2,
  plug: Plug,
  database: Database,
  'git-merge': GitMerge,
  'file-code-2': FileCode2,
  'calendar-clock': CalendarClock,
  'play-circle': PlayCircle,
  sparkles: Sparkles,
  activity: Activity,
  bell: Bell,
  network: Network,
  'git-branch': GitBranch,
  users: Users,
  'shield-check': ShieldCheck,
  server: Server,
  settings: Settings,
  workflow: Workflow,
};

export function Sidebar() {
  const pathname = usePathname();
  const { locale, sidebarOpen, setSidebarOpen } = useUiPreferences();

  const renderContent = () => (
    <div className="flex h-full flex-col bg-white dark:bg-slate-900">
      <div className="flex h-16 items-center justify-between border-b border-slate-200 px-5 dark:border-slate-800">
        <Link
          href="/dashboard"
          className="flex items-center gap-3 text-slate-900 dark:text-slate-100"
          onClick={() => setSidebarOpen(false)}
        >
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-indigo-600 text-white shadow-sm">
            <Layers className="h-5 w-5" />
          </div>
          <div className="min-w-0 leading-tight">
            <div className="truncate text-sm font-semibold tracking-tight">Meridian</div>
            <div className="truncate font-mono text-[11px] text-slate-500 dark:text-slate-400">
              Next.js Control Plane
            </div>
          </div>
        </Link>
        <button
          type="button"
          onClick={() => setSidebarOpen(false)}
          aria-label="Close navigation"
          className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 lg:hidden dark:text-slate-400 dark:hover:bg-slate-800"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <nav className="flex-1 overflow-y-auto px-3 py-4" aria-label="Control plane modules">
        <div className="space-y-6">
          {NAV_GROUPS.map((group) => (
            <div key={group.id}>
              <div className="mb-2 px-2.5 text-[11px] font-semibold tracking-wider text-slate-400 uppercase dark:text-slate-500">
                {locale === 'fa' ? group.labelFa : group.labelEn}
              </div>
              <ul className="space-y-0.5">
                {group.items.map((item) => {
                  const Icon = ICON_MAP[item.iconKey];
                  const isCurrent =
                    pathname === item.href ||
                    (item.href === '/overview' && pathname === '/') ||
                    (item.href === '/pipelines' && pathname.startsWith('/pipelines'));
                  const label = locale === 'fa' ? item.labelFa : item.labelEn;

                  return (
                    <li key={item.id}>
                      <Link
                        href={item.href}
                        onClick={() => setSidebarOpen(false)}
                        className={[
                          'flex items-center justify-between gap-2 rounded-md px-2.5 py-2 text-sm font-medium transition-colors',
                          isCurrent
                            ? 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300'
                            : 'text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800',
                        ].join(' ')}
                      >
                        <span className="flex min-w-0 items-center gap-2.5">
                          <Icon className="h-4 w-4 shrink-0" />
                          <span className="truncate">{label}</span>
                        </span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>
      </nav>

      <div className="border-t border-slate-200 px-5 py-3.5 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
        <div className="flex items-center justify-between">
          <span>{locale === 'fa' ? 'فاز مهاجرت' : 'Platform Phase'}</span>
          <span className="font-mono font-medium text-slate-700 dark:text-slate-200">7</span>
        </div>
      </div>
    </div>
  );

  return (
    <>
      <aside className="hidden w-64 shrink-0 border-e border-slate-200 lg:block dark:border-slate-800">
        <div className="sticky top-0 h-screen">{renderContent()}</div>
      </aside>

      {sidebarOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden" role="dialog" aria-modal="true">
          <div
            className="fixed inset-0 bg-slate-950/50 backdrop-blur-xs"
            onClick={() => setSidebarOpen(false)}
          />
          <aside className="relative z-10 h-full w-64 border-e border-slate-200 shadow-xl dark:border-slate-800">
            {renderContent()}
          </aside>
        </div>
      )}
    </>
  );
}
