import { Eye, FunctionSquare, Layers, Table2 } from 'lucide-react';

interface ConnectorIconProps {
  type?: string | null;
  className?: string;
  strokeWidth?: number;
  title?: string;
}

export type NormalizedConnectorKey =
  | 'sqlserver'
  | 'postgresql'
  | 'mysql'
  | 'mariadb'
  | 'oracle'
  | 'sqlite'
  | 'clickhouse'
  | 'duckdb'
  | 'sharepoint'
  | 's3'
  | 'parquet'
  | 'csv'
  | 'json'
  | 'excel'
  | 'rest_api'
  | 'default';

export function normalizeConnectorType(type?: string | null): NormalizedConnectorKey {
  const raw = (type ?? '').toLowerCase();
  if (raw.includes('sqlserver') || raw.includes('mssql') || raw.includes('sql_server') || raw.includes('tsql')) return 'sqlserver';
  if (raw.includes('postgres') || raw === 'pg') return 'postgresql';
  if (raw.includes('mariadb')) return 'mariadb';
  if (raw.includes('mysql')) return 'mysql';
  if (raw.includes('oracle')) return 'oracle';
  if (raw.includes('sqlite')) return 'sqlite';
  if (raw.includes('clickhouse')) return 'clickhouse';
  if (raw.includes('duckdb')) return 'duckdb';
  if (raw.includes('sharepoint') || raw.includes('sp_online')) return 'sharepoint';
  if (raw.includes('s3') || raw.includes('minio')) return 's3';
  if (raw.includes('parquet')) return 'parquet';
  if (raw.includes('csv')) return 'csv';
  if (raw.includes('json')) return 'json';
  if (raw.includes('excel') || raw.includes('xlsx') || raw.includes('xls')) return 'excel';
  if (raw.includes('rest') || raw.includes('api') || raw.includes('http')) return 'rest_api';
  return 'default';
}

export const CONNECTOR_LABELS: Record<NormalizedConnectorKey, string> = {
  sqlserver: 'Microsoft SQL Server',
  postgresql: 'PostgreSQL',
  mysql: 'MySQL',
  mariadb: 'MariaDB',
  oracle: 'Oracle',
  sqlite: 'SQLite',
  clickhouse: 'ClickHouse',
  duckdb: 'DuckDB',
  sharepoint: 'SharePoint',
  s3: 'Amazon S3',
  parquet: 'Parquet',
  csv: 'CSV',
  json: 'JSON',
  excel: 'Excel',
  rest_api: 'REST API',
  default: 'Data Source',
};

export const CONNECTOR_CONTAINER_TONE: Record<NormalizedConnectorKey, string> = {
  sqlserver: 'bg-red-50/90 border-red-200/80 dark:bg-red-500/12 dark:border-red-500/25',
  postgresql: 'bg-sky-50/90 border-sky-200/80 dark:bg-sky-500/12 dark:border-sky-500/25',
  mysql: 'bg-blue-50/90 border-blue-200/80 dark:bg-blue-500/12 dark:border-blue-500/25',
  mariadb: 'bg-indigo-50/90 border-indigo-200/80 dark:bg-indigo-500/12 dark:border-indigo-500/25',
  oracle: 'bg-rose-50/90 border-rose-200/80 dark:bg-rose-500/12 dark:border-rose-500/25',
  sqlite: 'bg-cyan-50/90 border-cyan-200/80 dark:bg-cyan-500/12 dark:border-cyan-500/25',
  clickhouse: 'bg-amber-50/90 border-amber-200/80 dark:bg-amber-500/12 dark:border-amber-500/25',
  duckdb: 'bg-yellow-50/90 border-yellow-200/80 dark:bg-yellow-500/12 dark:border-yellow-500/25',
  sharepoint: 'bg-teal-50/90 border-teal-200/80 dark:bg-teal-500/12 dark:border-teal-500/25',
  s3: 'bg-orange-50/90 border-orange-200/80 dark:bg-orange-500/12 dark:border-orange-500/25',
  parquet: 'bg-teal-50/90 border-teal-200/80 dark:bg-teal-500/12 dark:border-teal-500/25',
  csv: 'bg-emerald-50/90 border-emerald-200/80 dark:bg-emerald-500/12 dark:border-emerald-500/25',
  json: 'bg-violet-50/90 border-violet-200/80 dark:bg-violet-500/12 dark:border-violet-500/25',
  excel: 'bg-emerald-50/90 border-emerald-200/80 dark:bg-emerald-500/12 dark:border-emerald-500/25',
  rest_api: 'bg-cyan-50/90 border-cyan-200/80 dark:bg-cyan-500/12 dark:border-cyan-500/25',
  default: 'bg-surface-muted border-line',
};

