import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Building2,
  Check,
  ChevronDown,
  ChevronUp,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  X,
} from 'lucide-react';
import { NAV_GROUPS, flattenNavItems, type NavItem, type RouteId } from '../../shared/config/navigation';
import { apiRequest } from '../../shared/api/client';
import { useApp } from '../../shared/lib/app-context';
import { NOTIFICATIONS_CHANGED_EVENT } from '../../shared/lib/notification-events';
import { MeridianLogo } from '../../shared/ui/MeridianLogo';
import { UserAccountMenu } from '../user-menu/UserAccountMenu';

interface AppSidebarProps {
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

const COLLAPSE_KEY = 'meridian_sidebar_collapsed';

export function AppSidebar({ mobileOpen, onCloseMobile }: AppSidebarProps) {
  const {
    activeRoute,
    navigate,
    t,
    locale,
    isPlatformAdmin,
    canAccessRoute,
    accessibleTenants,
    activeTenantId,
    setActiveTenantId,
    isLiveMode,
    user,
  } = useApp();
  const [unreadNotifications, setUnreadNotifications] = useState(0);

  const loadUnread = useCallback(async () => {
    if (!isLiveMode || !user) {
      setUnreadNotifications(0);
      return;
    }
    try {
      const qs = typeof activeTenantId === 'number' ? `?tenantId=${encodeURIComponent(String(activeTenantId))}` : '';
      const data = await apiRequest<{ unreadCount?: number }>(`/notifications/feed${qs}`);
      setUnreadNotifications(typeof data.unreadCount === 'number' ? data.unreadCount : 0);
    } catch {
      setUnreadNotifications(0);
    }
  }, [activeTenantId, isLiveMode, user]);

  useEffect(() => {
    void loadUnread();
    const timer = window.setInterval(() => void loadUnread(), 20000);
    const onChanged = () => void loadUnread();
    window.addEventListener(NOTIFICATIONS_CHANGED_EVENT, onChanged);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener(NOTIFICATIONS_CHANGED_EVENT, onChanged);
    };
  }, [loadUnread]);

