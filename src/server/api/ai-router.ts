import crypto from 'node:crypto';
import { Router, type Response } from 'express';
import { z } from 'zod';
import { requireAuth, type AuthRequest } from '../../middleware/auth.ts';
import { hasPermission, type PermissionAction } from '../domain/etl-logic.ts';
import {
  canAccessTenant,
  resolveTenantScopeForUser,
  type TenantScopeFilter,
} from '../middleware/tenant-scope.ts';
import {
  createPipeline,
  getConnectionById,
  getPipelineById,
  listConnections,
  listExecutions,
  listLogs,
  listMetadataAssets,
  listPipelines,
  listWorkers,
  upsertUserFromToken,
  writeAuditLog,
} from '../repositories/platform-repo.ts';
import { getPipelineGraph, savePipelineGraph } from '../repositories/enterprise-repo.ts';
import { listTags, getEntityTagsMap } from '../repositories/tags-repo.ts';
import { COMPONENT_REGISTRY } from '../domain/component-registry.ts';
import {
  autoLayoutGraph,
  validatePipelineGraph,
  type PipelineEdgeDef,
  type PipelineGraphDef,
  type PipelineNodeDef,
} from '../domain/dag-engine.ts';
import { analyzeSqlView } from '../domain/sql-reverse-engineer.ts';
import { buildPipelineFromSqlAnalysis } from '../domain/sql-component-mapper.ts';
import {
  buildComponentCatalogPromptText,
  buildStoredProcedureDynamicPlan,
  buildVerifiedGraphFromProposal,
  computeGraphDiff,
  type ProposedAiEdge,
  type ProposedAiNode,
} from '../domain/ai-platform-intel.ts';
import {
  AiProviderError,
  generateAiJson,
  generateAiText,
  getAiProviderStatus,
  sanitizeForAiPrompt,
} from '../infrastructure/ai-provider.ts';
import type { UserRole } from '../../shared/types/platform.ts';

export const aiRouter = Router();
aiRouter.use(requireAuth);

interface ConversationMessageRecord {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: string;
  kind?: string;
  payload?: Record<string, unknown>;
}

interface ConversationRecord {
  id: string;
  userId: number;
  tenantKey: string;
  title: string;
  pipelineId: number | null;
  createdAt: string;
  updatedAt: string;
  messages: ConversationMessageRecord[];
}

// Per-user, tenant-isolated conversation history (runtime DDL is disabled; audit logs persist to PostgreSQL).
const conversationsStore = new Map<string, ConversationRecord>();

function sendErr(res: Response, status: number, message: string, code?: string) {
  res.status(status).json({ error: message, ...(code ? { code } : {}) });
}

async function authorizeAi(req: AuthRequest, res: Response, action: PermissionAction) {
  if (!req.user?.uid) {
    sendErr(res, 401, 'Unauthorized: Missing authentication context.');
    return null;
  }
  const user = await upsertUserFromToken({
    uid: req.user.uid,
    username: req.user.username,
    authProvider: req.user.authProvider,
    email: req.user.email ?? '',
    displayName: typeof req.user.name === 'string' ? req.user.name : req.user.username,
  });
  if (user.status && user.status !== 'active') {
    sendErr(res, 403, 'Forbidden: Your account has been disabled.');
    return null;
  }
  const role = user.role as UserRole;
  if (!hasPermission(role, action)) {
    sendErr(res, 403, `Forbidden: Role "${role}" lacks "${action}" permission.`);
    return null;
  }
  const tenantScope: TenantScopeFilter = await resolveTenantScopeForUser(user.id, role);
  return { user, role, tenantScope };
}

function getTenantKey(tenantId?: number): string {
  return tenantId ? `t:${tenantId}` : 't:all';
}

function parseOptionalInt(v: unknown): number | undefined {
  if (typeof v === 'number' && Number.isInteger(v) && v > 0) return v;
  if (typeof v === 'string' && v.trim()) {
    const n = Number.parseInt(v, 10);
    return Number.isInteger(n) && n > 0 ? n : undefined;
  }
  return undefined;
}

// ---------------- Status & Context ----------------

aiRouter.get('/ai/status', async (req: AuthRequest, res) => {
  try {
    const actor = await authorizeAi(req, res, 'workspace:read');
    if (!actor) return;
    res.json({
      ...getAiProviderStatus(),
      componentCount: COMPONENT_REGISTRY.length,
      sqlEngine: 'deterministic-tsql-ast-v1',
    });
  } catch (err) {
    sendErr(res, 500, err instanceof Error ? err.message : 'Failed to load AI status.');
  }
});

