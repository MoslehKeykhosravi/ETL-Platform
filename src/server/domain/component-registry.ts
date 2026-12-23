export type ComponentCategory =
  | 'sources'
  | 'transformations'
  | 'data_quality'
  | 'custom_code'
  | 'destinations'
  | 'utilities';

export type NodeConfigStatus =
  | 'not_configured'
  | 'configured'
  | 'running'
  | 'succeeded'
  | 'failed'
  | 'warning'
  | 'disabled';

export interface ComponentConfigField {
  key: string;
  label: string;
  type:
    | 'text'
    | 'number'
    | 'boolean'
    | 'select'
    | 'textarea'
    | 'sql'
    | 'python'
    | 'connection'
    | 'columns'
    | 'json';
  required?: boolean;
  defaultValue?: string | number | boolean;
  placeholder?: string;
  options?: Array<{ value: string; label: string }>;
  helpText?: string;
  group?: 'general' | 'specific' | 'input' | 'output' | 'advanced';
}

export interface EtlComponentDefinition {
  id: string;
  name: string;
  category: ComponentCategory;
  shortDescription: string;
  icon: string;
  packageName: string | null;
  secondaryPackages?: string[];
  runtimeKey?: 'adbc' | 'pyodbc' | 'polars' | 'duckdb' | 'pyarrow' | 'pandas';
  supportedDrivers?: string[];
  supportedOperations: string[];
  supportedExtractionModes?: string[];
  supportedOutputStrategies?: Array<'file_parquet' | 'direct_warehouse'>;
  inputs: { min: number; max: number };
  outputs: { min: number; max: number };
  compatibilityRequirements: string;
  officialPackageUrl: string | null;
  documentationUrl: string;
  requiresConnection?: boolean;
  connectionType?: string;
  defaultConfig: Record<string, unknown>;
  configFields: ComponentConfigField[];
}

export interface RuntimePackageDescriptor {
  id: string;
  displayName: string;
  group: 'sql_driver' | 'transformation_engine' | 'duckdb_runtime';
  description: string;
  pypiPackage: string;
  relatedPackages: string[];
  officialPackageUrl: string;
  documentationUrl: string;
  compatibilityNote: string;
  supportsRollback: boolean;
}

export const RUNTIME_PACKAGES: RuntimePackageDescriptor[] = [
  {
    id: 'adbc',
    displayName: 'ADBC (Arrow Database Connectivity)',
    group: 'sql_driver',
    description: 'High-throughput columnar Arrow streaming extraction driver for SQL Server and relational sources.',
    pypiPackage: 'adbc-driver-manager',
    relatedPackages: ['adbc-driver-mssql', 'adbc-driver-postgresql'],
    officialPackageUrl: 'https://pypi.org/project/adbc-driver-manager/',
    documentationUrl: 'https://arrow.apache.org/adbc/',
    compatibilityNote: 'Requires Python >= 3.11 and PyArrow IPC bindings for zero-copy batch streaming.',
    supportsRollback: true,
  },
  {
    id: 'pyodbc',
    displayName: 'PyODBC',
    group: 'sql_driver',
    description: 'Classic ODBC database driver adapter for SQL Server, legacy ERP instances, and enterprise DSNs.',
    pypiPackage: 'pyodbc',
    relatedPackages: [],
    officialPackageUrl: 'https://pypi.org/project/pyodbc/',
    documentationUrl: 'https://github.com/mkleehammer/pyodbc/wiki',
    compatibilityNote: 'Requires system unixODBC and Microsoft ODBC Driver 18 for SQL Server.',
    supportsRollback: true,
  },
  {
    id: 'polars',
    displayName: 'Polars',
    group: 'transformation_engine',
    description: 'Vectorized, multi-threaded Rust-backed DataFrame engine supporting lazy and streaming execution.',
    pypiPackage: 'polars',
    relatedPackages: [],
    officialPackageUrl: 'https://pypi.org/project/polars/',
    documentationUrl: 'https://docs.pola.rs/',
    compatibilityNote: 'Primary declarative transformation runtime with Arrow interchange.',
    supportsRollback: true,
  },
  {
    id: 'duckdb',
    displayName: 'DuckDB',
    group: 'duckdb_runtime',
    description: 'Embedded analytical SQL engine for direct Parquet querying, joins, aggregations, and staging transforms.',
    pypiPackage: 'duckdb',
    relatedPackages: [],
    officialPackageUrl: 'https://pypi.org/project/duckdb/',
    documentationUrl: 'https://duckdb.org/docs/',
    compatibilityNote: 'Requires administrator approval before runtime upgrades; preserves rollback snapshots.',
    supportsRollback: true,
  },
  {
    id: 'pyarrow',
    displayName: 'PyArrow',
    group: 'transformation_engine',
    description: 'Apache Arrow columnar memory format, Parquet reader/writer, and schema validation substrate.',
    pypiPackage: 'pyarrow',
    relatedPackages: [],
    officialPackageUrl: 'https://pypi.org/project/pyarrow/',
    documentationUrl: 'https://arrow.apache.org/docs/python/',
    compatibilityNote: 'Core dependency for Parquet landing, Snappy/ZSTD/Gzip compression, and ADBC.',
    supportsRollback: true,
  },
  {
    id: 'pandas',
    displayName: 'Pandas',
    group: 'transformation_engine',
    description: 'Optional Python DataFrame compatibility layer for custom scripts and Excel/legacy transforms.',
    pypiPackage: 'pandas',
    relatedPackages: ['openpyxl'],
    officialPackageUrl: 'https://pypi.org/project/pandas/',
    documentationUrl: 'https://pandas.pydata.org/docs/',
    compatibilityNote: 'Prefer Polars or DuckDB SQL for large datasets to keep RAM bounded.',
    supportsRollback: true,
  },
];

export const EXTRACTION_DRIVER_OPTIONS: Record<string, { value: string; label: string }> = {
  adbc: { value: 'adbc', label: 'ADBC (Arrow Columnar)' },
  pyodbc: { value: 'pyodbc', label: 'PyODBC (ODBC)' },
  psycopg: { value: 'psycopg', label: 'Psycopg (Native Python)' },
  pymysql: { value: 'pymysql', label: 'PyMySQL (Native Python)' },
  'clickhouse-connect': { value: 'clickhouse-connect', label: 'ClickHouse Connect (HTTP)' },
  duckdb: { value: 'duckdb', label: 'DuckDB (Native Embedded)' },
};

export const EXTRACTION_MODE_OPTIONS: Record<string, { value: string; label: string }> = {
  full: { value: 'full', label: 'Full Extraction' },
  incremental: { value: 'incremental', label: 'Incremental (Watermark)' },
  date_range: { value: 'date_range', label: 'Date-Range Extraction' },
  custom_sql: { value: 'custom_sql', label: 'Custom SQL Query' },
};

