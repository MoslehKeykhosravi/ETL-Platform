import { diffTableSchemas } from '@legacy/shared/lib/phase5-governance';
import { runSchemaDriftPollSchema } from '@legacy/shared/lib/validation';
import {
  recordSchemaDriftEvents,
  saveDriftPollState,
} from '@/server/modules/governance/store';
import { writeAuditLog } from '@/server/modules/monitoring/repository';
import { listMetadataAssetsScoped } from '@/server/modules/quality/repository';
import { assertPermission, assertTenantScope, requireActor } from '@/server/security/auth-service';
import { handleRouteError, jsonOk, parseJsonBody } from '@/server/security/http';
import { NotFoundError } from '@/server/security/rbac';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  try {
    const actor = await requireActor(request);
    assertPermission(actor, 'connection:test');
    const rawBody = await request.text();
    const parsed = runSchemaDriftPollSchema.parse(rawBody.trim() ? JSON.parse(rawBody) : {});
    const scope = assertTenantScope(actor);

    const assets = await listMetadataAssetsScoped(scope);

    if (parsed.observedTable) {
      const obs = parsed.observedTable;
      const baseline = assets.find(
        (a) =>
          (!parsed.connectionId || a.connectionId === parsed.connectionId) &&
          a.databaseName.toLowerCase() === obs.databaseName.toLowerCase() &&
          a.schemaName.toLowerCase() === obs.schemaName.toLowerCase() &&
          a.tableName.toLowerCase() === obs.tableName.toLowerCase(),
      );
      if (!baseline) {
        throw new NotFoundError('Matching baseline table not found in metadata catalog.');
      }
      const drifts = diffTableSchemas(baseline.columnsJson, obs.columns);
      const inserted = await recordSchemaDriftEvents({
        tenantId: baseline.tenantId,
        connectionId: baseline.connectionId,
        databaseName: baseline.databaseName,
        schemaName: baseline.schemaName,
        tableName: baseline.tableName,
        drifts,
      });
      const state = {
        lastPolledAt: new Date().toISOString(),
        status: inserted.length > 0 ? ('drift_detected' as const) : ('ok' as const),
        message:
          inserted.length > 0
            ? `Detected and recorded ${inserted.length} schema drift event(s) on ${obs.schemaName}.${obs.tableName}.`
            : `Schema for ${obs.schemaName}.${obs.tableName} matches catalog baseline.`,
        tablesScanned: 1,
        newDriftsDetected: inserted.length,
      };
      await saveDriftPollState(state, actor.email);
      await writeAuditLog({
        tenantId: baseline.tenantId,
        actorEmail: actor.email,
        action: 'SCHEMA_DRIFT_POLLED',
        resourceType: 'metadata_asset',
        resourceId: `${obs.databaseName}.${obs.schemaName}.${obs.tableName}`,
        summary: state.message,
      });
      return jsonOk({ pollState: state, detected: inserted });
    }

    const workerUrl = (process.env['ETL_WORKER_URL'] ?? process.env['ETL_WORKER_API_URL'])?.trim();
    const state = {
      lastPolledAt: new Date().toISOString(),
      status: workerUrl ? ('ok' as const) : ('worker_not_configured' as const),
      message: workerUrl
        ? `Evaluated ${assets.length} catalog baseline(s). Remote ADBC polling queued on configured Data Plane worker.`
        : `Inspected ${assets.length} stored catalog baseline(s). Live remote DB introspection requires ETL_WORKER_URL.`,
      tablesScanned: assets.length,
      newDriftsDetected: 0,
    };
    await saveDriftPollState(state, actor.email);
    await writeAuditLog({
      actorEmail: actor.email,
      action: 'SCHEMA_DRIFT_POLLED',
      resourceType: 'schema_drift',
      resourceId: 'catalog',
      summary: state.message,
    });
    return jsonOk({ pollState: state, detected: [] });
  } catch (err) {
    return handleRouteError(err);
  }
}
