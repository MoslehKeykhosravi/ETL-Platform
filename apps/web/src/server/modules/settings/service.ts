import { z } from 'zod';
import type { ActorContext } from '@/server/security/auth-boundary';
import { assertPermission } from '@/server/security/auth-service';
import { BadRequestError, ForbiddenError } from '@/server/security/rbac';
import { writeAuditLog } from '@/server/modules/monitoring/repository';
import { isReservedSettingKey, listPublicSettings, upsertPublicSetting } from './repository';

const SETTING_KEY_REGEX = /^[a-z0-9_.-]{2,80}$/i;

const upsertSettingBodySchema = z.object({
  category: z.string().trim().min(2).max(40).default('general'),
  valueJson: z.record(z.string(), z.unknown()),
});

export async function listSettingsForActor(actor: ActorContext) {
  assertPermission(actor, 'settings:read');
  return listPublicSettings();
}

export async function updateSettingForActor(
  actor: ActorContext,
  rawKey: string,
  payload: unknown,
) {
  assertPermission(actor, 'settings:write');
  const key = rawKey.trim();
  if (!SETTING_KEY_REGEX.test(key)) {
    throw new BadRequestError('Invalid setting key format.');
  }
  if (isReservedSettingKey(key)) {
    throw new ForbiddenError(`Setting key "${key}" is reserved and cannot be modified via this endpoint.`);
  }

  const parsed = upsertSettingBodySchema.parse(payload);
  const saved = await upsertPublicSetting({
    settingKey: key,
    category: parsed.category,
    valueJson: parsed.valueJson,
    updatedBy: actor.email,
  });

  await writeAuditLog({
    actorEmail: actor.email,
    action: 'setting.updated',
    resourceType: 'platform_setting',
    resourceId: key,
    summary: `Updated platform setting "${key}" (${parsed.category}).`,
  });

  return saved;
}
