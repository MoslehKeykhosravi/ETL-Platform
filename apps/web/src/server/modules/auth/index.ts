import type { ModuleReadinessItem } from '@/shared/types/api';

/**
 * Auth Module Boundary (Phase 1B Scaffold)
 *
 * Planned DDD layers (Phase 1C / 1E):
 * - domain/: Actor, SessionClaim, RolePolicy value objects
 * - application/: VerifySessionUseCase, ResolveActorContextUseCase
 * - infrastructure/: FirebaseAdminTokenVerifier, UserSyncRepository
 */
export const AUTH_MODULE: ModuleReadinessItem = {
  id: 'auth',
  label: 'Authentication',
  domain: 'Identity & Access',
  targetPhase: '1C',
  status: 'boundary_ready',
  legacySource: 'src/middleware/auth.ts, src/lib/firebase-admin.ts',
  summary: 'Server-side Firebase ID token verification and RBAC session resolution contract.',
};

export interface AuthTokenVerifierPort {
  verifyBearerToken(token: string): Promise<{ uid: string; email: string; displayName?: string } | null>;
}
