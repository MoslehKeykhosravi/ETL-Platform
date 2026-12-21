import { isUpdateAvailable } from '../domain/component-registry.ts';

export interface PypiReleaseMetadata {
  packageName: string;
  latestVersion: string | null;
  releaseDate: string | null;
  releaseSummary: string | null;
  availableVersions: string[];
  projectUrl: string;
  documentationUrl: string;
  isSecurityUpdate: boolean;
  error: string | null;
  fetchedAt: string;
}

const ALLOWED_PACKAGES = new Set([
  'duckdb',
  'polars',
  'pyarrow',
  'pandas',
  'pyodbc',
  'adbc-driver-manager',
  'adbc-driver-postgresql',
  'adbc-driver-sqlite',
]);

const CACHE_TTL_MS = 15 * 60 * 1000;
const cache = new Map<string, { expiresAt: number; data: PypiReleaseMetadata }>();

function extractReleaseDate(
  releases: Record<string, Array<{ upload_time_iso_8601?: string; upload_time?: string }>> | undefined,
  version: string | null,
): string | null {
  if (!releases || !version) return null;
  const files = releases[version];
  if (!Array.isArray(files) || files.length === 0) return null;
  const iso = files[0]?.upload_time_iso_8601 ?? files[0]?.upload_time ?? null;
  return iso ? iso.slice(0, 10) : null;
}

function isStableVersion(v: string): boolean {
  return /^\d+\.\d+(?:\.\d+)?$/.test(v);
}

function compareDesc(a: string, b: string): number {
  const pa = a.split('.').map((n) => Number.parseInt(n, 10) || 0);
  const pb = b.split('.').map((n) => Number.parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
    const diff = (pb[i] ?? 0) - (pa[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

export async function fetchPypiPackageMetadata(
  packageName: string,
  options?: { forceRefresh?: boolean; timeoutMs?: number },
): Promise<PypiReleaseMetadata> {
  const normalized = packageName.trim().toLowerCase();
  const officialUrl = `https://pypi.org/project/${encodeURIComponent(normalized)}/`;
  const fetchedAt = new Date().toISOString();

  // Strict SSRF allowlist: only query approved Python runtime packages on pypi.org
  if (!ALLOWED_PACKAGES.has(normalized)) {
    return {
      packageName: normalized,
      latestVersion: null,
      releaseDate: null,
      releaseSummary: null,
      availableVersions: [],
      projectUrl: officialUrl,
      documentationUrl: officialUrl,
      isSecurityUpdate: false,
      error: `Package "${normalized}" is not in the approved runtime allowlist.`,
      fetchedAt,
    };
  }

  const cached = cache.get(normalized);
  if (!options?.forceRefresh && cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options?.timeoutMs ?? 6000);

  try {
    const endpoint = `https://pypi.org/pypi/${encodeURIComponent(normalized)}/json`;
    const response = await fetch(endpoint, {
      method: 'GET',
      headers: { Accept: 'application/json', 'User-Agent': 'Meridian-DataOps-RuntimeCheck/1.0' },
      signal: controller.signal,
    });

    if (!response.ok) {
      return {
        packageName: normalized,
        latestVersion: null,
        releaseDate: null,
        releaseSummary: null,
        availableVersions: [],
        projectUrl: officialUrl,
        documentationUrl: officialUrl,
        isSecurityUpdate: false,
        error: `PyPI responded with HTTP ${response.status}.`,
        fetchedAt,
      };
    }

    const payload = (await response.json()) as {
      info?: {
        version?: string;
        summary?: string;
        project_urls?: Record<string, string>;
        home_page?: string;
      };
      releases?: Record<string, Array<{ upload_time_iso_8601?: string; upload_time?: string }>>;
    };

    const latestVersion = payload.info?.version ?? null;
    const summary = payload.info?.summary ?? null;
    const releaseKeys = Object.keys(payload.releases ?? {}).filter(isStableVersion).sort(compareDesc);
    const availableVersions = releaseKeys.slice(0, 12);
    const docsUrl =
      payload.info?.project_urls?.Documentation ??
      payload.info?.project_urls?.Homepage ??
      payload.info?.home_page ??
      officialUrl;
    const releaseDate = extractReleaseDate(payload.releases, latestVersion);
    const summaryLower = (summary ?? '').toLowerCase();
    const isSecurityUpdate =
      summaryLower.includes('security') || summaryLower.includes('cve-') || summaryLower.includes('vulnerability');

    const result: PypiReleaseMetadata = {
      packageName: normalized,
      latestVersion,
      releaseDate,
      releaseSummary: summary,
      availableVersions,
      projectUrl: officialUrl,
      documentationUrl: docsUrl,
      isSecurityUpdate,
      error: null,
      fetchedAt,
    };

    cache.set(normalized, { expiresAt: Date.now() + CACHE_TTL_MS, data: result });
    return result;
  } catch (err) {
    const message =
      err instanceof Error
        ? err.name === 'AbortError'
          ? 'PyPI request timed out (network may be restricted).'
          : `Unable to reach pypi.org: ${err.message}`
        : 'Unable to reach pypi.org.';
    return {
      packageName: normalized,
      latestVersion: null,
      releaseDate: null,
      releaseSummary: null,
      availableVersions: [],
      projectUrl: officialUrl,
      documentationUrl: officialUrl,
      isSecurityUpdate: false,
      error: message,
      fetchedAt,
    };
  } finally {
    clearTimeout(timer);
  }
}

export { isUpdateAvailable };
