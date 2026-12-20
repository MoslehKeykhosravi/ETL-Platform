import type { ModuleReadinessItem } from '@/shared/types/api';

/**
 * Connections Module Boundary (Phase 1B Scaffold)
 *
 * Planned DDD layers (Phase 1C / 1E):
 * - domain/: ConnectionProfile, SecretReference, HealthCheckResult
 * - application/: CreateConnectionUseCase, RotateSecretUseCase, TestConnectionUseCase
 * - infrastructure/: DrizzleConnectionRepository, AesGcmSecretVault (fail-closed key in Phase 1E)
 */
export const CONNECTIONS_MODULE: ModuleReadinessItem = {
  id: 'connections',
  label: 'Connections',
  domain: 'Integration',
  targetPhase: '1C',
  status: 'boundary_ready',
  legacySource: 'src/server/infrastructure/crypto.ts, platform-repo.ts (connections)',
  summary: 'Source/destination connector lifecycle, encrypted secret references, and health probes.',
};

export interface SecretVaultPort {
  isEncryptionKeyConfigured(): boolean;
}
