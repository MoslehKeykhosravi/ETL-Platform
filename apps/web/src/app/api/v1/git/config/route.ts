import { validateGitRepositoryConfig } from '@legacy/shared/lib/phase6-release';
import { saveGitConfigSchema } from '@legacy/shared/lib/validation';
import {
  getGitRepositoryScoped,
  resolveGovernanceWriteTenantId,
  upsertGitRepositoryScoped,
} from '@/server/modules/governance/tenant-repo';
import { writeAuditLog } from '@/server/modules/monitoring/repository';
import { assertPermission, assertTenantScope, requireActor } from '@/server/security/auth-service';
import { handleRouteError, jsonOk, parseJsonBody } from '@/server/security/http';
import { BadRequestError } from '@/server/security/rbac';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const actor = await requireActor(request);
    assertPermission(actor, 'settings:read');
    const url = new URL(request.url);
    const rawTenantId = url.searchParams.get('tenantId');
    const requestedTenantId = rawTenantId ? Number.parseInt(rawTenantId, 10) : undefined;
    const scope = assertTenantScope(actor, Number.isFinite(requestedTenantId) ? requestedTenantId : undefined);
    const tenantId = await resolveGovernanceWriteTenantId(scope, Number.isFinite(requestedTenantId) ? requestedTenantId : undefined);
    const config = await getGitRepositoryScoped(tenantId);
    return jsonOk({ config });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function PUT(request: Request) {
  try {
    const actor = await requireActor(request);
    assertPermission(actor, 'settings:write');
    const raw = await parseJsonBody(request);
    const parsed = saveGitConfigSchema.parse(raw);
    const check = validateGitRepositoryConfig({
      repoUrl: parsed.repoUrl,
      branch: parsed.branch,
      rootPath: parsed.rootPath,
    });
    if (!check.valid) {
      throw new BadRequestError(check.reason);
    }

    const requestedTenantId =
      typeof (raw as Record<string, unknown>)?.['tenantId'] === 'number'
        ? Number((raw as Record<string, unknown>)['tenantId'])
        : undefined;
    const scope = assertTenantScope(actor, requestedTenantId);
    const tenantId = await resolveGovernanceWriteTenantId(scope, requestedTenantId);

    const saved = await upsertGitRepositoryScoped({
      tenantId,
      provider: parsed.provider,
      repositoryUrl: check.normalized.repoUrl,
      defaultBranch: check.normalized.branch,
      manifestPath: check.normalized.rootPath,
      token: parsed.token,
      clearToken: parsed.clearToken,
      updatedBy: actor.email,
    });
    await writeAuditLog({
      tenantId,
      actorEmail: actor.email,
      action: 'GIT_CONFIG_UPDATED',
      resourceType: 'git_repository',
      resourceId: saved.provider,
      summary: `Updated GitOps repository target ${saved.repoUrl} (branch ${saved.branch}, path ${saved.rootPath}).`,
    });
    return jsonOk({ config: saved });
  } catch (err) {
    return handleRouteError(err);
  }
}