export const CONNECTOR_TAG_TEXT_TONE: Record<NormalizedConnectorKey, string> = {
  sqlserver: 'text-red-700 dark:text-red-300',
  postgresql: 'text-sky-700 dark:text-sky-300',
  mysql: 'text-blue-700 dark:text-blue-300',
  mariadb: 'text-indigo-700 dark:text-indigo-300',
  oracle: 'text-rose-700 dark:text-rose-300',
  sqlite: 'text-cyan-700 dark:text-cyan-300',
  clickhouse: 'text-amber-700 dark:text-amber-300',
  duckdb: 'text-yellow-800 dark:text-yellow-300',
  sharepoint: 'text-teal-700 dark:text-teal-300',
  s3: 'text-orange-700 dark:text-orange-300',
  parquet: 'text-teal-700 dark:text-teal-300',
  csv: 'text-emerald-700 dark:text-emerald-300',
  json: 'text-violet-700 dark:text-violet-300',
  excel: 'text-emerald-700 dark:text-emerald-300',
  rest_api: 'text-cyan-700 dark:text-cyan-300',
  default: 'text-ink-secondary',
};

function renderBrandGlyph(key: NormalizedConnectorKey) {
  switch (key) {
    case 'sqlserver':
      // Microsoft SQL Server red layered cylinder + crisp SQL ring mark
      return (
        <svg viewBox="0 0 24 24" className="w-[66%] h-[66%]" fill="none" aria-hidden="true">
          <ellipse cx="12" cy="6.2" rx="7" ry="2.7" fill="#CC2927" />
          <path d="M5 6.2v4c0 1.49 3.13 2.7 7 2.7s7-1.21 7-2.7v-4c0 1.49-3.13 2.7-7 2.7S5 7.69 5 6.2Z" fill="#E34B49" />
          <path d="M5 11.4v3.8c0 1.49 3.13 2.7 7 2.7s7-1.21 7-2.7v-3.8c0 1.49-3.13 2.7-7 2.7s-7-1.21-7-2.7Z" fill="#B71C1C" />
          <path d="M5 16.4v2.1c0 1.49 3.13 2.7 7 2.7s7-1.21 7-2.7v-2.1c0 1.49-3.13 2.7-7 2.7s-7-1.21-7-2.7Z" fill="#8E1616" />
          <ellipse cx="12" cy="6.2" rx="4.4" ry="1.25" fill="#FDE8E8" fillOpacity="0.85" />
        </svg>
      );

    case 'postgresql':
      // Stylized PostgreSQL elephant silhouette in official slate-blue
      return (
        <svg viewBox="0 0 24 24" className="w-[68%] h-[68%]" fill="none" aria-hidden="true">
          <path
            d="M16.9 4.7c-1.35-.75-2.95-.55-4.1.25-.45.3-.95.3-1.4 0-1.15-.8-2.75-1-4.1-.25-2.3 1.28-3.05 4.4-2.15 7.05.55 1.62 1.75 2.9 3.1 3.35.4.13.65.45.65.87v1.83c0 .9.58 1.65 1.45 1.8.85.15 1.65-.45 1.65-1.35v-1.2c0-.3.24-.54.54-.54h.36c1.1 0 1.9 1.02 1.62 2.08l-.18.67c-.15.56.28 1.12.86 1.12h.56c.88 0 1.62-.64 1.74-1.51l.48-3.44c.06-.4.28-.76.62-.98 1.32-.86 2.2-2.45 2.4-4.15.32-2.78-.78-5.32-2.85-6.52Z"
            fill="#336791"
          />
          <path d="M8.5 8.5c-1.2.45-1.8 1.9-1.3 3.2.4 1.05 1.3 1.7 2.25 1.55" stroke="#E0F2FE" strokeWidth="1.2" strokeLinecap="round" />
          <path d="M15.4 8.5c1.15.45 1.7 1.8 1.2 3.05" stroke="#E0F2FE" strokeWidth="1.1" strokeLinecap="round" />
          <circle cx="10.4" cy="9.7" r="0.95" fill="#FFFFFF" />
          <circle cx="13.7" cy="9.7" r="0.95" fill="#FFFFFF" />
          <path d="M11.6 12.2c.25 2.3.55 4.2 1.55 5.45" stroke="#FFFFFF" strokeWidth="1.2" strokeLinecap="round" />
        </svg>
      );

    case 'mysql':
      // Stylized MySQL dolphin curve in official blue + teal accent
      return (
        <svg viewBox="0 0 24 24" className="w-[68%] h-[68%]" fill="none" aria-hidden="true">
          <path
            d="M4.2 15.8c2.6-1.1 3.7-3.4 4.8-5.8 1.15-2.55 3.35-4.3 6.2-4.3 1.8 0 3.35.75 4.35 1.95l-1.95.55c-1.25.35-2.2 1.28-2.6 2.52-.25.78-.98 1.32-1.8 1.38-1.95.14-3.7 1.12-4.8 2.75l-.9 1.35"
            stroke="#00758F"
            strokeWidth="2.1"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path d="M13.6 7.8c.95-1.1 2.25-1.85 3.65-2.1" stroke="#F29111" strokeWidth="1.65" strokeLinecap="round" />
          <path d="M5.5 18.2c3.2-.35 6.8-.1 10.6.65 1.25.25 2.4.18 3.4-.2" stroke="#F29111" strokeWidth="1.7" strokeLinecap="round" />
          <circle cx="15.8" cy="8.5" r="0.85" fill="#00758F" />
        </svg>
      );

    case 'mariadb':
      // Stylized sea-lion / wave curve representing MariaDB
      return (
        <svg viewBox="0 0 24 24" className="w-[66%] h-[66%]" fill="none" aria-hidden="true">
          <path d="M5 17.5c1.8-5.2 4.6-9.5 8.8-10.7 1.65-.47 3.4-.2 4.7.82-.95.28-1.85.8-2.55 1.54-1.25 1.32-1.5 3.2-2.25 4.8-.95 2.02-2.65 3.35-4.9 3.68L5 17.5Z" fill="#003545" className="dark:fill-indigo-300" />
          <path d="M4.2 19.2c3.4-1 7.2-.95 10.8-.2 1.65.34 3.35.3 4.85-.18" stroke="#6366F1" strokeWidth="1.7" strokeLinecap="round" />
          <circle cx="14.7" cy="8.8" r="0.8" fill="#FFFFFF" />
        </svg>
      );

    case 'oracle':
      // Official-inspired Oracle red rounded stadium ring
      return (
        <svg viewBox="0 0 24 24" className="w-[72%] h-[72%]" fill="none" aria-hidden="true">
          <rect x="2.8" y="7.5" width="18.4" height="9" rx="4.5" stroke="#C74634" strokeWidth="3.1" />
        </svg>
      );

    case 'sqlite':
      // SQLite lightweight blue cylinder with crisp feather mark
      return (
        <svg viewBox="0 0 24 24" className="w-[66%] h-[66%]" fill="none" aria-hidden="true">
          <rect x="4.5" y="5.5" width="11.5" height="13" rx="2.5" fill="#0F80CC" fillOpacity="0.18" stroke="#0F80CC" strokeWidth="1.5" />
          <path d="M4.5 9.5h11.5M4.5 13.5h11.5" stroke="#0F80CC" strokeWidth="1.2" />
          <path d="M13 18.5c2.2-5 4.3-9.2 7.2-13-1.4 4.5-3.4 9.1-6 13.5" fill="#044A64" className="dark:fill-cyan-300" />
        </svg>
      );

    case 'clickhouse':
      // ClickHouse iconic vertical yellow bars with red accent base
      return (
        <svg viewBox="0 0 24 24" className="w-[64%] h-[64%]" fill="none" aria-hidden="true">
          <rect x="3" y="4.5" width="2.6" height="15" rx="0.6" fill="#FFCC01" />
          <rect x="3" y="16.5" width="2.6" height="3" rx="0.4" fill="#EF4444" />
          <rect x="7.2" y="4.5" width="2.6" height="15" rx="0.6" fill="#FFCC01" />
          <rect x="11.4" y="4.5" width="2.6" height="15" rx="0.6" fill="#FFCC01" />
          <rect x="15.6" y="4.5" width="2.6" height="15" rx="0.6" fill="#FFCC01" />
          <rect x="19.8" y="9.8" width="2.2" height="4.4" rx="0.5" fill="#FFCC01" />
        </svg>
      );

    case 'duckdb':
      // DuckDB yellow circle badge with dark charcoal center beak silhouette
      return (
        <svg viewBox="0 0 24 24" className="w-[66%] h-[66%]" fill="none" aria-hidden="true">
          <circle cx="12" cy="12" r="8.8" fill="#1F2937" className="dark:fill-zinc-900" />
          <circle cx="10.1" cy="12" r="4.1" fill="#FFF100" />
          <rect x="15.1" y="10.5" width="3.8" height="3" rx="1.5" fill="#FFF100" />
        </svg>
      );

    case 'sharepoint':
      // SharePoint overlapping teal circular nodes with clean "S" emblem
      return (
        <svg viewBox="0 0 24 24" className="w-[68%] h-[68%]" fill="none" aria-hidden="true">
          <circle cx="13.5" cy="7.5" r="4.2" fill="#038387" />
          <circle cx="17.2" cy="13.2" r="3.4" fill="#1A9BA1" />
          <circle cx="13.2" cy="17.3" r="2.8" fill="#37C6D0" />
          <rect x="3.5" y="7" width="10" height="10" rx="2" fill="#036C70" />
          <text
            x="8.5"
            y="14.5"
            textAnchor="middle"
            fontSize="7.4"
            fontWeight="700"
            fill="#FFFFFF"
            fontFamily="system-ui, sans-serif"
          >
            S
          </text>
        </svg>
      );

    case 's3':
      // S3 stylized bucket with angled handle
      return (
        <svg viewBox="0 0 24 24" className="w-[66%] h-[66%]" fill="none" aria-hidden="true">
          <path d="M5.5 7.5 7.2 18.8c.2 1.1 2.3 1.9 4.8 1.9s4.6-.8 4.8-1.9L18.5 7.5" fill="#EA580C" fillOpacity="0.2" stroke="#EA580C" strokeWidth="1.6" strokeLinejoin="round" />
          <ellipse cx="12" cy="7.3" rx="6.5" ry="2.2" fill="#F97316" fillOpacity="0.3" stroke="#EA580C" strokeWidth="1.6" />
          <path d="M18.3 8.2c2.1.6 2.5 3.6.7 5.3" stroke="#C2410C" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      );

    case 'parquet':
      // Columnar stripe mark for Apache Parquet
      return (
        <svg viewBox="0 0 24 24" className="w-[66%] h-[66%]" fill="none" aria-hidden="true">
          <rect x="4" y="4.5" width="4.2" height="15" rx="1" fill="#0D9488" />
          <rect x="9.9" y="4.5" width="4.2" height="15" rx="1" fill="#14B8A6" fillOpacity="0.85" />
          <rect x="15.8" y="4.5" width="4.2" height="15" rx="1" fill="#5EEAD4" />
          <path d="M4 9.5h16M4 14.5h16" stroke="#FFFFFF" strokeWidth="1.1" strokeOpacity="0.7" />
        </svg>
      );

    case 'csv':
      // Crisp tabular document with CSV green grid badge
      return (
        <svg viewBox="0 0 24 24" className="w-[66%] h-[66%]" fill="none" aria-hidden="true">
          <path d="M6.2 3.8h7.4l4.2 4.2v11.2a1 1 0 0 1-1 1H6.2a1 1 0 0 1-1-1V4.8a1 1 0 0 1 1-1Z" fill="#059669" fillOpacity="0.16" stroke="#059669" strokeWidth="1.5" />
          <path d="M13.6 3.8v4.2h4.2" stroke="#059669" strokeWidth="1.4" strokeLinejoin="round" />
          <rect x="7.8" y="10.8" width="8.4" height="6.2" rx="0.8" fill="#059669" />
          <text x="12" y="15.4" textAnchor="middle" fontSize="4.2" fontWeight="700" fill="#FFFFFF" fontFamily="system-ui, sans-serif">
            CSV
          </text>
        </svg>
      );

    case 'excel':
      // Microsoft Excel green workbook square with crisp X mark
      return (
        <svg viewBox="0 0 24 24" className="w-[68%] h-[68%]" fill="none" aria-hidden="true">
          <rect x="10" y="4.5" width="10" height="15" rx="1.6" fill="#21A366" fillOpacity="0.22" stroke="#107C41" strokeWidth="1.35" />
          <path d="M10 9.5h10M10 14.5h10M15 4.5v15" stroke="#107C41" strokeWidth="1" strokeOpacity="0.7" />
          <rect x="3.5" y="6.8" width="10.4" height="10.4" rx="1.8" fill="#107C41" />
          <path d="m6.5 9.8 4.4 4.4m0-4.4-4.4 4.4" stroke="#FFFFFF" strokeWidth="1.65" strokeLinecap="round" />
        </svg>
      );

    case 'json':
      // Braces emblem for JSON streams/files
      return (
        <svg viewBox="0 0 24 24" className="w-[66%] h-[66%]" fill="none" aria-hidden="true">
          <path d="M9.2 5.2C7.4 5.2 6.8 6.4 6.8 7.8v2.2c0 1.2-.8 2-2 2 1.2 0 2 .8 2 2v2.2c0 1.4.6 2.6 2.4 2.6" stroke="#7C3AED" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M14.8 5.2c1.8 0 2.4 1.2 2.4 2.6v2.2c0 1.2.8 2 2 2-1.2 0-2 .8-2 2v2.2c0 1.4-.6 2.6-2.4 2.6" stroke="#7C3AED" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          <circle cx="10.3" cy="12" r="1" fill="#A78BFA" />
          <circle cx="13.7" cy="12" r="1" fill="#A78BFA" />
        </svg>
      );

    case 'rest_api':
      // API network nodes / globe symbol
      return (
        <svg viewBox="0 0 24 24" className="w-[66%] h-[66%]" fill="none" aria-hidden="true">
          <circle cx="12" cy="12" r="8" stroke="#0891B2" strokeWidth="1.6" />
          <ellipse cx="12" cy="12" rx="3.8" ry="8" stroke="#0891B2" strokeWidth="1.35" />
          <path d="M4.6 9.5h14.8M4.6 14.5h14.8" stroke="#06B6D4" strokeWidth="1.2" />
          <circle cx="17.8" cy="6.2" r="2.2" fill="#0891B2" stroke="#FFFFFF" strokeWidth="1" />
        </svg>
      );

    default:
      return (
        <svg viewBox="0 0 24 24" className="w-[62%] h-[62%]" fill="none" aria-hidden="true">
          <ellipse cx="12" cy="6.5" rx="6.5" ry="2.5" stroke="currentColor" strokeWidth="1.6" />
          <path d="M5.5 6.5v5.5c0 1.38 2.9 2.5 6.5 2.5s6.5-1.12 6.5-2.5V6.5" stroke="currentColor" strokeWidth="1.6" />
          <path d="M5.5 12v5.5c0 1.38 2.9 2.5 6.5 2.5s6.5-1.12 6.5-2.5V12" stroke="currentColor" strokeWidth="1.6" />
        </svg>
      );
  }
}

