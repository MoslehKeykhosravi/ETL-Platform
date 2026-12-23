import { Router, type Response } from 'express';
import { and, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../db/index.ts';
import {
  benchmarkRuns,
  extractionCheckpoints,
  lineageRecords,
  observabilityMetrics,
  pipelineExecutions,
  pluginRegistry,
  schemaEvolutionVersions,
  tenantResourceQuotas,
  tenants,
} from '../../db/schema.ts';
import { requireAuth, type AuthRequest } from '../../middleware/auth.ts';
import {
  buildTenantScopeCondition,
  canAccessTenant,
  resolveTenantScopeForUser,
  type TenantScopeFilter,
} from '../middleware/tenant-scope.ts';
import { hasPermission, type PermissionAction } from '../domain/etl-logic.ts';
import {
  compareSchemas,
  evaluateBackpressure,
  evaluateVolumeAnomaly,
  runPromotionPreflight,
  validatePluginCompatibility,
} from '../domain/phase11-engine.ts';
import { upsertUserFromToken, writeAuditLog } from '../repositories/platform-repo.ts';
import type { UserRole } from '../../shared/types/platform.ts';
import type { PluginDescriptorDTO, SchemaColumnSpec } from '../../shared/types/phase11.ts';
import { DEMO_PLUGINS } from '../../shared/api/demo-seed-phase11.ts';

export const phase11Router = Router();
// Defense-in-depth: guarantee authentication even if mounted independently.
phase11Router.use(requireAuth);

function sendError(res: Response, status: number, message: string) {
  res.status(status).json({ error: message });
}

function parseOptionalId(value: unknown): number | undefined {
  if (typeof value !== 'string' || !value.trim()) return undefined;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

async function authorize(req: AuthRequest, res: Response, action: PermissionAction) {
  if (!req.user?.uid) {
    sendError(res, 401, 'Unauthorized: Missing authentication context.');
    return null;
  }
  const email = req.user.email ?? '';
  const user = await upsertUserFromToken({
    uid: req.user.uid,
    username: req.user.username,
    authProvider: req.user.authProvider,
    email,
    displayName: req.user.name || req.user.username || 'Operator',
  });
  if (user.status && user.status !== 'active') {
    sendError(res, 403, 'Forbidden: Your account has been disabled. Contact an administrator.');
    return null;
  }
  const role = user.role as UserRole;
  if (!hasPermission(role, action)) {
    sendError(res, 403, `Role "${role}" does not have permission for "${action}".`);
    return null;
  }
  const tenantScope: TenantScopeFilter = await resolveTenantScopeForUser(user.id, role);
  return { ...user, tenantScope };
}

function denyTenant(res: Response) {
  sendError(res, 403, 'Forbidden: You do not have access to this tenant.');
}

const schemaColZod = z.object({
  name: z.string().min(1),
  dataType: z.string().min(1),
  nullable: z.boolean().default(true),
  precision: z.number().nullable().optional(),
  scale: z.number().nullable().optional(),
  maxLength: z.number().nullable().optional(),
  primaryKey: z.boolean().optional(),
});

const compareSchemaZod = z.object({
  tenantId: z.number().int().positive(),
  connectionId: z.number().int().positive().nullable().optional(),
  datasetName: z.string().min(1),
  layer: z.enum(['source', 'intermediate', 'transform', 'destination']).default('source'),
  sourceColumns: z.array(schemaColZod).min(1),
  targetColumns: z.array(schemaColZod).min(1),
  persist: z.boolean().default(false),
});

const approveSchemaZod = z.object({
  decision: z.enum(['approved', 'rejected']).default('approved'),
  mappings: z.record(z.string(), z.string()).default({}),
});

const quotaUpdateZod = z.object({
  maxConcurrentPipelines: z.number().int().min(1).max(100),
  maxConcurrentNodes: z.number().int().min(1).max(200),
  workerCount: z.number().int().min(1).max(128),
  memoryLimitMb: z.number().int().min(256).max(262144),
  cpuLimitCores: z.number().int().min(1).max(128),
  tempDiskLimitGb: z.number().int().min(1).max(2000),
  maxBatchSize: z.number().int().min(100).max(1000000),
  maxRetries: z.number().int().min(0).max(10),
  executionTimeoutSeconds: z.number().int().min(30).max(86400),
  backpressureQueueMax: z.number().int().min(1).max(256),
});

const benchmarkCreateZod = z.object({
  tenantId: z.number().int().positive(),
  suiteName: z.string().min(2).max(120),
  engineLabel: z.string().min(2).max(80),
  driver: z.string().min(2).max(40).default('stdlib'),
  batchSize: z.number().int().min(100).max(1000000),
  concurrency: z.number().int().min(1).max(64),
  compression: z.string().min(2).max(24).default('zstd'),
  rowsCount: z.number().int().min(1),
  extractMs: z.number().int().min(0),
  transformMs: z.number().int().min(0),
  loadMs: z.number().int().min(0),
  peakMemoryMb: z.number().int().min(0).default(0),
  cpuPct: z.number().min(0).max(100).default(0),
  fileSizeKb: z.number().int().min(0).default(0),
  rejectedRows: z.number().int().min(0).default(0),
  notes: z.string().max(400).default(''),
});

const obsEvalZod = z.object({
  tenantId: z.number().int().positive(),
  pipelineId: z.number().int().positive().nullable().optional(),
  executionId: z.number().int().positive().nullable().optional(),
  datasetName: z.string().min(1),
  currentRowCount: z.number().int().min(0),
  historicalRowCounts: z.array(z.number().int().min(0)),
  dropThresholdPct: z.number().min(5).max(99).optional(),
  spikeThresholdPct: z.number().min(20).max(5000).optional(),
  severityOnAnomaly: z.enum(['info', 'warning', 'critical']).optional(),
});

const promotionPreflightZod = z.object({
  fromEnvironment: z.string().min(2),
  toEnvironment: z.string().min(2),
  pipelineVersion: z.number().int().positive(),
  isPublishedImmutable: z.boolean(),
  referencedConnectionIds: z.array(z.number().int().positive()).default([]),
  targetConnectionMappings: z.record(z.string(), z.number().int().positive()).default({}),
  containsInlineSecrets: z.boolean().default(false),
});

// --- Checkpoints & Recovery ---
phase11Router.get('/phase11/checkpoints', async (req: AuthRequest, res) => {
  try {
    const actor = await authorize(req, res, 'audit:read');
    if (!actor) return;
    const tenantId = parseOptionalId(req.query.tenantId);
    if (tenantId !== undefined && !canAccessTenant(actor.tenantScope, tenantId)) {
      denyTenant(res);
      return;
    }
    const pipelineId = parseOptionalId(req.query.pipelineId);
    const executionId = parseOptionalId(req.query.executionId);
    const conditions = [];
    const scopeClause = buildTenantScopeCondition(extractionCheckpoints.tenantId, actor.tenantScope, tenantId);
    if (scopeClause) conditions.push(scopeClause);
    if (pipelineId) conditions.push(eq(extractionCheckpoints.pipelineId, pipelineId));
    if (executionId) conditions.push(eq(extractionCheckpoints.executionId, executionId));
    const rows = await db
      .select()
      .from(extractionCheckpoints)
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(extractionCheckpoints.checkpointAt))
      .limit(100);
    res.json({ checkpoints: rows });
  } catch (err) {
    sendError(res, 500, err instanceof Error ? err.message : 'Failed to list checkpoints.');
  }
});

phase11Router.post('/phase11/executions/:id/resume', async (req: AuthRequest, res) => {
  try {
    const actor = await authorize(req, res, 'execution:trigger');
    if (!actor) return;
    const execId = parseOptionalId(req.params.id);
    if (!execId) return sendError(res, 400, 'Invalid execution ID.');
    const [exec] = await db.select().from(pipelineExecutions).where(eq(pipelineExecutions.id, execId)).limit(1);
    if (!exec) return sendError(res, 404, 'Execution not found.');
    if (!canAccessTenant(actor.tenantScope, exec.tenantId)) return denyTenant(res);
    const cps = await db
      .select()
      .from(extractionCheckpoints)
      .where(eq(extractionCheckpoints.executionId, execId))
      .orderBy(desc(extractionCheckpoints.checkpointAt));
    const lastSafe = cps.find((c) => c.status === 'committed' || c.status === 'verified') ?? null;
    await writeAuditLog({
      tenantId: exec.tenantId,
      actorEmail: actor.email,
      action: 'execution.resume_requested',
      resourceType: 'execution',
      resourceId: String(execId),
      summary: `Resume requested from checkpoint ${lastSafe?.batchId ?? 'start'}.`,
    });
    res.json({
      executionId: execId,
      resumeFromBatch: lastSafe?.batchId ?? null,
      watermarkBefore: lastSafe?.watermarkCurrent ?? exec.watermarkBefore,
      message: 'Resume plan registered without re-extracting committed batches.',
    });
  } catch (err) {
    sendError(res, 500, err instanceof Error ? err.message : 'Failed to resume execution.');
  }
});

// --- Schema Evolution ---
phase11Router.get('/phase11/schema-evolution', async (req: AuthRequest, res) => {
  try {
    const actor = await authorize(req, res, 'audit:read');
    if (!actor) return;
    const tenantId = parseOptionalId(req.query.tenantId);
    if (tenantId !== undefined && !canAccessTenant(actor.tenantScope, tenantId)) {
      denyTenant(res);
      return;
    }
    const scopeClause = buildTenantScopeCondition(schemaEvolutionVersions.tenantId, actor.tenantScope, tenantId);
    const rows = await db
      .select()
      .from(schemaEvolutionVersions)
      .where(scopeClause)
      .orderBy(desc(schemaEvolutionVersions.createdAt))
      .limit(100);
    res.json({
      records: rows.map((r) => ({
        ...r,
        columns: r.columnsJson,
        diffSummary: r.diffSummaryJson,
        mappings: r.mappingsJson,
      })),
    });
  } catch (err) {
    sendError(res, 500, err instanceof Error ? err.message : 'Failed to list schema evolution history.');
  }
});

phase11Router.post('/phase11/schema-evolution/compare', async (req: AuthRequest, res) => {
  try {
    const actor = await authorize(req, res, 'quality:write');
    if (!actor) return;
    const parsed = compareSchemaZod.safeParse(req.body);
    if (!parsed.success) return sendError(res, 400, parsed.error.issues[0]?.message ?? 'Invalid schema diff input.');
    if (!canAccessTenant(actor.tenantScope, parsed.data.tenantId)) return denyTenant(res);
    const diff = compareSchemas(
      parsed.data.sourceColumns as SchemaColumnSpec[],
      parsed.data.targetColumns as SchemaColumnSpec[],
    );
    let saved = null;
    if (parsed.data.persist) {
      const existing = await db
        .select({ v: schemaEvolutionVersions.schemaVersion })
        .from(schemaEvolutionVersions)
        .where(
          and(
            eq(schemaEvolutionVersions.tenantId, parsed.data.tenantId),
            eq(schemaEvolutionVersions.datasetName, parsed.data.datasetName),
          ),
        )
        .orderBy(desc(schemaEvolutionVersions.schemaVersion))
        .limit(1);
      const nextVersion = (existing[0]?.v ?? 0) + 1;
      const [inserted] = await db
        .insert(schemaEvolutionVersions)
        .values({
          tenantId: parsed.data.tenantId,
          connectionId: parsed.data.connectionId ?? null,
          datasetName: parsed.data.datasetName,
          layer: parsed.data.layer,
          schemaVersion: nextVersion,
          columnsJson: parsed.data.sourceColumns as Array<Record<string, unknown>>,
          diffSummaryJson: diff.changes as unknown as Array<Record<string, unknown>>,
          classification: diff.classification,
          status: diff.safeAutoApply ? 'approved' : 'pending_review',
        })
        .returning();
      saved = inserted;
    }
    res.json({ ...diff, saved });
  } catch (err) {
    sendError(res, 500, err instanceof Error ? err.message : 'Failed to compare schemas.');
  }
});

phase11Router.post('/phase11/schema-evolution/:id/approve', async (req: AuthRequest, res) => {
  try {
    const actor = await authorize(req, res, 'quality:write');
    if (!actor) return;
    const id = parseOptionalId(req.params.id);
    if (!id) return sendError(res, 400, 'Invalid schema evolution record ID.');
    const [existingRecord] = await db
      .select({ id: schemaEvolutionVersions.id, tenantId: schemaEvolutionVersions.tenantId })
      .from(schemaEvolutionVersions)
      .where(eq(schemaEvolutionVersions.id, id))
      .limit(1);
    if (!existingRecord) return sendError(res, 404, 'Schema evolution record not found.');
    if (!canAccessTenant(actor.tenantScope, existingRecord.tenantId)) return denyTenant(res);
    const parsed = approveSchemaZod.safeParse(req.body ?? {});
    if (!parsed.success) return sendError(res, 400, 'Invalid approval payload.');
    const [updated] = await db
      .update(schemaEvolutionVersions)
      .set({
        status: parsed.data.decision,
        mappingsJson: parsed.data.mappings,
        approvedBy: actor.email,
        approvedAt: new Date(),
      })
      .where(eq(schemaEvolutionVersions.id, id))
      .returning();
    if (!updated) return sendError(res, 404, 'Schema evolution record not found.');
    await writeAuditLog({
      tenantId: updated.tenantId,
      actorEmail: actor.email,
      action: `schema_evolution.${parsed.data.decision}`,
      resourceType: 'dataset',
      resourceId: updated.datasetName,
      summary: `v${updated.schemaVersion} ${parsed.data.decision} with ${Object.keys(parsed.data.mappings).length} mapping(s).`,
    });
    res.json({ record: updated });
  } catch (err) {
    sendError(res, 500, err instanceof Error ? err.message : 'Failed to update schema evolution record.');
  }
});

// --- Tenant Resource Quotas & Backpressure ---
phase11Router.get('/phase11/quotas', async (req: AuthRequest, res) => {
  try {
    const actor = await authorize(req, res, 'audit:read');
    if (!actor) return;
    const tenantId = parseOptionalId(req.query.tenantId);
    if (tenantId !== undefined && !canAccessTenant(actor.tenantScope, tenantId)) {
      denyTenant(res);
      return;
    }
    const scopeClause = buildTenantScopeCondition(tenantResourceQuotas.tenantId, actor.tenantScope, tenantId);
    const rows = await db
      .select({ quota: tenantResourceQuotas, tenantName: tenants.name })
      .from(tenantResourceQuotas)
      .leftJoin(tenants, eq(tenantResourceQuotas.tenantId, tenants.id))
      .where(scopeClause)
      .orderBy(tenantResourceQuotas.tenantId);
    res.json({
      quotas: rows.map((r) => ({ ...r.quota, tenantName: r.tenantName ?? undefined })),
      backpressureSample: evaluateBackpressure({
        queueDepth: 0,
        maxQueueDepth: 16,
        memoryUsedMb: 0,
        memoryLimitMb: 4096,
        configuredBatchSize: 50000,
      }),
    });
  } catch (err) {
    sendError(res, 500, err instanceof Error ? err.message : 'Failed to list tenant resource quotas.');
  }
});

phase11Router.put('/phase11/quotas/:tenantId', async (req: AuthRequest, res) => {
  try {
    const actor = await authorize(req, res, 'settings:manage');
    if (!actor) return;
    const tenantId = parseOptionalId(req.params.tenantId);
    if (!tenantId) return sendError(res, 400, 'Invalid tenant ID.');
    if (!canAccessTenant(actor.tenantScope, tenantId)) return denyTenant(res);
    const parsed = quotaUpdateZod.safeParse(req.body);
    if (!parsed.success) return sendError(res, 400, parsed.error.issues[0]?.message ?? 'Invalid quota values.');
    const [existing] = await db
      .select()
      .from(tenantResourceQuotas)
      .where(eq(tenantResourceQuotas.tenantId, tenantId))
      .limit(1);
    const [saved] = existing
      ? await db
          .update(tenantResourceQuotas)
          .set({ ...parsed.data, updatedBy: actor.email, updatedAt: new Date() })
          .where(eq(tenantResourceQuotas.tenantId, tenantId))
          .returning()
      : await db
          .insert(tenantResourceQuotas)
          .values({ tenantId, ...parsed.data, updatedBy: actor.email })
          .returning();
    await writeAuditLog({
      tenantId,
      actorEmail: actor.email,
      action: 'quota.updated',
      resourceType: 'tenant',
      resourceId: String(tenantId),
      summary: `Updated worker quota: ${parsed.data.workerCount} workers, ${parsed.data.memoryLimitMb}MB RAM.`,
    });
    res.json({ quota: saved });
  } catch (err) {
    sendError(res, 500, err instanceof Error ? err.message : 'Failed to save tenant resource quota.');
  }
});

// --- Observability Metrics & Anomaly Check ---
phase11Router.get('/phase11/observability', async (req: AuthRequest, res) => {
  try {
    const actor = await authorize(req, res, 'audit:read');
    if (!actor) return;
    const tenantId = parseOptionalId(req.query.tenantId);
    if (tenantId !== undefined && !canAccessTenant(actor.tenantScope, tenantId)) {
      denyTenant(res);
      return;
    }
    const scopeClause = buildTenantScopeCondition(observabilityMetrics.tenantId, actor.tenantScope, tenantId);
    const rows = await db
      .select()
      .from(observabilityMetrics)
      .where(scopeClause)
      .orderBy(desc(observabilityMetrics.recordedAt))
      .limit(100);
    res.json({
      metrics: rows.map((m) => ({
        ...m,
        nullPct: m.nullPct / 100,
        duplicatePct: m.duplicatePct / 100,
        rejectionRatePct: m.rejectionRateBp / 100,
      })),
    });
  } catch (err) {
    sendError(res, 500, err instanceof Error ? err.message : 'Failed to load observability metrics.');
  }
});

phase11Router.post('/phase11/observability/evaluate', async (req: AuthRequest, res) => {
  try {
    const actor = await authorize(req, res, 'quality:write');
    if (!actor) return;
    const parsed = obsEvalZod.safeParse(req.body);
    if (!parsed.success) return sendError(res, 400, parsed.error.issues[0]?.message ?? 'Invalid anomaly payload.');
    const result = evaluateVolumeAnomaly(parsed.data);
    res.json({ result });
  } catch (err) {
    sendError(res, 500, err instanceof Error ? err.message : 'Failed to evaluate observability anomaly.');
  }
});

// --- Benchmarks ---
phase11Router.get('/phase11/benchmarks', async (req: AuthRequest, res) => {
  try {
    const actor = await authorize(req, res, 'audit:read');
    if (!actor) return;
    const tenantId = parseOptionalId(req.query.tenantId);
    if (tenantId !== undefined && !canAccessTenant(actor.tenantScope, tenantId)) {
      denyTenant(res);
      return;
    }
    const scopeClause = buildTenantScopeCondition(benchmarkRuns.tenantId, actor.tenantScope, tenantId);
    const rows = await db
      .select()
      .from(benchmarkRuns)
      .where(scopeClause)
      .orderBy(desc(benchmarkRuns.createdAt))
      .limit(100);
    res.json({
      benchmarks: rows.map((b) => ({
        ...b,
        mbPerSec: b.mbPerSecBp / 100,
        cpuPct: b.cpuPctBp / 100,
      })),
    });
  } catch (err) {
    sendError(res, 500, err instanceof Error ? err.message : 'Failed to load benchmarks.');
  }
});

phase11Router.post('/phase11/benchmarks', async (req: AuthRequest, res) => {
  try {
    const actor = await authorize(req, res, 'execution:trigger');
    if (!actor) return;
    const parsed = benchmarkCreateZod.safeParse(req.body);
    if (!parsed.success) return sendError(res, 400, parsed.error.issues[0]?.message ?? 'Invalid benchmark payload.');
    if (!canAccessTenant(actor.tenantScope, parsed.data.tenantId)) return denyTenant(res);
    const totalMs = Math.max(1, parsed.data.extractMs + parsed.data.transformMs + parsed.data.loadMs);
    const rowsPerSec = Math.round((parsed.data.rowsCount / totalMs) * 1000);
    const mbPerSecBp = Math.round(((parsed.data.fileSizeKb / 1024) / (totalMs / 1000)) * 100);
    const [saved] = await db
      .insert(benchmarkRuns)
      .values({
        tenantId: parsed.data.tenantId,
        suiteName: parsed.data.suiteName,
        engineLabel: parsed.data.engineLabel,
        driver: parsed.data.driver,
        batchSize: parsed.data.batchSize,
        concurrency: parsed.data.concurrency,
        compression: parsed.data.compression,
        rowsCount: parsed.data.rowsCount,
        extractMs: parsed.data.extractMs,
        transformMs: parsed.data.transformMs,
        loadMs: parsed.data.loadMs,
        totalMs,
        rowsPerSec,
        mbPerSecBp,
        peakMemoryMb: parsed.data.peakMemoryMb,
        cpuPctBp: Math.round(parsed.data.cpuPct * 100),
        fileSizeKb: parsed.data.fileSizeKb,
        rejectedRows: parsed.data.rejectedRows,
        notes: parsed.data.notes,
        createdBy: actor.email,
      })
      .returning();
    res.status(201).json({
      benchmark: { ...saved, mbPerSec: saved.mbPerSecBp / 100, cpuPct: saved.cpuPctBp / 100 },
    });
  } catch (err) {
    sendError(res, 500, err instanceof Error ? err.message : 'Failed to save benchmark run.');
  }
});

// --- End-to-End Dataset Lineage ---
phase11Router.get('/phase11/lineage', async (req: AuthRequest, res) => {
  try {
    const actor = await authorize(req, res, 'audit:read');
    if (!actor) return;
    const tenantId = parseOptionalId(req.query.tenantId);
    if (tenantId !== undefined && !canAccessTenant(actor.tenantScope, tenantId)) {
      denyTenant(res);
      return;
    }
    const scopeClause = buildTenantScopeCondition(lineageRecords.tenantId, actor.tenantScope, tenantId);
    const rows = await db
      .select()
      .from(lineageRecords)
      .where(scopeClause)
      .orderBy(desc(lineageRecords.recordedAt))
      .limit(100);
    res.json({ lineage: rows });
  } catch (err) {
    sendError(res, 500, err instanceof Error ? err.message : 'Failed to load lineage records.');
  }
});

// --- Plugin SDK Registry ---
phase11Router.get('/phase11/plugins', async (req: AuthRequest, res) => {
  try {
    const actor = await authorize(req, res, 'audit:read');
    if (!actor) return;
    const rows = await db.select().from(pluginRegistry).orderBy(pluginRegistry.componentId);
    const plugins: PluginDescriptorDTO[] =
      rows.length > 0
        ? rows.map((r) => ({
            componentId: r.componentId,
            version: r.version,
            category: r.category as PluginDescriptorDTO['category'],
            displayName: r.displayName,
            description: r.description,
            inputSchema: r.inputSchemaJson,
            outputSchema: r.outputSchemaJson,
            configSchema: r.configSchemaJson,
            dependencies: r.dependenciesJson,
            executionModes: r.executionModesJson,
            resourceHints: r.resourceHintsJson,
            minEngineVersion: r.minEngineVersion,
            deprecated: r.deprecated,
            deprecationMessage: r.deprecationMessage,
            sourceType: r.sourceType as PluginDescriptorDTO['sourceType'],
          }))
        : DEMO_PLUGINS;
    res.json({
      plugins: plugins.map((p) => ({
        ...p,
        compatibility: validatePluginCompatibility(p),
      })),
    });
  } catch (err) {
    sendError(res, 500, err instanceof Error ? err.message : 'Failed to list plugins.');
  }
});

// --- Environment Promotion Preflight ---
phase11Router.post('/phase11/promotions/preflight', async (req: AuthRequest, res) => {
  try {
    const actor = await authorize(req, res, 'pipeline:publish');
    if (!actor) return;
    const parsed = promotionPreflightZod.safeParse(req.body);
    if (!parsed.success) return sendError(res, 400, parsed.error.issues[0]?.message ?? 'Invalid preflight payload.');
    res.json({ preflight: runPromotionPreflight(parsed.data) });
  } catch (err) {
    sendError(res, 500, err instanceof Error ? err.message : 'Failed to run promotion preflight.');
  }
});