function buildSourceConfigFields(opts: {
  drivers: string[];
  modes: string[];
  defaultDriver: string;
  defaultMode: string;
  defaultSchema?: string;
}): ComponentConfigField[] {
  return [
    { key: 'connectionId', label: 'Registered Connection', type: 'connection', required: true, group: 'specific' },
    { key: 'database', label: 'Database', type: 'text', required: true, placeholder: 'ERP_PROD', group: 'specific' },
    { key: 'schema', label: 'Schema', type: 'text', defaultValue: opts.defaultSchema ?? '', placeholder: opts.defaultSchema ?? 'default', group: 'specific' },
    { key: 'table', label: 'Table / View', type: 'text', placeholder: 'SalesOrders', group: 'specific' },
    {
      key: 'driver',
      label: 'Extraction Driver',
      type: 'select',
      defaultValue: opts.defaultDriver,
      options: opts.drivers.map((d) => EXTRACTION_DRIVER_OPTIONS[d] ?? { value: d, label: d }),
      group: 'specific',
    },
    {
      key: 'extractionMode',
      label: 'Extraction Mode',
      type: 'select',
      defaultValue: opts.defaultMode,
      options: opts.modes.map((m) => EXTRACTION_MODE_OPTIONS[m] ?? { value: m, label: m }),
      group: 'specific',
    },
    { key: 'customSql', label: 'Custom SQL Query', type: 'sql', placeholder: 'SELECT * FROM dbo.Orders WHERE ModifiedAt >= ?', group: 'specific' },
    { key: 'columns', label: 'Selected Columns (comma-separated)', type: 'text', placeholder: '* (all columns)', group: 'output' },
    { key: 'whereFilter', label: 'WHERE Filter', type: 'text', placeholder: 'IsDeleted = 0', group: 'specific' },
    { key: 'watermarkColumn', label: 'Watermark / Date Column', type: 'text', placeholder: 'ModifiedAt', group: 'specific' },
    { key: 'dateFrom', label: 'Date Range Start', type: 'text', placeholder: '2026-01-01', group: 'specific' },
    { key: 'dateTo', label: 'Date Range End', type: 'text', placeholder: '2026-12-31', group: 'specific' },
    { key: 'batchSize', label: 'Batch Size', type: 'number', defaultValue: 50000, group: 'advanced' },
    { key: 'fetchSize', label: 'Fetch Size', type: 'number', defaultValue: 10000, group: 'advanced' },
    { key: 'queryTimeoutSec', label: 'Query Timeout (s)', type: 'number', defaultValue: 120, group: 'advanced' },
    { key: 'parallelism', label: 'Parallel Readers', type: 'number', defaultValue: 2, group: 'advanced' },
    { key: 'readOnly', label: 'Enforce Read-Only Extraction', type: 'boolean', defaultValue: true, group: 'advanced' },
  ];
}

const FILE_SOURCE_FIELDS: ComponentConfigField[] = [
  { key: 'filePath', label: 'Dataset Path / Glob', type: 'text', required: true, placeholder: '/data/landing/orders/*.parquet', group: 'specific' },
  { key: 'columns', label: 'Selected Columns', type: 'text', placeholder: '* (infer schema)', group: 'output' },
  { key: 'batchSize', label: 'Batch Size', type: 'number', defaultValue: 50000, group: 'advanced' },
];

const WAREHOUSE_DEST_FIELDS: ComponentConfigField[] = [
  {
    key: 'outputStrategy',
    label: 'Output Strategy',
    type: 'select',
    defaultValue: 'direct_warehouse',
    options: [
      { value: 'direct_warehouse', label: 'Direct Warehouse Loading' },
      { value: 'file_parquet', label: 'File-Based Parquet Staging' },
    ],
    group: 'specific',
  },
  { key: 'connectionId', label: 'Target Connection', type: 'connection', required: true, group: 'specific' },
  { key: 'database', label: 'Target Database', type: 'text', required: true, placeholder: 'analytics_dw', group: 'specific' },
  { key: 'schema', label: 'Target Schema', type: 'text', defaultValue: 'default', group: 'specific' },
  { key: 'table', label: 'Target Table', type: 'text', required: true, placeholder: 'fact_requests', group: 'specific' },
  {
    key: 'writeMode',
    label: 'Write Strategy',
    type: 'select',
    defaultValue: 'upsert',
    options: [
      { value: 'append', label: 'Append' },
      { value: 'replace', label: 'Replace' },
      { value: 'truncate_reload', label: 'Truncate & Reload' },
      { value: 'upsert', label: 'Upsert / Merge' },
    ],
    group: 'specific',
  },
  { key: 'primaryKeyColumn', label: 'Business / Primary Key', type: 'text', placeholder: 'RequestID', group: 'specific' },
  { key: 'createTableIfNotExists', label: 'Create Table If Not Exists', type: 'boolean', defaultValue: true, group: 'specific' },
  { key: 'batchSize', label: 'Batch Insert Size', type: 'number', defaultValue: 50000, group: 'advanced' },
  { key: 'useTransaction', label: 'Use Transaction (where supported)', type: 'boolean', defaultValue: true, group: 'advanced' },
  { key: 'retryCount', label: 'Retry Attempts', type: 'number', defaultValue: 3, group: 'advanced' },
];

const PARQUET_DEST_FIELDS: ComponentConfigField[] = [
  { key: 'outputDirectory', label: 'Saved File Directory', type: 'text', required: true, placeholder: '/data/tenants/1/staging/requests', helpText: 'Folder where the Parquet files are written.', group: 'specific' },
  {
    key: 'compression',
    label: 'Compression Codec',
    type: 'select',
    defaultValue: 'zstd',
    options: [
      { value: 'zstd', label: 'Zstandard (ZSTD)' },
      { value: 'snappy', label: 'Snappy' },
      { value: 'gzip', label: 'Gzip' },
    ],
    group: 'specific',
  },
  { key: 'partitionColumns', label: 'Partition Columns', type: 'text', placeholder: 'RequestDate', group: 'specific' },
  { key: 'fileNaming', label: 'Saved File Name', type: 'text', defaultValue: 'part-{index}-{execution_id}.parquet', helpText: 'File name pattern written inside the saved file directory. Tokens: {index}, {execution_id}.', group: 'specific' },
  { key: 'maxFileSizeMb', label: 'Max File Size (MB)', type: 'number', defaultValue: 256, group: 'advanced' },
  {
    key: 'writeMode',
    label: 'Write Behavior',
    type: 'select',
    defaultValue: 'overwrite',
    options: [
      { value: 'append', label: 'Append' },
      { value: 'overwrite', label: 'Overwrite' },
    ],
    group: 'specific',
  },
  { key: 'preserveSchema', label: 'Preserve Arrow Schema Metadata', type: 'boolean', defaultValue: true, group: 'advanced' },
];