aiRouter.get('/ai/context', async (req: AuthRequest, res) => {
  try {
    const actor = await authorizeAi(req, res, 'workspace:read');
    if (!actor) return;
    const tenantId = parseOptionalInt(req.query.tenantId);
    const pipelineId = parseOptionalInt(req.query.pipelineId);
    if (tenantId !== undefined && !canAccessTenant(actor.tenantScope, tenantId)) {
      sendErr(res, 403, 'Forbidden: Tenant access denied.');
      return;
    }

    const [connections, assets, pipelines] = await Promise.all([
      listConnections(tenantId, actor.tenantScope).catch(() => []),
      listMetadataAssets(tenantId, actor.tenantScope).catch(() => []),
      listPipelines(tenantId, actor.tenantScope).catch(() => []),
    ]);

    let activePipeline: { id: number; name: string; code: string; status: string; nodeCount: number } | null = null;
    if (pipelineId) {
      const p = await getPipelineById(pipelineId).catch(() => null);
      if (p && canAccessTenant(actor.tenantScope, p.tenantId)) {
        const g = await getPipelineGraph(p.id).catch(() => null);
        activePipeline = {
          id: p.id,
          name: p.name,
          code: p.code,
          status: p.status,
          nodeCount: g?.nodes?.length ?? 0,
        };
      }
    }

    res.json({
      connections: connections.map((c) => ({
        id: c.id,
        tenantId: c.tenantId,
        name: c.name,
        type: c.type,
        role: c.role,
        databaseName: c.databaseName,
        defaultSchema: c.defaultSchema,
        status: c.status,
      })),
      assetsCount: assets.length,
      viewsCount: assets.filter((a) => a.assetType === 'view' || a.assetType === 'materialized_view').length,
      pipelinesCount: pipelines.length,
      componentsCount: COMPONENT_REGISTRY.length,
      activePipeline,
    });
  } catch (err) {
    sendErr(res, 500, err instanceof Error ? err.message : 'Failed to load AI context.');
  }
});

// ---------------- Conversations ----------------

aiRouter.get('/ai/conversations', async (req: AuthRequest, res) => {
  try {
    const actor = await authorizeAi(req, res, 'workspace:read');
    if (!actor) return;
    const tenantId = parseOptionalInt(req.query.tenantId);
    if (tenantId !== undefined && !canAccessTenant(actor.tenantScope, tenantId)) {
      sendErr(res, 403, 'Forbidden: Tenant access denied.');
      return;
    }
    const items = Array.from(conversationsStore.values())
      .filter((c) => c.userId === actor.user.id && (!tenantId || c.tenantKey === getTenantKey(tenantId)))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .map((c) => ({
        id: c.id,
        title: c.title,
        pipelineId: c.pipelineId,
        messageCount: c.messages.length,
        updatedAt: c.updatedAt,
      }));
    res.json({ conversations: items });
  } catch (err) {
    sendErr(res, 500, err instanceof Error ? err.message : 'Failed to list conversations.');
  }
});

aiRouter.get('/ai/conversations/:id', async (req: AuthRequest, res) => {
  try {
    const actor = await authorizeAi(req, res, 'workspace:read');
    if (!actor) return;
    const convo = conversationsStore.get(String(req.params.id));
    if (!convo || convo.userId !== actor.user.id) {
      sendErr(res, 404, 'Conversation not found.');
      return;
    }
    res.json({ conversation: convo });
  } catch (err) {
    sendErr(res, 500, err instanceof Error ? err.message : 'Failed to load conversation.');
  }
});

aiRouter.delete('/ai/conversations/:id', async (req: AuthRequest, res) => {
  try {
    const actor = await authorizeAi(req, res, 'workspace:read');
    if (!actor) return;
    const id = String(req.params.id);
    const convo = conversationsStore.get(id);
    if (!convo || convo.userId !== actor.user.id) {
      sendErr(res, 404, 'Conversation not found.');
      return;
    }
    conversationsStore.delete(id);
    res.json({ deleted: true });
  } catch (err) {
    sendErr(res, 500, err instanceof Error ? err.message : 'Failed to delete conversation.');
  }
});

// ---------------- Deterministic SQL View Reverse Engineering ----------------

const sqlAnalyzeSchema = z.object({
  sql: z.string().min(1, 'SQL definition is required.').max(250_000),
  tenantId: z.number().int().positive().optional(),
  pipelineName: z.string().trim().max(120).optional(),
  overrides: z
    .array(
      z.object({
        rawName: z.string().min(1),
        connectionId: z.number().int().positive(),
        database: z.string().optional(),
        schema: z.string().optional(),
        table: z.string().optional(),
      }),
    )
    .optional(),
  destination: z
    .object({
      connectionId: z.number().int().positive(),
      connectionType: z.string().min(1),
      database: z.string().default(''),
      schema: z.string().optional(),
      table: z.string().min(1),
      writeMode: z.enum(['append', 'replace', 'truncate_reload', 'upsert']).optional(),
      primaryKeyColumn: z.string().optional(),
    })
    .nullable()
    .optional(),
});

