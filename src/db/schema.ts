import {
  pgTable,
  serial,
  text,
  integer,
  bigint,
  boolean,
  timestamp,
  jsonb,
  index,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

// 1. Identity & Multi-Tenancy
export const tenants = pgTable('tenants', {
  id: serial('id').primaryKey(),
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
  industry: text('industry').notNull().default('Pharmaceutical'),
  status: text('status').notNull().default('active'), // active | inactive | suspended
  timezone: text('timezone').notNull().default('UTC'),
  language: text('language').notNull().default('en'),
  storageQuotaGb: integer('storage_quota_gb').notNull().default(500),
  maxConcurrentPipelines: integer('max_concurrent_pipelines').notNull().default(10),
  retentionDays: integer('retention_days').notNull().default(90),
  environment: text('environment').notNull().default('production'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  displayName: text('display_name').notNull().default(''),
  role: text('role').notNull().default('data_engineer'), // platform_admin | tenant_admin | data_engineer | operator | data_analyst | data_steward | auditor
  status: text('status').notNull().default('active'),
  lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const tenantUsers = pgTable(
  'tenant_users',
  {
    id: serial('id').primaryKey(),
    tenantId: integer('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: text('role').notNull().default('data_engineer'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [uniqueIndex('tenant_users_unique_idx').on(table.tenantId, table.userId)],
);

// 2. Encrypted Secret References & Connections
export const secretReferences = pgTable('secret_references', {
  id: serial('id').primaryKey(),
  tenantId: integer('tenant_id')
    .notNull()
    .references(() => tenants.id, { onDelete: 'cascade' }),
  referenceKey: text('reference_key').notNull().unique(),
  cipherText: text('cipher_text').notNull(),
  iv: text('iv').notNull(),
  authTag: text('auth_tag').notNull(),
  keyVersion: integer('key_version').notNull().default(1),
  rotatedAt: timestamp('rotated_at', { withTimezone: true }).defaultNow().notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const connections = pgTable(
  'connections',
  {
    id: serial('id').primaryKey(),
    tenantId: integer('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    code: text('code').notNull(),
    name: text('name').notNull(),
    type: text('type').notNull(), // sqlserver | postgresql | mysql | oracle | mariadb | clickhouse | rest_api | s3 | parquet | csv | json | excel
    role: text('role').notNull().default('source'), // source | destination | both
    host: text('host').notNull(),
    port: integer('port').notNull().default(5432),
    databaseName: text('database_name').notNull(),
    defaultSchema: text('default_schema').notNull().default('dbo'),
    authType: text('auth_type').notNull().default('sql_auth'), // sql_auth | read_only | oauth2 | api_key | iam
    username: text('username').notNull().default(''),
    secretRefKey: text('secret_ref_key'),
    sslEnabled: boolean('ssl_enabled').notNull().default(true),
    timeoutSeconds: integer('timeout_seconds').notNull().default(30),
    poolSize: integer('pool_size').notNull().default(5),
    environment: text('environment').notNull().default('production'),
    owner: text('owner').notNull().default('Data Engineering'),
    status: text('status').notNull().default('untested'), // healthy | warning | error | untested | disabled
    lastTestedAt: timestamp('last_tested_at', { withTimezone: true }),
    lastTestMessage: text('last_test_message'),
    latencyMs: integer('latency_ms'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('connections_tenant_code_idx').on(table.tenantId, table.code),
    index('connections_tenant_status_idx').on(table.tenantId, table.status),
  ],
);

export const connectionHealthHistory = pgTable(
  'connection_health_history',
  {
    id: serial('id').primaryKey(),
    connectionId: integer('connection_id')
      .notNull()
      .references(() => connections.id, { onDelete: 'cascade' }),
    tenantId: integer('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    status: text('status').notNull(),
    latencyMs: integer('latency_ms'),
    message: text('message').notNull(),
    checkedAt: timestamp('checked_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('conn_health_conn_idx').on(table.connectionId, table.checkedAt)],
);

// 3. Metadata Catalog & Schema Drift
export const metadataAssets = pgTable(
  'metadata_assets',
  {
    id: serial('id').primaryKey(),
    tenantId: integer('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    connectionId: integer('connection_id')
      .notNull()
      .references(() => connections.id, { onDelete: 'cascade' }),
    databaseName: text('database_name').notNull(),
    schemaName: text('schema_name').notNull(),
    tableName: text('table_name').notNull(),
    assetType: text('asset_type').notNull().default('table'), // table | view | materialized_view
    columnsJson: jsonb('columns_json').$type<Array<{ name: string; dataType: string; nullable: boolean; primaryKey: boolean }>>().notNull().default([]),
    rowCountEstimate: bigint('row_count_estimate', { mode: 'number' }).notNull().default(0),
    sizeMb: integer('size_mb').notNull().default(0),
    sensitivity: text('sensitivity').notNull().default('internal'), // public | internal | confidential | pii | restricted
    owner: text('owner').notNull().default('Data Steward'),
    domain: text('domain').notNull().default('Operations'),
    qualityStatus: text('quality_status').notNull().default('unknown'),
    lastSyncedAt: timestamp('last_synced_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('metadata_assets_fqn_idx').on(
      table.connectionId,
      table.databaseName,
      table.schemaName,
      table.tableName,
    ),
    index('metadata_assets_tenant_idx').on(table.tenantId),
  ],
);

export const schemaChanges = pgTable(
  'schema_changes',
  {
    id: serial('id').primaryKey(),
    tenantId: integer('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    connectionId: integer('connection_id')
      .notNull()
      .references(() => connections.id, { onDelete: 'cascade' }),
    databaseName: text('database_name').notNull(),
    schemaName: text('schema_name').notNull(),
    tableName: text('table_name').notNull(),
    columnName: text('column_name'),
    changeType: text('change_type').notNull(), // column_added | column_removed | type_changed | nullability_changed | pk_changed | table_added | table_removed
    previousDefinition: text('previous_definition'),
    newDefinition: text('new_definition'),
    severity: text('severity').notNull().default('warning'), // compatible | warning | breaking
    resolutionStatus: text('resolution_status').notNull().default('open'), // open | approved | blocked
    detectedAt: timestamp('detected_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('schema_changes_tenant_idx').on(table.tenantId, table.detectedAt)],
);

// 4. Pipelines & Immutable Versions
export const pipelines = pgTable(
  'pipelines',
  {
    id: serial('id').primaryKey(),
    tenantId: integer('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    code: text('code').notNull(),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    pipelineType: text('pipeline_type').notNull().default('incremental'), // full | incremental | cdc | snapshot | file | api | transformation | validation | replication
    environment: text('environment').notNull().default('production'),
    owner: text('owner').notNull().default('Data Engineering'),
    tags: jsonb('tags').$type<string[]>().notNull().default([]),
    status: text('status').notNull().default('draft'), // draft | validated | published | scheduled | paused | archived
    sourceConnectionId: integer('source_connection_id').references(() => connections.id, { onDelete: 'set null' }),
    sourceTable: text('source_table').notNull().default(''),
    destinationConnectionId: integer('destination_connection_id').references(() => connections.id, { onDelete: 'set null' }),
    destinationTable: text('destination_table').notNull().default(''),
    extractionStrategy: text('extraction_strategy').notNull().default('watermark'), // full | watermark | composite_watermark | key_range | time_window | cdc | snapshot
    watermarkColumn: text('watermark_column'),
    primaryKeyColumn: text('primary_key_column'),
    loadStrategy: text('load_strategy').notNull().default('upsert'), // append | truncate_reload | replace | upsert | merge | partition_replace | time_window_replace | scd1 | scd2
    batchSize: integer('batch_size').notNull().default(50000),
    parallelism: integer('parallelism').notNull().default(2),
    scheduleCron: text('schedule_cron'),
    currentVersion: integer('current_version').notNull().default(1),
    lastExecutionStatus: text('last_execution_status'),
    lastExecutedAt: timestamp('last_executed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('pipelines_tenant_code_idx').on(table.tenantId, table.code),
    index('pipelines_tenant_status_idx').on(table.tenantId, table.status),
  ],
);

export const pipelineVersions = pgTable(
  'pipeline_versions',
  {
    id: serial('id').primaryKey(),
    pipelineId: integer('pipeline_id')
      .notNull()
      .references(() => pipelines.id, { onDelete: 'cascade' }),
    tenantId: integer('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    versionNumber: integer('version_number').notNull(),
    lifecycleState: text('lifecycle_state').notNull().default('draft'), // draft | published | archived
    changeSummary: text('change_summary').notNull().default('Initial definition'),
    definitionJson: jsonb('definition_json').$type<Record<string, unknown>>().notNull().default({}),
    publishedBy: text('published_by'),
    publishedAt: timestamp('published_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [uniqueIndex('pipeline_versions_unique_idx').on(table.pipelineId, table.versionNumber)],
);

export const pipelineExecutions = pgTable(
  'pipeline_executions',
  {
    id: serial('id').primaryKey(),
    executionCode: text('execution_code').notNull().unique(),
    tenantId: integer('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    pipelineId: integer('pipeline_id')
      .notNull()
      .references(() => pipelines.id, { onDelete: 'cascade' }),
    pipelineVersionId: integer('pipeline_version_id').references(() => pipelineVersions.id, { onDelete: 'set null' }),
    triggerType: text('trigger_type').notNull().default('manual'), // manual | schedule | backfill | retry
    triggerUser: text('trigger_user').notNull().default('system'),
    workerId: text('worker_id'),
    status: text('status').notNull().default('queued'), // queued | pending | running | retrying | succeeded | failed | cancelled | timed_out | skipped | partially_succeeded
    currentStage: text('current_stage').notNull().default('waiting_for_worker'),
    retryNumber: integer('retry_number').notNull().default(0),
    rowsExtracted: bigint('rows_extracted', { mode: 'number' }).notNull().default(0),
    rowsLoaded: bigint('rows_loaded', { mode: 'number' }).notNull().default(0),
    rowsRejected: bigint('rows_rejected', { mode: 'number' }).notNull().default(0),
    watermarkBefore: text('watermark_before'),
    watermarkAfter: text('watermark_after'),
    durationMs: integer('duration_ms'),
    errorMessage: text('error_message'),
    startedAt: timestamp('started_at', { withTimezone: true }).defaultNow().notNull(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (table) => [
    index('executions_tenant_started_idx').on(table.tenantId, table.startedAt),
    index('executions_pipeline_started_idx').on(table.pipelineId, table.startedAt),
    index('executions_status_idx').on(table.status),
  ],
);

// 5. Data Quality
export const qualityRules = pgTable(
  'quality_rules',
  {
    id: serial('id').primaryKey(),
    tenantId: integer('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    pipelineId: integer('pipeline_id').references(() => pipelines.id, { onDelete: 'set null' }),
    name: text('name').notNull(),
    dimension: text('dimension').notNull(), // completeness | uniqueness | validity | accuracy | consistency | referential_integrity | timeliness | freshness
    ruleType: text('rule_type').notNull(), // not_null | unique | range | regex | row_count | custom_sql | freshness
    targetTable: text('target_table').notNull(),
    targetColumn: text('target_column'),
    expression: text('expression').notNull(),
    failureAction: text('failure_action').notNull().default('warn'), // log | warn | fail_pipeline | quarantine | notify
    enabled: boolean('enabled').notNull().default(true),
    lastStatus: text('last_status').notNull().default('pending'),
    lastCheckedAt: timestamp('last_checked_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('quality_rules_tenant_idx').on(table.tenantId)],
);

// 6. Structured Logs & Audit (PostgreSQL mandatory logging backend)
export const applicationLogs = pgTable(
  'application_logs',
  {
    id: serial('id').primaryKey(),
    timestamp: timestamp('timestamp', { withTimezone: true }).defaultNow().notNull(),
    tenantId: integer('tenant_id').references(() => tenants.id, { onDelete: 'set null' }),
    userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
    serviceName: text('service_name').notNull().default('control-plane'),
    moduleName: text('module_name').notNull(),
    logLevel: text('log_level').notNull().default('INFO'), // DEBUG | INFO | WARNING | ERROR | CRITICAL
    eventCode: text('event_code').notNull(),
    message: text('message').notNull(),
    correlationId: text('correlation_id'),
    metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
  },
  (table) => [
    index('app_logs_tenant_ts_idx').on(table.tenantId, table.timestamp),
    index('app_logs_level_event_idx').on(table.logLevel, table.eventCode),
  ],
);

export const executionLogs = pgTable(
  'execution_logs',
  {
    id: serial('id').primaryKey(),
    timestamp: timestamp('timestamp', { withTimezone: true }).defaultNow().notNull(),
    tenantId: integer('tenant_id').references(() => tenants.id, { onDelete: 'cascade' }),
    pipelineId: integer('pipeline_id').references(() => pipelines.id, { onDelete: 'cascade' }),
    executionId: integer('execution_id').references(() => pipelineExecutions.id, { onDelete: 'cascade' }),
    workerId: text('worker_id'),
    logLevel: text('log_level').notNull().default('INFO'),
    eventCode: text('event_code').notNull(),
    message: text('message').notNull(),
    batchNumber: integer('batch_number'),
    rowsProcessed: integer('rows_processed'),
    durationMs: integer('duration_ms'),
    metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
  },
  (table) => [
    index('exec_logs_exec_idx').on(table.executionId, table.timestamp),
    index('exec_logs_tenant_ts_idx').on(table.tenantId, table.timestamp),
  ],
);

export const auditLogs = pgTable(
  'audit_logs',
  {
    id: serial('id').primaryKey(),
    timestamp: timestamp('timestamp', { withTimezone: true }).defaultNow().notNull(),
    tenantId: integer('tenant_id').references(() => tenants.id, { onDelete: 'set null' }),
    actorEmail: text('actor_email').notNull(),
    action: text('action').notNull(),
    resourceType: text('resource_type').notNull(),
    resourceId: text('resource_id').notNull(),
    summary: text('summary').notNull(),
    metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
  },
  (table) => [index('audit_logs_tenant_ts_idx').on(table.tenantId, table.timestamp)],
);

// 7. System Settings
export const platformSettings = pgTable('platform_settings', {
  id: serial('id').primaryKey(),
  settingKey: text('setting_key').notNull().unique(),
  category: text('category').notNull().default('general'),
  valueJson: jsonb('value_json').$type<Record<string, unknown>>().notNull().default({}),
  updatedBy: text('updated_by').notNull().default('system'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});
