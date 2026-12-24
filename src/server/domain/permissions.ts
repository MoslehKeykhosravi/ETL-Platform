// The permission vocabulary is code; the grants for each role are data.
function permission<const T extends string>(id: T, module: string, label: string, description: string, platformOnly = false) {
  return { id, module, label, description, platformOnly };
}

export const PERMISSIONS = [
  permission('dashboard:read', 'Dashboard', 'View overview', 'See aggregate metrics and trends. Detailed activity needs the corresponding read permission.'),
  permission('connection:read', 'Connections', 'View connections', 'List endpoints and browse database schemas and objects.'),
  permission('connection:preview', 'Connections', 'Preview data', 'Read sample records from configured sources.'),
  permission('connection:write', 'Connections', 'Create and edit connections', 'Register endpoints and change credentials or configuration.'),
  permission('connection:test', 'Connections', 'Test connections', 'Probe connectivity and poll for schema drift.'),
  permission('connection:delete', 'Connections', 'Delete connections', 'Remove connections subject to dependency checks.'),
  permission('catalog:read', 'Connections', 'View catalog', 'Browse metadata assets, lineage and schema drift.'),
  permission('pipeline:read', 'Pipelines', 'View pipelines', 'Open pipelines, the designer, transformations, templates and version history.'),
  permission('pipeline:create', 'Pipelines', 'Create pipelines', 'Create pipelines in assigned tenants.'),
  permission('pipeline:write', 'Pipelines', 'Edit pipelines', 'Save graph changes and configure CDC streams.'),
  permission('pipeline:publish', 'Pipelines', 'Publish and restore', 'Publish, roll back and manage environment promotions.'),
  permission('schedule:read', 'Pipelines', 'View schedules', 'Inspect schedules and Airflow synchronization.'),
  permission('schedule:write', 'Pipelines', 'Edit schedules', 'Save or pause pipeline schedules.'),
  permission('execution:read', 'Executions', 'View history', 'Inspect execution runs, node results and CDC status.'),
  permission('execution:trigger', 'Executions', 'Run pipelines', 'Trigger, resume and backfill executions.'),
  permission('execution:cancel', 'Executions', 'Cancel executions', 'Stop an active execution.'),
  permission('logs:read', 'Executions', 'View logs', 'Search and export structured execution and application logs.'),
  permission('logs:delete', 'Executions', 'Delete structured logs', 'Delete scoped application and execution logs with retention safeguards and protected deletion trail.', true),
  permission('quality:read', 'Data Quality', 'View quality', 'Inspect rules, reports, quarantined rows and data contracts.'),
  permission('quality:write', 'Data Quality', 'Manage quality', 'Create rules, resolve drift, correct and reprocess quarantined records and manage contracts.'),
  permission('ai:use', 'AI Assistant', 'Use Meridian AI', 'Chat and analyze SQL. Workspace context respects read access. Saving requires pipeline creation or editing rights.'),
  permission('tenant:manage', 'Tenant Management', 'Manage tenants', 'Create, edit, suspend and remove tenants and their settings.', true),
  permission('user:manage', 'User Management', 'Manage users', 'Provision users, reset local passwords and assign roles within your authority.'),
  permission('role:manage', 'User Management', 'Manage roles', 'Configure role definitions and inspect all role assignments.', true),
  permission('audit:read', 'Settings', 'View audit history', 'Inspect security events, checkpoints and observability records.'),
  permission('audit:delete', 'Settings', 'Delete audit logs', 'Delete eligible audit log records subject to retention safeguards and protected deletion trail.', true),
  permission('runtime:read', 'Settings', 'View runtime', 'Inspect installed components, versions and update notifications.'),
  permission('infrastructure:read', 'Settings', 'View infrastructure', 'View worker heartbeats and service status.'),
  permission('tags:write', 'Settings', 'Manage tags', 'Create, edit and assign tags.'),
  permission('settings:manage', 'Settings', 'Manage platform settings', 'Change execution defaults, Git configuration, quotas and runtime dependencies.', true),
  permission('alerts:manage', 'Settings', 'Manage notifications', 'Configure and test system-wide delivery channels.', true),
];

export type PermissionAction = typeof PERMISSIONS[number]['id'] | 'workspace:read';
export const platformPermissions = new Set<string>(PERMISSIONS.filter(p => p.platformOnly).map(p => p.id));
const read: PermissionAction[] = [
  'dashboard:read', 'connection:read', 'connection:preview', 'catalog:read', 'pipeline:read',
  'schedule:read', 'execution:read', 'quality:read', 'ai:use', 'tags:write', 'infrastructure:read',
];
const operate: PermissionAction[] = [...read, 'connection:test', 'execution:trigger', 'execution:cancel'];
const engineer: PermissionAction[] = [
  ...operate, 'connection:write', 'connection:delete', 'pipeline:create', 'pipeline:write',
  'pipeline:publish', 'schedule:write', 'quality:write',
];
const audit: PermissionAction[] = ['logs:read', 'audit:read', 'runtime:read'];

export const DEFAULT_ROLES: Array<{ id: string; name: string; description: string; permissions: PermissionAction[] }> = [
  { id: 'platform_admin', name: 'Administrator', description: 'Platform-wide administration across all tenants.', permissions: PERMISSIONS.map(p => p.id) },
  { id: 'tenant_admin', name: 'Tenant Admin', description: 'Manages users and data operations within assigned tenants.', permissions: [...engineer, ...audit, 'user:manage'] },
  { id: 'data_engineer', name: 'Data Engineer', description: 'Builds integrations and operates pipelines.', permissions: engineer },
  { id: 'operator', name: 'Operator', description: 'Tests connectivity and operates existing pipelines.', permissions: operate },
  { id: 'data_analyst', name: 'Data Analyst', description: 'Explores workspace data and execution history.', permissions: read },
  { id: 'data_steward', name: 'Data Steward', description: 'Maintains data quality and investigates changes.', permissions: [...read, ...audit, 'quality:write'] },
  { id: 'auditor', name: 'Auditor', description: 'Reviews activity, logs and compliance evidence.', permissions: [...read, ...audit] },
];
