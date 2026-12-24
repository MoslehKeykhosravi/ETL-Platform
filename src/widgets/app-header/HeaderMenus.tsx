import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  CalendarClock,
  CheckCheck,
  GitBranch,
  MoreVertical,
  PlugZap,
  Plus,
  RefreshCw,
  Search,
  Settings,
  ShieldAlert,
  Workflow,
  XCircle,
} from 'lucide-react';
import { useApp } from '../../shared/lib/app-context';
import { apiRequest } from '../../shared/api/client';
import type { NotificationCategory, NotificationFeedItemDTO } from '../../shared/types/platform';
import type { RouteId } from '../../shared/config/navigation';
import {
  NOTIFICATIONS_CHANGED_EVENT,
  getCachedNotificationFeed,
  getNotificationCacheKey,
  markCachedNotificationsRead,
  notifyNotificationsChanged,
  setCachedNotificationFeed,
  type NotificationsChangedDetail,
} from '../../shared/lib/notification-events';

type CategoryFilter = 'all' | NotificationCategory;

const CATEGORY_META: Record<
  NotificationCategory,
  { labelEn: string; labelFa: string; Icon: typeof Bell; tone: string }
> = {
  execution_failure: {
    labelEn: 'Failures',
    labelFa: 'خطاها',
    Icon: XCircle,
    tone: 'text-rose-600 dark:text-rose-400 bg-rose-100/80 dark:bg-rose-500/18',
  },
  pipeline_event: {
    labelEn: 'Pipelines',
    labelFa: 'پایپ‌لاین‌ها',
    Icon: GitBranch,
    tone: 'text-violet-600 dark:text-violet-300 bg-violet-100/80 dark:bg-violet-500/18',
  },
  connection_issue: {
    labelEn: 'Connections',
    labelFa: 'اتصالات',
    Icon: PlugZap,
    tone: 'text-orange-600 dark:text-orange-300 bg-orange-100/80 dark:bg-orange-500/18',
  },
  schedule: {
    labelEn: 'Schedules',
    labelFa: 'زمان‌بندی',
    Icon: CalendarClock,
    tone: 'text-cyan-600 dark:text-cyan-300 bg-cyan-100/80 dark:bg-cyan-500/18',
  },
  system_alert: {
    labelEn: 'System',
    labelFa: 'سیستم',
    Icon: ShieldAlert,
    tone: 'text-amber-600 dark:text-amber-300 bg-amber-100/80 dark:bg-amber-500/18',
  },
};

function formatRelative(ts: string, locale: string): string {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  const diffMin = Math.round((Date.now() - d.getTime()) / 60000);
  if (diffMin < 1) return locale === 'fa' ? 'همین الان' : 'Just now';
  if (diffMin < 60) return locale === 'fa' ? `${diffMin} دقیقه پیش` : `${diffMin}m ago`;
  const diffHr = Math.round(diffMin / 60);
  if (diffHr < 24) return locale === 'fa' ? `${diffHr} ساعت پیش` : `${diffHr}h ago`;
  const diffDay = Math.round(diffHr / 24);
  return locale === 'fa' ? `${diffDay} روز پیش` : `${diffDay}d ago`;
}

