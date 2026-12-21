import { z } from 'zod';
import { probeTcpConnection } from '@/server/infrastructure/connectivity';
import { assertPermission, requireActor } from '@/server/security/auth-service';
import { handleRouteError, jsonOk, parseJsonBody } from '@/server/security/http';

const testDraftSchema = z.object({
  type: z.string().min(1).max(64),
  host: z.string().min(1).max(255),
  port: z.number().int().min(1).max(65535),
  timeoutMs: z.number().int().min(500).max(10000).optional(),
});

export async function POST(request: Request) {
  try {
    const actor = await requireActor(request);
    assertPermission(actor, 'connection:test');
    const input = testDraftSchema.parse(await parseJsonBody(request));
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
