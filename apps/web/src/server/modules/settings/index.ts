import type { ModuleReadinessItem } from '@/shared/types/api';

/**
 * Settings Module Boundary (Phase 1B Scaffold)
 *
 * Planned DDD layers (Phase 1C / 1D):
 * - domain/: PlatformSettingKey, EnvironmentPromotionPolicy
 * - application/: GetSettingsUseCase, UpdateSettingsUseCase
 * - infrastructure/: DrizzleSettingsRepository (`platform_settings`)
 */
export const SETTINGS_MODULE: ModuleReadinessItem = {
  id: 'settings',
  label: 'Settings',
  domain: 'Administration',
  targetPhase: '1C',
  status: 'boundary_ready',
  legacySource: 'src/server/repositories/platform-repo.ts (platform_settings)',
  summary: 'Global control plane configuration, retention policies, and integration toggles.',
};

export interface SettingsStorePort {
  namespace: 'platform_settings';
}
