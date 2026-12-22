import { probeTcpConnection } from '@/server/infrastructure/connectivity';
import { resolveWorkerApiToken, resolveWorkerApiUrl, testConnectionViaWorker } from '@/server/infrastructure/worker-client';
import { buildConnectionCredentialEnvelope } from '@/server/modules/connections/credential-resolver';
import {
  getConnectionByIdScoped,
  recordConnectionTestResult,
} from '@/server/modules/connections/repository';
import { writeAuditLog } from '@/server/modules/monitoring/repository';
import { assertPermission, assertTenantScope, requireActor } from '@/server/security/auth-service';
import { handleRouteError, jsonOk, parsePositiveIntId } from '@/server/security/http';
import { NotFoundError } from '@/server/security/rbac';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const actor = await requireActor(request);
    assertPermission(actor, 'connection:test');
    const { id: rawId } = await context.params;
    const id = parsePositiveIntId(rawId, 'connection id');
    const scope = assertTenantScope(actor);

    const conn = await getConnectionByIdScoped(id, scope);
    if (!conn) {
      throw new NotFoundError(`Connection #${id} not found.`);
    }

    const timeoutSeconds = Math.min(Math.max(conn.timeoutSeconds || 8, 2), 30);
    let resultStatus: 'healthy' | 'warning' | 'error';
    let latencyMs: number | null;
    let message: string;
    let mode: string;
    let driver: string | null = null;

    if (resolveWorkerApiUrl() && resolveWorkerApiToken()) {
      let envelope = null;
      try {
        const resolved = await buildConnectionCredentialEnvelope({
          connectionId: conn.id,
          tenantId: conn.tenantId,
          purpose: 'connection_test',
          subject: `connection:${conn.id}`,
          ttlSeconds: 60,
        });
        envelope = resolved.envelope;
      } catch {
        // Proceed without credential envelope so worker reports honest warning/driver status.
        envelope = null;
      }

      const workerProbe = await testConnectionViaWorker({
        connectorType: conn.type,
        host: conn.host,
        port: conn.port,
        databaseName: conn.databaseName,
        username: conn.username,
        sslEnabled: conn.sslEnabled,
        timeoutSeconds,
        tenantId: conn.tenantId,
        credentialEnvelope: envelope,
      });

      resultStatus = workerProbe.status === 'worker_not_configured' ? 'warning' : workerProbe.status;
      latencyMs = workerProbe.latencyMs ?? null;
      message = workerProbe.detail;
      mode = workerProbe.mode ?? 'worker_driver_auth';
      driver = workerProbe.driver ?? null;
    } else {
      const probe = await probeTcpConnection(conn.host, conn.port, Math.min(timeoutSeconds * 1000, 5000));
      resultStatus = probe.status;
      latencyMs = probe.latencyMs;
      message = probe.message;
      mode = 'tcp_probe';
    }

    await recordConnectionTestResult({
      connectionId: conn.id,
      tenantId: conn.tenantId,
      status: resultStatus,
      latencyMs,
      message,
    });
    await writeAuditLog({
      tenantId: conn.tenantId,
      actorEmail: actor.email,
      action: 'CONNECTION_TESTED',
      resourceType: 'connection',
      resourceId: conn.code,
      summary: `Connectivity probe (${mode}): ${resultStatus} — ${message}`,
    });

    return jsonOk({
      result: {
        status: resultStatus,
        mode,
        driver,
        latencyMs,
        message,
      },
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
