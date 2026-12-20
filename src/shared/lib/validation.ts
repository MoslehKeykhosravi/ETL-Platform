import { z } from 'zod';

const BLOCKED_METADATA_HOSTS = new Set([
  '169.254.169.254',
  'metadata.google.internal',
  'metadata.goog',
]);

export function isAllowedConnectionHost(host: string): { valid: boolean; reason?: string } {
  const trimmed = host.trim().toLowerCase();
  if (!trimmed) {
    return { valid: false, reason: 'Host is required.' };
  }
  if (trimmed.includes('://') || trimmed.includes('/') || /\s/.test(trimmed)) {
    return { valid: false, reason: 'Enter a hostname or IP address without protocol or path.' };
  }
  if (BLOCKED_METADATA_HOSTS.has(trimmed)) {
    return { valid: false, reason: 'Cloud metadata addresses are blocked for security.' };
  }
  if (trimmed.startsWith('169.254.')) {
    return { valid: false, reason: 'Link-local addresses (169.254.0.0/16) are blocked.' };
  }
  return { valid: true };
}

export function isValidCronExpression(expr: string): boolean {
  const trimmed = expr.trim();
  if (!trimmed) return true;
  const parts = trimmed.split(/\s+/);
  if (parts.length !== 5) return false;
  const cronPartRegex = /^(\*|\d+|\d+-\d+|\*\/\d+|\d+\/\d+|(\d+,)+\d+)$/;
  return parts.every((part) => cronPartRegex.test(part));
}

export const createTenantSchema = z.object({
  code: z
    .string()
    .trim()
    .min(2)
    .max(32)
    .regex(/^[A-Z0-9_-]+$/i, 'Use letters, numbers, hyphens, or underscores.'),
  name: z.string().trim().min(2).max(120),
  industry: z.string().trim().min(2).max(80).default('Pharmaceutical'),
  timezone: z.string().trim().min(2).max(60).default('UTC'),
  language: z.enum(['en', 'fa']).default('en'),
  storageQuotaGb: z.number().int().min(10).max(100000).default(500),
  maxConcurrentPipelines: z.number().int().min(1).max(200).default(10),
  retentionDays: z.number().int().min(7).max(3650).default(90),
  environment: z.enum(['development', 'test', 'staging', 'production']).default('production'),
});

export const createConnectionSchema = z.object({
  tenantId: z.number().int().positive(),
  code: z
    .string()
    .trim()
    .min(2)
    .max(40)
    .regex(/^[A-Z0-9_-]+$/i, 'Use letters, numbers, hyphens, or underscores.'),
  name: z.string().trim().min(2).max(120),
  type: z.enum([
    'sqlserver',
    'postgresql',
    'mysql',
    'oracle',
    'mariadb',
    'clickhouse',
    'rest_api',
    's3',
    'parquet',
    'csv',
    'json',
    'excel',
  ]),
  role: z.enum(['source', 'destination', 'both']).default('source'),
  host: z
    .string()
    .trim()
    .min(1)
    .max(255)
    .superRefine((val, ctx) => {
      const check = isAllowedConnectionHost(val);
      if (!check.valid) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: check.reason ?? 'Invalid host' });
      }
    }),
  port: z.number().int().min(1).max(65535),
  databaseName: z.string().trim().min(1).max(128),
  defaultSchema: z.string().trim().max(128).default('dbo'),
  authType: z.enum(['sql_auth', 'read_only', 'oauth2', 'api_key', 'iam']).default('read_only'),
  username: z.string().trim().max(128).default(''),
  password: z.string().max(512).optional(),
  sslEnabled: z.boolean().default(true),
  timeoutSeconds: z.number().int().min(5).max(300).default(30),
  poolSize: z.number().int().min(1).max(100).default(5),
  environment: z.enum(['development', 'test', 'staging', 'production']).default('production'),
  owner: z.string().trim().max(100).default('Data Engineering'),
});