export const COMPONENT_REGISTRY: EtlComponentDefinition[] = [
  // ======================== SOURCES ========================
  {
    id: 'src_sqlserver',
    name: 'SQL Server',
    category: 'sources',
    shortDescription: 'Extract tables or SQL via ADBC or PyODBC with incremental & date-range modes.',
    icon: 'Database',
    packageName: 'adbc-driver-manager',
    secondaryPackages: ['adbc-driver-mssql', 'pyodbc'],
    runtimeKey: 'adbc',
    supportedDrivers: ['adbc', 'pyodbc'],
    supportedOperations: ['full', 'incremental', 'date_range', 'custom_sql', 'parallel_extract'],
    supportedExtractionModes: ['full', 'incremental', 'date_range', 'custom_sql'],
    inputs: { min: 0, max: 0 },
    outputs: { min: 1, max: 4 },
    compatibilityRequirements: 'ADBC MSSQL driver or PyODBC + ODBC Driver 18',
    officialPackageUrl: 'https://pypi.org/project/adbc-driver-mssql/',
    documentationUrl: 'https://arrow.apache.org/adbc/',
    requiresConnection: true,
    connectionType: 'sqlserver',
    defaultConfig: { driver: 'adbc', extractionMode: 'incremental', schema: 'dbo', batchSize: 50000, fetchSize: 10000, queryTimeoutSec: 120, parallelism: 2, readOnly: true },
    configFields: buildSourceConfigFields({
      drivers: ['adbc', 'pyodbc'],
      modes: ['full', 'incremental', 'date_range', 'custom_sql'],
      defaultDriver: 'adbc',
      defaultMode: 'incremental',
      defaultSchema: 'dbo',
    }),
  },
  {
    id: 'src_postgresql',
    name: 'PostgreSQL',
    category: 'sources',
    shortDescription: 'Stream rows from PostgreSQL databases with watermark or custom SQL.',
    icon: 'Database',
    packageName: 'adbc-driver-postgresql',
    runtimeKey: 'adbc',
    supportedDrivers: ['adbc', 'psycopg'],
    supportedOperations: ['full', 'incremental', 'date_range', 'custom_sql'],
    supportedExtractionModes: ['full', 'incremental', 'date_range', 'custom_sql'],
    inputs: { min: 0, max: 0 },
    outputs: { min: 1, max: 4 },
    compatibilityRequirements: 'PostgreSQL 12+ with read-only credentials',
    officialPackageUrl: 'https://pypi.org/project/adbc-driver-postgresql/',
    documentationUrl: 'https://arrow.apache.org/adbc/',
    requiresConnection: true,
    connectionType: 'postgresql',
    defaultConfig: { driver: 'adbc', extractionMode: 'incremental', schema: 'public', batchSize: 50000, fetchSize: 10000, queryTimeoutSec: 120, parallelism: 2, readOnly: true },
    configFields: buildSourceConfigFields({
      drivers: ['adbc', 'psycopg'],
      modes: ['full', 'incremental', 'date_range', 'custom_sql'],
      defaultDriver: 'adbc',
      defaultMode: 'incremental',
      defaultSchema: 'public',
    }),
  },
  {
    id: 'src_mysql',
    name: 'MySQL',
    category: 'sources',
    shortDescription: 'Extract tables or queries from MySQL / MariaDB instances.',
    icon: 'Database',
    packageName: 'pyodbc',
    runtimeKey: 'pyodbc',
    supportedDrivers: ['pymysql', 'pyodbc'],
    supportedOperations: ['full', 'incremental', 'date_range', 'custom_sql'],
    supportedExtractionModes: ['full', 'incremental', 'date_range', 'custom_sql'],
    inputs: { min: 0, max: 0 },
    outputs: { min: 1, max: 4 },
    compatibilityRequirements: 'MySQL 8.0+ / MariaDB 10.6+',
    officialPackageUrl: 'https://pypi.org/project/pyodbc/',
    documentationUrl: 'https://dev.mysql.com/doc/',
    requiresConnection: true,
    connectionType: 'mysql',
    defaultConfig: { driver: 'pymysql', extractionMode: 'incremental', batchSize: 50000, fetchSize: 10000, queryTimeoutSec: 120, parallelism: 2, readOnly: true },
    configFields: buildSourceConfigFields({
      drivers: ['pymysql', 'pyodbc'],
      modes: ['full', 'incremental', 'date_range', 'custom_sql'],
      defaultDriver: 'pymysql',
      defaultMode: 'incremental',
    }),
  },
  {
    id: 'src_clickhouse',
    name: 'ClickHouse',
    category: 'sources',
    shortDescription: 'Read analytical tables or slices from ClickHouse clusters.',
    icon: 'Database',
    packageName: 'clickhouse-connect',
    supportedDrivers: ['clickhouse-connect'],
    supportedOperations: ['full', 'date_range', 'custom_sql'],
    supportedExtractionModes: ['full', 'date_range', 'custom_sql'],
    inputs: { min: 0, max: 0 },
    outputs: { min: 1, max: 4 },
    compatibilityRequirements: 'ClickHouse 23+ HTTP/HTTPS interface',
    officialPackageUrl: 'https://pypi.org/project/clickhouse-connect/',
    documentationUrl: 'https://clickhouse.com/docs/',
    requiresConnection: true,
    connectionType: 'clickhouse',
    defaultConfig: { driver: 'clickhouse-connect', extractionMode: 'date_range', schema: 'default', batchSize: 100000, fetchSize: 20000, queryTimeoutSec: 120, parallelism: 2, readOnly: true },
    configFields: buildSourceConfigFields({
      drivers: ['clickhouse-connect'],
      modes: ['full', 'date_range', 'custom_sql'],
      defaultDriver: 'clickhouse-connect',
      defaultMode: 'date_range',
      defaultSchema: 'default',
    }),
  },
  {
    id: 'src_duckdb',
    name: 'DuckDB',
    category: 'sources',
    shortDescription: 'Read local or attached DuckDB databases and Parquet views.',
    icon: 'Layers',
    packageName: 'duckdb',
    runtimeKey: 'duckdb',
    supportedDrivers: ['duckdb'],
    supportedOperations: ['full', 'custom_sql'],
    supportedExtractionModes: ['full', 'custom_sql'],
    inputs: { min: 0, max: 0 },
    outputs: { min: 1, max: 4 },
    compatibilityRequirements: 'DuckDB Python package installed',
    officialPackageUrl: 'https://pypi.org/project/duckdb/',
    documentationUrl: 'https://duckdb.org/docs/',
    requiresConnection: true,
    connectionType: 'duckdb',
    defaultConfig: { driver: 'duckdb', database: ':memory:', extractionMode: 'full', batchSize: 50000, queryTimeoutSec: 120, readOnly: true },
    configFields: buildSourceConfigFields({
      drivers: ['duckdb'],
      modes: ['full', 'custom_sql'],
      defaultDriver: 'duckdb',
      defaultMode: 'full',
      defaultSchema: 'main',
    }),
  },
  {
    id: 'src_parquet',
    name: 'Parquet File',
    category: 'sources',
    shortDescription: 'Zero-copy columnar read of single or partitioned Parquet datasets.',
    icon: 'FileSpreadsheet',
    packageName: 'pyarrow',
    runtimeKey: 'pyarrow',
    supportedOperations: ['full', 'column_pruning', 'predicate_pushdown'],
    inputs: { min: 0, max: 0 },
    outputs: { min: 1, max: 4 },
    compatibilityRequirements: 'PyArrow >= 15.0',
    officialPackageUrl: 'https://pypi.org/project/pyarrow/',
    documentationUrl: 'https://arrow.apache.org/docs/python/parquet.html',
    defaultConfig: { filePath: '/data/landing/*.parquet', batchSize: 50000 },
    configFields: FILE_SOURCE_FIELDS,
  },
  {
    id: 'src_csv',
    name: 'CSV',
    category: 'sources',
    shortDescription: 'Stream delimited CSV files with header and type inference.',
    icon: 'FileText',
    packageName: 'polars',
    runtimeKey: 'polars',
    supportedOperations: ['full', 'streaming_csv'],
    inputs: { min: 0, max: 0 },
    outputs: { min: 1, max: 4 },
    compatibilityRequirements: 'Polars or PyArrow CSV reader',
    officialPackageUrl: 'https://pypi.org/project/polars/',
    documentationUrl: 'https://docs.pola.rs/',
    defaultConfig: { filePath: '/data/landing/*.csv', delimiter: ',', hasHeader: true },
    configFields: [...FILE_SOURCE_FIELDS, { key: 'delimiter', label: 'Delimiter', type: 'text', defaultValue: ',', group: 'specific' }],
  },
  {
    id: 'src_json',
    name: 'JSON',
    category: 'sources',
    shortDescription: 'Read JSON or NDJSON event feeds into structured Arrow batches.',
    icon: 'Braces',
    packageName: 'polars',
    runtimeKey: 'polars',
    supportedOperations: ['full', 'ndjson'],
    inputs: { min: 0, max: 0 },
    outputs: { min: 1, max: 4 },
    compatibilityRequirements: 'Polars or PyArrow JSON reader',
    officialPackageUrl: 'https://pypi.org/project/polars/',
    documentationUrl: 'https://docs.pola.rs/',
    defaultConfig: { filePath: '/data/landing/*.ndjson', format: 'ndjson' },
    configFields: FILE_SOURCE_FIELDS,
  },
  {
    id: 'src_excel',
    name: 'Excel',
    category: 'sources',
    shortDescription: 'Ingest worksheets from .xlsx workbooks into tabular streams.',
    icon: 'Table2',
    packageName: 'pandas',
    runtimeKey: 'pandas',
    supportedOperations: ['full', 'sheet_select'],
    inputs: { min: 0, max: 0 },
    outputs: { min: 1, max: 4 },
    compatibilityRequirements: 'Pandas + openpyxl',
    officialPackageUrl: 'https://pypi.org/project/pandas/',
    documentationUrl: 'https://pandas.pydata.org/docs/',
    defaultConfig: { filePath: '/data/landing/workbook.xlsx', sheetName: 'Sheet1' },
    configFields: [...FILE_SOURCE_FIELDS, { key: 'sheetName', label: 'Worksheet Name', type: 'text', defaultValue: 'Sheet1', group: 'specific' }],
  },

  // ======================== TRANSFORMATIONS ========================
  {
    id: 'tr_polars',
    name: 'Polars',
    category: 'transformations',
    shortDescription: 'Vectorized lazy/streaming column expressions, filters, and type casts.',
    icon: 'Zap',
    packageName: 'polars',
    runtimeKey: 'polars',
    supportedOperations: ['select', 'filter', 'expressions', 'cast', 'lazy', 'streaming'],
    inputs: { min: 1, max: 2 },
    outputs: { min: 1, max: 4 },
    compatibilityRequirements: 'Polars >= 1.0',
    officialPackageUrl: 'https://pypi.org/project/polars/',
    documentationUrl: 'https://docs.pola.rs/',
    defaultConfig: { executionMode: 'lazy', streaming: true, selectColumns: '*', filterExpression: '', expressions: '' },
    configFields: [
      { key: 'selectColumns', label: 'Select Columns', type: 'text', placeholder: 'RequestID, Amount, RequestDate, Username', group: 'specific' },
      { key: 'filterExpression', label: 'Filter Expression', type: 'text', placeholder: 'Amount > 0', group: 'specific' },
      { key: 'expressions', label: 'Calculated / Cast Expressions (JSON)', type: 'json', placeholder: '[{"col":"Username","op":"trim"}]', group: 'specific' },
      {
        key: 'executionMode',
        label: 'Execution Mode',
        type: 'select',
        defaultValue: 'lazy',
        options: [
          { value: 'lazy', label: 'LazyFrame (Optimized)' },
          { value: 'eager', label: 'Eager DataFrame' },
        ],
        group: 'advanced',
      },
      { key: 'streaming', label: 'Enable Streaming Engine', type: 'boolean', defaultValue: true, group: 'advanced' },
    ],
  },
  {
    id: 'tr_duckdb_sql',
    name: 'DuckDB SQL',
    category: 'transformations',
    shortDescription: 'Query Parquet or upstream datasets with full ANSI analytical SQL.',
    icon: 'Layers',
    packageName: 'duckdb',
    runtimeKey: 'duckdb',
    supportedOperations: ['sql', 'joins', 'aggregations', 'window_functions', 'direct_parquet'],
    inputs: { min: 1, max: 4 },
    outputs: { min: 1, max: 4 },
    compatibilityRequirements: 'DuckDB runtime installed',
    officialPackageUrl: 'https://pypi.org/project/duckdb/',
    documentationUrl: 'https://duckdb.org/docs/sql/introduction',
    defaultConfig: { sql: 'SELECT * FROM input_0 WHERE Amount IS NOT NULL', memoryLimitGb: 4, threads: 4, tempDirectory: '/tmp/duckdb' },
    configFields: [
      { key: 'sql', label: 'DuckDB SQL Query', type: 'sql', required: true, placeholder: 'SELECT RequestID, CAST(Amount AS DECIMAL(18,2)) AS Amount FROM input_0', group: 'specific' },
      { key: 'memoryLimitGb', label: 'Memory Limit (GB)', type: 'number', defaultValue: 4, group: 'advanced' },
      { key: 'threads', label: 'Worker Threads', type: 'number', defaultValue: 4, group: 'advanced' },
      { key: 'tempDirectory', label: 'Temp Spill Directory', type: 'text', defaultValue: '/tmp/duckdb', group: 'advanced' },
    ],
  },
  {
    id: 'tr_pyarrow',
    name: 'PyArrow',
    category: 'transformations',
    shortDescription: 'Zero-copy Arrow compute kernels and schema casting.',
    icon: 'Cpu',
    packageName: 'pyarrow',
    runtimeKey: 'pyarrow',
    supportedOperations: ['cast', 'schema_align', 'partition'],
    inputs: { min: 1, max: 2 },
    outputs: { min: 1, max: 3 },
    compatibilityRequirements: 'PyArrow >= 15.0',
    officialPackageUrl: 'https://pypi.org/project/pyarrow/',
    documentationUrl: 'https://arrow.apache.org/docs/python/',
    defaultConfig: { strictSchema: false, castMap: '{}' },
    configFields: [
      { key: 'castMap', label: 'Column Cast Mapping (JSON)', type: 'json', group: 'specific' },
      { key: 'strictSchema', label: 'Strict Schema Enforcement', type: 'boolean', defaultValue: false, group: 'advanced' },
    ],
  },
  {
    id: 'tr_pandas',
    name: 'Pandas',
    category: 'transformations',
    shortDescription: 'Pandas DataFrame transforms for legacy compatibility.',
    icon: 'Table2',
    packageName: 'pandas',
    runtimeKey: 'pandas',
    supportedOperations: ['select', 'filter', 'fillna', 'merge'],
    inputs: { min: 1, max: 2 },
    outputs: { min: 1, max: 2 },
    compatibilityRequirements: 'Pandas >= 2.0',
    officialPackageUrl: 'https://pypi.org/project/pandas/',
    documentationUrl: 'https://pandas.pydata.org/docs/',
    defaultConfig: { chunkSize: 25000, useArrowDtypes: true },
    configFields: [
      { key: 'chunkSize', label: 'Chunk Size', type: 'number', defaultValue: 25000, group: 'advanced' },
      { key: 'useArrowDtypes', label: 'Use PyArrow-backed dtypes', type: 'boolean', defaultValue: true, group: 'advanced' },
    ],
  },
  {
    id: 'tr_python_transform',
    name: 'Python Transformation',
    category: 'transformations',
    shortDescription: 'Isolated Python transform step running in sandboxed worker process.',
    icon: 'Terminal',
    packageName: null,
    supportedOperations: ['sandboxed_python'],
    inputs: { min: 1, max: 2 },
    outputs: { min: 1, max: 2 },
    compatibilityRequirements: 'Isolated worker subprocess runtime',
    officialPackageUrl: null,
    documentationUrl: 'https://docs.python.org/3/',
    defaultConfig: { code: 'def transform(df):\n    return df', timeoutSec: 60 },
    configFields: [
      { key: 'code', label: 'Transform Function', type: 'python', required: true, group: 'specific' },
      { key: 'timeoutSec', label: 'Timeout (s)', type: 'number', defaultValue: 60, group: 'advanced' },
    ],
  },
  ...[
    { id: 'tr_select_columns', name: 'Select Columns', short: 'Keep only specified columns from upstream stream.', key: 'columns', label: 'Columns (comma-separated)' },
    { id: 'tr_rename_columns', name: 'Rename Columns', short: 'Rename fields using JSON mapping.', key: 'mapping', label: 'Rename Map (JSON)' },
    { id: 'tr_filter_rows', name: 'Filter Rows', short: 'Filter records using predicate expression.', key: 'condition', label: 'Filter Predicate' },
    { id: 'tr_sort', name: 'Sort', short: 'Sort dataset by one or more columns.', key: 'orderBy', label: 'Sort Columns' },
    { id: 'tr_drop_duplicates', name: 'Drop Duplicates', short: 'Deduplicate rows on key columns (first/last).', key: 'subset', label: 'Key Columns' },
    { id: 'tr_cast_types', name: 'Cast Data Types', short: 'Safe columnar cast with quarantine routing on invalid rows.', key: 'castMap', label: 'Type Map (JSON)' },
    { id: 'tr_calc_column', name: 'Add Calculated Column', short: 'Derive new column via vectorized expression.', key: 'expression', label: 'Expression' },
    { id: 'tr_join', name: 'Join', short: 'Join two datasets (inner, left, right, full).', key: 'joinKeys', label: 'Join Keys' },
    { id: 'tr_union', name: 'Union', short: 'Vertically combine compatible upstream schemas.', key: 'mode', label: 'Union Mode (all/distinct)' },
    { id: 'tr_aggregate', name: 'Aggregate', short: 'Compute global metrics (SUM, COUNT, MIN, MAX, AVG).', key: 'aggregations', label: 'Aggregations (JSON)' },
    { id: 'tr_group_by', name: 'Group By', short: 'Group and aggregate rows by dimension keys.', key: 'groupKeys', label: 'Group Columns' },
    { id: 'tr_pivot', name: 'Pivot', short: 'Reshape rows into columnar matrix.', key: 'pivotColumn', label: 'Pivot Column' },
    { id: 'tr_unpivot', name: 'Unpivot', short: 'Melt wide columns into normalized key-value rows.', key: 'valueColumns', label: 'Value Columns' },
    { id: 'tr_fill_nulls', name: 'Fill Nulls', short: 'Replace missing values with defaults or forward fill.', key: 'fillValue', label: 'Fill Strategy / Value' },
    { id: 'tr_string_ops', name: 'String Operations', short: 'Trim, uppercase, lowercase, regex replace.', key: 'operation', label: 'String Operation' },
    { id: 'tr_date_ops', name: 'Date Operations', short: 'Parse timestamps, truncate dates, compute diffs.', key: 'dateFormat', label: 'Date Format / Part' },
    { id: 'tr_conditional', name: 'Conditional Expressions', short: 'CASE / WHEN branching expressions.', key: 'whenClause', label: 'CASE / WHEN Expression' },
    { id: 'tr_window', name: 'Window Functions', short: 'ROW_NUMBER, RANK, LAG, LEAD, running totals.', key: 'windowSpec', label: 'Window Specification' },
  ].map(
    (item): EtlComponentDefinition => ({
      id: item.id,
      name: item.name,
      category: 'transformations',
      shortDescription: item.short,
      icon: 'SlidersHorizontal',
      packageName: 'polars',
      runtimeKey: 'polars',
      supportedOperations: [item.id.replace('tr_', '')],
      inputs: { min: item.id === 'tr_join' || item.id === 'tr_union' ? 2 : 1, max: item.id === 'tr_join' || item.id === 'tr_union' ? 4 : 1 },
      outputs: { min: 1, max: 3 },
      compatibilityRequirements: 'Vectorized via Polars / DuckDB SQL',
      officialPackageUrl: 'https://pypi.org/project/polars/',
      documentationUrl: 'https://docs.pola.rs/',
      defaultConfig:
        item.id === 'tr_join'
          ? {
              engine: 'polars',
              joinType: 'INNER',
              leftInputId: '',
              rightInputId: '',
              conditions: [{ leftColumn: '', operator: '=', rightColumn: '' }],
              joinKeys: '',
            }
          : { engine: 'polars', [item.key]: '' },
      configFields: [
        {
          key: 'engine',
          label: 'Execution Engine',
          type: 'select',
          defaultValue: 'polars',
          options: [
            { value: 'polars', label: 'Polars (Vectorized)' },
            { value: 'duckdb', label: 'DuckDB SQL' },
            { value: 'pyarrow', label: 'PyArrow Compute' },
          ],
          group: 'specific',
        },
        ...(item.id === 'tr_join'
          ? [
              {
                key: 'joinType',
                label: 'Join Type',
                type: 'select' as const,
                defaultValue: 'INNER',
                options: [
                  { value: 'INNER', label: 'INNER JOIN' },
                  { value: 'LEFT', label: 'LEFT JOIN' },
                  { value: 'RIGHT', label: 'RIGHT JOIN' },
                  { value: 'FULL OUTER', label: 'FULL OUTER JOIN' },
                  { value: 'CROSS', label: 'CROSS JOIN' },
                ],
                group: 'specific' as const,
              },
              { key: 'conditions', label: 'Join Conditions', type: 'json' as const, required: false, group: 'specific' as const },
            ]
          : [{ key: item.key, label: item.label, type: 'text' as const, required: true, group: 'specific' as const }]),
      ],
    }),
  ),
  {
    id: 'tr_timeline',
    name: 'Timeline',
    category: 'transformations',
    shortDescription: 'Organize, filter, and process records based on chronological information.',
    icon: 'GanttChart',
    packageName: 'polars',
    runtimeKey: 'polars',
    supportedOperations: ['timeline', 'chronological_sort', 'time_bucket', 'date_boundary_filter'],
    inputs: { min: 1, max: 1 },
    outputs: { min: 1, max: 3 },
    compatibilityRequirements: 'Vectorized via Polars / Python streaming ETL engine',
    officialPackageUrl: 'https://pypi.org/project/polars/',
    documentationUrl: 'https://docs.pola.rs/',
    defaultConfig: {
      dateColumn: '',
      sortOrder: 'asc',
      interval: 'none',
      groupByInterval: false,
      startDate: '',
      endDate: '',
      nullHandling: 'last',
    },
    configFields: [
      {
        key: 'dateColumn',
        label: 'Date / Time Column',
        type: 'text',
        required: true,
        placeholder: 'created_at',
        helpText: 'Column containing ISO dates or timestamps used for chronological processing.',
        group: 'specific',
      },
      {
        key: 'sortOrder',
        label: 'Chronological Ordering',
        type: 'select',
        defaultValue: 'asc',
        options: [
          { value: 'asc', label: 'Ascending (oldest first)' },
          { value: 'desc', label: 'Descending (newest first)' },
        ],
        group: 'specific',
      },
      {
        key: 'interval',
        label: 'Time Interval / Window',
        type: 'select',
        defaultValue: 'none',
        options: [
          { value: 'none', label: 'None (keep original timestamps)' },
          { value: 'minute', label: 'Minute' },
          { value: 'hour', label: 'Hour' },
          { value: 'day', label: 'Day' },
          { value: 'week', label: 'Week (ISO Monday)' },
          { value: 'month', label: 'Month' },
          { value: 'quarter', label: 'Quarter' },
          { value: 'year', label: 'Year' },
        ],
        helpText: 'Truncates timestamps into a timeline_bucket column when an interval is selected.',
        group: 'specific',
      },
      {
        key: 'groupByInterval',
        label: 'Group Records by Time Interval',
        type: 'boolean',
        defaultValue: false,
        helpText: 'Requires an interval other than None. Emits timeline_bucket and record_count per bucket.',
        group: 'specific',
      },
      {
        key: 'startDate',
        label: 'Start Date Boundary (inclusive)',
        type: 'text',
        placeholder: '2026-01-01',
        helpText: 'Optional ISO 8601 date or timestamp.',
        group: 'specific',
      },
      {
        key: 'endDate',
        label: 'End Date Boundary (inclusive)',
        type: 'text',
        placeholder: '2026-12-31',
        helpText: 'Optional ISO 8601 date or timestamp.',
        group: 'specific',
      },
      {
        key: 'nullHandling',
        label: 'Null / Invalid Date Handling',
        type: 'select',
        defaultValue: 'last',
        options: [
          { value: 'last', label: 'Keep and place last' },
          { value: 'first', label: 'Keep and place first' },
          { value: 'drop', label: 'Drop records' },
          { value: 'quarantine', label: 'Route to quarantine' },
        ],
        group: 'specific',
      },
    ],
  },

  // ======================== DATA QUALITY ========================
  ...[
    { id: 'dq_schema', name: 'Schema Validation', short: 'Validate column presence and order against contract.' },
    { id: 'dq_dtype', name: 'Data Type Validation', short: 'Verify BIGINT, DECIMAL, DATETIME, VARCHAR casts per row.' },
    { id: 'dq_not_null', name: 'Not Null Validation', short: 'Reject or quarantine rows with missing required fields.' },
    { id: 'dq_unique', name: 'Unique Validation', short: 'Ensure uniqueness across single or composite keys.' },
    { id: 'dq_pk', name: 'Primary Key Validation', short: 'Enforce non-null and unique primary key integrity.' },
    { id: 'dq_fk', name: 'Foreign Key Validation', short: 'Check key membership against reference dataset.' },
    { id: 'dq_accepted', name: 'Accepted Values', short: 'Verify column values belong to an allowlist.' },
    { id: 'dq_range', name: 'Numeric Range', short: 'Check min/max bounds for numeric fields.' },
    { id: 'dq_length', name: 'String Length', short: 'Validate minimum and maximum string length.' },
    { id: 'dq_regex', name: 'Regex Validation', short: 'Match string values against regular expression.' },
    { id: 'dq_date', name: 'Date Validation', short: 'Validate ISO/enterprise dates and allowed windows.' },
    { id: 'dq_duplicate', name: 'Duplicate Detection', short: 'Classify duplicate rows without losing audit payload.' },
    { id: 'dq_ref_integrity', name: 'Referential Integrity', short: 'Verify parent-child relational constraints.' },
    { id: 'dq_custom_sql', name: 'Custom SQL Validation', short: 'Run DuckDB SQL assertion rules over batch rows.' },
    { id: 'dq_custom_python', name: 'Custom Python Validation', short: 'Execute isolated Python row validator.' },
    { id: 'dq_error_classify', name: 'Row-Level Error Classification', short: 'Split valid stream from quarantine error stream.' },
  ].map(
    (item): EtlComponentDefinition => ({
      id: item.id,
      name: item.name,
      category: 'data_quality',
      shortDescription: item.short,
      icon: 'ShieldCheck',
      packageName: 'polars',
      runtimeKey: 'polars',
      supportedOperations: ['validate', 'quarantine_split', 'partial_success'],
      inputs: { min: 1, max: 1 },
      outputs: { min: 1, max: 2 },
      compatibilityRequirements: 'Supports valid + quarantine dual routing',
      officialPackageUrl: null,
      documentationUrl: 'https://docs.pola.rs/',
      defaultConfig: {
        targetColumn: '',
        severity: 'error',
        policy: 'continue_and_quarantine',
        maxRejectPercent: 5,
        ruleExpression: '',
      },
      configFields: [
        { key: 'targetColumn', label: 'Target Column', type: 'text', placeholder: 'RequestID', group: 'specific' },
        {
          key: 'severity',
          label: 'Validation Severity',
          type: 'select',
          defaultValue: 'error',
          options: [
            { value: 'error', label: 'Error' },
            { value: 'warning', label: 'Warning' },
            { value: 'info', label: 'Informational' },
          ],
          group: 'specific',
        },
        {
          key: 'policy',
          label: 'Failure Policy',
          type: 'select',
          defaultValue: 'continue_and_quarantine',
          options: [
            { value: 'continue_and_quarantine', label: 'Continue valid rows & quarantine invalid' },
            { value: 'stop_above_threshold', label: 'Stop if rejected rows exceed threshold' },
            { value: 'stop_on_critical', label: 'Stop on critical validation failure' },
            { value: 'continue_with_warnings', label: 'Continue with warnings' },
            { value: 'reject_all_schema_mismatch', label: 'Reject all on incompatible schema' },
          ],
          group: 'specific',
        },
        { key: 'maxRejectPercent', label: 'Max Rejection Threshold (%)', type: 'number', defaultValue: 5, group: 'advanced' },
        { key: 'ruleExpression', label: 'Rule Expression / Expected Type', type: 'text', placeholder: 'BIGINT / DECIMAL(18,2) / >= 0', group: 'specific' },
      ],
    }),
  ),

  // ======================== CUSTOM CODE ========================
  {
    id: 'code_python',
    name: 'Python Code',
    category: 'custom_code',
    shortDescription: 'Sandboxed Python script executed in an isolated worker subprocess.',
    icon: 'Code2',
    packageName: null,
    supportedOperations: ['isolated_subprocess', 'timeout', 'resource_limit'],
    inputs: { min: 1, max: 3 },
    outputs: { min: 1, max: 2 },
    compatibilityRequirements: 'Runs outside API server process in isolated sandbox',
    officialPackageUrl: null,
    documentationUrl: 'https://docs.python.org/3/',
    defaultConfig: {
      code: 'def process(inputs):\n    df = inputs["input_0"]\n    return df',
      timeoutSec: 60,
      memoryLimitMb: 512,
      allowedPackages: 'polars,pyarrow',
    },
    configFields: [
      { key: 'code', label: 'Python Script', type: 'python', required: true, group: 'specific' },
      { key: 'timeoutSec', label: 'Execution Timeout (s)', type: 'number', defaultValue: 60, group: 'advanced' },
      { key: 'memoryLimitMb', label: 'Memory Limit (MB)', type: 'number', defaultValue: 512, group: 'advanced' },
      { key: 'allowedPackages', label: 'Allowed Packages', type: 'text', defaultValue: 'polars,pyarrow', group: 'advanced' },
    ],
  },
  {
    id: 'code_sql',
    name: 'SQL Code',
    category: 'custom_code',
    shortDescription: 'Parameterized SQL transformation block.',
    icon: 'FileCode2',
    packageName: 'duckdb',
    runtimeKey: 'duckdb',
    supportedOperations: ['sql_query', 'read_only_check'],
    inputs: { min: 1, max: 4 },
    outputs: { min: 1, max: 2 },
    compatibilityRequirements: 'DuckDB or target SQL dialect',
    officialPackageUrl: 'https://pypi.org/project/duckdb/',
    documentationUrl: 'https://duckdb.org/docs/',
    defaultConfig: { sql: 'SELECT * FROM input_0', dialect: 'duckdb' },
    configFields: [
      { key: 'sql', label: 'SQL Code', type: 'sql', required: true, group: 'specific' },
      { key: 'dialect', label: 'SQL Dialect', type: 'select', defaultValue: 'duckdb', options: [{ value: 'duckdb', label: 'DuckDB' }, { value: 'postgresql', label: 'PostgreSQL' }, { value: 'clickhouse', label: 'ClickHouse' }, { value: 'tsql', label: 'SQL Server T-SQL' }], group: 'specific' },
    ],
  },
  {
    id: 'code_polars_expr',
    name: 'Polars Expression',
    category: 'custom_code',
    shortDescription: 'Declarative Polars expression list compiled lazily.',
    icon: 'Zap',
    packageName: 'polars',
    runtimeKey: 'polars',
    supportedOperations: ['polars_expr'],
    inputs: { min: 1, max: 1 },
    outputs: { min: 1, max: 2 },
    compatibilityRequirements: 'Polars >= 1.0',
    officialPackageUrl: 'https://pypi.org/project/polars/',
    documentationUrl: 'https://docs.pola.rs/',
    defaultConfig: { expression: 'pl.col("Amount").cast(pl.Float64, strict=False).alias("Amount")' },
    configFields: [
      { key: 'expression', label: 'Polars Expression', type: 'python', required: true, group: 'specific' },
    ],
  },
  {
    id: 'code_package',
    name: 'Custom Python Package',
    category: 'custom_code',
    shortDescription: 'Invoke an approved custom Python package entrypoint.',
    icon: 'Package',
    packageName: null,
    supportedOperations: ['plugin_entrypoint'],
    inputs: { min: 1, max: 2 },
    outputs: { min: 1, max: 2 },
    compatibilityRequirements: 'Package must be approved in Runtime & Components',
    officialPackageUrl: null,
    documentationUrl: 'https://packaging.python.org/',
    defaultConfig: { packageName: '', entrypoint: 'run', configJson: '{}' },
    configFields: [
      { key: 'packageName', label: 'Approved Package Name', type: 'text', required: true, group: 'specific' },
      { key: 'entrypoint', label: 'Entrypoint Function', type: 'text', defaultValue: 'run', group: 'specific' },
      { key: 'configJson', label: 'Arguments (JSON)', type: 'json', defaultValue: '{}', group: 'advanced' },
    ],
  },

  // ======================== DESTINATIONS ========================
  {
    id: 'dst_parquet',
    name: 'Parquet',
    category: 'destinations',
    shortDescription: 'Write partitioned Snappy/ZSTD/Gzip Parquet datasets for staging or lakehouse.',
    icon: 'HardDriveDownload',
    packageName: 'pyarrow',
    runtimeKey: 'pyarrow',
    supportedOperations: ['append', 'overwrite', 'partition', 'zstd', 'snappy', 'gzip'],
    supportedOutputStrategies: ['file_parquet'],
    inputs: { min: 1, max: 2 },
    outputs: { min: 0, max: 1 },
    compatibilityRequirements: 'PyArrow Parquet writer',
    officialPackageUrl: 'https://pypi.org/project/pyarrow/',
    documentationUrl: 'https://arrow.apache.org/docs/python/parquet.html',
    defaultConfig: { outputDirectory: '/data/staging', fileNaming: 'part-{index}-{execution_id}.parquet', compression: 'zstd', writeMode: 'overwrite', preserveSchema: true, maxFileSizeMb: 256 },
    configFields: PARQUET_DEST_FIELDS,
  },
  {
    id: 'dst_csv',
    name: 'CSV',
    category: 'destinations',
    shortDescription: 'Export validated datasets as delimited CSV files.',
    icon: 'FileOutput',
    packageName: 'polars',
    runtimeKey: 'polars',
    supportedOperations: ['overwrite', 'append'],
    supportedOutputStrategies: ['file_parquet'],
    inputs: { min: 1, max: 1 },
    outputs: { min: 0, max: 0 },
    compatibilityRequirements: 'Polars CSV writer',
    officialPackageUrl: 'https://pypi.org/project/polars/',
    documentationUrl: 'https://docs.pola.rs/',
    defaultConfig: { outputDirectory: '/data/exports', delimiter: ',', includeHeader: true },
    configFields: [
      { key: 'outputDirectory', label: 'Output Path', type: 'text', required: true, group: 'specific' },
      { key: 'delimiter', label: 'Delimiter', type: 'text', defaultValue: ',', group: 'specific' },
      { key: 'includeHeader', label: 'Include Header Row', type: 'boolean', defaultValue: true, group: 'specific' },
    ],
  },
  ...[
    { id: 'dst_clickhouse', name: 'ClickHouse', conn: 'clickhouse', pkg: 'clickhouse-connect', url: 'https://pypi.org/project/clickhouse-connect/' },
    { id: 'dst_sqlserver', name: 'SQL Server', conn: 'sqlserver', pkg: 'pyodbc', url: 'https://pypi.org/project/pyodbc/' },
    { id: 'dst_postgresql', name: 'PostgreSQL', conn: 'postgresql', pkg: 'adbc-driver-postgresql', url: 'https://pypi.org/project/adbc-driver-postgresql/' },
    { id: 'dst_mysql', name: 'MySQL', conn: 'mysql', pkg: 'pyodbc', url: 'https://pypi.org/project/pyodbc/' },
    { id: 'dst_duckdb', name: 'DuckDB', conn: 'duckdb', pkg: 'duckdb', url: 'https://pypi.org/project/duckdb/' },
  ].map(
    (item): EtlComponentDefinition => ({
      id: item.id,
      name: item.name,
      category: 'destinations',
      shortDescription: `Load directly into ${item.name} or stage via Parquet.`,
      icon: 'DatabaseZap',
      packageName: item.pkg,
      supportedOperations: ['append', 'replace', 'truncate_reload', 'upsert', 'batch_insert'],
      supportedOutputStrategies: ['direct_warehouse', 'file_parquet'],
      inputs: { min: 1, max: 2 },
      outputs: { min: 0, max: 0 },
      compatibilityRequirements: `Registered ${item.conn} connection`,
      officialPackageUrl: item.url,
      documentationUrl: 'https://docs.pola.rs/',
      requiresConnection: true,
      connectionType: item.conn,
      defaultConfig: { outputStrategy: 'direct_warehouse', writeMode: 'upsert', createTableIfNotExists: true, batchSize: 50000, useTransaction: true, retryCount: 3 },
      configFields: WAREHOUSE_DEST_FIELDS,
    }),
  ),

  // ======================== UTILITIES ========================
  {
    id: 'util_quarantine_sink',
    name: 'Quarantine Sink',
    category: 'utilities',
    shortDescription: 'Persist rejected records with original payload & error metadata for correction.',
    icon: 'ArchiveX',
    packageName: null,
    supportedOperations: ['quarantine_store', 'jsonb_payload', 'parquet_overflow'],
    inputs: { min: 1, max: 4 },
    outputs: { min: 0, max: 0 },
    compatibilityRequirements: 'PostgreSQL quarantined_records table',
    officialPackageUrl: null,
    documentationUrl: 'https://www.postgresql.org/docs/',
    defaultConfig: { storageMode: 'postgres_jsonb', spillToParquetAboveKb: 64 },
    configFields: [
      { key: 'storageMode', label: 'Payload Storage', type: 'select', defaultValue: 'postgres_jsonb', options: [{ value: 'postgres_jsonb', label: 'PostgreSQL JSONB + Parquet Overflow' }, { value: 'parquet_only', label: 'Parquet Only' }], group: 'specific' },
      { key: 'spillToParquetAboveKb', label: 'Spill to Parquet Above (KB)', type: 'number', defaultValue: 64, group: 'advanced' },
    ],
  },
  {
    id: 'util_checkpoint',
    name: 'Checkpoint & Reconciliation',
    category: 'utilities',
    shortDescription: 'Verify source/target row counts before committing monotonic watermark.',
    icon: 'CheckSquare',
    packageName: null,
    supportedOperations: ['reconcile', 'watermark_guard'],
    inputs: { min: 1, max: 2 },
    outputs: { min: 0, max: 1 },
    compatibilityRequirements: 'Built into Python ExecutionEngine',
    officialPackageUrl: null,
    documentationUrl: 'https://docs.pola.rs/',
    defaultConfig: { toleranceRows: 0, blockWatermarkOnMismatch: true },
    configFields: [
      { key: 'toleranceRows', label: 'Tolerance Rows', type: 'number', defaultValue: 0, group: 'specific' },
      { key: 'blockWatermarkOnMismatch', label: 'Block Watermark on Mismatch', type: 'boolean', defaultValue: true, group: 'specific' },
    ],
  },
  {
    id: 'util_notify',
    name: 'Execution Alert',
    category: 'utilities',
    shortDescription: 'Emit notification on completion, warning, or quarantine threshold.',
    icon: 'Bell',
    packageName: null,
    supportedOperations: ['alert_dispatch'],
    inputs: { min: 1, max: 2 },
    outputs: { min: 0, max: 0 },
    compatibilityRequirements: 'Configured alert channel',
    officialPackageUrl: null,
    documentationUrl: 'https://api.slack.com/messaging/webhooks',
    defaultConfig: { triggerOn: 'warning_or_failure', channel: 'default' },
    configFields: [
      { key: 'triggerOn', label: 'Trigger Condition', type: 'select', defaultValue: 'warning_or_failure', options: [{ value: 'warning_or_failure', label: 'Warning or Failure' }, { value: 'failure_only', label: 'Failure Only' }, { value: 'always', label: 'Always' }], group: 'specific' },
      { key: 'channel', label: 'Alert Channel', type: 'text', defaultValue: 'default', group: 'specific' },
    ],
  },
];

