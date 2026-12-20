import type { ModuleReadinessItem } from '@/shared/types/api';

/**
 * Tenants Module Boundary (Phase 1B Scaffold)
 *
 * Planned DDD layers (Phase 1C / 1E):
 * - domain/: Tenant entity, TenantQuota value object
 * - application/: ListAccessibleTenantsUseCase, CreateTenantUseCase, UpdateTenantUseCase
 * - infrastructure/: DrizzleTenantRepository (reusing canonical `tenants` & `tenant_users`)
 */
export const TENANTS_MODULE: ModuleReadinessItem = {
  id: 'tenants',
  label: 'Tenants',
  domain: 'Multi-Tenancy',
  targetPhase: '1C',
  status: 'boundary_ready',
  legacySource: 'src/server/repositories/platform-repo.ts (tenants)',
  summary: 'Workspace isolation, quotas, retention settings, and tenant membership scoping.',
};

export interface TenantRepositoryPort {
  findAccessibleByUser(userId: number, includeAll: boolean): Promise<readonly { id: number; code: string; name: string }[]>;
}
