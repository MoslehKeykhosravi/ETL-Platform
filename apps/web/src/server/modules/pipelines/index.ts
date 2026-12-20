import type { ModuleReadinessItem } from '@/shared/types/api';

/**
 * Pipelines Module Boundary (Phase 1B Scaffold)
 *
 * Planned DDD layers (Phase 1C / 1F):
 * - domain/: PipelineDefinition, PipelineVersion, ExtractionStrategy, LoadStrategy
 * - application/: SavePipelineDraftUseCase, PublishVersionUseCase, DiffVersionsUseCase
 * - infrastructure/: DrizzlePipelineRepository (`pipelines`, `pipeline_versions`)
 */
export const PIPELINES_MODULE: ModuleReadinessItem = {
  id: 'pipelines',
  label: 'Pipelines',
  domain: 'Integration',
  targetPhase: '1C',
  status: 'boundary_ready',
  legacySource: 'src/server/domain/etl-logic.ts, src/server/api/v1-router.ts',
  summary: 'Metadata-driven ETL definitions, immutable versioning, lineage, Git sync, and promotions.',
};

export interface PipelineVersionPort {
  getLatestVersionNumber(pipelineId: number, tenantId: number): Promise<number>;
}
