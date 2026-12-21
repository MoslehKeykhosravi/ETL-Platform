import { z } from 'zod';
import {
  deletePipelineScheduleScoped,
  getPipelineScheduleScoped,
  upsertPipelineScheduleScoped,
} from '@/server/modules/enterprise/repository';
import { assertPermission, assertTenantScope, requireActor } from '@/server/security/auth-service';
import { handleRouteError, jsonOk, parseJsonBody, parsePositiveIntId } from '@/server/security/http';

const scheduleBodySchema = z.object({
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

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const actor = await requireActor(request);
    assertPermission(actor, 'pipeline:read');
    const scope = assertTenantScope(actor);
    const { id } = await context.params;
    const schedule = await getPipelineScheduleScoped(parsePositiveIntId(id, 'pipelineId'), scope);
    return jsonOk({ schedule });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function PUT(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const actor = await requireActor(request);
    assertPermission(actor, 'pipeline:write');
    const scope = assertTenantScope(actor);
    const { id } = await context.params;
    const input = scheduleBodySchema.parse(await parseJsonBody(request));
    const schedule = await upsertPipelineScheduleScoped({
      pipelineId: parsePositiveIntId(id, 'pipelineId'),
      scope,
      actorEmail: actor.email,
      ...input,
    });
    return jsonOk({ schedule });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const actor = await requireActor(request);
    assertPermission(actor, 'pipeline:write');
    const scope = assertTenantScope(actor);
    const { id } = await context.params;
    const deleted = await deletePipelineScheduleScoped(parsePositiveIntId(id, 'pipelineId'), scope);
    return jsonOk({ deleted });
  } catch (err) {
    return handleRouteError(err);
  }
}
