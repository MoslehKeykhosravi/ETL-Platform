export interface StrategyValidationResult {
  valid: boolean;
  errors: string[];
}

const WATERMARK_REQUIRED = new Set(['watermark', 'composite_watermark', 'time_window']);
const PRIMARY_KEY_REQUIRED_LOAD = new Set(['upsert', 'merge', 'scd2']);

/**
 * Pure pipeline strategy validation shared by Next.js services and unit tests.
 */
export function validatePipelineStrategyConfig(params: {
  extractionStrategy: string;
  watermarkColumn?: string | null;
  primaryKeyColumn?: string | null;
  loadStrategy: string;
}): StrategyValidationResult {
  const errors: string[] = [];

  if (WATERMARK_REQUIRED.has(params.extractionStrategy) && !params.watermarkColumn?.trim()) {
    errors.push(`Extraction strategy "${params.extractionStrategy}" requires a watermark column.`);
  }
  if (params.extractionStrategy === 'composite_watermark' && !params.primaryKeyColumn?.trim()) {
    errors.push('Composite watermark requires both a watermark column and a primary key column.');
  }
  if (PRIMARY_KEY_REQUIRED_LOAD.has(params.loadStrategy) && !params.primaryKeyColumn?.trim()) {
    errors.push(`Load strategy "${params.loadStrategy}" requires a primary key column.`);
  }

  return { valid: errors.length === 0, errors };
}
