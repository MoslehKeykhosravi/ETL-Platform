import type { ModuleReadinessItem } from '@/shared/types/api';

/**
 * Data Quality Module Boundary (Phase 1B Scaffold)
 *
 * Planned DDD layers (Phase 1C / 1D):
 * - domain/: QualityRule, DataContract, SchemaDriftEvent
 * - application/: CreateQualityRuleUseCase, EvaluateContractsUseCase, ResolveDriftUseCase
 * - infrastructure/: DrizzleQualityRepository (`quality_rules`, `schema_changes`)
 */
export const QUALITY_MODULE: ModuleReadinessItem = {
  id: 'quality',
  label: 'Data Quality',
  domain: 'Governance',
  targetPhase: '1C',
  status: 'boundary_ready',
  legacySource: 'src/server/domain/phase5-governance.ts, platform-repo.ts (quality_rules)',
  summary: 'Quality assertions, schema drift detection, and enforceable data contracts.',
};

export interface QualityPolicyPort {
  supportedFailureActions: readonly ['log', 'warn', 'fail_pipeline', 'quarantine', 'notify'];
}
