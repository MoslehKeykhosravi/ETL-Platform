const RUNTIME_COMPONENT_NAMES: Record<string, string> = {
  adbc: 'ADBC (Arrow Database Connectivity)',
  'adbc-driver-manager': 'ADBC (Arrow Database Connectivity)',
  'adbc-driver-postgresql': 'ADBC PostgreSQL Driver',
  'adbc-driver-mssql': 'ADBC SQL Server Driver',
  pyodbc: 'PyODBC',
  polars: 'Polars',
  duckdb: 'DuckDB',
  pyarrow: 'PyArrow',
  pandas: 'Pandas',
  openpyxl: 'OpenPyXL',
};

export function runtimeComponentDisplayName(packageOrComponent: string | null | undefined): string {
  const key = (packageOrComponent ?? '').trim();
  if (!key) return 'Runtime component';
  return RUNTIME_COMPONENT_NAMES[key] ?? RUNTIME_COMPONENT_NAMES[key.toLowerCase()] ?? key;
}

export function isRuntimePackageCurrent(
  installedVersion: string | null | undefined,
  latestVersion: string | null | undefined,
): boolean {
  return Boolean(installedVersion && latestVersion && installedVersion === latestVersion);
}
