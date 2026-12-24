import type { NotificationFeedItemDTO } from '../types/platform';

export const NOTIFICATIONS_CHANGED_EVENT = 'meridian:notifications-changed';

export interface NotificationsChangedDetail {
  cacheKey?: string;
  skipFetch?: boolean;
}

interface CachedNotificationFeed {
  items: NotificationFeedItemDTO[];
  unreadCount: number;
  updatedAt: number;
}

const feedCache = new Map<string, CachedNotificationFeed>();

export function getNotificationCacheKey(tenantId: number | 'all' | null | undefined): string {
  return typeof tenantId === 'number' ? `tenant:${tenantId}` : 'global';
}

export function getCachedNotificationFeed(
  tenantId: number | 'all' | null | undefined,
): CachedNotificationFeed | null {
  return feedCache.get(getNotificationCacheKey(tenantId)) ?? null;
}

export function setCachedNotificationFeed(
  tenantId: number | 'all' | null | undefined,
  items: NotificationFeedItemDTO[],
  unreadCount?: number,
): void {
  const count =
    typeof unreadCount === 'number' ? unreadCount : items.filter((it) => !it.read).length;
  feedCache.set(getNotificationCacheKey(tenantId), {
    items,
    unreadCount: count,
    updatedAt: Date.now(),
  });
}

export function markCachedNotificationsRead(
  tenantId: number | 'all' | null | undefined,
  ids?: string[],
): NotificationFeedItemDTO[] | null {
  const key = getNotificationCacheKey(tenantId);
  const cached = feedCache.get(key);
  if (!cached) return null;
  const idSet = ids ? new Set(ids) : null;
  const nextItems = cached.items.map((item) =>
    !idSet || idSet.has(item.id) ? { ...item, read: true } : item,
  );
  setCachedNotificationFeed(tenantId, nextItems);
  return nextItems;
}

export function notifyNotificationsChanged(detail?: NotificationsChangedDetail): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent<NotificationsChangedDetail>(NOTIFICATIONS_CHANGED_EVENT, { detail }));
}
