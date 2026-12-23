import { z } from 'zod';
import { PLATFORM_TENANT_DEFAULTS, PLATFORM_TIMEZONE } from '../config/platform-defaults';

const BLOCKED_METADATA_HOSTS = new Set([
  '169.254.169.254',
  'metadata.google.internal',
  'metadata.goog',
  'metadata',
]);

export function isAllowedConnectionHost(host: string): { valid: boolean; reason?: string } {
  const trimmed = host.trim().toLowerCase();
  if (!trimmed) {
    return { valid: false, reason: 'Host is required.' };
  }
  if (trimmed.includes('://') || trimmed.includes('/') || /\s/.test(trimmed)) {
    return { valid: false, reason: 'Enter a hostname or IP address without protocol or path.' };
  }
  const normalized = trimmed.startsWith('[') && trimmed.endsWith(']')
    ? trimmed.slice(1, -1)
    : trimmed;
  if (BLOCKED_METADATA_HOSTS.has(normalized)) {
    return { valid: false, reason: 'Cloud metadata addresses are blocked for security.' };
  }
  if (normalized.startsWith('169.254.') || normalized.startsWith('::ffff:169.254.')) {
    return { valid: false, reason: 'Link-local addresses (169.254.0.0/16) are blocked.' };
  }
  if (normalized.startsWith('fe80:')) {
    return { valid: false, reason: 'IPv6 link-local addresses (fe80::/10) are blocked.' };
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
  name: z.string().trim().min(2, 'Tenant name must be at least 2 characters.').max(120),
  description: z.string().trim().max(500).optional().default(''),
  status: z.enum(['active', 'inactive', 'suspended']).optional().default('active'),
  // Optional legacy fields retained strictly for backward compatibility with older API clients;
  // timezone, language, storage, concurrency, and retention are always assigned centrally by the backend.
  code: z
    .string()
    .trim()
    .min(2)
    .max(32)
    .regex(/^[A-Z0-9_-]+$/i, 'Use letters, numbers, hyphens, or underscores.')
    .optional(),
  industry: z.string().trim().min(2).max(80).optional(),
  environment: z.enum(['development', 'test', 'staging', 'production']).optional(),
});

const connectionTypeEnum = z.enum([
  'sqlserver',
  'postgresql',
  'mysql',
  'oracle',
  'mariadb',
  'clickhouse',
  'duckdb',
  'rest_api',
  's3',
  'parquet',
  'csv',
  'json',
  'excel',
]);

const connectionHostSchema = z
  .string()
  .trim()
  .max(255)
  .superRefine((val, ctx) => {
    if (!val) return;
    const check = isAllowedConnectionHost(val);
    if (!check.valid) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: check.reason ?? 'Invalid host' });
    }
  });

export const createConnectionSchema = z
  .object({
    tenantId: z.number().int().positive(),
    code: z
      .string()
      .trim()
      .min(2)
      .max(40)
      .regex(/^[A-Z0-9_-]+$/i, 'Use letters, numbers, hyphens, or underscores.')
      .optional(),
    name: z.string().trim().min(2).max(120),
    type: connectionTypeEnum,
    role: z.enum(['source', 'destination', 'both']).default('source'),
    host: connectionHostSchema.default(''),
    port: z.number().int().min(0).max(65535).default(0),
    databaseName: z.string().trim().max(128).optional().default(''),
    defaultSchema: z.string().trim().max(128).optional().default(''),
    description: z.string().trim().max(500).optional().default(''),
    extraParams: z.record(z.string().max(120), z.string().max(512)).optional().default({}),
    authType: z.enum(['sql_auth', 'read_only', 'oauth2', 'api_key', 'iam', 'none']).default('read_only'),
    username: z.string().trim().max(128).default(''),
    password: z.string().max(512).optional(),
    sslEnabled: z.boolean().default(true),
    timeoutSeconds: z.number().int().min(5).max(300).default(30),
    poolSize: z.number().int().min(1).max(100).default(5),
    environment: z.enum(['development', 'test', 'staging', 'production']).default('production'),
    owner: z.string().trim().max(100).default('Data Engineering'),
  })
  .superRefine((val, ctx) => {
    const fileTypes = new Set(['duckdb', 'parquet', 'csv', 'json', 'excel']);
    if (!fileTypes.has(val.type)) {
      if (!val.host.trim()) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['host'],
          message: 'Host or endpoint is required for this connection type.',
        });
      }
      if (!val.port || val.port < 1) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['port'],
          message: 'Port must be between 1 and 65535.',
        });
      }
    }
  });

