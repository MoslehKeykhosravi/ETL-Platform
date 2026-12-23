import { z } from 'zod';
import {
  listWorkerIdentities,
  provisionWorkerIdentity,
} from '@/server/modules/workers/identities';
import { requireActor } from '@/server/security/auth-service';
import { ForbiddenError } from '@/server/security/rbac';
import { handleRouteError, jsonOk, parseJsonBody } from '@/server/security/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const provisionWorkerSchema = z.object({
  workerId: z.string().min(2).max(128).regex(/^[a-zA-Z0-9._-]+$/),
  displayName: z.string().max(128).optional(),
  scopes: z.array(z.string().min(1).max(64)).optional(),
  expiresAt: z.string().datetime({ offset: true }).optional().nullable(),
});

function assertPlatformAdmin(role: string): void {
  if (role !== 'platform_admin') {
    throw new ForbiddenError('Forbidden: Only platform_admin may manage worker identities.');
  }
}

export async function GET(request: Request) {
  try {
    const actor = await requireActor(request);
    assertPlatformAdmin(actor.globalRole);
    const workers = await listWorkerIdentities();
    return jsonOk({ workers });
  } catch (err) {
    return handleRouteError(err);
  }
}

/**
 * Provisions a unique cryptographic worker identity.
 * The raw bearer token is returned ONCE in this response and never stored in plaintext.
 */
export async function POST(request: Request) {
  try {
    const actor = await requireActor(request);
    assertPlatformAdmin(actor.globalRole);
    const input = provisionWorkerSchema.parse(await parseJsonBody(request));
    const provisioned = await provisionWorkerIdentity({
      workerId: input.workerId,
      displayName: input.displayName,
      scopes: input.scopes,
      expiresAt: input.expiresAt ? new Date(input.expiresAt) : null,
      createdBy: actor.email,
    });
    return jsonOk(
      {
        identity: provisioned.identity,
        token: provisioned.token,
        warning: 'Store this token securely now. It will not be shown again.',
      },
      201,
    );
  } catch (err) {
    return handleRouteError(err);
  }
}
