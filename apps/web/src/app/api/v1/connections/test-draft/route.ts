import { z } from 'zod';
import { probeTcpConnection } from '@/server/infrastructure/connectivity';
import { resolveWorkerApiToken, resolveWorkerApiUrl, testConnectionViaWorker } from '@/server/infrastructure/worker-client';
import { createCredentialEnvelope } from '@/server/security/credential-envelope';
import { assertPermission, assertTenantScope, requireActor } from '@/server/security/auth-service';
import { handleRouteError, jsonOk, parseJsonBody } from '@/server/security/http';

const testDraftSchema = z.object({
  type: z.string().min(1).max(64),
  host: z.string().min(1).max(255),
  port: z.number().int().min(1).max(65535),
  databaseName: z.string().max(255).optional(),
  username: z.string().max(255).optional(),
  password: z.string().max(1024).optional(),
  sslEnabled: z.boolean().optional(),
  timeoutMs: z.number().int().min(500).max(30000).optional(),
  tenantId: z.number().int().positive().optional(),
});

export async function POST(request: Request) {
  try {
    const actor = await requireActor(request);
    assertPermission(actor, 'connection:test');
    const input = testDraftSchema.parse(await parseJsonBody(request));
    const timeoutSeconds = Math.min(Math.max(Math.ceil((input.timeoutMs ?? 5000) / 1000), 1), 30);

    if (resolveWorkerApiUrl() && resolveWorkerApiToken()) {
      const scope = assertTenantScope(actor, input.tenantId);
      const tenantId = input.tenantId ?? (scope.mode === 'ids' ? scope.tenantIds[0] : 1) ?? 1;
      const subject = `draft:${input.type}:${input.host}:${input.port}`;
      let credentialEnvelope = null;
      if (input.password) {
        try {
          credentialEnvelope = createCredentialEnvelope({
            tenantId,
            purpose: 'connection_test',
            subject,
            ttlSeconds: 60,
            payload: { password: input.password },
          });
        } catch {
          credentialEnvelope = null;
        }
      }

      const workerRes = await testConnectionViaWorker({
        connectorType: input.type,
        host: input.host,
        port: input.port,
        databaseName: input.databaseName,
        username: input.username,
        sslEnabled: input.sslEnabled ?? false,
        timeoutSeconds,
        tenantId,
        credentialEnvelope,
      });

      return jsonOk({
        type: input.type,
        host: input.host,
        port: input.port,
        mode: workerRes.mode ?? 'worker_driver_auth',
        driver: workerRes.driver ?? null,
        status: workerRes.status === 'worker_not_configured' ? 'warning' : workerRes.status,
        latencyMs: workerRes.latencyMs ?? null,
        message: workerRes.detail,
      });
    }

    const result = await probeTcpConnection(input.host, input.port, input.timeoutMs ?? 3500);
    return jsonOk({
      type: input.type,
      host: input.host,
      port: input.port,
      mode: 'tcp_probe',
      ...result,
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
