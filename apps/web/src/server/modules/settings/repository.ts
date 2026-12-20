import { asc, eq } from 'drizzle-orm';
import { getDb, platformSettings } from '@/server/database';

/**
 * Keys holding encrypted secrets or internal control-plane state that must
 * never be exposed or overwritten through generic `/api/v1/settings` endpoints.
 */
export const RESERVED_SETTING_KEYS = new Set([
  'alert_channel_secrets',
  'git_repository_secret',
  'worker_registry',
]);

export function isReservedSettingKey(key: string): boolean {
  const normalized = key.trim().toLowerCase();
  return (
    RESERVED_SETTING_KEYS.has(normalized) ||
    normalized.endsWith('_secret') ||
    normalized.endsWith('_secrets') ||
    normalized.endsWith('_token') ||
    normalized.endsWith('_password')
  );
}

export async function listPublicSettings() {
  const db = getDb();
  const rows = await db.select().from(platformSettings).orderBy(asc(platformSettings.settingKey));
  return rows.filter((row) => !isReservedSettingKey(row.settingKey));
}

export async function upsertPublicSetting(params: {
  settingKey: string;
  category: string;
  valueJson: Record<string, unknown>;
  updatedBy: string;
}) {
  const db = getDb();
  const [saved] = await db
    .insert(platformSettings)
    .values({
      settingKey: params.settingKey,
      category: params.category,
      valueJson: params.valueJson,
      updatedBy: params.updatedBy,
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: platformSettings.settingKey,
      set: {
        category: params.category,
        valueJson: params.valueJson,
        updatedBy: params.updatedBy,
        updatedAt: new Date(),
      },
    })
    .returning();

  return saved;
}

export async function getSettingByKey(settingKey: string) {
  const db = getDb();
  const [row] = await db
    .select()
    .from(platformSettings)
    .where(eq(platformSettings.settingKey, settingKey))
    .limit(1);
  return row ?? null;
}