export function NotificationBellDropdown() {
  const { locale, navigate, activeTenantId, isLiveMode, user, notify } = useApp();
  const [open, setOpen] = useState(false);
  const [category, setCategory] = useState<CategoryFilter>('all');
  const initialCache = isLiveMode && user ? getCachedNotificationFeed(activeTenantId) : null;
  const [items, setItems] = useState<NotificationFeedItemDTO[]>(() => initialCache?.items ?? []);
  const [unreadCount, setUnreadCount] = useState(() => initialCache?.unreadCount ?? 0);
  const [loading, setLoading] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [refreshingItemId, setRefreshingItemId] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isLiveMode || !user) {
      setItems([]);
      setUnreadCount(0);
      return;
    }
    const cached = getCachedNotificationFeed(activeTenantId);
    if (cached) {
      setItems(cached.items);
      setUnreadCount(cached.unreadCount);
    }
  }, [activeTenantId, isLiveMode, user]);

  const fetchFeed = useCallback(async (opts?: { silent?: boolean }) => {
    if (!isLiveMode || !user) {
      setItems([]);
      setUnreadCount(0);
      return;
    }
    if (!opts?.silent) {
      setLoading(true);
    }
    try {
      const qs =
        typeof activeTenantId === 'number'
          ? `?tenantId=${encodeURIComponent(String(activeTenantId))}`
          : '';
      const data = await apiRequest<{
        items?: NotificationFeedItemDTO[];
        unreadCount?: number;
      }>(`/notifications/feed${qs}`);
      const nextItems = Array.isArray(data.items) ? data.items : [];
      const nextUnread =
        typeof data.unreadCount === 'number'
          ? data.unreadCount
          : nextItems.filter((it) => !it.read).length;
      setItems(nextItems);
      setUnreadCount(nextUnread);
      setCachedNotificationFeed(activeTenantId, nextItems, nextUnread);
    } catch {
      // Quietly fail header polling
    } finally {
      if (!opts?.silent) {
        setLoading(false);
      }
    }
  }, [activeTenantId, isLiveMode, user]);

  useEffect(() => {
    void fetchFeed({ silent: Boolean(getCachedNotificationFeed(activeTenantId)) });
    const timer = window.setInterval(() => {
      void fetchFeed({ silent: true });
    }, 20000);
    const onChanged = (event: Event) => {
      const detail = (event as CustomEvent<NotificationsChangedDetail>).detail;
      const myKey = getNotificationCacheKey(activeTenantId);
      if (detail?.cacheKey && detail.cacheKey !== myKey) return;
      const cached = getCachedNotificationFeed(activeTenantId);
      if (cached) {
        setItems(cached.items);
        setUnreadCount(cached.unreadCount);
      }
      if (!detail?.skipFetch) {
        void fetchFeed({ silent: true });
      }
    };
    window.addEventListener(NOTIFICATIONS_CHANGED_EVENT, onChanged);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener(NOTIFICATIONS_CHANGED_EVENT, onChanged);
    };
  }, [activeTenantId, fetchFeed]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  // Dropdown exclusively shows unread notifications (plus the currently expanded item while reading details).
  // Read notifications remain preserved in the shared cache and Notification Center history.
  const unreadItems = useMemo(
    () => items.filter((item) => !item.read || item.id === expandedId),
    [items, expandedId],
  );

  const filteredItems = useMemo(() => {
    if (category === 'all') return unreadItems;
    return unreadItems.filter((item) => item.category === category);
  }, [category, unreadItems]);

  const handleMarkRead = async (id: string) => {
    const prevItems = items;
    const prevUnread = unreadCount;
    const nextItems = markCachedNotificationsRead(activeTenantId, [id]) ??
      items.map((it) => (it.id === id ? { ...it, read: true } : it));
    const nextUnread = nextItems.filter((it) => !it.read).length;
    setItems(nextItems);
    setUnreadCount(nextUnread);
    setCachedNotificationFeed(activeTenantId, nextItems, nextUnread);
    notifyNotificationsChanged({ cacheKey: getNotificationCacheKey(activeTenantId), skipFetch: true });

    setRefreshingItemId(id);
    try {
      const qs =
        typeof activeTenantId === 'number'
          ? `?tenantId=${encodeURIComponent(String(activeTenantId))}`
          : '';
      const res = await apiRequest<{ ok: boolean; unreadCount?: number }>(
        `/notifications/feed/${encodeURIComponent(id)}/read${qs}`,
        { method: 'PATCH' },
      );
      if (typeof res.unreadCount === 'number') {
        setUnreadCount(res.unreadCount);
        setCachedNotificationFeed(activeTenantId, nextItems, res.unreadCount);
      }
      notifyNotificationsChanged({ cacheKey: getNotificationCacheKey(activeTenantId), skipFetch: true });
    } catch (err) {
      setItems(prevItems);
      setUnreadCount(prevUnread);
      setCachedNotificationFeed(activeTenantId, prevItems, prevUnread);
      notifyNotificationsChanged({ cacheKey: getNotificationCacheKey(activeTenantId), skipFetch: true });
      notify(err instanceof Error ? err.message : 'Failed to mark notification as read.', 'error');
    } finally {
      setRefreshingItemId((curr) => (curr === id ? null : curr));
    }
  };

  const handleMarkAllRead = async () => {
    const prevItems = items;
    const prevUnread = unreadCount;
    const unreadIds = items.filter((it) => !it.read).map((it) => it.id);
    if (unreadIds.length === 0 && unreadCount === 0) return;

    const nextItems = items.map((it) => ({ ...it, read: true }));
    setExpandedId(null);
    setItems(nextItems);
    setUnreadCount(0);
    setCachedNotificationFeed(activeTenantId, nextItems, 0);
    notifyNotificationsChanged({ cacheKey: getNotificationCacheKey(activeTenantId), skipFetch: true });

    try {
      const payload: { ids: string[]; tenantId?: number } = { ids: unreadIds };
      if (typeof activeTenantId === 'number') payload.tenantId = activeTenantId;
      const res = await apiRequest<{ ok: boolean; markedReadCount?: number; unreadCount?: number }>(
        '/notifications/feed/mark-all-read',
        {
          method: 'POST',
          body: JSON.stringify(payload),
        },
      );
      const remaining = typeof res.unreadCount === 'number' ? res.unreadCount : 0;
      setUnreadCount(remaining);
      setCachedNotificationFeed(activeTenantId, nextItems, remaining);
      notifyNotificationsChanged({ cacheKey: getNotificationCacheKey(activeTenantId), skipFetch: true });
      const count = typeof res.markedReadCount === 'number' && res.markedReadCount > 0
        ? res.markedReadCount
        : unreadIds.length;
      notify(
        locale === 'fa'
          ? `${count} اعلان خوانده شد و در مرکز اعلان‌ها محفوظ است.`
          : `Marked ${count} notification${count === 1 ? '' : 's'} as read. History remains in Notification Center.`,
        'success',
      );
      if (remaining > 0) {
        await fetchFeed({ silent: true });
      }
    } catch (err) {
      setItems(prevItems);
      setUnreadCount(prevUnread);
      setCachedNotificationFeed(activeTenantId, prevItems, prevUnread);
      notifyNotificationsChanged({ cacheKey: getNotificationCacheKey(activeTenantId), skipFetch: true });
      notify(err instanceof Error ? err.message : 'Failed to mark all notifications as read.', 'error');
    }
  };

  const filterTabs: { id: CategoryFilter; label: string }[] = [
    { id: 'all', label: locale === 'fa' ? 'همه' : 'All' },
    { id: 'execution_failure', label: locale === 'fa' ? 'خطاها' : 'Failures' },
    { id: 'pipeline_event', label: locale === 'fa' ? 'پایپ‌لاین' : 'Pipelines' },
    { id: 'connection_issue', label: locale === 'fa' ? 'اتصال' : 'Connections' },
    { id: 'schedule', label: locale === 'fa' ? 'زمان‌بندی' : 'Schedules' },
    { id: 'system_alert', label: locale === 'fa' ? 'سیستم' : 'System' },
  ];

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => {
          const next = !open;
          setOpen(next);
          if (next) void fetchFeed({ silent: items.length > 0 });
        }}
        aria-label={locale === 'fa' ? 'اعلان‌ها' : 'Notifications'}
        title={locale === 'fa' ? 'اعلان‌ها' : 'Notifications'}
        aria-haspopup="dialog"
        aria-expanded={open}
        className={`relative w-9 h-9 rounded-full bg-surface border flex items-center justify-center text-ink-secondary hover:border-[var(--gradian-primary-border)] hover:text-ink shadow-[0_1px_3px_rgba(16,17,22,0.035)] transition-colors cursor-pointer shrink-0 ${
          open ? 'border-[var(--gradian-primary-border)] text-ink bg-accent-soft/60' : 'border-line'
        }`}
      >
        <Bell className="w-4 h-4" strokeWidth={1.7} />
        {unreadCount > 0 && (
          <span
            className="absolute -top-0.5 -end-0.5 min-w-[16px] h-4 px-1 rounded-full bg-rose-600 text-white text-[9.5px] font-bold leading-none flex items-center justify-center tabular-nums ring-2 ring-surface"
            aria-label={`${unreadCount} unread notifications`}
          >
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label={locale === 'fa' ? 'اعلان‌ها' : 'Notifications'}
          className="absolute top-full mt-2 end-0 w-[360px] max-w-[calc(100vw-1.5rem)] z-[var(--gradian-z-modal)] rounded-[var(--gradian-radius-popover)] border border-line bg-surface shadow-[var(--gradian-shadow-popover)] overflow-hidden meridian-popover-enter"
        >
          <div className="px-4 py-3 border-b border-line-subtle flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <h3 className="text-[13px] font-semibold text-ink truncate">
                {locale === 'fa' ? 'اعلان‌ها' : 'Notifications'}
              </h3>
              {unreadCount > 0 && (
                <span className="px-1.5 py-0.5 rounded-md bg-rose-50 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300 text-[10px] font-semibold tabular-nums">
                  {unreadCount} {locale === 'fa' ? 'جدید' : 'new'}
                </span>
              )}
            </div>
            <div className="flex items-center gap-1 shrink-0">
              {unreadCount > 0 && (
                <button
                  type="button"
                  onClick={() => void handleMarkAllRead()}
                  title={locale === 'fa' ? 'علامت‌گذاری همه اعلان‌های خوانده‌نشده به‌عنوان خوانده‌شده' : 'Mark all unread notifications as read (keeps history in Notification Center)'}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-medium text-accent-ink hover:bg-accent-soft transition-colors cursor-pointer"
                >
                  <CheckCheck className="w-3.5 h-3.5" strokeWidth={1.8} />
                  <span>{locale === 'fa' ? 'خواندن همه' : 'Read All'}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => void fetchFeed()}
                aria-label="Refresh notifications"
                className="w-7 h-7 rounded-lg flex items-center justify-center text-ink-muted hover:text-ink hover:bg-surface-hover cursor-pointer transition-colors"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} strokeWidth={1.7} />
              </button>
            </div>
          </div>

          <div className="px-3 py-2 border-b border-line-subtle bg-surface-subtle/60 flex items-center gap-1 overflow-x-auto">
            {filterTabs.map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setCategory(tab.id)}
                className={`px-2 py-1 rounded-lg text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  category === tab.id
                    ? 'bg-surface text-ink border border-line shadow-xs'
                    : 'text-ink-muted hover:text-ink border border-transparent'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="max-h-[360px] overflow-y-auto divide-y divide-line-subtle">
            {loading && items.length === 0 ? (
              <div className="divide-y divide-line-subtle" aria-busy="true" aria-label="Loading notifications">
                {[0, 1, 2].map((idx) => (
                  <div key={idx} className="px-3.5 py-3 flex items-start gap-2.5 animate-pulse">
                    <span className="w-8 h-8 rounded-full bg-surface-muted shrink-0 mt-0.5" />
                    <div className="min-w-0 flex-1 space-y-2">
                      <div className="h-3 w-2/3 rounded bg-surface-muted" />
                      <div className="h-2.5 w-full rounded bg-surface-subtle" />
                      <div className="h-2 w-1/3 rounded bg-surface-subtle" />
                    </div>
                  </div>
                ))}
              </div>
            ) : filteredItems.length === 0 ? (
              <div className="py-10 px-4 text-center">
                <Bell className="w-6 h-6 text-ink-subtle mx-auto mb-2" strokeWidth={1.5} />
                <p className="text-xs font-medium text-ink-secondary">
                  {locale === 'fa' ? 'اعلان خوانده‌نشده‌ای وجود ندارد' : 'No unread notifications'}
                </p>
                <p className="text-[11px] text-ink-muted mt-0.5">
                  {locale === 'fa'
                    ? 'تاریخچه اعلان‌های خوانده‌شده در مرکز اعلان‌ها محفوظ است.'
                    : 'You are all caught up. Read notifications remain in the Notification Center.'}
                </p>
              </div>
            ) : (
              filteredItems.map((item) => {
                const meta = CATEGORY_META[item.category] ?? {
                  labelEn: 'Alert',
                  labelFa: 'هشدار',
                  Icon: AlertTriangle,
                  tone: 'text-amber-600 bg-amber-100/80 dark:bg-amber-500/18 dark:text-amber-300',
                };
                const CatIcon = meta.Icon;
                const isExpanded = expandedId === item.id;
                const isUpdating = refreshingItemId === item.id;
                return (
                  <div
                    key={item.id}
                    className={`transition-colors ${!item.read ? 'bg-accent-soft/25' : ''}`}
                  >
                    <button
                      type="button"
                      aria-expanded={isExpanded}
                      onClick={() => {
                        setExpandedId((prev) => (prev === item.id ? null : item.id));
                        if (!item.read) void handleMarkRead(item.id);
                      }}
                      className="w-full px-3.5 py-2.5 flex items-start gap-2.5 text-start transition-colors cursor-pointer hover:bg-surface-hover"
                    >
                      <span
                        className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 mt-0.5 ${meta.tone}`}
                        aria-hidden="true"
                      >
                        <CatIcon className="w-4 h-4" strokeWidth={1.75} />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-start justify-between gap-2">
                          <p className="text-xs font-semibold text-ink truncate">{item.title}</p>
                          {!item.read && (
                            <span className="w-2 h-2 rounded-full bg-violet-600 dark:bg-violet-400 shrink-0 mt-1" />
                          )}
                        </div>
                        {!isExpanded && (
                          <p className="text-[11px] text-ink-muted line-clamp-2 mt-0.5">{item.message}</p>
                        )}
                        <div className="flex items-center gap-2 mt-1 text-[10px] text-ink-subtle">
                          <span>{locale === 'fa' ? meta.labelFa : meta.labelEn}</span>
                          <span>•</span>
                          <span className="tabular-nums">{formatRelative(item.timestamp, locale)}</span>
                        </div>
                      </div>
                    </button>

                    {isExpanded && (
                      <div className="px-3.5 pb-3 ps-[54px] space-y-2 text-[11.5px] leading-relaxed text-ink-secondary bg-surface-subtle/50 border-t border-line-subtle/60 pt-2">
                        <p className="whitespace-pre-wrap break-words">{item.message}</p>
                        <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                          <div className="flex flex-wrap items-center gap-2 text-[10px] text-ink-muted">
                            {item.resourceType && (
                              <span className="inline-flex items-center px-1.5 py-0.5 rounded border border-line bg-surface font-mono capitalize">
                                {item.resourceType.replace(/_/g, ' ')}
                                {item.resourceId != null ? ` #${item.resourceId}` : ''}
                              </span>
                            )}
                            {isUpdating && (
                              <span className="text-ink-subtle">{locale === 'fa' ? 'در حال به‌روزرسانی…' : 'Syncing…'}</span>
                            )}
                          </div>
                          {item.route && (
                            <button
                              type="button"
                              onClick={() => {
                                navigate(item.route as RouteId);
                                setOpen(false);
                              }}
                              className="text-[11px] font-medium text-accent-ink hover:underline cursor-pointer shrink-0"
                            >
                              {locale === 'fa' ? 'باز کردن صفحه مرتبط' : 'Open details'}
                            </button>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>

          <div className="px-3.5 py-2 border-t border-line-subtle bg-surface-subtle/60 flex items-center justify-between">
            <button
              type="button"
              onClick={() => {
                navigate('notifications');
                setOpen(false);
              }}
              className="text-xs font-medium text-accent-ink hover:underline cursor-pointer"
            >
              {locale === 'fa' ? 'مشاهده همه اعلان‌ها' : 'Open Notifications Center'}
            </button>
            <button
              type="button"
              onClick={() => {
                navigate('executions');
                setOpen(false);
              }}
              className="text-[11px] text-ink-muted hover:text-ink cursor-pointer"
            >
              {locale === 'fa' ? 'اجراها' : 'Executions'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

interface GlobalMoreActionsMenuProps {
  onOpenSearch: () => void;
}

export function GlobalMoreActionsMenu({ onOpenSearch }: GlobalMoreActionsMenuProps) {
  const { locale, navigate, refreshProfile, notify, canAccessRoute } = useApp();
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const actions: {
    id: string;
    label: string;
    hint: string;
    Icon: typeof Plus;
    onClick: () => void;
  }[] = [
    {
      id: 'refresh',
      label: locale === 'fa' ? 'بروزرسانی داده‌ها' : 'Refresh Workspace',
      hint: locale === 'fa' ? 'بازخوانی وضعیت نشست و محیط کار' : 'Reload profile and active workspace state',
      Icon: RefreshCw,
      onClick: () => {
        void refreshProfile();
        notify(locale === 'fa' ? 'فضای کاری بروزرسانی شد.' : 'Workspace state refreshed.', 'info');
      },
    },
    ...(canAccessRoute('connections')
      ? [
          {
            id: 'new_connection',
            label: locale === 'fa' ? 'اتصالات داده' : 'Manage Connections',
            hint: locale === 'fa' ? 'افزودن یا بررسی منبع و مقصد' : 'Configure or test source & destination links',
            Icon: PlugZap,
            onClick: () => navigate('connections'),
          },
        ]
      : []),
    ...(canAccessRoute('designer')
      ? [
          {
            id: 'designer',
            label: locale === 'fa' ? 'طراح پایپ‌لاین' : 'Open Pipeline Designer',
            hint: locale === 'fa' ? 'ساخت یا ویرایش جریان‌های ETL' : 'Build or inspect visual ETL workflows',
            Icon: Workflow,
            onClick: () => navigate('designer'),
          },
        ]
      : []),
    {
      id: 'search',
      label: locale === 'fa' ? 'جستجوی سریع' : 'Quick Search',
      hint: 'Ctrl+K',
      Icon: Search,
      onClick: onOpenSearch,
    },
    ...(canAccessRoute('settings')
      ? [
          {
            id: 'settings',
            label: locale === 'fa' ? 'تنظیمات سیستم' : 'Workspace Settings',
            hint: locale === 'fa' ? 'پیش‌فرض‌ها و سیاست‌های سیستم' : 'Manage global defaults & runtime policies',
            Icon: Settings,
            onClick: () => navigate('settings'),
          },
        ]
      : []),
  ];

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-label={locale === 'fa' ? 'اقدامات بیشتر' : 'More actions'}
        title={locale === 'fa' ? 'اقدامات بیشتر' : 'More actions'}
        aria-haspopup="menu"
        aria-expanded={open}
        className={`w-9 h-9 rounded-full bg-surface border flex items-center justify-center text-ink-secondary hover:border-[var(--gradian-primary-border)] hover:text-ink shadow-[0_1px_3px_rgba(16,17,22,0.035)] transition-colors cursor-pointer shrink-0 ${
          open ? 'border-[var(--gradian-primary-border)] text-ink bg-accent-soft/60' : 'border-line'
        }`}
      >
        <MoreVertical className="w-4 h-4" strokeWidth={1.75} />
      </button>

      {open && (
        <div
          role="menu"
          aria-label={locale === 'fa' ? 'اقدامات بیشتر' : 'More actions'}
          className="absolute top-full mt-2 end-0 w-64 max-w-[calc(100vw-1.5rem)] z-[var(--gradian-z-modal)] rounded-[var(--gradian-radius-popover)] border border-line bg-surface shadow-[var(--gradian-shadow-popover)] p-1.5 meridian-popover-enter"
        >
          <p className="px-2.5 pt-1.5 pb-1 text-[10px] font-semibold uppercase tracking-[0.05em] text-ink-subtle">
            {locale === 'fa' ? 'اقدامات سراسری' : 'Global Actions'}
          </p>
          {actions.map((action) => {
            const Icon = action.Icon;
            return (
              <button
                key={action.id}
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpen(false);
                  action.onClick();
                }}
                className="w-full px-2.5 py-2 rounded-xl flex items-start gap-2.5 text-start hover:bg-surface-hover transition-colors cursor-pointer"
              >
                <Icon className="w-4 h-4 text-ink-muted mt-0.5 shrink-0" strokeWidth={1.65} aria-hidden="true" />
                <div className="min-w-0 leading-tight">
                  <p className="text-xs font-semibold text-ink truncate">{action.label}</p>
                  <p className="text-[11px] text-ink-muted mt-0.5 truncate">{action.hint}</p>
                </div>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