export const CATEGORY_LABELS: Record<ComponentCategory, string> = {
  sources: 'Sources',
  transformations: 'Transformations',
  data_quality: 'Data Quality',
  custom_code: 'Custom Code',
  destinations: 'Destinations',
  utilities: 'Utilities',
};

export function getComponentById(id: string): EtlComponentDefinition | undefined {
  return COMPONENT_REGISTRY.find((c) => c.id === id);
}

export function getSourceComponentByConnectionType(connectionType?: string | null): EtlComponentDefinition | undefined {
  if (!connectionType) return undefined;
  const normalized = connectionType.toLowerCase();
  return COMPONENT_REGISTRY.find(
    (c) => c.category === 'sources' && c.connectionType?.toLowerCase() === normalized,
  );
}

export function getSupportedDriversForComponent(componentId: string): Array<{ value: string; label: string }> {
  const def = getComponentById(componentId);
  if (!def?.supportedDrivers || def.supportedDrivers.length === 0) return [];
  return def.supportedDrivers.map((d) => EXTRACTION_DRIVER_OPTIONS[d] ?? { value: d, label: d });
}

export function getSupportedExtractionModesForComponent(componentId: string): Array<{ value: string; label: string }> {
  const def = getComponentById(componentId);
  const modes = def?.supportedExtractionModes ?? [];
  return modes.map((m) => EXTRACTION_MODE_OPTIONS[m] ?? { value: m, label: m });
}

export function compareSemver(a: string | null | undefined, b: string | null | undefined): number {
  if (!a || !b) return 0;
  const pa = a.replace(/^v/i, '').split('.').map((p) => Number.parseInt(p, 10) || 0);
  const pb = b.replace(/^v/i, '').split('.').map((p) => Number.parseInt(p, 10) || 0);
  const len = Math.max(pa.length, pb.length, 3);
  for (let i = 0; i < len; i += 1) {
    const va = pa[i] ?? 0;
    const vb = pb[i] ?? 0;
    if (va < vb) return -1;
    if (va > vb) return 1;
  }
  return 0;
}

export function isUpdateAvailable(installed: string | null, latest: string | null): boolean {
  if (!installed || !latest) return false;
  return compareSemver(installed, latest) < 0;
}
