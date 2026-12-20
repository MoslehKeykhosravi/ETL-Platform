import type { ModuleReadinessItem } from '@/shared/types/api';

/**
 * Pipeline Execution Module Boundary (Phase 1B Scaffold)
 *
 * Planned DDD layers (Phase 1C / 1F):
 * - domain/: ExecutionRun, ExecutionStateMachine, WatermarkCursor
 * - application/: TriggerExecutionUseCase, CancelExecutionUseCase, RetryExecutionUseCase
 * - infrastructure/: DrizzleExecutionRepository, PythonWorkerClient (FastAPI /etl_engine)
 */
export const EXECUTIONS_MODULE: ModuleReadinessItem = {
  id: 'executions',
  label: 'Pipeline Executions',
  domain: 'Operations',
  targetPhase: '1C',
  status: 'boundary_ready',
  legacySource: 'src/server/infrastructure/integrations.ts, etl_engine/app/main.py',
  summary: 'Run dispatch, Airflow DAG sync, worker heartbeats, cancel/retry, and backfill orchestration.',
};

export interface WorkerDispatchPort {
  isWorkerConfigured(): boolean;
}