  const [collapsed, setCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(COLLAPSE_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [navSearch, setNavSearch] = useState('');
  const [orgOpen, setOrgOpen] = useState(false);
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({
    overview: true,
    integration: true,
    operations: true,
    governance: true,
    administration: true,
  });

  const toggleCollapsed = () => {
    setOrgOpen(false);
    setCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(COLLAPSE_KEY, next ? '1' : '0');
      } catch {
        // ignore storage restrictions
      }
      return next;
    });
  };

  const canAccessItem = (item: NavItem) => canAccessRoute(item.id);

  const visibleGroups = useMemo(() => {
    const q = navSearch.trim().toLowerCase();
    return NAV_GROUPS.map((group) => ({
      ...group,
      items: group.items
        .filter(canAccessItem)
        .map((item) => ({
          ...item,
          children: item.children?.filter(canAccessItem),
        }))
        .filter((item) => {
          if (!q) return true;
          const selfMatch = t.nav[item.id].toLowerCase().includes(q);
          const childMatch = item.children?.some((child) => t.nav[child.id].toLowerCase().includes(q));
          return selfMatch || Boolean(childMatch);
        }),
    })).filter((group) => group.items.length > 0);
  }, [navSearch, canAccessRoute, t]);

  const activeTenant =
    typeof activeTenantId === 'number'
      ? accessibleTenants.find((item) => item.id === activeTenantId)
      : null;

  const tenantSummary =
    activeTenantId === 'all' && isPlatformAdmin
      ? locale === 'fa'
        ? 'همه مستاجران'
        : 'All Tenants'
      : activeTenant
        ? activeTenant.name
        : locale === 'fa'
          ? 'بدون مستاجر'
          : 'No tenant assigned';

  const canSwitchTenants = isPlatformAdmin || accessibleTenants.length > 1;

  const handleSelect = (id: RouteId) => {
    navigate(id);
    onCloseMobile();
  };

  const toggleGroup = (key: string) => {
    setOpenGroups((prev) => ({ ...prev, [key]: !(prev[key] ?? true) }));
  };

  const renderSidebarContent = (isCompact: boolean, isMobileDrawer = false) => (
    <div className="flex flex-col h-full bg-surface border border-line/85 rounded-[var(--gradian-radius-shell)] soft-surface-card p-3 gap-2.5 overflow-visible">
      {/* Top Dark Obsidian Brand Hero Card */}
      <div
        className={`brand-hero-card rounded-2xl text-white shrink-0 transition-all ${
          isCompact ? 'p-2.5 flex flex-col items-center gap-2.5' : 'p-4'
        }`}
      >
        <div className={`flex items-start justify-between gap-2 ${isCompact ? 'flex-col items-center' : ''}`}>
          <button
            type="button"
            onClick={() => handleSelect('dashboard')}
            title={t.brand}
            aria-label={t.brand}
            className="flex items-center cursor-pointer min-w-0 text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400/50 rounded-xl"
          >
            <MeridianLogo
              text={t.brand}
              variant="dark"
              size="md"
              framedSymbol={false}
              showWordmark={!isCompact}
            />
          </button>

          {isMobileDrawer ? (
            <button
              type="button"
              onClick={onCloseMobile}
              aria-label="Close navigation menu"
              className="w-8 h-8 rounded-xl bg-white/8 hover:bg-white/15 border border-white/12 flex items-center justify-center text-white/80 hover:text-white transition-colors cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" strokeWidth={1.7} />
            </button>
          ) : (
            <button
              type="button"
              onClick={toggleCollapsed}
              aria-label={isCompact ? 'Expand sidebar' : 'Collapse sidebar'}
              title={isCompact ? 'Expand sidebar' : 'Collapse sidebar'}
              className="w-8 h-8 rounded-xl bg-white/8 hover:bg-white/15 border border-white/12 flex items-center justify-center text-white/80 hover:text-white transition-colors cursor-pointer shrink-0"
            >
              {isCompact ? (
                <PanelLeftOpen className="w-4 h-4 rtl:scale-x-[-1]" strokeWidth={1.65} />
              ) : (
                <PanelLeftClose className="w-4 h-4 rtl:scale-x-[-1]" strokeWidth={1.65} />
              )}
            </button>
          )}
        </div>

        {!isCompact && (
          <p className="mt-3 text-[10px] font-medium uppercase tracking-[0.22em] text-white/60 leading-snug">
            {locale === 'fa' ? 'پلتفرم مدیریت و یکپارچه‌سازی داده' : 'Trust your data pipelines'}
          </p>
        )}
      </div>

      {/* Quick Sidebar Search */}
      {!isCompact && (
        <div className="relative shrink-0">
          <Search
            className="w-4 h-4 text-slate-400 absolute start-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
            strokeWidth={1.65}
            aria-hidden="true"
          />
          <input
            type="search"
            value={navSearch}
            onChange={(e) => setNavSearch(e.target.value)}
            placeholder={locale === 'fa' ? 'جستجو در منو...' : 'Search navigation...'}
            aria-label={locale === 'fa' ? 'جستجو در منو' : 'Search navigation'}
            className="w-full h-[var(--gradian-control-h)] rounded-full border border-line bg-surface-subtle ps-9 pe-3.5 text-[length:var(--gradian-fs-input)] text-ink placeholder:text-ink-subtle focus:outline-none focus:bg-surface focus:border-violet-400 focus:ring-2 focus:ring-violet-500/18 transition-colors"
          />
        </div>
      )}

      {/* Navigation Groups */}
      <nav
        aria-label="Primary navigation"
        className="flex-1 overflow-y-auto px-0.5 space-y-2.5 min-h-0"
      >
        {visibleGroups.length === 0 ? (
          <p className="text-xs text-slate-400 text-center py-6 px-2">
            {locale === 'fa' ? 'موردی یافت نشد.' : 'No matching pages.'}
          </p>
        ) : (
          visibleGroups.map((group) => {
            const isOverview = group.key === 'overview';
            const hasActiveChild = flattenNavItems(group.items).some((i) => i.id === activeRoute);
            const isExpanded =
              isCompact || isOverview || Boolean(navSearch.trim()) || (openGroups[group.key] ?? true);

            return (
              <div key={group.key} className="space-y-0.5">
                {!isCompact && !isOverview && (
                  <button
                    type="button"
                    onClick={() => toggleGroup(group.key)}
                    aria-expanded={isExpanded}
                    className={`w-full flex items-center justify-between gap-2 px-2.5 py-1 rounded-xl text-[length:var(--gradian-fs-label)] font-semibold tracking-tight transition-colors cursor-pointer ${
                      isExpanded || hasActiveChild
                        ? 'text-violet-600 dark:text-violet-400 hover:bg-violet-50/70 dark:hover:bg-violet-500/10'
                        : 'text-slate-500 dark:text-slate-400 hover:bg-slate-100/70 dark:hover:bg-white/5'
                    }`}
                  >
                    <span className="truncate">{t.groups[group.key]}</span>
                    {isExpanded ? (
                      <ChevronUp className="w-3.5 h-3.5 shrink-0 opacity-80" strokeWidth={1.7} aria-hidden="true" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5 shrink-0 opacity-70" strokeWidth={1.7} aria-hidden="true" />
                    )}
                  </button>
                )}

                {isExpanded && (
                  <ul className="space-y-0.5">
                    {group.items.map((item) => {
                      const Icon = item.icon;
                      const childActive = item.children?.some((child) => child.id === activeRoute) ?? false;
                      const active = activeRoute === item.id;
                      const showChildren = !isCompact && Boolean(item.children?.length) && (active || childActive || Boolean(navSearch.trim()));
                      return (
                        <li key={item.id}>
                          <button
                            type="button"
                            onClick={() => handleSelect(item.id)}
                            aria-current={active ? 'page' : undefined}
                            title={isCompact ? t.nav[item.id] : undefined}
                            className={`relative w-full flex items-center ${
                              isCompact
                                ? 'w-9 h-9 mx-auto justify-center'
                                : 'gap-2.5 px-3 h-8.5'
                            } rounded-[var(--gradian-radius-control)] text-[length:var(--gradian-fs-nav)] font-medium whitespace-nowrap transition-all duration-150 cursor-pointer ${
                              active
                                ? 'bg-obsidian text-[var(--gradian-obsidian-fg)] shadow-[var(--gradian-shadow-active-nav)]'
                                : childActive
                                  ? 'bg-accent-soft/70 text-ink'
                                  : 'text-ink-secondary hover:bg-surface-hover hover:text-ink'
                            }`}
                          >
                            <Icon
                              className={`w-4 h-4 shrink-0 ${
                                active
                                  ? 'text-[var(--gradian-obsidian-fg)]'
                                  : 'text-ink-muted'
                              }`}
                              strokeWidth={1.65}
                              aria-hidden="true"
                            />
                            {!isCompact && (
                              <span className="truncate">
                                {t.nav[item.id]}
                                {item.id === 'notifications' && unreadNotifications > 0 && (
                                  <sup
                                    aria-label={`${unreadNotifications} unread`}
                                    className={`ms-1 text-[0.72em] font-medium tabular-nums -top-[0.48em] leading-none ${
                                      active ? 'text-[var(--gradian-obsidian-fg)]/80' : 'text-amber-600 dark:text-amber-400'
                                    }`}
                                  >
                                    {unreadNotifications > 99 ? '99+' : unreadNotifications}
                                  </sup>
                                )}
                              </span>
                            )}
                            {isCompact && item.id === 'notifications' && unreadNotifications > 0 && (
                              <sup
                                aria-label={`${unreadNotifications} unread`}
                                className="absolute -top-0.5 end-0 text-[9px] font-semibold tabular-nums leading-none text-amber-600 dark:text-amber-400"
                              >
                                {unreadNotifications > 99 ? '99+' : unreadNotifications}
                              </sup>
                            )}
                          </button>
                          {showChildren && (
                            <ul className="mt-0.5 ms-4 ps-2 border-s border-line-subtle space-y-0.5">
                              {item.children!.map((child) => {
                                const ChildIcon = child.icon;
                                const childIsActive = activeRoute === child.id;
                                return (
                                  <li key={child.id}>
                                    <button
                                      type="button"
                                      onClick={() => handleSelect(child.id)}
                                      aria-current={childIsActive ? 'page' : undefined}
                                      className={`w-full flex items-center gap-2 px-2 h-8 rounded-[var(--gradian-radius-control)] text-[length:var(--gradian-fs-nav)] font-medium whitespace-nowrap transition-all duration-150 cursor-pointer ${
                                        childIsActive
                                          ? 'bg-obsidian text-[var(--gradian-obsidian-fg)] shadow-[var(--gradian-shadow-active-nav)]'
                                          : 'text-ink-secondary hover:bg-surface-hover hover:text-ink'
                                      }`}
                                    >
                                      <ChildIcon
                                        className={`w-4 h-4 shrink-0 ${
                                          childIsActive
                                            ? 'text-[var(--gradian-obsidian-fg)]'
                                            : 'text-ink-muted'
                                        }`}
                                        strokeWidth={1.65}
                                        aria-hidden="true"
                                      />
                                      <span className="truncate">{t.nav[child.id]}</span>
                                    </button>
                                  </li>
                                );
                              })}
                            </ul>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            );
          })
        )}
      </nav>

      {/* Bottom Organization Accordion & User Profile Popover */}
      <div className="space-y-2 shrink-0 pt-2 border-t border-line-subtle">
        {!isCompact && (
          <div className="rounded-[var(--gradian-radius-popover)] border border-line bg-surface-subtle overflow-hidden transition-colors">
            <button
              type="button"
              onClick={() => setOrgOpen((prev) => !prev)}
              aria-expanded={orgOpen}
              className="w-full px-3 py-2.5 flex items-center justify-between gap-2 text-start hover:bg-surface-hover transition-colors cursor-pointer"
            >
              <span className="flex items-center gap-2 min-w-0">
                <Building2 className="w-4 h-4 text-ink-muted shrink-0" strokeWidth={1.65} aria-hidden="true" />
                <span className="text-xs font-medium text-ink-secondary truncate">
                  {orgOpen ? (locale === 'fa' ? 'سازمان' : 'Organization') : tenantSummary}
                </span>
              </span>
              {orgOpen ? (
                <ChevronUp className="w-3.5 h-3.5 text-slate-400 shrink-0" strokeWidth={1.7} />
              ) : (
                <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" strokeWidth={1.7} />
              )}
            </button>

            {orgOpen && (
              <div className="border-t border-slate-200/70 dark:border-[#1D2230] p-1.5 space-y-0.5 max-h-40 overflow-y-auto">
                {canSwitchTenants ? (
                  <>
                    {isPlatformAdmin && (
                      <button
                        type="button"
                        onClick={() => {
                          setActiveTenantId('all');
                          setOrgOpen(false);
                        }}
                        className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl text-xs transition-colors cursor-pointer ${
                          activeTenantId === 'all'
                            ? 'bg-[#0B0D12] text-white dark:bg-white dark:text-[#0B0D12] font-medium'
                            : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200/60 dark:hover:bg-white/8'
                        }`}
                      >
                        <span className="truncate">{locale === 'fa' ? 'همه مستاجران' : 'All Tenants'}</span>
                        {activeTenantId === 'all' && <Check className="w-3.5 h-3.5 shrink-0" />}
                      </button>
                    )}
                    {accessibleTenants.map((tenant) => {
                      const selected = activeTenantId === tenant.id;
                      return (
                        <button
                          key={tenant.id}
                          type="button"
                          onClick={() => {
                            setActiveTenantId(tenant.id);
                            setOrgOpen(false);
                          }}
                          className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl text-xs transition-colors cursor-pointer ${
                            selected
                              ? 'bg-[#0B0D12] text-white dark:bg-white dark:text-[#0B0D12] font-medium'
                              : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200/60 dark:hover:bg-white/8'
                          }`}
                        >
                          <span className="truncate">{tenant.name}</span>
                          {selected && <Check className="w-3.5 h-3.5 shrink-0" />}
                        </button>
                      );
                    })}
                  </>
                ) : (
                  <p className="px-2.5 py-1.5 text-xs text-slate-500 dark:text-slate-400 truncate">
                    {tenantSummary}
                  </p>
                )}
              </div>
            )}
          </div>
        )}

        {/* Bottom User Profile Trigger + Upward Popover Menu */}
        <UserAccountMenu variant="sidebar" compact={isCompact} onAction={onCloseMobile} />
      </div>
    </div>
  );

  return (
    <>
      <aside
        className={`hidden lg:block shrink-0 h-[calc(100vh-1.5rem)] sticky top-3 transition-[width] duration-200 ease-[var(--gradian-ease)] ${
          collapsed ? 'w-[var(--gradian-sidebar-collapsed-w)]' : 'w-[var(--gradian-sidebar-w)]'
        }`}
      >
        {renderSidebarContent(collapsed, false)}
      </aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex p-3">
          <div
            className="fixed inset-0 bg-slate-950/45 backdrop-blur-[2px]"
            onClick={onCloseMobile}
          />
          <aside className="relative z-10 w-[276px] max-w-[84vw] h-full">
            {renderSidebarContent(false, true)}
          </aside>
        </div>
      )}
    </>
  );
}
