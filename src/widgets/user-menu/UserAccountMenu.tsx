import { useEffect, useRef, useState } from 'react';
import {
  Building2,
  ChevronDown,
  Languages,
  LogOut,
  Settings,
  User,
} from 'lucide-react';
import { useApp } from '../../shared/lib/app-context';

interface UserAccountMenuProps {
  /** 'header' renders a compact pill opening downward; 'sidebar' renders the full card opening upward */
  variant: 'header' | 'sidebar';
  /** When variant='sidebar', shrinks trigger to avatar circle only */
  compact?: boolean;
  /** Optional callback fired when navigating from the menu (e.g. closing mobile drawer) */
  onAction?: () => void;
}

function formatRoleLabel(role: string): string {
  if (role === 'platform_admin') return 'Administrator';
  if (role === 'tenant_admin') return 'Tenant Admin';
  return role
    .split('_')
    .filter(Boolean)
    .map((word) => word[0].toUpperCase() + word.slice(1))
    .join(' ');
}

export function UserAccountMenu({ variant, compact = false, onAction }: UserAccountMenuProps) {
  const {
    user,
    profile,
    activeRole,
    isPlatformAdmin,
    accessibleTenants,
    activeTenantId,
    locale,
    setLocale,
    t,
    navigate,
    signOut,
  } = useApp();

  const [open, setOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const activeUser = profile ?? user;
  const displayName = activeUser?.displayName?.trim() || activeUser?.username || '';
  const username = activeUser?.username || '';
  const email = activeUser?.email || '';
  const roleLabel = formatRoleLabel(activeRole);

  const activeTenant =
    typeof activeTenantId === 'number'
      ? accessibleTenants.find((item) => item.id === activeTenantId)
      : null;

  const tenantDisplay =
    activeTenantId === 'all' && isPlatformAdmin
      ? t.userMenu.allTenants
      : activeTenant?.name || activeUser?.memberships?.[0]?.tenantName || null;

  const initials =
    displayName
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() ?? '')
      .join('') || (username[0]?.toUpperCase() ?? 'U');

  useEffect(() => {
    if (!open) {
      return;
    }

    const onPointerDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setOpen(false);
        triggerRef.current?.focus();
        return;
      }

      const items = menuRef.current?.querySelectorAll<HTMLButtonElement>(
        '[role="menuitem"]:not([disabled])',
      );
      if (!items || items.length === 0) return;

      const list = Array.from(items);
      const currentIdx = list.indexOf(document.activeElement as HTMLButtonElement);

      if (event.key === 'ArrowDown') {
        event.preventDefault();
        const next = currentIdx < 0 ? 0 : (currentIdx + 1) % list.length;
        list[next]?.focus();
      } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        const prev = currentIdx <= 0 ? list.length - 1 : currentIdx - 1;
        list[prev]?.focus();
      } else if (event.key === 'Home') {
        event.preventDefault();
        list[0]?.focus();
      } else if (event.key === 'End') {
        event.preventDefault();
        list[list.length - 1]?.focus();
      }
    };

    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  // Move focus to first menu item on keyboard-initiated open
  const handleTriggerKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!open) {
        setOpen(true);
        requestAnimationFrame(() => {
          const items = menuRef.current?.querySelectorAll<HTMLButtonElement>(
            '[role="menuitem"]:not([disabled])',
          );
          if (!items || items.length === 0) return;
          if (event.key === 'ArrowUp') {
            items[items.length - 1]?.focus();
          } else {
            items[0]?.focus();
          }
        });
      }
    }
  };

  if (!activeUser) return null;

  const handleNavigate = (route: 'profile' | 'settings') => {
    setOpen(false);
    navigate(route);
    onAction?.();
  };

  const handleSignOut = async () => {
    if (signingOut) return;
    setSigningOut(true);
    setOpen(false);
    try {
      await signOut();
    } finally {
      setSigningOut(false);
    }
  };

  const popoverPositionClass =
    variant === 'header'
      ? 'top-full mt-2 end-0 w-[272px] max-w-[calc(100vw-1.5rem)] origin-top-right rtl:origin-top-left'
      : compact
        ? 'bottom-full mb-2 start-0 w-[264px] max-w-[calc(100vw-1.5rem)] origin-bottom-left rtl:origin-bottom-right'
        : 'bottom-full mb-2 inset-x-0 min-w-[236px] origin-bottom';

  return (
    <div ref={containerRef} className="relative">
      {/* Trigger Button */}
      {variant === 'header' ? (
        <button
          ref={triggerRef}
          type="button"
          onClick={() => setOpen((prev) => !prev)}
          onKeyDown={handleTriggerKeyDown}
          aria-haspopup="menu"
          aria-expanded={open}
          aria-label={`${displayName} — ${roleLabel}`}
          className={`h-9 ps-1.5 pe-2.5 rounded-full bg-surface border inline-flex items-center gap-2 text-start shadow-[0_1px_3px_rgba(16,17,22,0.035)] transition-colors duration-150 cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500/30 ${
            open
              ? 'border-[var(--gradian-primary-border)] bg-accent-soft/60'
              : 'border-line hover:border-[var(--gradian-primary-border)] hover:bg-surface-hover'
          }`}
        >
          <span
            className="w-6.5 h-6.5 rounded-full bg-gradient-to-br from-violet-100 to-indigo-100 dark:from-violet-500/25 dark:to-indigo-500/20 border border-violet-200/70 dark:border-violet-400/25 text-accent-ink text-[10px] font-semibold flex items-center justify-center shrink-0"
            aria-hidden="true"
          >
            {initials}
          </span>
          <span className="hidden md:flex flex-col leading-none min-w-0 max-w-[132px]">
            <span className="text-[11.5px] font-semibold text-ink truncate">
              {displayName}
            </span>
            <span className="text-[9.5px] text-ink-muted truncate mt-0.5">
              {roleLabel}
            </span>
          </span>
          <ChevronDown
            className={`w-3.5 h-3.5 text-ink-subtle shrink-0 transition-transform duration-150 ${
              open ? 'rotate-180 text-accent-ink' : ''
            }`}
            strokeWidth={1.65}
            aria-hidden="true"
          />
        </button>
      ) : (
        <button
          ref={triggerRef}
          type="button"
          onClick={() => setOpen((prev) => !prev)}
          onKeyDown={handleTriggerKeyDown}
          aria-haspopup="menu"
          aria-expanded={open}
          title={displayName}
          className={`w-full rounded-[var(--gradian-radius-popover)] border transition-colors duration-150 flex items-center cursor-pointer text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500/30 ${
            open
              ? 'border-[var(--gradian-primary-border)] bg-accent-soft/45'
              : 'border-line bg-surface hover:border-[var(--gradian-primary-border)] hover:bg-surface-hover'
          } ${compact ? 'justify-center p-2' : 'justify-between gap-2.5 p-2.5'}`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <span
              className="w-9 h-9 rounded-full bg-gradient-to-br from-violet-100 to-indigo-100 dark:from-violet-500/25 dark:to-indigo-500/20 border border-violet-200/60 dark:border-violet-400/25 text-accent-ink text-[11px] font-semibold flex items-center justify-center shrink-0"
              aria-hidden="true"
            >
              {initials}
            </span>
            {!compact && (
              <div className="min-w-0 leading-tight">
                <p className="text-[length:var(--gradian-fs-table-body)] font-semibold text-ink truncate">
                  {displayName}
                </p>
                <p className="text-[length:var(--gradian-fs-meta)] text-ink-muted truncate mt-0.5">
                  {roleLabel}
                </p>
              </div>
            )}
          </div>
          {!compact && (
            <ChevronDown
              className={`w-4 h-4 text-ink-subtle shrink-0 transition-transform duration-150 ${
                open ? 'rotate-180 text-accent-ink' : ''
              }`}
              strokeWidth={1.65}
              aria-hidden="true"
            />
          )}
        </button>
      )}

      {/* Floating Popover Menu */}
      {open && (
        <div
          ref={menuRef}
          role="menu"
          aria-label={t.userMenu.myProfile}
          className={`absolute z-[var(--gradian-z-modal)] rounded-[var(--gradian-radius-popover)] border border-line bg-surface shadow-[var(--gradian-shadow-popover)] overflow-hidden meridian-popover-enter ${popoverPositionClass}`}
        >
          {/* User Identity Header */}
          <div className="p-3.5 border-b border-line-subtle bg-surface-subtle/50">
            <div className="flex items-start gap-2.5 min-w-0">
              <span
                className="w-9 h-9 rounded-full bg-gradient-to-br from-violet-100 to-indigo-100 dark:from-violet-500/25 dark:to-indigo-500/20 border border-violet-200/70 dark:border-violet-400/25 text-accent-ink text-[11px] font-semibold flex items-center justify-center shrink-0 mt-0.5"
                aria-hidden="true"
              >
                {initials}
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-[length:var(--gradian-fs-card-title)] font-semibold text-ink truncate leading-snug">
                  {displayName}
                </p>
                {username && (
                  <p className="text-[length:var(--gradian-fs-meta)] font-mono text-ink-muted truncate">
                    @{username}
                  </p>
                )}
                {email && (
                  <p
                    className="text-[length:var(--gradian-fs-meta)] text-ink-muted truncate mt-0.5"
                    title={email}
                  >
                    {email}
                  </p>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 mt-2.5">
              <span className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-accent-soft border border-[var(--gradian-primary-border)]/70 text-[10px] font-semibold text-accent-ink">
                {roleLabel}
              </span>
              {tenantDisplay && (
                <span
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-surface border border-line text-[10px] font-medium text-ink-secondary max-w-full truncate"
                  title={tenantDisplay}
                >
                  <Building2 className="w-2.5 h-2.5 shrink-0 text-ink-subtle" strokeWidth={1.7} aria-hidden="true" />
                  <span className="truncate">{tenantDisplay}</span>
                </span>
              )}
            </div>
          </div>

          {/* Horizontal Language Selector (theme toggle remains in global header) */}
          <div className="p-2.5 border-b border-line-subtle">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-ink-muted shrink-0">
                <Languages className="w-3.5 h-3.5 text-ink-subtle" strokeWidth={1.65} aria-hidden="true" />
                <span>{t.userMenu.language}</span>
              </span>
              <div
                role="group"
                aria-label={t.userMenu.language}
                className="inline-flex items-center rounded-lg border border-line bg-surface-subtle p-0.5 gap-0.5"
              >
                <button
                  type="button"
                  role="menuitem"
                  aria-pressed={locale === 'en'}
                  onClick={() => setLocale('en')}
                  className={`h-6.5 px-2.5 rounded-md text-[11px] font-medium transition-all duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500/30 ${
                    locale === 'en'
                      ? 'bg-surface text-accent-ink shadow-xs border border-[var(--gradian-primary-border)]/70'
                      : 'text-ink-secondary hover:text-ink hover:bg-surface/60 border border-transparent'
                  }`}
                >
                  English
                </button>
                <span className="h-3.5 w-px bg-line shrink-0" aria-hidden="true" />
                <button
                  type="button"
                  role="menuitem"
                  aria-pressed={locale === 'fa'}
                  onClick={() => setLocale('fa')}
                  className={`h-6.5 px-2.5 rounded-md text-[11px] font-medium transition-all duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500/30 ${
                    locale === 'fa'
                      ? 'bg-surface text-accent-ink shadow-xs border border-[var(--gradian-primary-border)]/70'
                      : 'text-ink-secondary hover:text-ink hover:bg-surface/60 border border-transparent'
                  }`}
                >
                  فارسی
                </button>
              </div>
            </div>
          </div>

          {/* Navigation Actions */}
          <div className="p-1.5 space-y-0.5">
            <button
              type="button"
              role="menuitem"
              onClick={() => handleNavigate('profile')}
              className="w-full px-2.5 py-2 rounded-xl flex items-start gap-2.5 text-start hover:bg-surface-hover transition-colors cursor-pointer focus-visible:outline-none focus-visible:bg-surface-hover"
            >
              <User className="w-4 h-4 text-ink-secondary mt-0.5 shrink-0" strokeWidth={1.65} aria-hidden="true" />
              <div className="min-w-0 leading-tight">
                <p className="text-[length:var(--gradian-fs-table-body)] font-semibold text-ink">
                  {t.userMenu.myProfile}
                </p>
                <p className="text-[11px] text-ink-muted mt-0.5">
                  {t.userMenu.myProfileHint}
                </p>
              </div>
            </button>

            {isPlatformAdmin && (
              <button
                type="button"
                role="menuitem"
                onClick={() => handleNavigate('settings')}
                className="w-full px-2.5 py-2 rounded-xl flex items-start gap-2.5 text-start hover:bg-surface-hover transition-colors cursor-pointer focus-visible:outline-none focus-visible:bg-surface-hover"
              >
                <Settings className="w-4 h-4 text-ink-secondary mt-0.5 shrink-0" strokeWidth={1.65} aria-hidden="true" />
                <div className="min-w-0 leading-tight">
                  <p className="text-[length:var(--gradian-fs-table-body)] font-semibold text-ink">
                    {t.userMenu.accountSettings}
                  </p>
                  <p className="text-[11px] text-ink-muted mt-0.5">
                    {t.userMenu.accountSettingsHint}
                  </p>
                </div>
              </button>
            )}
          </div>

          {/* Sign Out */}
          <div className="p-1.5 border-t border-line-subtle">
            <button
              type="button"
              role="menuitem"
              disabled={signingOut}
              onClick={() => void handleSignOut()}
              className="w-full px-2.5 py-2 rounded-xl flex items-start gap-2.5 text-start text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors cursor-pointer disabled:opacity-50 focus-visible:outline-none focus-visible:bg-rose-50 dark:focus-visible:bg-rose-950/40"
            >
              <LogOut className="w-4 h-4 mt-0.5 shrink-0" strokeWidth={1.65} aria-hidden="true" />
              <div className="min-w-0 leading-tight">
                <p className="text-[length:var(--gradian-fs-table-body)] font-semibold">
                  {t.userMenu.signOut}
                </p>
                <p className="text-[11px] text-rose-600/80 dark:text-rose-400/80 mt-0.5">
                  {t.userMenu.signOutHint}
                </p>
              </div>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
