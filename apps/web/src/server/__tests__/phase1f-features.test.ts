import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createPipelineSchema } from '@legacy/shared/lib/validation';
import {
  CANVAS_BOUNDS,
  DESIGNER_BLUEPRINTS,
  clampNodePosition,
  cloneBlueprintGraph,
  compileGraphToPipelinePayload,
  detectGraphCycle,
  validatePipelineGraph,
} from '@/shared/lib/pipeline-designer';
import {
  canCancelExecution,
  canRetryExecution,
  getExecutionActionState,
} from '@/server/modules/executions/domain';
import { updateTenantSchema } from '@/server/modules/tenants/domain';

test('all designer starter blueprints pass DAG validation and compile to valid pipeline payloads', () => {
  for (const bp of DESIGNER_BLUEPRINTS) {
    const graph = cloneBlueprintGraph(bp.id);
    const diagnostics = validatePipelineGraph(graph);
    const errors = diagnostics.filter((d) => d.level === 'error');
    assert.deepEqual(errors, [], `Blueprint ${bp.id} should have zero errors`);

    const compiled = compileGraphToPipelinePayload(graph);
    const parsed = createPipelineSchema.safeParse({
      tenantId: 1,
      ...compiled,
    });
    assert.equal(parsed.success, true, `Blueprint ${bp.id} compiled payload must pass Zod schema`);
  }
});

test('designer detects cycles, missing watermark column, missing PK for upsert, and invalid cron', () => {
  const graph = cloneBlueprintGraph('incremental-watermark');
  graph.edges.push({ id: 'cycle-edge', from: 'dst-1', to: 'src-1' });
  assert.equal(detectGraphCycle(graph.nodes, graph.edges), true);

  const extractNode = graph.nodes.find((n) => n.kind === 'extract')!;
  extractNode.config['watermarkColumn'] = '';
  extractNode.config['primaryKeyColumn'] = '';
  const scheduleNode = graph.nodes.find((n) => n.kind === 'schedule')!;
  scheduleNode.config['cron'] = 'not-a-cron';

  const codes = new Set(validatePipelineGraph(graph).map((d) => d.code));
  assert.equal(codes.has('GRAPH_CYCLE'), true);
  assert.equal(codes.has('MISSING_WATERMARK'), true);
  assert.equal(codes.has('MISSING_PK_FOR_LOAD'), true);
  assert.equal(codes.has('INVALID_CRON'), true);
});

test('designer clamps dragged coordinates safely within canvas bounds', () => {
  assert.deepEqual(clampNodePosition(-50, 9999), {
    x: CANVAS_BOUNDS.minX,
    y: CANVAS_BOUNDS.maxY,
  });
  assert.deepEqual(clampNodePosition(Number.NaN, 150.4), {
    x: CANVAS_BOUNDS.minX,
    y: 150,
  });
});

test('execution cancel and retry lifecycle guards enforce valid transitions', () => {
  assert.equal(canCancelExecution('queued'), true);
  assert.equal(canCancelExecution('running'), true);
  assert.equal(canCancelExecution('waiting_for_worker'), true);
  assert.equal(canCancelExecution('succeeded'), false);
  assert.equal(canCancelExecution('failed'), false);
  assert.equal(canCancelExecution('cancelled'), false);

  assert.equal(canRetryExecution('failed'), true);
  assert.equal(canRetryExecution('cancelled'), true);
  assert.equal(canRetryExecution('timed_out'), true);
  assert.equal(canRetryExecution('queued'), false);
  assert.equal(canRetryExecution('running'), false);
  assert.equal(canRetryExecution('succeeded'), false);

  assert.deepEqual(getExecutionActionState('failed'), { canCancel: false, canRetry: true });
  assert.deepEqual(getExecutionActionState('queued'), { canCancel: true, canRetry: false });
  assert.deepEqual(getExecutionActionState('succeeded'), { canCancel: false, canRetry: false });
});

test('updateTenantSchema enforces non-empty patches and valid quota bounds', () => {
  assert.equal(updateTenantSchema.safeParse({}).success, false);
  assert.equal(
    updateTenantSchema.safeParse({ name: 'Acme Pharma', storageQuotaGb: 1024, language: 'fa' })
      .success,
    true,
  );
  assert.equal(updateTenantSchema.safeParse({ storageQuotaGb: 5 }).success, false);
  assert.equal(updateTenantSchema.safeParse({ maxConcurrentPipelines: 999 }).success, false);
});

