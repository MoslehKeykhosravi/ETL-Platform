import type { ModuleReadinessItem } from '@/shared/types/api';

/**
 * Users & Memberships Module Boundary (Phase 1B Scaffold)
 *
 * Planned DDD layers (Phase 1C / 1E):
 * - domain/: UserAccount, TenantMembership, RoleAssignment
 * - application/: InviteUserUseCase, AssignTenantRoleUseCase, ListMembersUseCase
 * - infrastructure/: DrizzleUserRepository (`users`, `tenant_users`)
 */
export const USERS_MODULE: ModuleReadinessItem = {
  id: 'users',
  label: 'Users & Memberships',
  domain: 'Identity & Access',
  targetPhase: '1C',
  status: 'boundary_ready',
  legacySource: 'src/server/repositories/platform-repo.ts (users, tenant_users)',
  summary: 'User profiles, role assignments, and explicit tenant_users membership enforcement.',
};

export interface MembershipRepositoryPort {
  listTenantIdsForUser(userId: number): Promise<readonly number[]>;
}