aiRouter.post('/ai/sql/analyze', async (req: AuthRequest, res) => {
  try {
    const actor = await authorizeAi(req, res, 'workspace:read');
    if (!actor) return;
    const parsed = sqlAnalyzeSchema.safeParse(req.body);
    if (!parsed.success) {
      sendErr(res, 400, parsed.error.issues[0]?.message ?? 'Invalid SQL analysis payload.');
      return;
    }
    const tenantId = parsed.data.tenantId;
    if (tenantId !== undefined && !canAccessTenant(actor.tenantScope, tenantId)) {
      sendErr(res, 403, 'Forbidden: Tenant access denied.');
      return;
    }

    const [connections, assets] = await Promise.all([
      listConnections(tenantId, actor.tenantScope).catch(() => []),
      listMetadataAssets(tenantId, actor.tenantScope).catch(() => []),
    ]);

    // Filter overrides strictly to authorized connections
    const allowedConnIds = new Set(connections.map((c) => c.id));
    const safeOverrides = (parsed.data.overrides ?? []).filter((o) => allowedConnIds.has(o.connectionId));

    const analysis = analyzeSqlView(parsed.data.sql, {
      connections: connections.map((c) => ({
        id: c.id,
        name: c.name,
        type: c.type,
        role: c.role,
        databaseName: c.databaseName,
        defaultSchema: c.defaultSchema,
        status: c.status,
      })),
      assets: assets.map((a) => ({
        connectionId: a.connectionId,
        databaseName: a.databaseName,
        schemaName: a.schemaName,
        tableName: a.tableName,
        assetType: (a.assetType === 'view' || a.assetType === 'materialized_view' ? a.assetType : 'table') as 'table' | 'view' | 'materialized_view',
        columnsJson: a.columnsJson ?? [],
      })),
      overrides: safeOverrides,
    });

    if (!analysis.ok) {
      sendErr(res, 400, analysis.error ?? 'Failed to parse SQL view.');
      return;
    }

    let safeDest = parsed.data.destination ?? null;
    if (safeDest && !allowedConnIds.has(safeDest.connectionId)) {
      sendErr(res, 403, 'Forbidden: Destination connection is outside your authorized tenant scope.');
      return;
    }

    const generated = buildPipelineFromSqlAnalysis(analysis, {
      pipelineName: parsed.data.pipelineName ?? analysis.viewHeader?.viewName ?? undefined,
      destination: safeDest,
    });

    await writeAuditLog({
      tenantId: tenantId ?? null,
      actorEmail: actor.user.username || actor.user.email,
      action: 'AI_SQL_ANALYZED',
      resourceType: 'sql_view',
      resourceId: analysis.viewHeader?.viewName ?? 'ad_hoc_sql',
      summary: `Reverse-engineered SQL (${analysis.summary.totalSources} sources, ${analysis.summary.joinsCount} joins, ${generated.graph.nodes.length} DAG nodes, status=${analysis.summary.pipelineStatus}).`,
    }).catch(() => undefined);

    res.json({
      analysis,
      generated,
    });
  } catch (err) {
    sendErr(res, 500, err instanceof Error ? err.message : 'SQL analysis failed.');
  }
});

// ---------------- Create Real Meridian Pipeline From AI Preview ----------------

const createAiPipelineSchema = z.object({
  tenantId: z.number().int().positive(),
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().max(500).optional().default('Created via Meridian AI'),
  environment: z.enum(['development', 'staging', 'production']).optional().default('development'),
  graph: z.object({
    nodes: z.array(z.record(z.string(), z.unknown())).min(1),
    edges: z.array(z.record(z.string(), z.unknown())),
    metadata: z.record(z.string(), z.unknown()).optional(),
  }),
  tags: z.array(z.string()).optional(),
});

