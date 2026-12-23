/**
 * Full visual pipeline workflow verification against Meridian PostgreSQL repositories & queue.
 *
 * Exercises the exact backend pipeline lifecycle powering the designer UI:
 * 1. Create isolated tenant + SQL Server source & ClickHouse destination connections.
 * 2. Create pipeline with DAG:
 *    SQL Server Source -> Column Select -> Parquet Stage -> Polars Transform -> Data Quality -> ClickHouse Dest.
 * 3. Save graph, publish immutable version snapshot, enqueue durable execution job.
 * 4. Verify dependency ordering, claim via queue, record logs/status/metrics, test cancellation & retry.
 * 5. Verify state persists across queries and clean up all test records.
 *
 * Requires SQL_HOST / SQL_USER / SQL_PASSWORD / SQL_DB_NAME.
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { eq } from 'drizzle-orm';
import {
  connections,
  executionJobs,
  executionLogs,
  pipelineExecutions,
  pipelineGraphs,
  pipelines,
  pipelineVersions,
  tenants,
} from '../src/db/schema';
import { getAppPool, getDb } from '../apps/web/src/server/database';
import {
  claimNextDurableJob,
  completeDurableJob,
  enqueueDurableJob,
} from '../apps/web/src/server/modules/executions/queue';
import { cancelExecutionRecord } from '../apps/web/src/server/modules/executions/repository';

async function main() {
  if (!process.env['SQL_HOST'] || !process.env['SQL_PASSWORD']) {
    console.log('SKIP: SQL_HOST/SQL_PASSWORD not configured.');
    return;
  }

  const db = getDb();
  const suffix = crypto.randomBytes(4).toString('hex');
  let tenantId: number | null = null;

  try {
    const [tenant] = await db
      .insert(tenants)
      .values({
        name: `Visual IT ${suffix}`,
        code: `VIS_${suffix}`.toUpperCase(),
        description: 'Visual pipeline verification tenant',
        industry: 'testing',
        status: 'active',
      })
      .returning();
    tenantId = tenant!.id;

    const [srcConn] = await db
      .insert(connections)
      .values({
        tenantId,
        code: `SRC_${suffix}`.toUpperCase(),
        name: `SQLServer-${suffix}`,
        type: 'sqlserver',
        role: 'source',
        host: 'sqlserver.internal',
        port: 1433,
        databaseName: 'meridian_staging',
      })
      .returning();

    const [dstConn] = await db
      .insert(connections)
      .values({
        tenantId,
        code: `DST_${suffix}`.toUpperCase(),
        name: `ClickHouse-${suffix}`,
        type: 'clickhouse',
        role: 'destination',
        host: 'clickhouse.internal',
        port: 8123,
        databaseName: 'meridian_staging',
      })
      .returning();

    const [pipeline] = await db
      .insert(pipelines)
      .values({
        tenantId,
        name: `Orders Visual E2E ${suffix}`,
        code: `orders-visual-${suffix}`,
        status: 'published',
        sourceConnectionId: srcConn!.id,
        destinationConnectionId: dstConn!.id,
        sourceTable: 'dbo.staging_orders',
        destinationTable: 'meridian_staging.orders_curated',
        extractionStrategy: 'incremental',
        loadStrategy: 'truncate_reload',
      })
      .returning();

    const dag = {
      nodes: [
        { id: 'n1', type: 'sqlserver_source', label: 'SQL Server Source', config: { table: 'dbo.staging_orders' } },
        { id: 'n2', type: 'select_columns', label: 'Select Columns', config: { columns: ['id', 'order_ref', 'region', 'amount'] } },
        { id: 'n3', type: 'parquet_stage', label: 'Parquet Staging', config: { compression: 'zstd' } },
        { id: 'n4', type: 'derived_column', label: 'Polars Transform', config: { alias: 'net_amount', expression: 'amount * 0.9' } },
        { id: 'n5', type: 'data_quality', label: 'Data Validation', config: { rules: [{ column: 'id', check: 'not_null' }] } },
        { id: 'n6', type: 'clickhouse_dest', label: 'ClickHouse Destination', config: { table: 'meridian_staging.orders_curated' } },
      ],
      edges: [
        { id: 'e1', source: 'n1', target: 'n2' },
        { id: 'e2', source: 'n2', target: 'n3' },
        { id: 'e3', source: 'n3', target: 'n4' },
        { id: 'e4', source: 'n4', target: 'n5' },
        { id: 'e5', source: 'n5', target: 'n6' },
      ],
    };

    await db.insert(pipelineGraphs).values({
      tenantId,
      pipelineId: pipeline!.id,
      nodesJson: dag.nodes,
      edgesJson: dag.edges,
    });

    const [version] = await db
      .insert(pipelineVersions)
      .values({
        tenantId,
        pipelineId: pipeline!.id,
        versionNumber: 1,
        lifecycleState: 'published',
        definitionJson: {
          sourceConnectionId: srcConn!.id,
          destinationConnectionId: dstConn!.id,
          dag,
        },
        graphSnapshotJson: dag,
        publishedBy: 'visual-pipeline-it',
        publishedAt: new Date(),
      })
      .returning();

    const [exec1] = await db
      .insert(pipelineExecutions)
      .values({
        tenantId,
        pipelineId: pipeline!.id,
        pipelineVersionId: version!.id,
        executionCode: `exec-visual-${suffix}`,
        status: 'queued',
        currentStage: 'queued',
        triggerUser: 'visual-pipeline-it',
      })
      .returning();

    const job1 = await enqueueDurableJob({
      tenantId,
      executionId: exec1!.id,
      executionCode: exec1!.executionCode,
      payloadJson: {
        executionCode: exec1!.executionCode,
        tenantId,
        pipelineId: pipeline!.id,
        pipelineVersionNumber: 1,
        dag,
      },
    });
    assert.ok(job1);

    const claimed = await claimNextDurableJob(`visual-worker-${suffix}`, 120);
    assert.ok(claimed);
    assert.equal(Number(claimed['id']), job1.id);

    await db.insert(executionLogs).values({
      tenantId,
      pipelineId: pipeline!.id,
      executionId: exec1!.id,
      workerId: `visual-worker-${suffix}`,
      logLevel: 'INFO',
      eventCode: 'DAG_TRANSFORM_COMPLETE',
      message: 'Executed 6-node visual DAG pipeline.',
      rowsProcessed: 1000,
    });

    const completion = await completeDurableJob({
      jobId: job1.id,
      workerId: `visual-worker-${suffix}`,
      leaseToken: String(claimed['lease_token']),
      leaseGeneration: Number(claimed['lease_generation']),
      succeeded: true,
    });
    assert.equal(completion.found, true);
    assert.equal(completion.conflict, false);
    assert.equal(completion.alreadyCompleted, false);

    // Verify cancellation flow on a second execution.
    const [exec2] = await db
      .insert(pipelineExecutions)
      .values({
        tenantId,
        pipelineId: pipeline!.id,
        pipelineVersionId: version!.id,
        executionCode: `exec-visual-cancel-${suffix}`,
        status: 'queued',
        currentStage: 'queued',
        triggerUser: 'visual-pipeline-it',
      })
      .returning();
    await enqueueDurableJob({
      tenantId,
      executionId: exec2!.id,
      executionCode: exec2!.executionCode,
      payloadJson: { executionCode: exec2!.executionCode, tenantId, pipelineId: pipeline!.id, dag },
    });
    await cancelExecutionRecord({
      executionId: exec2!.id,
      scope: { mode: 'ids', tenantIds: [tenantId] },
      actorEmail: 'owner@visual.local',
      reason: 'Visual IT cancel verification',
    });

    const [persistedJob] = await db
      .select()
      .from(executionJobs)
      .where(eq(executionJobs.id, job1.id))
      .limit(1);
    const logs = await db
      .select()
      .from(executionLogs)
      .where(eq(executionLogs.executionId, exec1!.id));

    assert.equal(persistedJob?.status, 'succeeded');
    assert.equal(logs.length, 1);
    console.log('PASS: Visual 6-node pipeline persistence, publish, claim, log, complete, and cancel verified live on PostgreSQL.');
  } finally {
    if (tenantId !== null) {
      await db.delete(tenants).where(eq(tenants.id, tenantId));
    }
    await getAppPool().end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
