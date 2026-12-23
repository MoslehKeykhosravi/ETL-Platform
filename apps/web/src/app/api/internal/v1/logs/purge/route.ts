import { lt } from 'drizzle-orm';
import { z } from 'zod';
import { applicationLogs, executionLogs, getDb } from '@/server/database';
import { assertPermission, requireActor } from '@/server/security/auth-service';
import { requireAuthenticatedWorker } from '@/server/security/worker-auth';
import { handleRouteError, jsonOk, parseJsonBody } from '@/server/security/http';

const purgeSchema = z.object({
  retentionDays: z.number().int().min(7).max(3650).default(90),
});

export async function POST(request: Request) {
  try {
    // Allow either a platform_admin user OR a worker identity explicitly granted `logs:purge`.
    let authorized = false;
    try {
      await requireAuthenticatedWorker(request, 'logs:purge');
      authorized = true;
    } catch {
      authorized = false;
    }
    if (!authorized) {
      const actor = await requireActor(request);
      assertPermission(actor, 'settings:write');
    }

    const input = purgeSchema.parse(await parseJsonBody(request));
    const cutoff = new Date(Date.now() - input.retentionDays * 24 * 60 * 60 * 1000);
    const db = getDb();

    const deletedApp = await db
      .delete(applicationLogs)
      .where(lt(applicationLogs.timestamp, cutoff))
      .returning({ id: applicationLogs.id });
    const deletedExec = await db
      .delete(executionLogs)
      .where(lt(executionLogs.timestamp, cutoff))
      .returning({ id: executionLogs.id });

    return jsonOk({
      cutoff: cutoff.toISOString(),
      retentionDays: input.retentionDays,
      deletedApplicationLogs: deletedApp.length,
      deletedExecutionLogs: deletedExec.length,
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