aiRouter.post('/ai/pipelines/create', async (req: AuthRequest, res) => {
  try {
    const actor = await authorizeAi(req, res, 'pipeline:write');
    if (!actor) return;
    const parsed = createAiPipelineSchema.safeParse(req.body);
    if (!parsed.success) {
      sendErr(res, 400, parsed.error.issues[0]?.message ?? 'Invalid pipeline creation payload.');
      return;
    }
    if (!canAccessTenant(actor.tenantScope, parsed.data.tenantId)) {
      sendErr(res, 403, 'Forbidden: Tenant access denied.');
      return;
    }

    const rawGraph = parsed.data.graph as unknown as PipelineGraphDef;
    const layouted = autoLayoutGraph(rawGraph);
    const validation = validatePipelineGraph(layouted);

    if (validation.issues.some((i) => i.code === 'CYCLE_DETECTED' || i.code === 'UNKNOWN_COMPONENT' || i.code === 'DANGLING_EDGE' || i.code === 'SELF_LOOP')) {
      sendErr(res, 400, `Pipeline DAG validation failed: ${validation.issues.filter((i) => i.severity === 'error').map((i) => i.message).join(' ')}`);
      return;
    }

    // Verify any referenced connectionIds belong to this tenant
    const tenantConns = await listConnections(parsed.data.tenantId, actor.tenantScope);
    const allowedConnIds = new Set(tenantConns.map((c) => c.id));
    const sourceNode = layouted.nodes.find((n) => n.category === 'sources');
    const destNode = layouted.nodes.find((n) => n.category === 'destinations');

    const srcConnId = sourceNode?.config?.connectionId ? Number(sourceNode.config.connectionId) : null;
    const dstConnId = destNode?.config?.connectionId ? Number(destNode.config.connectionId) : null;
    const validSrcConnId = srcConnId && allowedConnIds.has(srcConnId) ? srcConnId : null;
    const validDstConnId = dstConnId && allowedConnIds.has(dstConnId) ? dstConnId : null;

    const codeSlug = parsed.data.name
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 24);
    const code = `AI_${codeSlug || 'PIPE'}_${Date.now().toString(36).toUpperCase().slice(-4)}`;

    const created = await createPipeline(
      {
        tenantId: parsed.data.tenantId,
        code,
        name: parsed.data.name,
        description: parsed.data.description,
        pipelineType: 'transformation',
        environment: parsed.data.environment,
        owner: actor.user.displayName || actor.user.username || 'Meridian AI',
        tags: parsed.data.tags ?? ['meridian-ai'],
        sourceConnectionId: validSrcConnId,
        sourceTable: String(sourceNode?.config?.table ?? ''),
        destinationConnectionId: validDstConnId,
        destinationTable: String(destNode?.config?.table ?? destNode?.config?.outputDirectory ?? ''),
        extractionStrategy: 'full',
        watermarkColumn: null,
        primaryKeyColumn: null,
        loadStrategy: 'replace',
        batchSize: 50000,
        parallelism: 2,
        scheduleCron: null,
      },
      actor.user.username || actor.user.email,
    );

    const savedGraph = await savePipelineGraph({
      pipelineId: created.id,
      nodes: layouted.nodes,
      edges: layouted.edges,
      actorEmail: actor.user.username || actor.user.email,
    });

    await writeAuditLog({
      tenantId: created.tenantId,
      actorEmail: actor.user.username || actor.user.email,
      action: 'AI_PIPELINE_CREATED',
      resourceType: 'pipeline',
      resourceId: created.code,
      summary: `Created draft pipeline "${created.name}" via Meridian AI (${layouted.nodes.length} nodes, ${layouted.edges.length} edges). Not auto-executed.`,
    });

    res.status(201).json({
      pipeline: created,
      graph: savedGraph?.graph ?? null,
      validation,
    });
  } catch (err) {
    sendErr(res, 500, err instanceof Error ? err.message : 'Failed to create pipeline.');
  }
});

// ---------------- Conversational Pipeline Modification (Apply / Revert) ----------------

const applyDiffSchema = z.object({
  graph: z.object({
    nodes: z.array(z.record(z.string(), z.unknown())).min(1),
    edges: z.array(z.record(z.string(), z.unknown())),
  }),
  summary: z.string().max(240).optional(),
});

