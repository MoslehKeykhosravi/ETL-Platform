import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export interface LocalRuntimeInspection {
  pythonVersion: string | null;
  packages: Record<string, string | null>;
  inspectedAt: string;
  error: string | null;
}

const TARGET_PACKAGES = [
  'duckdb',
  'polars',
  'pyarrow',
  'pandas',
  'pyodbc',
  'psycopg',
  'pymysql',
  'clickhouse-connect',
  'openpyxl',
  'adbc-driver-manager',
  'adbc-driver-postgresql',
  'adbc-driver-sqlite',
];

export function resolvePythonExecutable(): string {
  const configured = process.env['ETL_PYTHON']?.trim();
  if (configured) return configured;

  const venvCandidates = [
    path.resolve(process.cwd(), 'etl_engine', '.venv', 'Scripts', 'python.exe'),
    path.resolve(process.cwd(), 'etl_engine', '.venv', 'bin', 'python'),
    path.resolve(process.cwd(), '.venv', 'Scripts', 'python.exe'),
    path.resolve(process.cwd(), '.venv', 'bin', 'python'),
  ];
  for (const candidate of venvCandidates) {
    if (existsSync(candidate)) return candidate;
  }

  return process.platform === 'win32' ? 'python' : 'python3';
}

const FIXED_INSPECT_SCRIPT = `
import importlib.metadata, json, platform
pkgs = ${JSON.stringify(TARGET_PACKAGES)}
out = {"pythonVersion": platform.python_version(), "packages": {}}
for p in pkgs:
    try:
        out["packages"][p] = importlib.metadata.version(p)
    except Exception:
        out["packages"][p] = None
print(json.dumps(out))
`;

let cachedInspection: { expiresAt: number; data: LocalRuntimeInspection } | null = null;

export function invalidateRuntimeInspectionCache(): void {
  cachedInspection = null;
}

export async function inspectLocalPythonRuntime(forceRefresh = false): Promise<LocalRuntimeInspection> {
  if (!forceRefresh && cachedInspection && cachedInspection.expiresAt > Date.now()) {
    return cachedInspection.data;
  }

  const inspectedAt = new Date().toISOString();
  try {
    const { stdout } = await execFileAsync(resolvePythonExecutable(), ['-c', FIXED_INSPECT_SCRIPT], {
      timeout: 8000,
      maxBuffer: 256 * 1024,
    });
    const parsed = JSON.parse(stdout.trim()) as {
      pythonVersion?: string;
      packages?: Record<string, string | null>;
    };
    const data: LocalRuntimeInspection = {
      pythonVersion: parsed.pythonVersion ?? null,
      packages: parsed.packages ?? {},
      inspectedAt,
      error: null,
    };
    cachedInspection = { expiresAt: Date.now() + 60_000, data };
    return data;
  } catch (err) {
    const fallbackPackages: Record<string, string | null> = {};
    for (const p of TARGET_PACKAGES) {
      fallbackPackages[p] = null;
    }
    return {
      pythonVersion: null,
      packages: fallbackPackages,
      inspectedAt,
      error: err instanceof Error ? err.message : 'Python runtime inspection unavailable.',
    };
  }
}
