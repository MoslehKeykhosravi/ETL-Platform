import { Globe, LogIn, LogOut, Menu, Moon, Search, Sun } from 'lucide-react';
import { findGroupForRoute } from '../../shared/config/navigation';
import { useApp } from '../../shared/lib/app-context';
import { Button } from '../../shared/ui/Button';

interface AppHeaderProps {
  onOpenMobile: () => void;
}

export function AppHeader({ onOpenMobile }: AppHeaderProps) {
  const {
    activeRoute,
    t,
    locale,
    setLocale,
    theme,
    toggleTheme,
    globalSearch,
    setGlobalSearch,
    user,
    signIn,
    signOut,
  } = useApp();

  const groupKey = findGroupForRoute(activeRoute);

  return (
    <header className="sticky top-0 z-30 h-14 bg-white/95 dark:bg-slate-900/95 backdrop-blur border-b border-slate-200 dark:border-slate-800 px-4 lg:px-6 flex items-center justify-between gap-4">
      <div className="flex items-center gap-3 min-w-0">
        <button
          type="button"
          onClick={onOpenMobile}
          aria-label="Open navigation menu"
          className="lg:hidden p-2 rounded-lg text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800 cursor-pointer shrink-0"
        >
          <Menu className="w-5 h-5" />
        </button>
        <div className="flex items-center gap-2 text-xs sm:text-sm min-w-0">
          <span className="text-slate-500 dark:text-slate-400 hidden sm:inline whitespace-nowrap">
            {t.groups[groupKey]}
          </span>
          <span className="text-slate-300 dark:text-slate-700 hidden sm:inline" aria-hidden="true">
            /
          </span>
          <span className="font-semibold text-slate-900 dark:text-slate-100 truncate">
            {t.nav[activeRoute]}
          </span>
        </div>
      </div>

      <div className="flex items-center gap-2 sm:gap-3 shrink-0">
        <div className="relative hidden md:block w-56 lg:w-64">
          <Search
            className="w-3.5 h-3.5 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="search"
            value={globalSearch}
            onChange={(e) => setGlobalSearch(e.target.value)}
            placeholder={t.searchPlaceholder}
            aria-label={t.searchPlaceholder}
            className="w-full ps-9 pe-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-violet-500/40"
          />
        </div>

        <button
          type="button"
          onClick={() => setLocale(locale === 'en' ? 'fa' : 'en')}
          aria-label={locale === 'en' ? 'Switch language to Persian' : 'Switch language to English'}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap"
        >
          <Globe className="w-3.5 h-3.5" aria-hidden="true" />
          <span>{locale === 'en' ? 'FA' : 'EN'}</span>
        </button>

        <button
          type="button"
          onClick={toggleTheme}
          aria-label={theme === 'light' ? 'Switch to dark mode' : 'Switch to light mode'}
          className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
        >
          {theme === 'light' ? <Moon className="w-3.5 h-3.5" /> : <Sun className="w-3.5 h-3.5" />}
        </button>

        {user ? (
          <div className="flex items-center gap-2 shrink-0">
            <span className="hidden xl:inline text-xs text-slate-600 dark:text-slate-300 max-w-[160px] truncate">
              {user.email}
            </span>
            <Button size="sm" variant="secondary" onClick={signOut}>
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{t.signOut}</span>
            </Button>
          </div>
        ) : (
          <Button size="sm" variant="primary" onClick={signIn}>
            <LogIn className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">{t.signIn}</span>
          </Button>
        )}
      </div>
    </header>
  );
}
