import { z } from 'zod';
import { listSchedulesScoped, upsertPipelineScheduleScoped } from '@/server/modules/enterprise/repository';
import { assertPermission, assertTenantScope, requireActor } from '@/server/security/auth-service';
import {
  handleRouteError,
  jsonOk,
  parseJsonBody,
  parseOptionalTenantIdParam,
} from '@/server/security/http';

const scheduleSchema = z.object({
  pipelineId: z.number().int().positive(),
  mode: z.enum(['manual', 'one_time', 'interval', 'cron', 'daily', 'weekly', 'monthly']),
  enabled: z.boolean(),
  cronExpression: z.string().nullable().optional(),
  intervalMinutes: z.number().int().positive().nullable().optional(),
  timezone: z.string().min(1).max(64).optional(),
  retryCount: z.number().int().min(0).max(10).optional(),
  retryDelaySeconds: z.number().int().min(5).max(3600).optional(),
  maxConcurrentRuns: z.number().int().min(1).max(16).optional(),
  timeoutSeconds: z.number().int().min(30).max(86400).optional(),
  catchup: z.boolean().optional(),
  backfillEnabled: z.boolean().optional(),
});

export async function GET(request: Request) {
  try {
    const actor = await requireActor(request);
    assertPermission(actor, 'pipeline:read');
    const requestedTenantId = parseOptionalTenantIdParam(request);
    const scope = assertTenantScope(actor, requestedTenantId);
    const schedules = await listSchedulesScoped(scope);
    return jsonOk({ schedules });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function POST(request: Request) {
  try {
    const actor = await requireActor(request);
    assertPermission(actor, 'pipeline:write');
    const scope = assertTenantScope(actor);
    const input = scheduleSchema.parse(await parseJsonBody(request));
    const schedule = await upsertPipelineScheduleScoped({
      ...input,
      scope,
      actorEmail: actor.email,
    });
    return jsonOk({ schedule }, 201);
  } catch (err) {
    return handleRouteError(err);
  }
}
