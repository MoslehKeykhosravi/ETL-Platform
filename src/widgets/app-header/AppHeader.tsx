import { useEffect, useMemo, useState } from 'react';
import {
  Maximize2,
  Menu,
  Minimize2,
  Moon,
  Search,
  Sun,
} from 'lucide-react';
import { NAV_GROUPS, findGroupForRoute, type NavItem } from '../../shared/config/navigation';
import { useApp } from '../../shared/lib/app-context';
import { Dialog } from '../../shared/ui/Dialog';
import { GlobalMoreActionsMenu, NotificationBellDropdown } from './HeaderMenus';

interface AppHeaderProps {
  onOpenMobile: () => void;
}

export function AppHeader({ onOpenMobile }: AppHeaderProps) {
  const {
    activeRoute,
    navigate,
    t,
    locale,
    theme,
    toggleTheme,
    globalSearch,
    setGlobalSearch,
    isPlatformAdmin,
    isTenantAdmin,
  } = useApp();

  const [paletteOpen, setPaletteOpen] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);

  const groupKey = findGroupForRoute(activeRoute);

  const allNavItems = useMemo(() => {
    const canAccess = (item: NavItem) => {
      if (!item.access || item.access === 'all') return true;
      if (item.access === 'platform_admin') return isPlatformAdmin;
      if (item.access === 'tenant_or_platform_admin') return isPlatformAdmin || isTenantAdmin;
      return true;
    };
    return NAV_GROUPS.flatMap((group) =>
      group.items.filter(canAccess).map((item) => ({ ...item, groupKey: group.key })),
    );
  }, [isPlatformAdmin, isTenantAdmin]);

  const activeNavItem = useMemo(
    () => allNavItems.find((item) => item.id === activeRoute),
    [allNavItems, activeRoute],
  );
  const ActiveIcon = activeNavItem?.icon;

  const matchingPages = useMemo(() => {
    const q = globalSearch.trim().toLowerCase();
    if (!q) return allNavItems;
    return allNavItems.filter(
      (item) =>
        t.nav[item.id].toLowerCase().includes(q) ||
        t.groups[item.groupKey].toLowerCase().includes(q),
    );
  }, [allNavItems, globalSearch, t]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const toggleFullscreen = async () => {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await document.documentElement.requestFullscreen();
      }
    } catch {
      // Fullscreen may be blocked by iframe permissions; fail silently
    }
  };

  return (
    <>
      <header className="sticky top-0 z-[var(--gradian-z-header)] h-[var(--gradian-header-h)] bg-canvas/90 backdrop-blur-md px-4 lg:px-2 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onOpenMobile}
            aria-label="Open navigation menu"
            className="lg:hidden w-9 h-9 rounded-full bg-surface border border-line flex items-center justify-center text-ink-secondary shadow-[0_1px_3px_rgba(16,17,22,0.04)] cursor-pointer shrink-0"
          >
            <Menu className="w-4 h-4" strokeWidth={1.7} />
          </button>

          {ActiveIcon && (
            <span
              className="hidden sm:flex w-9 h-9 rounded-[12px] bg-accent-soft border border-[var(--gradian-primary-border)]/70 text-accent-ink items-center justify-center shrink-0"
              aria-hidden="true"
            >
              <ActiveIcon className="w-[17px] h-[17px]" strokeWidth={1.65} />
            </span>
          )}

          <div className="min-w-0 leading-tight">
            <h1 className="text-[length:var(--gradian-fs-page-title)] font-semibold tracking-tight text-ink truncate">
              {t.nav[activeRoute]}
            </h1>
            <p className="text-[length:var(--gradian-fs-meta)] text-ink-muted truncate mt-0.5">
              {t.groups[groupKey]}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setPaletteOpen(true)}
            aria-label={t.searchPlaceholder}
            className="inline-flex items-center gap-2 h-8 px-3 rounded-full bg-surface border border-line text-[length:var(--gradian-fs-btn-sm)] text-ink-muted hover:border-[var(--gradian-primary-border)] hover:text-ink shadow-[0_1px_3px_rgba(16,17,22,0.035)] transition-colors cursor-pointer whitespace-nowrap"
          >
            <Search className="w-3.5 h-3.5 shrink-0" strokeWidth={1.65} aria-hidden="true" />
            <span className="hidden md:inline max-w-[155px] truncate">
              {globalSearch.trim()
                ? globalSearch
                : locale === 'fa'
                  ? 'جستجو...'
                  : 'Search Meridian'}
            </span>
            <kbd className="hidden lg:inline-flex items-center rounded-md border border-line bg-surface-subtle px-1.5 py-0.5 text-[9.5px] font-mono text-ink-muted">
              Ctrl+K
            </kbd>
          </button>

          <button
            type="button"
            onClick={() => void toggleFullscreen()}
            aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
            title={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
            className="hidden sm:flex w-9 h-9 rounded-full bg-surface border border-line items-center justify-center text-ink-secondary hover:border-[var(--gradian-primary-border)] hover:text-ink shadow-[0_1px_3px_rgba(16,17,22,0.035)] transition-colors cursor-pointer shrink-0"
          >
            {isFullscreen ? <Minimize2 className="w-4 h-4" strokeWidth={1.7} /> : <Maximize2 className="w-4 h-4" strokeWidth={1.7} />}
          </button>

          <button
            type="button"
            onClick={toggleTheme}
            aria-label={theme === 'light' ? 'Switch to dark mode' : 'Switch to light mode'}
            title={theme === 'light' ? 'Dark mode' : 'Light mode'}
            className="w-9 h-9 rounded-full bg-surface border border-line flex items-center justify-center text-ink-secondary hover:border-[var(--gradian-primary-border)] hover:text-ink shadow-[0_1px_3px_rgba(16,17,22,0.035)] transition-colors cursor-pointer shrink-0"
          >
            {theme === 'light' ? <Moon className="w-4 h-4" strokeWidth={1.7} /> : <Sun className="w-4 h-4" strokeWidth={1.7} />}
          </button>

          <NotificationBellDropdown />
          <GlobalMoreActionsMenu onOpenSearch={() => setPaletteOpen(true)} />
        </div>
      </header>

      <Dialog
        open={paletteOpen}
        title={locale === 'fa' ? 'جستجو در مریدین' : 'Search Meridian'}
        description={
          locale === 'fa'
            ? 'بین صفحات جابجا شوید یا روی جدول فعال فیلتر اعمال کنید.'
            : 'Jump to any workspace page or filter records in the active table.'
        }
        onClose={() => setPaletteOpen(false)}
        maxWidthClass="max-w-lg"
      >
        <div className="space-y-4">
          <div className="relative">
            <Search
              className="w-4 h-4 text-slate-400 absolute start-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              autoFocus
              type="search"
              value={globalSearch}
              onChange={(e) => setGlobalSearch(e.target.value)}
              placeholder={t.searchPlaceholder}
              className="w-full rounded-full border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0E1117] ps-10 pe-4 py-2.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-violet-500/25 focus:border-violet-500"
            />
          </div>

          <div className="space-y-1 max-h-72 overflow-y-auto">
            <p className="text-[11px] font-medium text-slate-400 px-2 pb-1">
              {locale === 'fa' ? 'صفحات' : 'Pages'}
            </p>
            {matchingPages.length === 0 ? (
              <p className="text-xs text-slate-500 text-center py-6">
                {locale === 'fa'
                  ? 'صفحه‌ای مطابقت نداشت — عبارت جستجو برای فیلتر جدول فعال باقی می‌ماند.'
                  : 'No pages matched — your query stays active as a table filter.'}
              </p>
            ) : (
              matchingPages.map((item) => {
                const Icon = item.icon;
                const isActive = item.id === activeRoute;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      navigate(item.id);
                      setPaletteOpen(false);
                    }}
                    className={`w-full flex items-center justify-between gap-3 px-3 py-2.5 rounded-2xl text-start transition-colors cursor-pointer ${
                      isActive
                        ? 'bg-violet-50 text-violet-700 dark:bg-violet-500/15 dark:text-violet-300'
                        : 'text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800/70'
                    }`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <Icon className="w-4 h-4 shrink-0 opacity-80" aria-hidden="true" />
                      <span className="text-sm font-medium truncate">{t.nav[item.id]}</span>
                    </span>
                    <span className="text-xs text-slate-400 shrink-0">{t.groups[item.groupKey]}</span>
                  </button>
                );
              })
            )}
          </div>
        </div>
      </Dialog>
    </>
  );
}
