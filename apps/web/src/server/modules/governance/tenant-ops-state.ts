import { eq } from 'drizzle-orm';
import { getDb, platformSettings, schemaChanges } from '@/server/database';
import type { TenantScopeFilter } from '@/server/modules/users/repository';
import type { DetectedSchemaDrift } from '@legacy/shared/lib/phase5-governance';

export interface AirflowSyncState {
  tenantId: number | null;
  lastSyncedAt: string;
  status: 'not_configured' | 'synced' | 'error';
  message: string;
  remoteDagCount: number;
  syncedCount: number;
  missingCount: number;
  mismatchCount: number;
  pausedCount: number;
}

export interface DriftPollState {
  tenantId: number | null;
  lastPolledAt: string;
  status: 'ok' | 'drift_detected' | 'worker_not_configured';
  message: string;
  tablesScanned: number;
  newDriftsDetected: number;
}

/**
 * Pure key builder enforcing strict tenant isolation for operational sync/poll state
 * while keeping platform-wide admin views explicitly under `:platform`.
 */
export function buildTenantOpsSettingKey(
  namespace: 'airflow_sync_state' | 'schema_drift_poll_state',
  tenantId: number | null,
): string {
  return tenantId === null ? `${namespace}:platform` : `${namespace}:tenant:${tenantId}`;
}

export function resolveOpsTenantKeyId(
  scope: TenantScopeFilter,
  explicitTenantId?: number,
): number | null {
  if (explicitTenantId !== undefined) return explicitTenantId;
  if (scope.mode === 'ids' && scope.tenantIds.length === 1) {
    return scope.tenantIds[0]!;
  }
  return null;
}

async function readState<T>(key: string): Promise<T | null> {
  const db = getDb();
  const [row] = await db
    .select({ valueJson: platformSettings.valueJson })
    .from(platformSettings)
    .where(eq(platformSettings.settingKey, key))
    .limit(1);
  const state = (row?.valueJson as { state?: T } | null | undefined)?.state;
  return state ?? null;
}

async function writeState<T>(
  key: string,
  category: string,
  state: T,
  updatedBy: string,
): Promise<void> {
  const db = getDb();
  await db
    .insert(platformSettings)
    .values({
      settingKey: key,
      category,
      valueJson: { state } as unknown as Record<string, unknown>,
      updatedBy,
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: platformSettings.settingKey,
      set: {
        category,
        valueJson: { state } as unknown as Record<string, unknown>,
        updatedBy,
        updatedAt: new Date(),
      },
    });
}

export async function getAirflowSyncStateScoped(
  scope: TenantScopeFilter,
  explicitTenantId?: number,
): Promise<AirflowSyncState | null> {
  const keyId = resolveOpsTenantKeyId(scope, explicitTenantId);
  return readState<AirflowSyncState>(buildTenantOpsSettingKey('airflow_sync_state', keyId));
}

export async function saveAirflowSyncStateScoped(
  state: AirflowSyncState,
  actorEmail: string,
): Promise<void> {
  const key = buildTenantOpsSettingKey('airflow_sync_state', state.tenantId);
  await writeState(key, 'orchestration', state, actorEmail);
}

export async function getDriftPollStateScoped(
  scope: TenantScopeFilter,
  explicitTenantId?: number,
): Promise<DriftPollState | null> {
  const keyId = resolveOpsTenantKeyId(scope, explicitTenantId);
  return readState<DriftPollState>(buildTenantOpsSettingKey('schema_drift_poll_state', keyId));
}

export async function saveDriftPollStateScoped(
  state: DriftPollState,
  actorEmail: string,
): Promise<void> {
  const key = buildTenantOpsSettingKey('schema_drift_poll_state', state.tenantId);
  await writeState(key, 'governance', state, actorEmail);
}

export async function recordTenantSchemaDriftEvents(params: {
  tenantId: number;
  connectionId: number;
  databaseName: string;
  schemaName: string;
  tableName: string;
  drifts: DetectedSchemaDrift[];
}) {
  if (params.drifts.length === 0) return [];
  const db = getDb();
  return db
    .insert(schemaChanges)
    .values(
      params.drifts.map((d) => ({
        tenantId: params.tenantId,
        connectionId: params.connectionId,
        databaseName: params.databaseName,
        schemaName: params.schemaName,
        tableName: params.tableName,
        changeType: d.changeType,
        columnName: d.columnName,
        previousType: d.previousDefinition,
        newType: d.newDefinition,
        severity: d.severity,
        resolutionStatus: 'open',
      })),
    )
    .returning();
}
