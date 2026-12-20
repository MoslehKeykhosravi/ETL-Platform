import type { ModuleReadinessItem } from '@/shared/types/api';
import { AUTH_MODULE } from './auth';
import { CONNECTIONS_MODULE } from './connections';
import { EXECUTIONS_MODULE } from './executions';
import { MONITORING_MODULE } from './monitoring';
import { PIPELINES_MODULE } from './pipelines';
import { QUALITY_MODULE } from './quality';
import { SETTINGS_MODULE } from './settings';
import { TENANTS_MODULE } from './tenants';
import { USERS_MODULE } from './users';

export const MODULE_READINESS_CATALOG: readonly ModuleReadinessItem[] = [
  AUTH_MODULE,
  TENANTS_MODULE,
  USERS_MODULE,
  CONNECTIONS_MODULE,
  PIPELINES_MODULE,
  EXECUTIONS_MODULE,
  MONITORING_MODULE,
  QUALITY_MODULE,
  SETTINGS_MODULE,
].map((mod) => ({ ...mod, status: 'api_migrated' as const }));
