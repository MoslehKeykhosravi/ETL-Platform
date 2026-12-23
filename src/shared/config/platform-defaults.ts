/**
 * Centralized platform-wide defaults for multi-tenant provisioning and time handling.
 * Always use the IANA timezone identifier (never a hardcoded numeric offset).
 */
export const PLATFORM_TIMEZONE = 'Asia/Tehran' as const;
export const PLATFORM_DEFAULT_LANGUAGE = 'en' as const;

export interface TenantInfrastructureDefaults {
  timezone: typeof PLATFORM_TIMEZONE;
  language: typeof PLATFORM_DEFAULT_LANGUAGE;
  industry: string;
  environment: 'development' | 'test' | 'staging' | 'production';
  storageQuotaGb: number;
  maxConcurrentPipelines: number;
  retentionDays: number;
}

export const PLATFORM_TENANT_DEFAULTS: TenantInfrastructureDefaults = {
  timezone: PLATFORM_TIMEZONE,
  language: PLATFORM_DEFAULT_LANGUAGE,
  industry: 'Enterprise',
  environment: 'production',
  // 0 indicates no automatic platform cap (unlimited).
  storageQuotaGb: 0,
  maxConcurrentPipelines: 0,
  retentionDays: 0,
};
