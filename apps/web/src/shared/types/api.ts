export type HealthStatus = 'connected' | 'not_configured' | 'degraded';

export interface ServiceHealthItem {
  id: string;
  name: string;
  plane: 'Control Plane' | 'Data Plane' | 'Orchestration' | 'Storage' | 'Security' | 'Observability';
  status: HealthStatus;
  detail: string;
  configuredVia: string;
}

export interface ModuleReadinessItem {
  id:
    | 'auth'
    | 'tenants'
    | 'users'
    | 'connections'
    | 'pipelines'
    | 'executions'
    | 'monitoring'
    | 'quality'
    | 'settings';
  label: string;
  domain: string;
  targetPhase: '1C' | '1D' | '1E' | '1F';
  status: 'boundary_ready' | 'api_migrated';
  legacySource: string;
  summary: string;
}

export interface HealthReport {
  service: 'meridian-dataops-control-plane';
  runtime: 'nextjs-app-router';
  frameworkVersion: string;
  migrationPhase: '1C' | '1D' | '1E' | '1F' | '7';
  status: 'ok' | 'degraded';
  timestamp: string;
  postgresConfigured: boolean;
  infrastructure: ServiceHealthItem[];
  securityReadiness: {
    secretEncryptionKeyConfigured: boolean;
    workerApiTokenConfigured: boolean;
    firebaseAdminConfigured: boolean;
    hstsEnabled: boolean;
    rateLimitBucketCount: number;
    rateLimitBackend?: 'memory' | 'redis';
    rateLimitMode?: string;
    trustProxyHeaders?: boolean;
    credentialEnvelopeKeyConfigured?: boolean;
    credentialEnvelopeKeyIndependent?: boolean;
  };
  observabilityReadiness: {
    otelConfigured: boolean;
    serviceName: string;
    tracingEnabled: boolean;
    metricsEndpoint: string;
  };
}

export interface ApiErrorPayload {
  error: {
    code: string;
    message: string;
    correlationId?: string;
  };
}
