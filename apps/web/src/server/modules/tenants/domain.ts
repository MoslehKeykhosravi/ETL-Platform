import { z } from 'zod';

/**
 * Pure tenant update validation schema (edit metadata & quotas without changing tenant code).
 */
export const updateTenantSchema = z
  .object({
    name: z.string().trim().min(2).max(120).optional(),
    industry: z.string().trim().min(2).max(80).optional(),
    timezone: z.string().trim().min(2).max(60).optional(),
    language: z.enum(['en', 'fa']).optional(),
    storageQuotaGb: z.number().int().min(10).max(100000).optional(),
    maxConcurrentPipelines: z.number().int().min(1).max(200).optional(),
    retentionDays: z.number().int().min(7).max(3650).optional(),
    environment: z.enum(['development', 'test', 'staging', 'production']).optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'Provide at least one field to update.',
  });

export type UpdateTenantInput = z.infer<typeof updateTenantSchema>;