/**
 * Centralized technology-specific brand icon system used across Connections,
 * Pipeline Designer nodes, object selectors, Catalog, Executions, and Monitoring.
 */
export function ConnectorIcon({
  type,
  className = 'w-5 h-5',
  title,
}: ConnectorIconProps) {
  const key = normalizeConnectorType(type);
  const tone = CONNECTOR_CONTAINER_TONE[key] ?? CONNECTOR_CONTAINER_TONE.default;
  const label = title ?? CONNECTOR_LABELS[key] ?? 'Data Source';

  return (
    <span
      className={`inline-flex items-center justify-center rounded-lg border shrink-0 select-none ${tone} ${className}`}
      title={label}
      aria-label={label}
    >
      {renderBrandGlyph(key)}
    </span>
  );
}

/**
 * Distinct icon indicator for discovered database objects:
 * table, view, materialized_view, or stored_procedure.
 */
export function ObjectTypeIcon({
  objectType,
  className = 'w-3.5 h-3.5',
}: {
  objectType?: string | null;
  className?: string;
}) {
  const normalized = (objectType ?? 'table').toLowerCase();
  if (normalized === 'stored_procedure' || normalized === 'procedure' || normalized === 'sp') {
    return (
      <FunctionSquare
        className={`shrink-0 text-amber-600 dark:text-amber-400 ${className}`}
        strokeWidth={1.85}
        aria-hidden="true"
      />
    );
  }
  if (normalized === 'view') {
    return (
      <Eye
        className={`shrink-0 text-cyan-600 dark:text-cyan-400 ${className}`}
        strokeWidth={1.8}
        aria-hidden="true"
      />
    );
  }
  if (normalized === 'materialized_view') {
    return (
      <Layers
        className={`shrink-0 text-indigo-600 dark:text-indigo-400 ${className}`}
        strokeWidth={1.8}
        aria-hidden="true"
      />
    );
  }
  return (
    <Table2
      className={`shrink-0 text-blue-600 dark:text-blue-400 ${className}`}
      strokeWidth={1.75}
      aria-hidden="true"
    />
  );
}
