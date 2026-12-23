import { z } from 'zod';
import { analyzeSqlView } from '@legacy/server/domain/sql-reverse-engineer';
import { buildPipelineFromSqlAnalysis } from '@legacy/server/domain/sql-component-mapper';
import { assertPermission, assertTenantScope, requireActor } from '@/server/security/auth-service';
import { handleRouteError, jsonOk, parseJsonBody } from '@/server/security/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const reverseEngineerSchema = z.object({
  tenantId: z.number().int().positive(),
  sql: z.string().min(10).max(100_000),
  pipelineName: z.string().max(128).optional(),
  viewName: z.string().max(128).optional(),
});

/**
 * Canonical Next.js endpoint for read-only SQL Server view reverse engineering.
 * Returns a validated DAG proposal and unsupported-construct diagnostics without
 * auto-saving or auto-executing anything — explicit user approval is required.
 */
export async function POST(request: Request) {
  try {
    const actor = await requireActor(request);
    assertPermission(actor, 'pipeline:write');
    const input = reverseEngineerSchema.parse(await parseJsonBody(request));
    assertTenantScope(actor, input.tenantId);

    const analysis = analyzeSqlView(input.sql);
    if (!analysis.ok) {
      return jsonOk(
        {
          mode: 'proposal_only',
          requiresUserApproval: true,
          analysis,
          proposal: null,
        },
        422,
      );
    }

    const proposal = buildPipelineFromSqlAnalysis(analysis, {
      pipelineName: input.pipelineName ?? input.viewName,
    });

    return jsonOk({
      mode: 'proposal_only',
      requiresUserApproval: true,
      analysis,
      proposal,
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