aiRouter.post('/ai/pipelines/:id/apply-diff', async (req: AuthRequest, res) => {
  try {
    const actor = await authorizeAi(req, res, 'pipeline:write');
    if (!actor) return;
    const pipelineId = parseOptionalInt(req.params.id);
    if (!pipelineId) {
      sendErr(res, 400, 'Invalid pipeline ID.');
      return;
    }
    const pipe = await getPipelineById(pipelineId);
    if (!pipe) {
      sendErr(res, 404, 'Pipeline not found.');
      return;
    }
    if (!canAccessTenant(actor.tenantScope, pipe.tenantId)) {
      sendErr(res, 403, 'Forbidden: Tenant access denied.');
      return;
    }
    const parsed = applyDiffSchema.safeParse(req.body);
    if (!parsed.success) {
      sendErr(res, 400, parsed.error.issues[0]?.message ?? 'Invalid graph update payload.');
      return;
    }

    const previous = await getPipelineGraph(pipelineId);
    const nextGraph = autoLayoutGraph({
      nodes: parsed.data.graph.nodes as unknown as PipelineNodeDef[],
      edges: parsed.data.graph.edges as unknown as PipelineEdgeDef[],
    });
    const validation = validatePipelineGraph(nextGraph);
    if (validation.issues.some((i) => i.code === 'CYCLE_DETECTED' || i.code === 'UNKNOWN_COMPONENT' || i.code === 'DANGLING_EDGE')) {
      sendErr(res, 400, 'Refusing to apply invalid graph update: structural errors detected.');
      return;
    }

    const saved = await savePipelineGraph({
      pipelineId,
      nodes: nextGraph.nodes,
      edges: nextGraph.edges,
      actorEmail: actor.user.username || actor.user.email,
    });

    await writeAuditLog({
      tenantId: pipe.tenantId,
      actorEmail: actor.user.username || actor.user.email,
      action: 'AI_PIPELINE_MODIFIED',
      resourceType: 'pipeline',
      resourceId: pipe.code,
      summary: parsed.data.summary || `Updated pipeline graph via Meridian AI (${nextGraph.nodes.length} nodes).`,
    });

    res.json({
      saved,
      previousGraph: previous ? { nodes: previous.nodes, edges: previous.edges, versionNumber: previous.versionNumber } : null,
      validation,
    });
  } catch (err) {
    sendErr(res, 500, err instanceof Error ? err.message : 'Failed to apply pipeline modification.');
  }
});

// ---------------- Stored Procedure Dynamic Parameter Planner ----------------

const spPlanSchema = z.object({
  connectionId: z.number().int().positive(),
  database: z.string().min(1),
  schema: z.string().default('dbo'),
  procedureName: z.string().min(1),
  parameters: z.array(
    z.object({
      name: z.string().min(1),
      dataType: z.string().min(1),
      direction: z.enum(['IN', 'OUT', 'INOUT']).optional(),
      nullable: z.boolean().optional(),
      hasDefault: z.boolean().optional(),
      valueMode: z.enum(['constant', 'dynamic', 'variable']).optional(),
      constantValue: z.union([z.string(), z.number(), z.boolean(), z.null()]).optional(),
      upstreamColumn: z.string().optional(),
      aggregateFn: z.enum(['MAX', 'MIN', 'COUNT', 'SUM']).optional(),
      variableName: z.string().optional(),
    }),
  ),
  upstreamSourceNode: z
    .object({
      connectionId: z.number().int().positive(),
      database: z.string().min(1),
      schema: z.string().default('dbo'),
      table: z.string().min(1),
    })
    .optional(),
});

aiRouter.post('/ai/stored-procedure/plan', async (req: AuthRequest, res) => {
  try {
    const actor = await authorizeAi(req, res, 'workspace:read');
    if (!actor) return;
    const parsed = spPlanSchema.safeParse(req.body);
    if (!parsed.success) {
      sendErr(res, 400, parsed.error.issues[0]?.message ?? 'Invalid stored procedure plan payload.');
      return;
    }
    const conn = await getConnectionById(parsed.data.connectionId);
    if (!conn || !canAccessTenant(actor.tenantScope, conn.tenantId)) {
      sendErr(res, 404, 'Authorized connection not found.');
      return;
    }
    const plan = buildStoredProcedureDynamicPlan({
      ...parsed.data,
      connectionType: conn.type,
    });
    res.json(plan);
  } catch (err) {
    sendErr(res, 500, err instanceof Error ? err.message : 'Failed to build stored procedure plan.');
  }
});

// ---------------- Conversational Meridian AI Orchestrator ----------------

const chatSchema = z.object({
  conversationId: z.string().optional(),
  message: z.string().trim().min(1).max(20_000),
  mode: z
    .enum([
      'auto',
      'create_pipeline',
      'optimize_pipeline',
      'troubleshoot',
      'explain_transform',
      'monitor_infra',
      'generate_sql',
      'modify_pipeline',
      'search_tags',
    ])
    .optional()
    .default('auto'),
  tenantId: z.number().int().positive().optional(),
  pipelineId: z.number().int().positive().optional(),
  locale: z.enum(['en', 'fa']).optional().default('en'),
});