export const updateConnectionSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  type: connectionTypeEnum.optional(),
  role: z.enum(['source', 'destination', 'both']).optional(),
  host: connectionHostSchema.optional(),
  port: z.number().int().min(0).max(65535).optional(),
  databaseName: z.string().trim().max(128).optional(),
  defaultSchema: z.string().trim().max(128).optional(),
  description: z.string().trim().max(500).optional(),
  extraParams: z.record(z.string().max(120), z.string().max(512)).optional(),
  authType: z.enum(['sql_auth', 'read_only', 'oauth2', 'api_key', 'iam', 'none']).optional(),
  username: z.string().trim().max(128).optional(),
  password: z.string().max(512).optional(),
  clearPassword: z.boolean().optional(),
  sslEnabled: z.boolean().optional(),
  timeoutSeconds: z.number().int().min(5).max(300).optional(),
  poolSize: z.number().int().min(1).max(100).optional(),
  environment: z.enum(['development', 'test', 'staging', 'production']).optional(),
  owner: z.string().trim().max(100).optional(),
  status: z.enum(['healthy', 'warning', 'error', 'untested', 'disabled']).optional(),
  saveAnyway: z.boolean().optional(),
});

export const createPipelineSchema = z.object({
  tenantId: z.number().int().positive(),
  // Optional for backward compatibility with older API clients; generated automatically when omitted.
  code: z
    .string()
    .trim()
    .min(2)
    .max(60)
    .regex(/^[A-Z0-9_-]+$/i, 'Use letters, numbers, hyphens, or underscores.')
    .optional(),
  name: z.string().trim().min(2).max(140),
  description: z.string().trim().max(500).default(''),
  pipelineType: z
    .enum(['full', 'incremental', 'cdc', 'snapshot', 'file', 'api', 'transformation', 'validation', 'replication'])
    .default('incremental'),
  environment: z.enum(['development', 'test', 'staging', 'production']).default('production'),
  owner: z.string().trim().max(100).default('Data Engineering'),
  tags: z.array(z.string().trim().max(32)).max(12).default([]),
  sourceConnectionId: z.number().int().positive().nullable().optional(),
  sourceTable: z.string().trim().max(200).optional().default(''),
  destinationConnectionId: z.number().int().positive().nullable().optional(),
  destinationTable: z.string().trim().max(200).optional().default(''),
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

// --- Enterprise Enhancement Schemas (DAG Designer, Runtime, Quarantine, Schedules) ---

export const pipelineNodeSchema = z.object({
  id: z.string().trim().min(1).max(100),
  componentId: z.string().trim().min(1).max(100),
  label: z.string().trim().min(1).max(140),
  category: z.enum(['sources', 'transformations', 'data_quality', 'custom_code', 'destinations', 'utilities']),
  position: z.object({ x: z.number(), y: z.number() }),
  config: z.record(z.string(), z.unknown()).default({}),
  disabled: z.boolean().optional(),
  notes: z.string().max(1000).optional(),
});

export const pipelineEdgeSchema = z.object({
  id: z.string().trim().min(1).max(140),
  source: z.string().trim().min(1).max(100),
  target: z.string().trim().min(1).max(100),
  sourceHandle: z.string().max(80).optional(),
  targetHandle: z.string().max(80).optional(),
  label: z.string().max(80).optional(),
});

export const savePipelineGraphSchema = z.object({
  nodes: z.array(pipelineNodeSchema).max(200),
  edges: z.array(pipelineEdgeSchema).max(400),
  changeSummary: z.string().trim().max(240).optional(),
  viewport: z
    .object({
      x: z.number(),
      y: z.number(),
      zoom: z.number().min(0.1).max(4),
    })
    .optional(),
});

export const savePipelineScheduleSchema = z.object({
  mode: z.enum(['manual', 'one_time', 'interval', 'cron', 'daily', 'weekly', 'monthly']),
  enabled: z.boolean().default(true),
  cronExpression: z.string().trim().max(64).nullable().optional(),
  intervalMinutes: z.number().int().min(1).max(10080).nullable().optional(),
  runAtTime: z.string().trim().max(10).nullable().optional(),
  dayOfWeek: z.number().int().min(0).max(6).nullable().optional(),
  dayOfMonth: z.number().int().min(1).max(31).nullable().optional(),
  oneTimeAt: z.string().trim().max(64).nullable().optional(),
  timezone: z.string().trim().min(1).max(64).default(PLATFORM_TIMEZONE),
  startDate: z.string().trim().max(64).nullable().optional(),
  endDate: z.string().trim().max(64).nullable().optional(),
  retryCount: z.number().int().min(0).max(10).default(2),
  retryDelaySeconds: z.number().int().min(5).max(3600).default(60),
  maxConcurrentRuns: z.number().int().min(1).max(10).default(1),
  timeoutSeconds: z.number().int().min(30).max(86400).default(3600),
  catchup: z.boolean().default(false),
  backfillEnabled: z.boolean().default(false),
});

export const correctQuarantinedRecordSchema = z.object({
  correctedPayload: z.record(z.string(), z.unknown()),
  note: z.string().trim().min(2, 'Enter a brief correction note.').max(500),
  markStatus: z.enum(['corrected', 'ready_for_reprocessing', 'ignored']).optional(),
});

export const reprocessQuarantinedRecordSchema = z.object({
  strategy: z.enum(['insert', 'upsert_merge']).default('upsert_merge'),
  force: z.boolean().optional().default(false),
});

export const runtimeUpdateCheckSchema = z.object({
  componentIds: z.array(z.string().trim().max(80)).max(30).optional(),
});

export const runtimeApproveSchema = z.object({
  targetVersion: z.string().trim().min(1).max(40),
  note: z.string().trim().max(320).optional(),
});

export const runtimeRollbackSchema = z.object({
  targetVersion: z.string().trim().min(1).max(40).optional(),
  note: z.string().trim().max(320).optional(),
});

export const updateNotificationSchema = z.object({
  status: z.enum(['unread', 'reviewed', 'approved', 'dismissed']),
});

// Existence and delegation rights are checked against the live role catalog.
export const userRoleEnum = z.string().max(64).regex(/^[a-z][a-z0-9_-]*$/);
export const tenantRoleEnum = userRoleEnum.refine(role => role !== 'platform_admin', 'Invalid tenant role.');

export const updateTenantSchema = z.object({
  code: z
    .string()
    .trim()
    .min(2)
    .max(32)
    .regex(/^[A-Z0-9_-]+$/i, 'Use letters, numbers, hyphens, or underscores.')
    .optional(),
  name: z.string().trim().min(2).max(120).optional(),
  description: z.string().trim().max(500).optional(),
  industry: z.string().trim().min(2).max(80).optional(),
  storageQuotaGb: z.number().int().min(0).max(100000).optional(),
  maxConcurrentPipelines: z.number().int().min(0).max(200).optional(),
  retentionDays: z.number().int().min(0).max(3650).optional(),
  environment: z.enum(['development', 'test', 'staging', 'production']).optional(),
  status: z.enum(['active', 'inactive', 'suspended']).optional(),
});

export { PLATFORM_TENANT_DEFAULTS };

const usernameRegex = /^[a-zA-Z0-9._-]+$/;

export const loginSchema = z.object({
  username: z
    .string()
    .trim()
    .min(2, 'Enter your username.')
    .max(200, 'Username is too long.')
    .refine(value => (value.length <= 64 && usernameRegex.test(value)) || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value),
      'Enter a valid username or email address.'),
  password: z.string().min(1, 'Enter your password.').max(128),
  rememberMe: z.boolean().optional().default(false),
  provider: z.enum(['local', 'ldap']).optional().default('local'),
});

export const setupAdminSchema = z.object({
  username: z
    .string()
    .trim()
    .min(3, 'Username must be at least 3 characters.')
    .max(64)
    .regex(usernameRegex, 'Use letters, numbers, dots, hyphens, or underscores.'),
  displayName: z.string().trim().min(2).max(120).optional().default('Administrator'),
  password: z.string().min(8, 'Password must be at least 8 characters.').max(128),
});

export const resetUserPasswordSchema = z.object({
  password: z.string().min(8, 'Password must be at least 8 characters.').max(128),
});

export const createUserSchema = z.object({
  displayName: z.string().trim().min(2).max(120),
  username: z
    .string()
    .trim()
    .min(3, 'Username must be at least 3 characters.')
    .max(64)
    .regex(usernameRegex, 'Use letters, numbers, dots, hyphens, or underscores.'),
  authProvider: z.enum(['local', 'ldap']).default('local'),
  ldapDn: z.string().trim().max(300).optional().default(''),
  email: z
    .string()
    .trim()
    .max(200)
    .optional()
    .default('')
    .refine((val) => !val || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val), {
      message: 'Enter a valid email address or leave blank.',
    }),
  initialPassword: z.string().min(8, 'Password must be at least 8 characters.').max(128).optional(),
  status: z.enum(['active', 'disabled']).default('active'),
  role: userRoleEnum.default('data_analyst'),
  tenantAssignments: z
    .array(
      z.object({
        tenantId: z.number().int().positive(),
        role: tenantRoleEnum,
      }),
    )
    .max(50)
    .default([]),
});

export const updateUserSchema = z.object({
  displayName: z.string().trim().min(2).max(120).optional(),
  email: z
    .string()
    .trim()
    .max(200)
    .optional()
    .refine((val) => val === undefined || !val || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val), {
      message: 'Enter a valid email address or leave blank.',
    }),
  authProvider: z.enum(['local', 'ldap']).optional(),
  ldapDn: z.string().trim().max(300).optional(),
  status: z.enum(['active', 'disabled']).optional(),
  role: userRoleEnum.optional(),
});

export const updateUserTenantsSchema = z.object({
  assignments: z
    .array(
      z.object({
        tenantId: z.number().int().positive(),
        role: tenantRoleEnum,
      }),
    )
    .max(50),
});

export const updateScheduleStatusSchema = z.object({
  enabled: z.boolean(),
});

export const connectionPreviewSchema = z.object({
  database: z.string().trim().min(1).max(128).optional(),
  schema: z.string().trim().min(1).max(128).optional(),
  table: z.string().trim().min(1).max(128).optional(),
  columns: z.array(z.string().trim().min(1).max(128)).max(200).optional(),
  customSql: z.string().trim().max(8000).optional(),
  limit: z.number().int().min(1).max(200).default(25),
});
