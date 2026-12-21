import { execFile } from 'node:child_process';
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
  'adbc-driver-manager',
  'adbc-driver-postgresql',
  'adbc-driver-sqlite',
];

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

export async function inspectLocalPythonRuntime(forceRefresh = false): Promise<LocalRuntimeInspection> {
  if (!forceRefresh && cachedInspection && cachedInspection.expiresAt > Date.now()) {
    return cachedInspection.data;
  }

  const inspectedAt = new Date().toISOString();
  try {
    const { stdout } = await execFileAsync('python3', ['-c', FIXED_INSPECT_SCRIPT], {
      timeout: 5000,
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
