import type { ColumnLineageEdge } from '@legacy/shared/lib/phase5-governance';
import { listPipelinesScoped } from '@/server/modules/pipelines/repository';
import { listMetadataAssetsScoped } from '@/server/modules/quality/repository';
import { assertPermission, assertTenantScope, requireActor } from '@/server/security/auth-service';
import { handleRouteError, jsonOk, parseOptionalTenantIdParam } from '@/server/security/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const actor = await requireActor(request);
    assertPermission(actor, 'pipeline:read');
    const tenantId = parseOptionalTenantIdParam(request);
    const scope = assertTenantScope(actor, tenantId);

    const [pipelineRows, assets] = await Promise.all([
      listPipelinesScoped(scope),
      listMetadataAssetsScoped(scope),
    ]);

    const edges: ColumnLineageEdge[] = [];
    for (const p of pipelineRows) {
      const matched = assets.find((a) => {
        const fqn = `${a.databaseName}.${a.schemaName}.${a.tableName}`.toLowerCase();
        const src = p.sourceTable.toLowerCase();
        return src === fqn || src.endsWith(`.${a.schemaName}.${a.tableName}`.toLowerCase());
      });
      if (matched && Array.isArray(matched.columnsJson) && matched.columnsJson.length > 0) {
        matched.columnsJson.forEach((col, idx) => {
          edges.push({
            id: `edge_pg_${p.id}_${idx}`,
            sourceTable: p.sourceTable,
            sourceColumn: col.name,
            targetTable: p.destinationTable,
            targetColumn: col.name,
            transformType: 'direct',
            expression: col.name,
            pipelineCode: p.code,
          });
        });
      }
    }

    return jsonOk({ pipelines: pipelineRows.length, edges });
  } catch (err) {
    return handleRouteError(err);
  }
}
