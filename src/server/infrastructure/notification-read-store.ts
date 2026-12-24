import { getSettings, upsertSetting } from '../repositories/platform-repo.ts';

const SETTING_PREFIX = 'notification_feed_reads:';
const MAX_STORED_READ_IDS = 2000;
const SAFE_ID_PATTERN = /^[a-z0-9_.:@/*?,# -]{1,200}$/i;

export function notificationReadSettingKey(userKey: string): string {
  const safe = userKey.trim().toLowerCase().replace(/[^a-z0-9._@-]+/g, '_').slice(0, 80) || 'anonymous';
  return `${SETTING_PREFIX}${safe}`;
}

export function isNotificationReadSettingKey(key: string): boolean {
  return key.startsWith(SETTING_PREFIX);
}

export function sanitizeNotificationId(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || !SAFE_ID_PATTERN.test(trimmed)) return null;
  return trimmed;
}

export async function loadNotificationReadSet(userKey: string): Promise<Set<string>> {
  const settings = await getSettings().catch(() => ({} as Record<string, Record<string, unknown>>));
  const stored = settings[notificationReadSettingKey(userKey)];
  const ids = Array.isArray(stored?.ids)
    ? stored.ids.map(sanitizeNotificationId).filter((id): id is string => Boolean(id))
    : [];
  return new Set(ids);
}

export async function persistNotificationReadSet(userKey: string, ids: Set<string>): Promise<void> {
  await upsertSetting(
    notificationReadSettingKey(userKey),
    'notifications',
    { ids: [...ids].slice(-MAX_STORED_READ_IDS) },
    userKey,
  );
}
