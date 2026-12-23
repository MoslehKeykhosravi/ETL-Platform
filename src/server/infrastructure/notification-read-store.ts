import { getSettings, upsertSetting } from '../repositories/platform-repo.ts';

const SETTING_PREFIX = 'notification_feed_reads:';

function settingKey(userKey: string): string {
  const safe = userKey.trim().toLowerCase().replace(/[^a-z0-9._@-]+/g, '_').slice(0, 80) || 'anonymous';
  return `${SETTING_PREFIX}${safe}`;
}

export async function loadNotificationReadSet(userKey: string): Promise<Set<string>> {
  const settings = await getSettings().catch(() => ({} as Record<string, Record<string, unknown>>));
  const stored = settings[settingKey(userKey)];
  const ids = Array.isArray(stored?.ids) ? stored.ids.filter((id): id is string => typeof id === 'string') : [];
  return new Set(ids);
}

export async function persistNotificationReadSet(userKey: string, ids: Set<string>): Promise<void> {
  await upsertSetting(
    settingKey(userKey),
    'notifications',
    { ids: [...ids].slice(-500) },
    userKey,
  );
}