export const createPipelineSchema = z.object({
  tenantId: z.number().int().positive(),
  code: z
    .string()
    .trim()
    .min(2)
    .max(60)
    .regex(/^[A-Z0-9_-]+$/i, 'Use letters, numbers, hyphens, or underscores.'),
  name: z.string().trim().min(2).max(140),
  description: z.string().trim().max(500).default(''),
  pipelineType: z
    .enum(['full', 'incremental', 'cdc', 'snapshot', 'file', 'api', 'transformation', 'validation', 'replication'])
    .default('incremental'),
  environment: z.enum(['development', 'test', 'staging', 'production']).default('production'),
  owner: z.string().trim().max(100).default('Data Engineering'),
  tags: z.array(z.string().trim().max(32)).max(12).default([]),
  sourceConnectionId: z.number().int().positive().nullable().optional(),
  sourceTable: z.string().trim().min(1).max(200),
  destinationConnectionId: z.number().int().positive().nullable().optional(),
  destinationTable: z.string().trim().min(1).max(200),
  extractionStrategy: z
    .enum(['full', 'watermark', 'composite_watermark', 'key_range', 'time_window', 'cdc', 'snapshot'])
    .default('watermark'),
  watermarkColumn: z.string().trim().max(120).nullable().optional(),
  primaryKeyColumn: z.string().trim().max(120).nullable().optional(),
  loadStrategy: z
    .enum([
      'append',
      'truncate_reload',
      'replace',
      'upsert',
      'merge',
      'partition_replace',
      'time_window_replace',
      'scd1',
      'scd2',
    ])
    .default('upsert'),
  batchSize: z.number().int().min(1000).max(1000000).default(50000),
  parallelism: z.number().int().min(1).max(32).default(2),
  scheduleCron: z
    .string()
    .trim()
    .max(64)
    .nullable()
    .optional()
    .refine((val) => !val || isValidCronExpression(val), {
      message: 'Cron expression must have 5 space-separated fields (e.g. 0 * * * *).',
    }),
});

export const createQualityRuleSchema = z.object({
  tenantId: z.number().int().positive(),
  pipelineId: z.number().int().positive().nullable().optional(),
  name: z.string().trim().min(2).max(140),
  dimension: z.enum([
    'completeness',
    'uniqueness',
    'validity',
    'accuracy',
    'consistency',
    'referential_integrity',
    'timeliness',
    'freshness',
  ]),
  ruleType: z.enum(['not_null', 'unique', 'range', 'regex', 'row_count', 'custom_sql', 'freshness']),
  targetTable: z.string().trim().min(1).max(200),
  targetColumn: z.string().trim().max(120).nullable().optional(),
  expression: z.string().trim().min(1).max(1000),
  failureAction: z.enum(['log', 'warn', 'fail_pipeline', 'quarantine', 'notify']).default('warn'),
});

export const backfillPipelineSchema = z.object({
  windowStart: z.string().trim().min(10, 'Start date is required.'),
  windowEnd: z.string().trim().min(10, 'End date is required.'),
  granularity: z.enum(['single', 'daily', 'weekly', 'monthly']).default('daily'),
  partitionColumn: z.string().trim().max(120).optional(),
  replaceExistingWindow: z.boolean().default(true),
});

export const rollbackPipelineVersionSchema = z.object({
  sourceVersionNumber: z.number().int().positive(),
  changeSummary: z.string().trim().min(2).max(240).optional(),
});

export const workerHeartbeatSchema = z.object({
  workerId: z
    .string()
    .trim()
    .min(2)
    .max(64)
    .regex(/^[A-Za-z0-9_.-]+$/),
  hostname: z.string().trim().max(120).default('unknown'),
  version: z.string().trim().max(32).default('0.2.0'),
  queue: z.string().trim().max(64).default('default'),
  activeJobs: z.number().int().min(0).max(1000).default(0),
  cpuPercent: z.number().min(0).max(100).default(0),
  memoryMb: z.number().min(0).max(1048576).default(0),
  capabilities: z.array(z.string().trim().max(40)).max(20).default(['adbc', 'polars', 'parquet', 'clickhouse']),
});