test('delivery automation files exist with required services and fail-fast secret refs', () => {
  const repoRoot = process.cwd();
  const composePath = path.join(repoRoot, 'docker-compose.yml');
  const ciPath = path.join(repoRoot, '.github', 'workflows', 'ci.yml');
  const dockerfilePath = path.join(repoRoot, 'apps', 'web', 'Dockerfile');

  const compose = fs.readFileSync(composePath, 'utf8');
  for (const svc of ['postgres:', 'clickhouse:', 'redis:', 'etl-worker:', 'web:']) {
    assert.equal(compose.includes(svc), true, `docker-compose.yml missing ${svc}`);
  }
  assert.equal(compose.includes('SECRET_ENCRYPTION_KEY: ${SECRET_ENCRYPTION_KEY:?'), true);
  assert.equal(compose.includes('CREDENTIAL_ENVELOPE_KEY: ${CREDENTIAL_ENVELOPE_KEY:?'), true);
  assert.equal(compose.includes('ETL_WORKER_TOKENS_JSON: ${ETL_WORKER_TOKENS_JSON:?'), true);
  assert.equal(compose.includes('ETL_WORKER_TOKEN: ${ETL_WORKER_TOKEN:?'), true);
  assert.equal(compose.includes('ETL_ALLOW_LEGACY_SHARED_WORKER_TOKEN: "false"'), true);

  const ci = fs.readFileSync(ciPath, 'utf8');
  assert.equal(ci.includes('npm run web:lint'), true);
  assert.equal(ci.includes('npm run web:build'), true);
  assert.equal(ci.includes('unittest discover -s etl_engine/tests'), true);

  const dockerfile = fs.readFileSync(dockerfilePath, 'utf8');
  assert.equal(dockerfile.includes('USER nextjs'), true);
  assert.equal(dockerfile.includes('NODE_ENV=production'), true);
});

test('designer timeline node validates chronological rules and tags compiled payload', () => {
  const graph = cloneBlueprintGraph('incremental-watermark');
  graph.nodes.push({
    id: 'tl-1',
    kind: 'timeline',
    label: 'Event Timeline',
    x: 540,
    y: 230,
    config: {
      dateColumn: 'updated_at',
      sortOrder: 'desc',
      interval: 'day',
      groupByInterval: true,
      startDate: '2026-01-01',
      endDate: '2026-12-31',
      nullHandling: 'quarantine',
    },
  });
  graph.edges.push({ id: 'e-tl', from: 'ext-1', to: 'tl-1' });

  const errors = validatePipelineGraph(graph).filter((d) => d.level === 'error');
  assert.deepEqual(errors, []);

  const compiled = compileGraphToPipelinePayload(graph);
  assert.equal(compiled.tags.includes('timeline'), true);
  const parsed = createPipelineSchema.safeParse({ tenantId: 1, ...compiled });
  assert.equal(parsed.success, true);

  const badGraph = cloneBlueprintGraph('incremental-watermark');
  badGraph.nodes.push(
    {
      id: 'tl-bad-1',
      kind: 'timeline',
      label: 'Bad Timeline A',
      x: 540,
      y: 230,
      config: {
        dateColumn: '',
        sortOrder: 'random',
        interval: 'none',
        groupByInterval: true,
        nullHandling: 'skip',
        startDate: 'bad-start',
        endDate: 'bad-end',
      },
    },
    {
      id: 'tl-bad-2',
      kind: 'timeline',
      label: 'Bad Timeline B',
      x: 780,
      y: 230,
      config: {
        dateColumn: 'created_at',
        sortOrder: 'asc',
        interval: 'century',
        groupByInterval: false,
        nullHandling: 'last',
        startDate: '2026-10-10',
        endDate: '2026-01-01',
      },
    },
  );
  const codes = new Set(validatePipelineGraph(badGraph).map((d) => d.code));
  assert.equal(codes.has('TIMELINE_MISSING_DATE_COLUMN'), true);
  assert.equal(codes.has('TIMELINE_INVALID_SORT_ORDER'), true);
  assert.equal(codes.has('TIMELINE_INVALID_INTERVAL'), true);
  assert.equal(codes.has('TIMELINE_GROUP_REQUIRES_INTERVAL'), true);
  assert.equal(codes.has('TIMELINE_INVALID_NULL_HANDLING'), true);
  assert.equal(codes.has('TIMELINE_INVALID_START_DATE'), true);
  assert.equal(codes.has('TIMELINE_INVALID_END_DATE'), true);
  assert.equal(codes.has('TIMELINE_INVALID_DATE_RANGE'), true);
});

