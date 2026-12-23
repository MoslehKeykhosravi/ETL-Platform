import { execFile, spawn } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  inspectLocalPythonRuntime,
  invalidateRuntimeInspectionCache,
  resolvePythonExecutable,
} from './runtime-inspector.ts';

const execFileAsync = promisify(execFile);
const VERSION_PATTERN = /^[0-9]+(?:\.[0-9]+){0,3}(?:[A-Za-z0-9.+_-]+)?$/;

export interface RuntimeUpgradeResult {
  ok: boolean;
  fromVersion: string | null;
  installedVersion: string | null;
  message: string;
}

function pinSpecifier(packageName: string, version: string): string {
  return `${packageName}==${version}`;
}

async function pinPyprojectDependency(packageName: string, version: string): Promise<void> {
  const pyprojectPath = path.resolve(process.cwd(), 'etl_engine', 'pyproject.toml');
  const original = await readFile(pyprojectPath, 'utf8');
  const escaped = packageName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(`(["']?)${escaped}\\s*(?:==|>=|<=|~=|>|<)\\s*[^"'\\s,\\]]+`, 'g');
  if (!pattern.test(original)) return;
  const updated = original.replace(pattern, `$1${packageName}==${version}`);
  if (updated !== original) {
    await writeFile(pyprojectPath, updated, 'utf8');
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function probeWorkerHealth(baseUrl: string): Promise<boolean> {
  try {
    const res = await fetch(`${baseUrl.replace(/\/$/, '')}/health`, { signal: AbortSignal.timeout(2500) });
    return res.ok;
  } catch {
    return false;
  }
}

async function detectWorkerBaseUrl(): Promise<string | null> {
  const configured = (process.env['ETL_WORKER_API_URL'] ?? process.env['ETL_WORKER_URL'])?.trim();
  const candidates = [configured, 'http://127.0.0.1:8090', 'http://127.0.0.1:8080'].filter(
    (value, index, all): value is string => Boolean(value) && all.indexOf(value) === index,
  );
  for (const candidate of candidates) {
    if (await probeWorkerHealth(candidate)) return candidate.replace(/\/$/, '');
  }
  return configured ? configured.replace(/\/$/, '') : 'http://127.0.0.1:8090';
}

async function findListeningPid(port: number): Promise<number | null> {
  try {
    if (process.platform === 'win32') {
      const { stdout } = await execFileAsync(
        'powershell.exe',
        [
          '-NoProfile',
          '-Command',
          `(Get-NetTCPConnection -LocalPort ${port} -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess -Unique) -join ','`,
        ],
        { timeout: 8000 },
      );
      const pid = Number(stdout.trim().split(',')[0]);
      return Number.isInteger(pid) && pid > 0 ? pid : null;
    }
    const { stdout } = await execFileAsync('lsof', ['-ti', `tcp:${port}`, '-sTCP:LISTEN'], { timeout: 8000 });
    const pid = Number(stdout.trim().split('\n')[0]);
    return Number.isInteger(pid) && pid > 0 ? pid : null;
  } catch {
    return null;
  }
}

async function stopPid(pid: number): Promise<void> {
  if (process.platform === 'win32') {
    await execFileAsync('taskkill', ['/PID', String(pid), '/F'], { timeout: 8000 }).catch(() => undefined);
    return;
  }
  try {
    process.kill(pid, 'SIGTERM');
  } catch {
    // Process may already have exited.
  }
}

async function restartDockerWorker(): Promise<boolean> {
  try {
    const { stdout } = await execFileAsync('docker', ['ps', '--format', '{{.Names}}'], { timeout: 8000 });
    const name = stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => /etl-worker/i.test(line));
    if (!name) return false;
    await execFileAsync('docker', ['restart', name], { timeout: 90_000 });
    return true;
  } catch {
    return false;
  }
}

export async function restartPythonWorker(): Promise<{ restarted: boolean; detail: string; baseUrl: string | null }> {
  if (await restartDockerWorker()) {
    const baseUrl = await detectWorkerBaseUrl();
    for (let i = 0; i < 20; i += 1) {
      if (baseUrl && (await probeWorkerHealth(baseUrl))) {
        return { restarted: true, detail: 'Restarted the Docker ETL worker.', baseUrl };
      }
      await sleep(1000);
    }
    return { restarted: true, detail: 'Docker ETL worker restart was issued; health check is still pending.', baseUrl };
  }

  const baseUrl = await detectWorkerBaseUrl();
  if (!baseUrl) {
    return { restarted: false, detail: 'Python worker URL could not be resolved.', baseUrl: null };
  }
  const port = Number(new URL(baseUrl).port || '80');
  const pid = Number.isInteger(port) ? await findListeningPid(port) : null;
  if (pid) await stopPid(pid);

  const python = resolvePythonExecutable();
  const workerDir = path.resolve(process.cwd(), 'etl_engine');
  const child = spawn(
    python,
    ['-m', 'uvicorn', 'app.main:app', '--host', '127.0.0.1', '--port', String(port)],
    {
      cwd: workerDir,
      detached: true,
      stdio: 'ignore',
      env: process.env,
      windowsHide: true,
    },
  );
  child.unref();

  for (let i = 0; i < 20; i += 1) {
    if (await probeWorkerHealth(baseUrl)) {
      return { restarted: true, detail: `Restarted the Python worker on port ${port}.`, baseUrl };
    }
    await sleep(500);
  }
  return {
    restarted: false,
    detail: `Python worker restart was attempted on port ${port}, but health checks did not succeed.`,
    baseUrl,
  };
}

export async function verifyWorkerPackageVersion(
  packageName: string,
  expectedVersion: string,
  baseUrl: string | null,
): Promise<{ ok: boolean; version: string | null; detail: string }> {
  const token = (process.env['ETL_WORKER_API_TOKEN'] ?? process.env['ETL_WORKER_TOKEN'])?.trim();
  if (!baseUrl || !token) {
    const inspection = await inspectLocalPythonRuntime(true);
    const version = inspection.packages[packageName] ?? null;
    return {
      ok: version === expectedVersion,
      version,
      detail: version === expectedVersion
        ? `Inspected Python runtime reports ${packageName} ${version}.`
        : `Inspected Python runtime reports ${packageName} ${version ?? 'unknown'}; expected ${expectedVersion}.`,
    };
  }
  try {
    const res = await fetch(`${baseUrl}/v2/runtime/info`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) {
      return { ok: false, version: null, detail: `Worker runtime info returned HTTP ${res.status}.` };
    }
    const body = (await res.json()) as { packages?: Record<string, string | null> };
    const version = body.packages?.[packageName] ?? null;
    return {
      ok: version === expectedVersion,
      version,
      detail: version === expectedVersion
        ? `Worker is running with ${packageName} ${version}.`
        : `Worker reports ${packageName} ${version ?? 'unknown'}; expected ${expectedVersion}.`,
    };
  } catch (err) {
    return {
      ok: false,
      version: null,
      detail: err instanceof Error ? err.message : 'Worker version verification failed.',
    };
  }
}

export async function applyApprovedRuntimeUpgrade(
  packageName: string,
  targetVersion: string,
): Promise<RuntimeUpgradeResult> {
  const normalizedPackage = packageName.trim().toLowerCase();
  const version = targetVersion.trim();
  if (!VERSION_PATTERN.test(version)) {
    return {
      ok: false,
      fromVersion: null,
      installedVersion: null,
      message: `Invalid target version "${targetVersion}".`,
    };
  }

  const before = await inspectLocalPythonRuntime(true);
  const fromVersion = before.packages[normalizedPackage] ?? null;
  const python = resolvePythonExecutable();

  try {
    await pinPyprojectDependency(normalizedPackage, version);
    await execFileAsync(python, ['-m', 'pip', 'install', '--disable-pip-version-check', pinSpecifier(normalizedPackage, version)], {
      timeout: 180_000,
      maxBuffer: 1024 * 1024,
    });
    invalidateRuntimeInspectionCache();
    const after = await inspectLocalPythonRuntime(true);
    const installedVersion = after.packages[normalizedPackage] ?? null;
    if (installedVersion !== version) {
      return {
        ok: false,
        fromVersion,
        installedVersion,
        message: `Installed ${normalizedPackage} ${installedVersion ?? 'unknown'} after upgrade; expected ${version}.`,
      };
    }

    const restart = await restartPythonWorker();
    const verified = await verifyWorkerPackageVersion(normalizedPackage, version, restart.baseUrl);
    if (!restart.restarted || !verified.ok) {
      return {
        ok: false,
        fromVersion,
        installedVersion,
        message: `Pinned and installed ${normalizedPackage} ${version}, but worker verification failed. ${restart.detail} ${verified.detail}`,
      };
    }

    return {
      ok: true,
      fromVersion,
      installedVersion,
      message: `Pinned and installed ${normalizedPackage} ${version}. ${restart.detail} ${verified.detail}`,
    };
  } catch (err) {
    invalidateRuntimeInspectionCache();
    return {
      ok: false,
      fromVersion,
      installedVersion: fromVersion,
      message: err instanceof Error ? err.message : 'Runtime upgrade failed.',
    };
  }
}