aiRouter.post('/ai/chat', async (req: AuthRequest, res) => {
  try {
    const actor = await authorizeAi(req, res, 'workspace:read');
    if (!actor) return;
    const parsed = chatSchema.safeParse(req.body);
    if (!parsed.success) {
      sendErr(res, 400, parsed.error.issues[0]?.message ?? 'Invalid chat payload.');
      return;
    }
    const { message, mode, tenantId, pipelineId, locale } = parsed.data;
    if (tenantId !== undefined && !canAccessTenant(actor.tenantScope, tenantId)) {
      sendErr(res, 403, 'Forbidden: Tenant access denied.');
      return;
    }

    // Retrieve or initialize user-scoped conversation
    let convo = parsed.data.conversationId ? conversationsStore.get(parsed.data.conversationId) : undefined;
    if (convo && convo.userId !== actor.user.id) {
      sendErr(res, 403, 'Forbidden: Conversation belongs to another user.');
      return;
    }
    if (!convo) {
      const id = `conv_${crypto.randomBytes(6).toString('hex')}`;
      convo = {
        id,
        userId: actor.user.id,
        tenantKey: getTenantKey(tenantId),
        title: message.slice(0, 56),
        pipelineId: pipelineId ?? null,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        messages: [],
      };
      conversationsStore.set(id, convo);
    }

    convo.messages.push({
      id: `msg_${Date.now()}_u`,
      role: 'user',
      content: message,
      createdAt: new Date().toISOString(),
    });
    convo.updatedAt = new Date().toISOString();

    // Gather sanitized real platform context (ZERO secrets, passwords, or tokens!)
    const [connections, assets, pipelines, executions, logs, workers, tags] = await Promise.all([
      listConnections(tenantId, actor.tenantScope).catch(() => []),
      listMetadataAssets(tenantId, actor.tenantScope).catch(() => []),
      listPipelines(tenantId, actor.tenantScope).catch(() => []),
      listExecutions(tenantId, actor.tenantScope).catch(() => []),
      listLogs('execution', tenantId, actor.tenantScope).catch(() => []),
      listWorkers().catch(() => []),
      listTags({ tenantId: tenantId ?? null }).catch(() => []),
    ]);

    const pipeTagMap = await getEntityTagsMap('pipeline', pipelines.map((p) => p.id)).catch(() => ({} as Record<string, Array<{ name: string }>>));

    let activePipelineContext: {
      id: number;
      name: string;
      code: string;
      status: string;
      graph: PipelineGraphDef | null;
    } | null = null;
    if (pipelineId) {
      const pipe = await getPipelineById(pipelineId).catch(() => null);
      if (pipe && canAccessTenant(actor.tenantScope, pipe.tenantId)) {
        const g = await getPipelineGraph(pipe.id).catch(() => null);
        activePipelineContext = {
          id: pipe.id,
          name: pipe.name,
          code: pipe.code,
          status: pipe.status,
          graph: g
            ? {
                nodes: g.nodes as unknown as PipelineNodeDef[],
                edges: g.edges as unknown as PipelineEdgeDef[],
              }
            : null,
        };
      }
    }

    const sanitizedContext = sanitizeForAiPrompt({
      connections: connections.map((c) => ({
        id: c.id,
        name: c.name,
        type: c.type,
        role: c.role,
        databaseName: c.databaseName,
        defaultSchema: c.defaultSchema,
        status: c.status,
        latencyMs: c.latencyMs,
      })),
      catalogAssets: assets.slice(0, 60).map((a) => ({
        connectionId: a.connectionId,
        database: a.databaseName,
        schema: a.schemaName,
        name: a.tableName,
        type: a.assetType,
        columns: (a.columnsJson ?? []).slice(0, 30).map((col) => `${col.name}:${col.dataType}${col.primaryKey ? '(PK)' : ''}`),
      })),
      pipelines: pipelines.slice(0, 40).map((p) => ({
        id: p.id,
        code: p.code,
        name: p.name,
        status: p.status,
        environment: p.environment,
        extractionStrategy: p.extractionStrategy,
        loadStrategy: p.loadStrategy,
        lastExecutionStatus: p.lastExecutionStatus,
        scheduleCron: p.scheduleCron,
        tags: [...(p.tags ?? []), ...((pipeTagMap[String(p.id)] ?? []).map((t) => t.name))],
      })),
      recentExecutions: executions.slice(0, 25).map((e) => ({
        id: e.id,
        code: e.executionCode,
        pipelineName: e.pipelineName,
        status: e.status,
        stage: e.currentStage,
        durationMs: e.durationMs,
        rowsExtracted: e.rowsExtracted,
        rowsLoaded: e.rowsLoaded,
        rowsRejected: e.rowsRejected,
        errorMessage: e.errorMessage,
        startedAt: e.startedAt,
      })),
      recentLogs: logs.slice(0, 25).map((l) => ({
        level: l.logLevel,
        event: l.eventCode,
        message: l.message,
        timestamp: l.timestamp,
      })),
      workers: workers.map((w) => ({
        workerId: w.workerId,
        health: w.health,
        cpuPct: w.cpuPercent,
        memoryMb: w.memoryMb,
      })),
      tags: tags.map((t) => t.name),
      activePipeline: activePipelineContext,
    });

    const languageDirective =
      locale === 'fa'
        ? 'Respond in clear, professional Persian (Farsi) suitable for data engineers, keeping SQL keywords, component IDs, and column names in English.'
        : 'Respond in clear, concise, professional English.';

    const baseSystem = `You are Meridian AI, the intelligent data engineering copilot built into the Meridian ETL Platform.
${languageDirective}
Rules:
1. NEVER invent connections, tables, columns, execution metrics, error logs, or credentials that are not in the provided platform context.
2. NEVER ask for or reveal passwords, API keys, or secrets.
3. Only reference actual Meridian component IDs from the provided registry catalog.
4. Clearly distinguish what is verified in platform metadata versus what requires user confirmation.
5. Never claim a pipeline will auto-execute — users must explicitly confirm execution.

Authorized Meridian Component Catalog:
${buildComponentCatalogPromptText()}

Sanitized Platform Context (tenant-scoped):
${JSON.stringify(sanitizedContext)}`;

    const authorizedConnIds = new Set(connections.map((c) => c.id));
    let assistantMsg: ConversationMessageRecord;

    if (mode === 'create_pipeline') {
      const result = await generateAiJson<{
        explanation: string;
        pipelineName: string;
        description: string;
        nodes: ProposedAiNode[];
        edges: ProposedAiEdge[];
        warnings: string[];
      }>({
        systemInstruction: `${baseSystem}\nDesign a valid Meridian ETL pipeline DAG using ONLY componentIds from the catalog above. For sources, pick real connectionId values from platform context only if a match exists; otherwise leave connectionId empty string "". Never collapse multiple operations into one SQL node when native components exist (tr_join, tr_filter_rows, tr_calc_column, tr_aggregate, tr_group_by, tr_cast_types, tr_drop_duplicates, tr_sort, etc.).`,
        prompt: message,
        schema: {
          type: 'object',
          properties: {
            explanation: { type: 'string' },
            pipelineName: { type: 'string' },
            description: { type: 'string' },
            nodes: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  id: { type: 'string' },
                  componentId: { type: 'string' },
                  label: { type: 'string' },
                  description: { type: 'string' },
                  config: { type: 'object', properties: { connectionId: { type: 'string' }, database: { type: 'string' }, schema: { type: 'string' }, table: { type: 'string' }, columns: { type: 'string' }, condition: { type: 'string' }, joinType: { type: 'string' }, joinKeys: { type: 'string' }, expression: { type: 'string' }, groupKeys: { type: 'string' }, aggregations: { type: 'string' }, outputDirectory: { type: 'string' }, writeMode: { type: 'string' } } },
                },
                required: ['id', 'componentId', 'label', 'config'],
              },
            },
            edges: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  source: { type: 'string' },
                  target: { type: 'string' },
                  label: { type: 'string' },
                },
                required: ['source', 'target'],
              },
            },
            warnings: { type: 'array', items: { type: 'string' } },
          },
          required: ['explanation', 'pipelineName', 'nodes', 'edges'],
        },
        thinkingLevel: 'medium',
      });

      const verified = buildVerifiedGraphFromProposal(result.data, authorizedConnIds);
      const extraWarnings = [
        ...(result.data.warnings ?? []),
        ...verified.rejectedComponents.map((id) => `Ignored unknown component "${id}" proposed by model.`),
        ...verified.sanitizedConnections.map((c) => `Cleared unverified connection reference on ${c}. Select an authorized connection.`),
      ];

      assistantMsg = {
        id: `msg_${Date.now()}_a`,
        role: 'assistant',
        content: result.data.explanation,
        createdAt: new Date().toISOString(),
        kind: 'pipeline_preview',
        payload: {
          pipelineName: result.data.pipelineName,
          description: result.data.description,
          graph: verified.graph,
          validation: verified.validation,
          warnings: extraWarnings,
          model: result.model,
        },
      };
    } else if (mode === 'modify_pipeline' && activePipelineContext?.graph) {
      const result = await generateAiJson<{
        explanation: string;
        nodes: ProposedAiNode[];
        edges: ProposedAiEdge[];
      }>({
        systemInstruction: `${baseSystem}\nModify the active pipeline graph ("${activePipelineContext.name}") to fulfill the user's request while preserving existing node IDs and configurations wherever possible. Only use valid componentIds from the catalog.`,
        prompt: `Current graph:\n${JSON.stringify(activePipelineContext.graph)}\n\nRequested change:\n${message}`,
        schema: {
          type: 'object',
          properties: {
            explanation: { type: 'string' },
            nodes: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  id: { type: 'string' },
                  componentId: { type: 'string' },
                  label: { type: 'string' },
                  description: { type: 'string' },
                  config: { type: 'object', properties: { connectionId: { type: 'string' }, database: { type: 'string' }, schema: { type: 'string' }, table: { type: 'string' }, columns: { type: 'string' }, condition: { type: 'string' }, joinType: { type: 'string' }, joinKeys: { type: 'string' }, expression: { type: 'string' }, groupKeys: { type: 'string' }, aggregations: { type: 'string' }, subset: { type: 'string' }, orderBy: { type: 'string' }, whenClause: { type: 'string' }, castMap: { type: 'string' } } },
                },
                required: ['id', 'componentId', 'label', 'config'],
              },
            },
            edges: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  source: { type: 'string' },
                  target: { type: 'string' },
                  label: { type: 'string' },
                },
                required: ['source', 'target'],
              },
            },
          },
          required: ['explanation', 'nodes', 'edges'],
        },
        thinkingLevel: 'medium',
      });

      const verified = buildVerifiedGraphFromProposal(result.data, authorizedConnIds);
      const diff = computeGraphDiff(activePipelineContext.graph, verified.graph);

      assistantMsg = {
        id: `msg_${Date.now()}_a`,
        role: 'assistant',
        content: result.data.explanation,
        createdAt: new Date().toISOString(),
        kind: 'pipeline_diff',
        payload: {
          pipelineId: activePipelineContext.id,
          pipelineName: activePipelineContext.name,
          proposedGraph: verified.graph,
          diff,
          validation: verified.validation,
          model: result.model,
        },
      };
    } else if (mode === 'generate_sql') {
      const result = await generateAiJson<{
        explanation: string;
        sql: string;
        assumptions: string[];
      }>({
        systemInstruction: `${baseSystem}\nGenerate a clean, read-only SQL Server (T-SQL) SELECT query using the real catalog metadata where available. Explain joins and transformations clearly. Never invent destructive SQL.`,
        prompt: message,
        schema: {
          type: 'object',
          properties: {
            explanation: { type: 'string' },
            sql: { type: 'string' },
            assumptions: { type: 'array', items: { type: 'string' } },
          },
          required: ['explanation', 'sql'],
        },
        thinkingLevel: 'low',
      });

      assistantMsg = {
        id: `msg_${Date.now()}_a`,
        role: 'assistant',
        content: result.data.explanation,
        createdAt: new Date().toISOString(),
        kind: 'generated_sql',
        payload: {
          sql: result.data.sql,
          assumptions: result.data.assumptions ?? [],
          model: result.model,
        },
      };
    } else {
      const modeHint: Record<string, string> = {
        optimize_pipeline: 'Focus on bottleneck identification, Polars/DuckDB pushdown, batch sizes, parallelism, and incremental watermarking.',
        troubleshoot: 'Analyze only the actual execution logs, statuses, row counts, and error messages in platform context. State clearly if no failing logs exist yet.',
        explain_transform: 'Explain the exact Meridian components required, input/output contracts, and expected schema.',
        monitor_infra: 'Summarize real connection health, pipeline failures, worker heartbeats, and schedule status strictly from platform context.',
        search_tags: 'Filter and list matching pipelines, connections, and executions by tags and statuses strictly from platform context.',
        auto: 'Answer helpfully using the sanitized platform context and actual Meridian component catalog.',
      };
      const result = await generateAiText({
        systemInstruction: `${baseSystem}\n${modeHint[mode] ?? modeHint.auto}`,
        prompt: message,
        thinkingLevel: 'low',
      });

      assistantMsg = {
        id: `msg_${Date.now()}_a`,
        role: 'assistant',
        content: result.text,
        createdAt: new Date().toISOString(),
        kind: 'text',
        payload: { model: result.model },
      };
    }

    convo.messages.push(assistantMsg);
    convo.updatedAt = new Date().toISOString();

    res.json({
      conversationId: convo.id,
      message: assistantMsg,
    });
  } catch (err) {
    if (err instanceof AiProviderError) {
      sendErr(res, err.status, err.message, err.code);
      return;
    }
    sendErr(res, 500, err instanceof Error ? err.message : 'Meridian AI request failed.');
  }
});
