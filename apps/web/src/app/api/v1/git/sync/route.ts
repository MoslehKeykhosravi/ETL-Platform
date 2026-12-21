import { validateGitRepositoryConfig } from '@legacy/shared/lib/phase6-release';
import {
  getGitRepositoryScoped,
  getGitRepositoryTokenForSync,
  resolveGovernanceWriteTenantId,
  updateGitRepositorySyncScoped,
} from '@/server/modules/governance/tenant-repo';
import { writeAuditLog } from '@/server/modules/monitoring/repository';
import { assertPermission, assertTenantScope, requireActor } from '@/server/security/auth-service';
import { handleRouteError, jsonOk } from '@/server/security/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  try {
    const actor = await requireActor(request);
    assertPermission(actor, 'settings:write');
    const rawBody = await request.text();
    const parsedBody = rawBody.trim() ? (JSON.parse(rawBody) as Record<string, unknown>) : {};
    const requestedTenantId =
      typeof parsedBody['tenantId'] === 'number' ? Number(parsedBody['tenantId']) : undefined;
    const scope = assertTenantScope(actor, requestedTenantId);
    const tenantId = await resolveGovernanceWriteTenantId(scope, requestedTenantId);

    const config = await getGitRepositoryScoped(tenantId);
    if (!config.configured || !config.repoUrl) {
      return jsonOk({
        configured: false,
        status: 'not_configured',
        message: 'Git repository is not configured. Save an HTTPS repository URL first.',
        config,
      });
    }

    const token = await getGitRepositoryTokenForSync(tenantId);
    if (!token) {
      const msg =
        'No encrypted Git access token stored. Add a personal access token to verify remote sync.';
      return jsonOk({ configured: false, status: 'not_configured', message: msg, config });
    }

    const validation = validateGitRepositoryConfig({
      repoUrl: config.repoUrl,
      branch: config.branch,
      rootPath: config.rootPath,
    });
    if (!validation.valid) {
      return jsonOk(
        { configured: true, status: 'failed', message: validation.reason, config },
        400,
      );
    }

    const probeMsg = `Repository target validated (${config.repoUrl}#${config.branch}). Remote push requires Git provider API bridge credentials.`;
    const updated = await updateGitRepositorySyncScoped(tenantId, actor.email);
    await writeAuditLog({
      tenantId,
      actorEmail: actor.email,
      action: 'GIT_SYNC_CHECKED',
      resourceType: 'git_repository',
      resourceId: config.provider,
      summary: probeMsg,
    });
    return jsonOk({ configured: true, status: 'warning', message: probeMsg, config: updated });
  } catch (err) {
    return handleRouteError(err);
  }
}
