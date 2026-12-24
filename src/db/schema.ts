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
  description: text('description').notNull().default(''),
  industry: text('industry').notNull().default('Enterprise'),
  status: text('status').notNull().default('active'), // active | inactive | suspended
  timezone: text('timezone').notNull().default('Asia/Tehran'),
  language: text('language').notNull().default('en'),
  storageQuotaGb: integer('storage_quota_gb').notNull().default(0),
  maxConcurrentPipelines: integer('max_concurrent_pipelines').notNull().default(0),
  retentionDays: integer('retention_days').notNull().default(0),
  environment: text('environment').notNull().default('production'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const accessRoles = pgTable('access_roles', {
  id: text('id').primaryKey(),
  name: text('name').notNull().unique(),
  description: text('description').notNull().default(''),
  system: boolean('system').notNull().default(false),
  permissions: jsonb('permissions').$type<string[]>().notNull(),
});

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  username: text('username').unique(),
  authProvider: text('auth_provider').notNull().default('local'), // local | ldap
  passwordHash: text('password_hash'),
  ldapDn: text('ldap_dn'),
  email: text('email').notNull().default(''),
  displayName: text('display_name').notNull().default(''),
  role: text('role').notNull().default('data_engineer').references(() => accessRoles.id),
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
    role: text('role').notNull().default('data_engineer').references(() => accessRoles.id),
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
    databaseName: text('database_name').notNull().default(''),
    defaultSchema: text('default_schema').notNull().default(''),
    description: text('description').notNull().default(''),
    extraParams: jsonb('extra_params').$type<Record<string, string>>().notNull().default({}),
    authType: text('auth_type').notNull().default('sql_auth'), // sql_auth | read_only | oauth2 | api_key | iam | none
    username: text('username').notNull().default(''),
    secretRefKey: text('secret_ref_key'),
    sslEnabled: boolean('ssl_enabled').notNull().default(true),
    timeoutSeconds: integer('timeout_seconds').notNull().default(30),
    poolSize: integer('pool_size').notNull().default(5),
    environment: text('environment').notNull().default('production'),
    owner: text('owner').notNull().default('Data Engineering'),
    updatedBy: text('updated_by'),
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
    graphSnapshotJson: jsonb('graph_snapshot_json').$type<Record<string, unknown>>(),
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
    traceId: text('trace_id'),
    executionId: integer('execution_id'),
    pipelineVersion: integer('pipeline_version'),
    nodeId: text('node_id'),
    workerId: text('worker_id'),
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
    traceId: text('trace_id'),
    pipelineVersion: integer('pipeline_version'),
    nodeId: text('node_id'),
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

// Separate append-only audit trail for destructive log-management actions.
// Never exposed to UPDATE/DELETE endpoints so administrators cannot erase their own deletion history.
export const protectedAuditEvents = pgTable(
  'protected_audit_events',
  {
    id: serial('id').primaryKey(),
    timestamp: timestamp('timestamp', { withTimezone: true }).defaultNow().notNull(),
    actorUserId: integer('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
    actorEmail: text('actor_email').notNull(),
    actorRole: text('actor_role').notNull(),
    action: text('action').notNull(),
    logCategory: text('log_category').notNull(),
    scopeType: text('scope_type').notNull(),
    tenantId: integer('tenant_id').references(() => tenants.id, { onDelete: 'set null' }),
    serviceName: text('service_name'),
    affectedCount: integer('affected_count').notNull().default(0),
    skippedProtectedCount: integer('skipped_protected_count').notNull().default(0),
    skippedRetentionCount: integer('skipped_retention_count').notNull().default(0),
    affectedIdsSample: jsonb('affected_ids_sample').$type<number[]>().notNull().default([]),
    filtersJson: jsonb('filters_json').$type<Record<string, unknown>>().notNull().default({}),
    reason: text('reason').notNull(),
    clientIp: text('client_ip'),
    userAgent: text('user_agent'),
    metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
  },
  (table) => [
    index('protected_audit_events_ts_idx').on(table.timestamp),
    index('protected_audit_events_category_idx').on(table.logCategory, table.timestamp),
    index('protected_audit_events_tenant_idx').on(table.tenantId, table.timestamp),
  ],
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

// 8. Component Registry & Runtime Version Management
export const etlComponents = pgTable('etl_components', {
  id: text('id').primaryKey(),
  category: text('category').notNull(),
  displayName: text('display_name').notNull(),
  shortDescription: text('short_description').notNull(),
  engineType: text('engine_type').notNull().default('declarative'),
  supportedDrivers: jsonb('supported_drivers').$type<string[]>().notNull().default([]),
  configSchemaJson: jsonb('config_schema_json').$type<Record<string, unknown>>().notNull().default({}),
  enabled: boolean('enabled').notNull().default(true),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const runtimeUpdateChecks = pgTable(
  'runtime_update_checks',
  {
    id: serial('id').primaryKey(),
    componentId: text('component_id').notNull(),
    packageName: text('package_name').notNull(),
    installedVersion: text('installed_version'),
    latestVersion: text('latest_version'),
    availableVersions: jsonb('available_versions').$type<string[]>().notNull().default([]),
    releaseDate: text('release_date'),
    releaseSummary: text('release_summary'),
    updateAvailable: boolean('update_available').notNull().default(false),
    checkError: text('check_error'),
    checkedAt: timestamp('checked_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('runtime_checks_comp_idx').on(table.componentId, table.checkedAt)],
);

export const runtimeUpdateHistory = pgTable(
  'runtime_update_history',
  {
    id: serial('id').primaryKey(),
    componentId: text('component_id').notNull(),
    packageName: text('package_name').notNull(),
    action: text('action').notNull(), // check | stage_upgrade | approve_upgrade | rollback | failed
    fromVersion: text('from_version'),
    toVersion: text('to_version'),
    status: text('status').notNull().default('pending_approval'), // succeeded | pending_approval | failed | rolled_back
    message: text('message').notNull().default(''),
    actorEmail: text('actor_email').notNull().default('system'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('runtime_history_comp_idx').on(table.componentId, table.createdAt)],
);

export const runtimeNotifications = pgTable(
  'runtime_notifications',
  {
    id: serial('id').primaryKey(),
    componentId: text('component_id').notNull(),
    packageName: text('package_name').notNull(),
    installedVersion: text('installed_version'),
    latestVersion: text('latest_version').notNull(),
    releaseDate: text('release_date'),
    releaseNotes: text('release_notes').notNull().default(''),
    isSecurityUpdate: boolean('is_security_update').notNull().default(false),
    status: text('status').notNull().default('unread'), // unread | reviewed | approved | dismissed
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('runtime_notif_status_idx').on(table.status, table.createdAt)],
);

// 9. Visual Pipeline DAG Graphs, Schedules & Node Executions
export const pipelineGraphs = pgTable(
  'pipeline_graphs',
  {
    id: serial('id').primaryKey(),
    pipelineId: integer('pipeline_id')
      .notNull()
      .unique()
      .references(() => pipelines.id, { onDelete: 'cascade' }),
    tenantId: integer('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    nodesJson: jsonb('nodes_json').$type<Array<Record<string, unknown>>>().notNull().default([]),
    edgesJson: jsonb('edges_json').$type<Array<Record<string, unknown>>>().notNull().default([]),
    viewportJson: jsonb('viewport_json').$type<Record<string, unknown>>().notNull().default({ x: 0, y: 0, zoom: 1 }),
    executionPlanJson: jsonb('execution_plan_json').$type<Record<string, unknown>>().notNull().default({}),
    validationJson: jsonb('validation_json').$type<Record<string, unknown>>().notNull().default({}),
    versionNumber: integer('version_number').notNull().default(1),
    updatedBy: text('updated_by').notNull().default('system'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('pipeline_graphs_tenant_idx').on(table.tenantId)],
);

export const pipelineSchedules = pgTable(
  'pipeline_schedules',
  {
    id: serial('id').primaryKey(),
    tenantId: integer('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    pipelineId: integer('pipeline_id')
      .notNull()
      .unique()
      .references(() => pipelines.id, { onDelete: 'cascade' }),
    mode: text('mode').notNull().default('manual'), // manual | one_time | interval | cron | daily | weekly | monthly
    enabled: boolean('enabled').notNull().default(false),
    cronExpression: text('cron_expression'),
    intervalMinutes: integer('interval_minutes'),
    runAtTime: text('run_at_time'),
    dayOfWeek: integer('day_of_week'),
    dayOfMonth: integer('day_of_month'),
    oneTimeAt: text('one_time_at'),
    timezone: text('timezone').notNull().default('UTC'),
    startDate: text('start_date'),
    endDate: text('end_date'),
    retryCount: integer('retry_count').notNull().default(2),
    retryDelaySeconds: integer('retry_delay_seconds').notNull().default(60),
    maxConcurrentRuns: integer('max_concurrent_runs').notNull().default(1),
    timeoutSeconds: integer('timeout_seconds').notNull().default(3600),
    catchup: boolean('catchup').notNull().default(false),
    backfillEnabled: boolean('backfill_enabled').notNull().default(false),
    airflowDagId: text('airflow_dag_id'),
    lastSyncedAt: timestamp('last_synced_at', { withTimezone: true }),
    updatedBy: text('updated_by').notNull().default('system'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('pipeline_schedules_tenant_idx').on(table.tenantId, table.enabled)],
);

export const nodeExecutions = pgTable(
  'node_executions',
  {
    id: serial('id').primaryKey(),
    executionId: integer('execution_id')
      .notNull()
      .references(() => pipelineExecutions.id, { onDelete: 'cascade' }),
    tenantId: integer('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    nodeId: text('node_id').notNull(),
    componentId: text('component_id').notNull(),
    nodeLabel: text('node_label').notNull(),
    category: text('category').notNull(),
    status: text('status').notNull().default('configured'),
    startedAt: timestamp('started_at', { withTimezone: true }).defaultNow().notNull(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    durationMs: integer('duration_ms'),
    inputRows: bigint('input_rows', { mode: 'number' }).notNull().default(0),
    outputRows: bigint('output_rows', { mode: 'number' }).notNull().default(0),
    rejectedRows: bigint('rejected_rows', { mode: 'number' }).notNull().default(0),
    throughputRowsPerSec: integer('throughput_rows_per_sec'),
    memoryMb: integer('memory_mb'),
    cpuPercent: integer('cpu_percent'),
    retryAttempt: integer('retry_attempt').notNull().default(0),
    warningMessage: text('warning_message'),
    errorMessage: text('error_message'),
  },
  (table) => [index('node_execs_exec_idx').on(table.executionId, table.startedAt)],
);

// 10. Row-Level Data Quality, Quarantine & Reprocessing
export const dataQualityResults = pgTable(
  'data_quality_results',
  {
    id: serial('id').primaryKey(),
    tenantId: integer('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    executionId: integer('execution_id').references(() => pipelineExecutions.id, { onDelete: 'cascade' }),
    pipelineId: integer('pipeline_id')
      .notNull()
      .references(() => pipelines.id, { onDelete: 'cascade' }),
    ruleId: integer('rule_id').references(() => qualityRules.id, { onDelete: 'set null' }),
    ruleName: text('rule_name').notNull(),
    severity: text('severity').notNull().default('error'), // error | warning | info
    rowsChecked: bigint('rows_checked', { mode: 'number' }).notNull().default(0),
    rowsPassed: bigint('rows_passed', { mode: 'number' }).notNull().default(0),
    rowsFailed: bigint('rows_failed', { mode: 'number' }).notNull().default(0),
    status: text('status').notNull().default('passed'), // passed | warning | failed
    checkedAt: timestamp('checked_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('dq_results_tenant_idx').on(table.tenantId, table.checkedAt)],
);

export const quarantinedRecords = pgTable(
  'quarantined_records',
  {
    id: serial('id').primaryKey(),
    tenantId: integer('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    pipelineId: integer('pipeline_id')
      .notNull()
      .references(() => pipelines.id, { onDelete: 'cascade' }),
    pipelineVersion: integer('pipeline_version').notNull().default(1),
    executionId: integer('execution_id').references(() => pipelineExecutions.id, { onDelete: 'set null' }),
    sourceComponentId: text('source_component_id').notNull().default('src_sqlserver'),
    sourceConnectionId: integer('source_connection_id').references(() => connections.id, { onDelete: 'set null' }),
    sourceTable: text('source_table').notNull(),
    destinationTable: text('destination_table').notNull(),
    businessKey: text('business_key').notNull(),
    originalPayload: jsonb('original_payload').$type<Record<string, unknown>>().notNull(),
    correctedPayload: jsonb('corrected_payload').$type<Record<string, unknown>>(),
    originalDataTypes: jsonb('original_data_types').$type<Record<string, string>>().notNull().default({}),
    expectedDataTypes: jsonb('expected_data_types').$type<Record<string, string>>().notNull().default({}),
    errorsJson: jsonb('errors_json').$type<Array<Record<string, unknown>>>().notNull().default([]),
    errorCode: text('error_code').notNull(),
    errorMessage: text('error_message').notNull(),
    failedRule: text('failed_rule').notNull(),
    status: text('status').notNull().default('quarantined'), // quarantined | investigating | corrected | ready_for_reprocessing | reprocessing | resolved | failed_again | ignored
    detectedAt: timestamp('detected_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('quarantine_tenant_status_idx').on(table.tenantId, table.status, table.detectedAt),
    index('quarantine_pipeline_idx').on(table.pipelineId, table.businessKey),
  ],
);

export const quarantinedRecordCorrections = pgTable(
  'quarantined_record_corrections',
  {
    id: serial('id').primaryKey(),
    quarantinedRecordId: integer('quarantined_record_id')
      .notNull()
      .references(() => quarantinedRecords.id, { onDelete: 'cascade' }),
    tenantId: integer('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    correctedPayload: jsonb('corrected_payload').$type<Record<string, unknown>>().notNull(),
    changedFieldsJson: jsonb('changed_fields_json').$type<Array<{ field: string; before: unknown; after: unknown }>>().notNull().default([]),
    note: text('note').notNull().default(''),
    actorEmail: text('actor_email').notNull().default('system'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('quarantine_corr_rec_idx').on(table.quarantinedRecordId, table.createdAt)],
);

export const recordReprocessingHistory = pgTable(
  'record_reprocessing_history',
  {
    id: serial('id').primaryKey(),
    quarantinedRecordId: integer('quarantined_record_id')
      .notNull()
      .references(() => quarantinedRecords.id, { onDelete: 'cascade' }),
    tenantId: integer('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    strategy: text('strategy').notNull().default('upsert_merge'), // insert | upsert_merge | blocked
    idempotencyKey: text('idempotency_key').notNull(),
    status: text('status').notNull().default('succeeded'), // succeeded | failed
    rowsAffected: integer('rows_affected').notNull().default(0),
    message: text('message').notNull().default(''),
    actorEmail: text('actor_email').notNull().default('system'),
    processedAt: timestamp('processed_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('quarantine_reproc_idemp_idx').on(table.quarantinedRecordId, table.idempotencyKey),
  ],
);

// =========================================================================
// PHASE 11 — Incremental Processing, Schema Evolution & Production Reliability
// =========================================================================

export const extractionCheckpoints = pgTable(
  'extraction_checkpoints',
  {
    id: serial('id').primaryKey(),
    tenantId: integer('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    pipelineId: integer('pipeline_id')
      .notNull()
      .references(() => pipelines.id, { onDelete: 'cascade' }),
    pipelineVersion: integer('pipeline_version').notNull().default(1),
    executionId: integer('execution_id').references(() => pipelineExecutions.id, { onDelete: 'set null' }),
    nodeId: text('node_id').notNull(),
    batchId: text('batch_id').notNull().default('batch-0'),
    strategy: text('strategy').notNull().default('watermark'),
    inputRef: text('input_ref').notNull().default(''),
    outputRef: text('output_ref').notNull().default(''),
    watermarkBefore: text('watermark_before'),
    watermarkCurrent: text('watermark_current'),
    watermarkCommitted: boolean('watermark_committed').notNull().default(false),
    keysetCursor: text('keyset_cursor'),
    overlapMinutes: integer('overlap_minutes').notNull().default(15),
    rowsProcessed: integer('rows_processed').notNull().default(0),
    rowsDeduplicated: integer('rows_deduplicated').notNull().default(0),
    idempotencyKey: text('idempotency_key').notNull(),
    status: text('status').notNull().default('pending'), // pending | staged | verified | committed | failed
    checkpointAt: timestamp('checkpoint_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('ext_cp_idemp_idx').on(table.tenantId, table.pipelineId, table.nodeId, table.idempotencyKey),
    index('ext_cp_exec_idx').on(table.executionId, table.checkpointAt),
  ],
);

export const schemaEvolutionVersions = pgTable(
  'schema_evolution_versions',
  {
    id: serial('id').primaryKey(),
    tenantId: integer('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    connectionId: integer('connection_id').references(() => connections.id, { onDelete: 'set null' }),
    datasetName: text('dataset_name').notNull(),
    layer: text('layer').notNull().default('source'), // source | intermediate | transform | destination
    schemaVersion: integer('schema_version').notNull().default(1),
    columnsJson: jsonb('columns_json').$type<Array<Record<string, unknown>>>().notNull().default([]),
    diffSummaryJson: jsonb('diff_summary_json').$type<Array<Record<string, unknown>>>().notNull().default([]),
    mappingsJson: jsonb('mappings_json').$type<Record<string, string>>().notNull().default({}),
    classification: text('classification').notNull().default('compatible'), // compatible | requires_mapping | requires_approval | potentially_destructive | incompatible
    status: text('status').notNull().default('pending_review'), // pending_review | approved | rejected | applied
    approvedBy: text('approved_by'),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('schema_evo_dataset_idx').on(table.tenantId, table.datasetName, table.schemaVersion)],
);

export const tenantResourceQuotas = pgTable(
  'tenant_resource_quotas',
  {
    id: serial('id').primaryKey(),
    tenantId: integer('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    maxConcurrentPipelines: integer('max_concurrent_pipelines').notNull().default(4),
    maxConcurrentNodes: integer('max_concurrent_nodes').notNull().default(8),
    workerCount: integer('worker_count').notNull().default(4),
    memoryLimitMb: integer('memory_limit_mb').notNull().default(4096),
    cpuLimitCores: integer('cpu_limit_cores').notNull().default(4),
    tempDiskLimitGb: integer('temp_disk_limit_gb').notNull().default(20),
    maxBatchSize: integer('max_batch_size').notNull().default(100000),
    maxRetries: integer('max_retries').notNull().default(3),
    executionTimeoutSeconds: integer('execution_timeout_seconds').notNull().default(3600),
    backpressureQueueMax: integer('backpressure_queue_max').notNull().default(16),
    updatedBy: text('updated_by').notNull().default('system'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [uniqueIndex('tenant_quota_tenant_idx').on(table.tenantId)],
);

export const observabilityMetrics = pgTable(
  'observability_metrics',
  {
    id: serial('id').primaryKey(),
    tenantId: integer('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    pipelineId: integer('pipeline_id').references(() => pipelines.id, { onDelete: 'cascade' }),
    executionId: integer('execution_id').references(() => pipelineExecutions.id, { onDelete: 'set null' }),
    datasetName: text('dataset_name').notNull(),
    rowCount: integer('row_count').notNull().default(0),
    baselineRowCount: integer('baseline_row_count'),
    nullPct: integer('null_pct_bp').notNull().default(0), // basis points (e.g. 250 = 2.50%)
    duplicatePct: integer('duplicate_pct_bp').notNull().default(0),
    rejectionRateBp: integer('rejection_rate_bp').notNull().default(0),
    freshnessMinutes: integer('freshness_minutes').notNull().default(0),
    durationMs: integer('duration_ms').notNull().default(0),
    throughputRowsPerSec: integer('throughput_rows_per_sec').notNull().default(0),
    schemaChangeCount: integer('schema_change_count').notNull().default(0),
    minValue: text('min_value'),
    maxValue: text('max_value'),
    anomalyFlag: boolean('anomaly_flag').notNull().default(false),
    severity: text('severity').notNull().default('info'), // info | warning | critical
    anomalyReason: text('anomaly_reason').notNull().default(''),
    recordedAt: timestamp('recorded_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('obs_metrics_tenant_ds_idx').on(table.tenantId, table.datasetName, table.recordedAt)],
);

export const benchmarkRuns = pgTable(
  'benchmark_runs',
  {
    id: serial('id').primaryKey(),
    tenantId: integer('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    suiteName: text('suite_name').notNull(),
    engineLabel: text('engine_label').notNull(),
    driver: text('driver').notNull().default('stdlib'),
    batchSize: integer('batch_size').notNull().default(10000),
    concurrency: integer('concurrency').notNull().default(1),
    compression: text('compression').notNull().default('zstd'),
    rowsCount: integer('rows_count').notNull().default(0),
    extractMs: integer('extract_ms').notNull().default(0),
    transformMs: integer('transform_ms').notNull().default(0),
    loadMs: integer('load_ms').notNull().default(0),
    totalMs: integer('total_ms').notNull().default(0),
    rowsPerSec: integer('rows_per_sec').notNull().default(0),
    mbPerSecBp: integer('mb_per_sec_bp').notNull().default(0), // x100
    peakMemoryMb: integer('peak_memory_mb').notNull().default(0),
    cpuPctBp: integer('cpu_pct_bp').notNull().default(0), // x100
    fileSizeKb: integer('file_size_kb').notNull().default(0),
    rejectedRows: integer('rejected_rows').notNull().default(0),
    notes: text('notes').notNull().default(''),
    createdBy: text('created_by').notNull().default('system'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('benchmark_tenant_suite_idx').on(table.tenantId, table.suiteName, table.createdAt)],
);

export const lineageRecords = pgTable(
  'lineage_records',
  {
    id: serial('id').primaryKey(),
    tenantId: integer('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    pipelineId: integer('pipeline_id')
      .notNull()
      .references(() => pipelines.id, { onDelete: 'cascade' }),
    pipelineVersion: integer('pipeline_version').notNull().default(1),
    executionId: integer('execution_id').references(() => pipelineExecutions.id, { onDelete: 'set null' }),
    sourceConnectionName: text('source_connection_name').notNull(),
    sourceDatabase: text('source_database').notNull().default(''),
    sourceTable: text('source_table').notNull(),
    extractionConfig: jsonb('extraction_config').$type<Record<string, unknown>>().notNull().default({}),
    transformNodes: jsonb('transform_nodes').$type<string[]>().notNull().default([]),
    intermediateDatasets: jsonb('intermediate_datasets').$type<string[]>().notNull().default([]),
    destinationConnectionName: text('destination_connection_name').notNull(),
    destinationTable: text('destination_table').notNull(),
    qualityStatus: text('quality_status').notNull().default('passed'),
    rowLineagePrefix: text('row_lineage_prefix').notNull().default(''),
    recordedAt: timestamp('recorded_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('lineage_rec_tenant_pipe_idx').on(table.tenantId, table.pipelineId, table.recordedAt)],
);

export const pluginRegistry = pgTable(
  'plugin_registry',
  {
    id: serial('id').primaryKey(),
    componentId: text('component_id').notNull(),
    version: text('version').notNull().default('1.0.0'),
    category: text('category').notNull(), // sources | transformations | data_quality | destinations | utilities
    displayName: text('display_name').notNull(),
    description: text('description').notNull().default(''),
    inputSchemaJson: jsonb('input_schema_json').$type<Record<string, unknown>>().notNull().default({}),
    outputSchemaJson: jsonb('output_schema_json').$type<Record<string, unknown>>().notNull().default({}),
    configSchemaJson: jsonb('config_schema_json').$type<Record<string, unknown>>().notNull().default({}),
    dependenciesJson: jsonb('dependencies_json').$type<string[]>().notNull().default([]),
    executionModesJson: jsonb('execution_modes_json').$type<string[]>().notNull().default(['batch']),
    resourceHintsJson: jsonb('resource_hints_json').$type<Record<string, unknown>>().notNull().default({}),
    minEngineVersion: text('min_engine_version').notNull().default('1.0.0'),
    deprecated: boolean('deprecated').notNull().default(false),
    deprecationMessage: text('deprecation_message').notNull().default(''),
    sourceType: text('source_type').notNull().default('example_plugin'), // builtin | example_plugin | custom
    registeredAt: timestamp('registered_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [uniqueIndex('plugin_comp_ver_idx').on(table.componentId, table.version)],
);

// 8. Tenant-Scoped Governance Tables (replacing global platform_settings blobs)
export const alertChannels = pgTable(
  'alert_channels',
  {
    id: serial('id').primaryKey(),
    tenantId: integer('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    channelType: text('channel_type').notNull(), // webhook | slack | teams | email_webhook | pagerduty
    endpointUrl: text('endpoint_url').notNull(),
    secretRefKey: text('secret_ref_key'),
    eventsJson: jsonb('events_json').$type<string[]>().notNull().default([]),
    enabled: boolean('enabled').notNull().default(true),
    createdBy: text('created_by').notNull().default('system'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('alert_channels_tenant_idx').on(table.tenantId)],
);

export const dataContracts = pgTable(
  'data_contracts',
  {
    id: serial('id').primaryKey(),
    tenantId: integer('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    datasetName: text('dataset_name').notNull(),
    version: integer('version').notNull().default(1),
    status: text('status').notNull().default('active'), // draft | active | deprecated
    schemaJson: jsonb('schema_json').$type<Record<string, unknown>>().notNull().default({}),
    rulesJson: jsonb('rules_json').$type<Record<string, unknown>[]>().notNull().default([]),
    owner: text('owner').notNull().default('system'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [uniqueIndex('data_contracts_tenant_name_ver_idx').on(table.tenantId, table.name, table.version)],
);

export const cdcStreams = pgTable(
  'cdc_streams',
  {
    id: serial('id').primaryKey(),
    tenantId: integer('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    sourceConnectionId: integer('source_connection_id').references(() => connections.id, { onDelete: 'set null' }),
    sourceEngine: text('source_engine').notNull(), // sqlserver_cdc | postgres_wal2json
    slotOrCaptureName: text('slot_or_capture_name').notNull(),
    lastLsn: text('last_lsn'),
    status: text('status').notNull().default('not_configured'), // not_configured | active | paused | error
    configJson: jsonb('config_json').$type<Record<string, unknown>>().notNull().default({}),
    createdBy: text('created_by').notNull().default('system'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('cdc_streams_tenant_idx').on(table.tenantId)],
);

export const gitRepositories = pgTable(
  'git_repositories',
  {
    id: serial('id').primaryKey(),
    tenantId: integer('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    provider: text('provider').notNull().default('github'), // github | gitlab | bitbucket
    repositoryUrl: text('repository_url').notNull(),
    defaultBranch: text('default_branch').notNull().default('main'),
    manifestPath: text('manifest_path').notNull().default('pipelines/'),
    secretRefKey: text('secret_ref_key'),
    lastSyncedAt: timestamp('last_synced_at', { withTimezone: true }),
    updatedBy: text('updated_by').notNull().default('system'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [uniqueIndex('git_repos_tenant_idx').on(table.tenantId)],
);

export const promotionRequests = pgTable(
  'promotion_requests',
  {
    id: serial('id').primaryKey(),
    tenantId: integer('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    pipelineId: integer('pipeline_id')
      .notNull()
      .references(() => pipelines.id, { onDelete: 'cascade' }),
    versionNumber: integer('version_number').notNull(),
    fromEnvironment: text('from_environment').notNull(),
    toEnvironment: text('to_environment').notNull(),
    status: text('status').notNull().default('pending'), // pending | approved | promoted | rejected
    requestedBy: text('requested_by').notNull(),
    approvedBy: text('approved_by'),
    notes: text('notes').notNull().default(''),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('promotions_tenant_pipe_idx').on(table.tenantId, table.pipelineId)],
);

// 9. Durable Execution Job Queue (PostgreSQL FOR UPDATE SKIP LOCKED)
export const executionJobs = pgTable(
  'execution_jobs',
  {
    id: serial('id').primaryKey(),
    tenantId: integer('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    executionId: integer('execution_id')
      .notNull()
      .references(() => pipelineExecutions.id, { onDelete: 'cascade' }),
    executionCode: text('execution_code').notNull().unique(),
    status: text('status').notNull().default('queued'), // queued | claimed | succeeded | failed | dead_letter
    priority: integer('priority').notNull().default(100),
    payloadJson: jsonb('payload_json').$type<Record<string, unknown>>().notNull().default({}),
    attemptCount: integer('attempt_count').notNull().default(0),
    maxAttempts: integer('max_attempts').notNull().default(3),
    availableAt: timestamp('available_at', { withTimezone: true }).defaultNow().notNull(),
    claimedBy: text('claimed_by'),
    leaseGeneration: integer('lease_generation').notNull().default(0),
    leaseToken: text('lease_token'),
    leaseExpiresAt: timestamp('lease_expires_at', { withTimezone: true }),
    lastError: text('last_error'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('exec_jobs_poll_idx').on(table.status, table.availableAt, table.priority),
    index('exec_jobs_tenant_idx').on(table.tenantId, table.status),
  ],
);

// 9b. Registered Worker Identities (cryptographic per-worker auth, rotation & revocation)
export const workerIdentities = pgTable(
  'worker_identities',
  {
    id: serial('id').primaryKey(),
    workerId: text('worker_id').notNull().unique(),
    displayName: text('display_name').notNull().default(''),
    tokenHash: text('token_hash').notNull(),
    tokenPrefix: text('token_prefix').notNull().default(''),
    scopesJson: jsonb('scopes_json').$type<string[]>().notNull().default(['jobs:claim', 'jobs:heartbeat', 'jobs:complete', 'executions:events', 'executions:credentials']),
    status: text('status').notNull().default('active'), // active | revoked
    createdBy: text('created_by'),
    rotatedAt: timestamp('rotated_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('worker_identities_status_idx').on(table.status),
    index('worker_identities_expires_at_idx').on(table.expiresAt),
  ],
);

// 10. Reusable Persistent Tagging System
export const tags = pgTable(
  'tags',
  {
    id: serial('id').primaryKey(),
    tenantId: integer('tenant_id').references(() => tenants.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    slug: text('slug').notNull(),
    color: text('color').notNull().default('violet'),
    description: text('description'),
    createdBy: text('created_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('tags_tenant_slug_uq').on(table.tenantId, table.slug),
    index('tags_name_idx').on(table.name),
  ],
);

export const entityTags = pgTable(
  'entity_tags',
  {
    id: serial('id').primaryKey(),
    tagId: integer('tag_id')
      .notNull()
      .references(() => tags.id, { onDelete: 'cascade' }),
    entityType: text('entity_type').notNull(), // connection | pipeline | schedule | execution | tenant | infrastructure
    entityId: integer('entity_id').notNull(),
    tenantId: integer('tenant_id').references(() => tenants.id, { onDelete: 'cascade' }),
    createdBy: text('created_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('entity_tags_uq').on(table.tagId, table.entityType, table.entityId),
    index('entity_tags_lookup_idx').on(table.entityType, table.entityId),
    index('entity_tags_tenant_idx').on(table.tenantId, table.entityType),
  ],
);