export const createAlertChannelSchema = z.object({
  name: z.string().trim().min(2).max(80),
  channelType: z.enum(['slack', 'teams', 'email', 'webhook']),
  target: z.string().trim().min(4).max(512),
  enabled: z.boolean().default(true),
  events: z
    .array(
      z.enum([
        'execution_failed',
        'schema_drift_breaking',
        'sla_breach',
        'worker_offline',
        'quality_rule_failed',
      ]),
    )
    .min(1, 'Select at least one alert event.'),
});

export const parseLineageSchema = z.object({
  sql: z.string().trim().min(10, 'Enter a valid SELECT query.').max(8000),
  targetTable: z.string().trim().min(1).max(200).default('analytics_dw.target_table'),
  fallbackSourceTable: z.string().trim().max(200).optional(),
});

export const updateDriftResolutionSchema = z.object({
  resolutionStatus: z.enum(['open', 'approved', 'blocked']),
});

export const runSchemaDriftPollSchema = z.object({
  connectionId: z.number().int().positive().optional(),
  observedTable: z
    .object({
      databaseName: z.string().trim().min(1).max(128),
      schemaName: z.string().trim().min(1).max(128),
      tableName: z.string().trim().min(1).max(128),
      columns: z
        .array(
          z.object({
            name: z.string().trim().min(1).max(128),
            dataType: z.string().trim().min(1).max(80),
            nullable: z.boolean().default(true),
            primaryKey: z.boolean().default(false),
          }),
        )
        .min(1),
    })
    .optional(),
});

export const createDataContractSchema = z.object({
  name: z.string().trim().min(2).max(120),
  owner: z.string().trim().min(2).max(100).default('Data Governance'),
  producerTeam: z.string().trim().min(2).max(100),
  consumerTeam: z.string().trim().min(2).max(100),
  targetTable: z.string().trim().min(2).max(200),
  enforcementMode: z.enum(['block_pipeline', 'quarantine', 'warn_only']).default('block_pipeline'),
  maxFreshnessMinutes: z.number().int().min(1).max(43200).default(60),
  minRowCount: z.number().int().min(0).max(1000000000).default(0),
  blockOnBreakingDrift: z.boolean().default(true),
  requiredColumns: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(128),
        dataType: z.string().trim().max(80).optional(),
        nullable: z.boolean().optional(),
        primaryKey: z.boolean().optional(),
      }),
    )
    .max(100)
    .default([]),
});

// --- Phase 6: CDC Log Readers, Git Integration & Environment Promotion Approvals ---

export const createCdcStreamSchema = z.object({
  name: z.string().trim().min(2).max(120),
  pipelineId: z.string().trim().min(1).max(64),
  pipelineName: z.string().trim().min(1).max(140),
  connectionId: z.string().trim().min(1).max(64),
  sourceEngine: z.enum(['postgresql_logical', 'sql_server_cdc', 'mysql_binlog']),
  sourceTable: z.string().trim().min(2).max(200),
  slotOrInstance: z
    .string()
    .trim()
    .min(2)
    .max(120)
    .regex(/^[A-Za-z_][A-Za-z0-9_]*$/, 'Use letters, numbers, and underscores only.'),
  primaryKeyColumn: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .regex(/^[A-Za-z_][A-Za-z0-9_]*$/, 'Use letters, numbers, and underscores only.'),
  initialLsn: z.string().trim().max(64).optional(),
});

export const saveGitConfigSchema = z.object({
  provider: z.enum(['github', 'gitlab', 'azure_devops', 'generic']).default('github'),
  repoUrl: z.string().trim().min(10).max(500),
  branch: z.string().trim().min(1).max(120).default('main'),
  rootPath: z.string().trim().max(200).default('pipelines'),
  token: z.string().trim().max(512).optional(),
  clearToken: z.boolean().optional(),
  autoSyncOnPublish: z.boolean().default(false),
});

export const createPromotionRequestSchema = z.object({
  pipelineId: z.number().int().positive(),
  toEnvironment: z.enum(['development', 'test', 'staging', 'production']),
  versionNumber: z.number().int().positive().optional(),
  summary: z.string().trim().min(4).max(320),
});

export const reviewPromotionSchema = z.object({
  decision: z.enum(['approve', 'reject']).default('approve'),
  note: z.string().trim().max(320).optional(),
});
