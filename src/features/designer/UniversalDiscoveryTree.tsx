import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Columns3,
  Database,
  Eye,
  FolderTree,
  KeyRound,
  Layers,
  Loader2,
  RefreshCw,
  Search,
  Table2,
  Terminal,
  X,
} from 'lucide-react';
import { apiRequest } from '../../shared/api/client';
import type { DiscoveryObjectType } from '../../shared/types/platform';
import { normalizeConnectorType, ObjectTypeIcon } from '../../shared/ui/ConnectorIcon';

export interface DiscoveredTreeObject {
  objectId?: string;
  schema: string;
  name: string;
  objectType: DiscoveryObjectType;
  rowCountEstimate?: number | null;
}

export interface DiscoveredTreeColumn {
  name: string;
  dataType: string;
  nullable: boolean;
  isPrimaryKey: boolean;
  ordinal: number;
}

export interface EngineCapabilities {
  supportsSchemas: boolean;
  supportsTables: boolean;
  supportsViews: boolean;
  supportsProcedures: boolean;
  supportsColumns: boolean;
  objectTypes: Array<'table' | 'view' | 'stored_procedure'>;
}

export function getEngineCapabilities(connectorType?: string | null): EngineCapabilities {
  const norm = normalizeConnectorType(connectorType);
  if (norm === 'clickhouse') {
    return {
      supportsSchemas: false,
      supportsTables: true,
      supportsViews: true,
      supportsProcedures: false,
      supportsColumns: true,
      objectTypes: ['table', 'view'],
    };
  }
  if (norm === 'duckdb') {
    return {
      supportsSchemas: true,
      supportsTables: true,
      supportsViews: true,
      supportsProcedures: false,
      supportsColumns: true,
      objectTypes: ['table', 'view'],
    };
  }
  return {
    supportsSchemas: true,
    supportsTables: true,
    supportsViews: true,
    supportsProcedures: true,
    supportsColumns: true,
    objectTypes: ['table', 'view', 'stored_procedure'],
  };
}

function objKey(obj: { schema: string; name: string }): string {
  return obj.schema ? `${obj.schema}.${obj.name}` : obj.name;
}

function normObjType(type?: unknown): DiscoveryObjectType {
  const raw = String(type ?? 'table').toLowerCase();
  if (raw === 'stored_procedure' || raw === 'procedure' || raw === 'sp') return 'stored_procedure';
  if (raw === 'materialized_view') return 'materialized_view';
  if (raw === 'view') return 'view';
  return 'table';
}

function groupLabel(type: 'table' | 'view' | 'stored_procedure'): string {
  if (type === 'stored_procedure') return 'Procedures';
  if (type === 'view') return 'Views';
  return 'Tables';
}

function GroupIcon({ type }: { type: 'table' | 'view' | 'stored_procedure' }) {
  if (type === 'stored_procedure') return <Terminal className="w-3 h-3 text-amber-600 dark:text-amber-400 shrink-0" />;
  if (type === 'view') return <Eye className="w-3 h-3 text-violet-600 dark:text-violet-400 shrink-0" />;
  return <Table2 className="w-3 h-3 text-blue-600 dark:text-blue-400 shrink-0" />;
}

/* ============================================================================
   Source Universal Discovery Tree
   Database → Tables / Views / Procedures → Schema → Object → Columns (lazy)
   ============================================================================ */

export interface SourceDiscoveryTreeProps {
  connectionId: string;
  connectorType?: string | null;
  database: string;
  databases: string[];
  dbSource: 'worker' | 'catalog' | 'connection' | 'none';
  dbLoading: boolean;
  dbNotice: string | null;
  onSelectDatabase: (db: string) => void;
  onRefreshDatabases: () => void;
  objects: DiscoveredTreeObject[];
  objSource: 'worker' | 'catalog' | 'none';
  objLoading: boolean;
  objNotice: string | null;
  onRefreshObjects: () => void;
  selectedObjects: Record<string, DiscoveredTreeObject>;
  onToggleObject: (obj: DiscoveredTreeObject) => void;
  onSelectAllVisible: (objs: DiscoveredTreeObject[]) => void;
  onClearSelected: () => void;
  onAddManual: (obj: DiscoveredTreeObject) => void;
}

export function SourceDiscoveryTree({
  connectionId,
  connectorType,
  database,
  databases,
  dbSource,
  dbLoading,
  dbNotice,
  onSelectDatabase,
  onRefreshDatabases,
  objects,
  objSource,
  objLoading,
  objNotice,
  onRefreshObjects,
  selectedObjects,
  onToggleObject,
  onSelectAllVisible,
  onClearSelected,
  onAddManual,
}: SourceDiscoveryTreeProps) {
  const caps = useMemo(() => getEngineCapabilities(connectorType), [connectorType]);
  const [search, setSearch] = useState('');
  const [dbSearch, setDbSearch] = useState('');
  const [colSearch, setColSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | 'table' | 'view' | 'stored_procedure'>('all');

  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({
    table: true,
    view: false,
    stored_procedure: false,
  });
  const [expandedSchemas, setExpandedSchemas] = useState<Record<string, boolean>>({});
  const [expandedObjects, setExpandedObjects] = useState<Record<string, boolean>>({});
  const [columnCache, setColumnCache] = useState<Record<string, DiscoveredTreeColumn[]>>({});
  const [columnLoading, setColumnLoading] = useState<Record<string, boolean>>({});
  const [columnError, setColumnError] = useState<Record<string, string>>({});

  const [manualName, setManualName] = useState('');
  const [manualSchema, setManualSchema] = useState('');
  const [manualType, setManualType] = useState<'table' | 'view' | 'stored_procedure'>('table');

  useEffect(() => {
    setExpandedSchemas({});
    setExpandedObjects({});
    setColumnCache({});
    setColumnError({});
    setTypeFilter('all');
  }, [connectionId, database]);

  const loadObjectColumns = useCallback(
    async (obj: DiscoveredTreeObject) => {
      const key = objKey(obj);
      if (columnCache[key] || columnLoading[key]) return;
      if (obj.objectType === 'stored_procedure') return;
      setColumnLoading((prev) => ({ ...prev, [key]: true }));
      setColumnError((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
      try {
        const query = new URLSearchParams({ database, table: obj.name });
        if (obj.schema) query.set('schema', obj.schema);
        const res = await apiRequest<{
          configured: boolean;
          columns: Array<{
            name: string;
            dataType: string;
            nullable: boolean;
            isPrimaryKey?: boolean;
            primaryKey?: boolean;
            ordinal?: number;
            ordinalPosition?: number;
          }>;
          error?: string;
        }>(`/connections/${connectionId}/objects/${encodeURIComponent(key)}/columns?${query.toString()}`);
        setColumnCache((prev) => ({
          ...prev,
          [key]: (res.columns ?? []).map((c, idx) => ({
            name: c.name,
            dataType: c.dataType,
            nullable: Boolean(c.nullable),
            isPrimaryKey: Boolean(c.isPrimaryKey ?? c.primaryKey),
            ordinal: Number(c.ordinal ?? c.ordinalPosition ?? idx + 1),
          })),
        }));
        if (!res.configured && res.error) {
          setColumnError((prev) => ({ ...prev, [key]: res.error! }));
        }
      } catch (err) {
        setColumnError((prev) => ({
          ...prev,
          [key]: err instanceof Error ? err.message : 'Unable to load columns.',
        }));
      } finally {
        setColumnLoading((prev) => ({ ...prev, [key]: false }));
      }
    },
    [columnCache, columnLoading, connectionId, database],
  );

  const toggleObjectExpand = (obj: DiscoveredTreeObject) => {
    const key = objKey(obj);
    const nextOpen = !expandedObjects[key];
    setExpandedObjects((prev) => ({ ...prev, [key]: nextOpen }));
    if (nextOpen && !columnCache[key]) {
      void loadObjectColumns(obj);
    }
  };

  // Filter objects supported by this engine and matching search/type
  const filteredDatabases = useMemo(
    () => databases.filter((db) => db.toLowerCase().includes(dbSearch.trim().toLowerCase())),
    [databases, dbSearch],
  );

  const filteredObjects = useMemo(() => {
    const q = search.trim().toLowerCase();
    const cq = colSearch.trim().toLowerCase();
    return objects.filter((raw) => {
      const t = normObjType(raw.objectType);
      const bucket: 'table' | 'view' | 'stored_procedure' =
        t === 'stored_procedure' ? 'stored_procedure' : t === 'view' || t === 'materialized_view' ? 'view' : 'table';
      if (!caps.objectTypes.includes(bucket)) return false;
      if (typeFilter !== 'all' && bucket !== typeFilter) return false;
      if (q) {
        const hay = `${raw.schema}.${raw.name} ${raw.name} ${t}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (cq) {
        const cols = columnCache[objKey(raw)];
        if (cols && !cols.some((c) => c.name.toLowerCase().includes(cq) || c.dataType.toLowerCase().includes(cq))) {
          return false;
        }
      }
      return true;
    });
  }, [objects, caps.objectTypes, typeFilter, search, colSearch, columnCache]);

  const groupedTree = useMemo(() => {
    const result = new Map<'table' | 'view' | 'stored_procedure', Map<string, DiscoveredTreeObject[]>>();
    for (const type of caps.objectTypes) {
      result.set(type, new Map());
    }
    for (const obj of filteredObjects) {
      const t = normObjType(obj.objectType);
      const bucket: 'table' | 'view' | 'stored_procedure' =
        t === 'stored_procedure' ? 'stored_procedure' : t === 'view' || t === 'materialized_view' ? 'view' : 'table';
      const schemaMap = result.get(bucket);
      if (!schemaMap) continue;
      const schemaKey = caps.supportsSchemas ? obj.schema || 'default' : '';
      const arr = schemaMap.get(schemaKey) ?? [];
      arr.push(obj);
      schemaMap.set(schemaKey, arr);
    }
    return result;
  }, [caps.objectTypes, caps.supportsSchemas, filteredObjects]);

  const isSearching = Boolean(search.trim() || colSearch.trim());
  const selectedCount = Object.keys(selectedObjects).length;

  const submitManual = () => {
    const name = manualName.trim();
    if (!name) return;
    onAddManual({
      schema: caps.supportsSchemas ? manualSchema.trim() : '',
      name,
      objectType: manualType,
    });
    setManualName('');
    setManualSchema('');
  };

  return (
    <div className="space-y-3 text-xs">
      {/* Database selector */}
      <section className="space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-[11px] font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-300 inline-flex items-center gap-1.5">
            <Database className="w-3 h-3 text-slate-400" />
            Database
          </h3>
          <button
            type="button"
            disabled={!connectionId || dbLoading}
            onClick={onRefreshDatabases}
            className="inline-flex items-center gap-1 text-[10.5px] text-violet-700 dark:text-violet-400 hover:underline disabled:opacity-40 cursor-pointer"
          >
            <RefreshCw className={`w-2.5 h-2.5 ${dbLoading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>

        {databases.length > 0 ? (
          <div className="space-y-1">
            {databases.length > 5 && (
              <div className="relative">
                <Search className="w-3 h-3 text-slate-400 absolute start-2 top-1/2 -translate-y-1/2" />
                <input
                  type="search"
                  placeholder="Search databases..."
                  value={dbSearch}
                  onChange={(e) => setDbSearch(e.target.value)}
                  className="w-full ps-6 pe-2 py-1 text-[11px] rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                />
              </div>
            )}
            <select
              aria-label="Select database"
              value={database}
              onChange={(e) => onSelectDatabase(e.target.value)}
              className="w-full h-8 px-2 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
            >
              <option value="">Select database...</option>
              {filteredDatabases.map((db) => (
                <option key={db} value={db}>
                  {db}
                </option>
              ))}
            </select>
            {dbSource === 'catalog' && (
              <p className="text-[10px] text-slate-500">From synced metadata catalog.</p>
            )}
          </div>
        ) : (
          <input
            aria-label="Database name"
            dir="ltr"
            disabled={!connectionId}
            value={database}
            onChange={(e) => onSelectDatabase(e.target.value)}
            placeholder={connectionId ? 'Enter database name...' : 'Select a connection first'}
            className="w-full h-8 px-2 text-xs font-mono rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 disabled:opacity-50"
          />
        )}
        {dbNotice && connectionId && (
          <p className="text-[10.5px] text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/60 rounded-md px-2 py-1">
            {dbNotice}
          </p>
        )}
      </section>

      {/* Structured Tree Browser */}
      <section className="space-y-2 pt-3 border-t border-slate-100 dark:border-slate-800">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-[11px] font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-300 inline-flex items-center gap-1.5">
            <FolderTree className="w-3 h-3 text-slate-400" />
            Explorer ({selectedCount} selected)
          </h3>
          <div className="flex items-center gap-2">
            {selectedCount > 0 && (
              <button
                type="button"
                onClick={onClearSelected}
                className="text-[10.5px] text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 hover:underline cursor-pointer"
              >
                Clear
              </button>
            )}
            <button
              type="button"
              disabled={!connectionId || !database || objLoading}
              onClick={onRefreshObjects}
              className="inline-flex items-center gap-1 text-[10.5px] text-violet-700 dark:text-violet-400 hover:underline disabled:opacity-40 cursor-pointer"
            >
              <RefreshCw className={`w-2.5 h-2.5 ${objLoading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>
        </div>

        {!connectionId || !database ? (
          <div className="rounded-lg border border-dashed border-slate-200 dark:border-slate-800 px-3 py-4 text-center text-[11px] text-slate-500">
            Select a connection and database to explore objects and columns.
          </div>
        ) : (
          <>
            {/* Search & Engine-aware type chips */}
            <div className="space-y-1.5">
              <div className="flex items-center gap-1.5">
                <div className="relative flex-1">
                  <Search className="w-3 h-3 text-slate-400 absolute start-2 top-1/2 -translate-y-1/2" />
                  <input
                    type="search"
                    placeholder={`Search ${caps.supportsSchemas ? 'schema or ' : ''}object...`}
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    className="w-full ps-6 pe-2 py-1 text-[11px] rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 focus:outline-none focus:ring-1 focus:ring-violet-600"
                  />
                </div>
                <select
                  aria-label="Object type filter"
                  value={typeFilter}
                  onChange={(e) => setTypeFilter(e.target.value as 'all' | 'table' | 'view' | 'stored_procedure')}
                  className="px-1.5 py-1 text-[11px] rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  <option value="all">All</option>
                  {caps.supportsTables && <option value="table">Tables</option>}
                  {caps.supportsViews && <option value="view">Views</option>}
                  {caps.supportsProcedures && <option value="stored_procedure">Procedures</option>}
                </select>
              </div>
              {Object.keys(columnCache).length > 0 && (
                <div className="relative">
                  <Columns3 className="w-3 h-3 text-slate-400 absolute start-2 top-1/2 -translate-y-1/2" />
                  <input
                    type="search"
                    placeholder="Filter loaded columns..."
                    value={colSearch}
                    onChange={(e) => setColSearch(e.target.value)}
                    className="w-full ps-6 pe-2 py-1 text-[10.5px] rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 focus:outline-none focus:ring-1 focus:ring-violet-600"
                  />
                </div>
              )}
            </div>

            {objLoading ? (
              <div className="flex items-center justify-center gap-2 py-6 text-[11px] text-slate-500">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                Discovering {database}...
              </div>
            ) : filteredObjects.length > 0 ? (
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 overflow-hidden bg-surface">
                <div className="px-2.5 py-1 bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between text-[10.5px] text-slate-500">
                  <span className="inline-flex items-center gap-1 font-mono truncate">
                    <Database className="w-2.5 h-2.5 text-slate-400" />
                    {database}
                    <span className="font-sans text-slate-400">· {filteredObjects.length}</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => onSelectAllVisible(filteredObjects)}
                    className="text-violet-700 dark:text-violet-400 hover:underline cursor-pointer shrink-0"
                  >
                    Select all
                  </button>
                </div>

                <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/70">
                  {caps.objectTypes.map((bucket) => {
                    if (typeFilter !== 'all' && typeFilter !== bucket) return null;
                    const schemaMap = groupedTree.get(bucket);
                    const totalInBucket = schemaMap
                      ? Array.from(schemaMap.values()).reduce((sum, list) => sum + list.length, 0)
                      : 0;
                    if (!schemaMap || totalInBucket === 0) return null;

                    const groupOpen = isSearching || Boolean(expandedGroups[bucket]);
                    return (
                      <div key={bucket}>
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedGroups((prev) => ({ ...prev, [bucket]: !prev[bucket] }))
                          }
                          className="w-full px-2 py-1.5 flex items-center gap-1.5 text-start bg-slate-50/70 dark:bg-slate-900/60 hover:bg-slate-100 dark:hover:bg-slate-800/60 transition-colors cursor-pointer"
                        >
                          {groupOpen ? (
                            <ChevronDown className="w-3 h-3 text-slate-400 shrink-0" />
                          ) : (
                            <ChevronRight className="w-3 h-3 text-slate-400 shrink-0" />
                          )}
                          <GroupIcon type={bucket} />
                          <span className="text-[11px] font-semibold text-slate-800 dark:text-slate-200 flex-1">
                            {groupLabel(bucket)}
                          </span>
                          <span className="text-[10px] font-mono text-slate-400">{totalInBucket}</span>
                        </button>

                        {groupOpen && (
                          <div className="divide-y divide-slate-100/70 dark:divide-slate-800/50">
                            {Array.from(schemaMap.entries())
                              .sort(([a], [b]) => a.localeCompare(b))
                              .map(([schemaName, list]) => {
                                const schemaKey = `${bucket}:${schemaName}`;
                                const showSchemaHeader = caps.supportsSchemas && Boolean(schemaName);
                                const schemaOpen = !showSchemaHeader || isSearching || (expandedSchemas[schemaKey] ?? true);

                                return (
                                  <div key={schemaKey}>
                                    {showSchemaHeader && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setExpandedSchemas((prev) => ({
                                            ...prev,
                                            [schemaKey]: !(prev[schemaKey] ?? true),
                                          }))
                                        }
                                        className="w-full ps-5 pe-2 py-1 flex items-center gap-1.5 text-start hover:bg-slate-50 dark:hover:bg-slate-800/40 cursor-pointer"
                                      >
                                        {schemaOpen ? (
                                          <ChevronDown className="w-2.5 h-2.5 text-slate-400 shrink-0" />
                                        ) : (
                                          <ChevronRight className="w-2.5 h-2.5 text-slate-400 shrink-0" />
                                        )}
                                        <Layers className="w-2.5 h-2.5 text-slate-400 shrink-0" />
                                        <span className="text-[10.5px] font-mono text-slate-600 dark:text-slate-300 flex-1 truncate">
                                          {schemaName}
                                        </span>
                                        <span className="text-[9.5px] font-mono text-slate-400">{list.length}</span>
                                      </button>
                                    )}

                                    {schemaOpen &&
                                      list.map((obj) => {
                                        const key = objKey(obj);
                                        const checked = Boolean(selectedObjects[key]);
                                        const objOpen = Boolean(expandedObjects[key]);
                                        const cols = columnCache[key];
                                        const loadingCols = Boolean(columnLoading[key]);
                                        const errCols = columnError[key];
                                        const canExpandCols =
                                          caps.supportsColumns && obj.objectType !== 'stored_procedure';
                                        const visibleCols = cols
                                          ? cols.filter(
                                              (c) =>
                                                !colSearch.trim() ||
                                                c.name.toLowerCase().includes(colSearch.trim().toLowerCase()) ||
                                                c.dataType.toLowerCase().includes(colSearch.trim().toLowerCase()),
                                            )
                                          : [];

                                        return (
                                          <div
                                            key={key}
                                            className={checked ? 'bg-violet-50/60 dark:bg-violet-950/25' : ''}
                                          >
                                            <div
                                              className={`flex items-center gap-1.5 pe-2 py-1 hover:bg-slate-50 dark:hover:bg-slate-800/40 ${
                                                showSchemaHeader ? 'ps-8' : 'ps-5'
                                              }`}
                                            >
                                              {canExpandCols ? (
                                                <button
                                                  type="button"
                                                  onClick={() => toggleObjectExpand(obj)}
                                                  aria-label={`Toggle columns for ${obj.name}`}
                                                  className="p-0.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer shrink-0"
                                                >
                                                  {objOpen ? (
                                                    <ChevronDown className="w-2.5 h-2.5" />
                                                  ) : (
                                                    <ChevronRight className="w-2.5 h-2.5" />
                                                  )}
                                                </button>
                                              ) : (
                                                <span className="w-3.5 shrink-0" />
                                              )}
                                              <input
                                                type="checkbox"
                                                checked={checked}
                                                onChange={() => onToggleObject(obj)}
                                                className="rounded border-slate-300 text-violet-700 focus:ring-violet-600 shrink-0"
                                              />
                                              <ObjectTypeIcon objectType={obj.objectType} className="w-3 h-3 shrink-0" />
                                              <button
                                                type="button"
                                                onClick={() => onToggleObject(obj)}
                                                className="flex-1 min-w-0 text-start text-[11px] font-medium text-slate-900 dark:text-slate-100 truncate cursor-pointer"
                                                title={key}
                                              >
                                                {obj.name}
                                              </button>
                                              {typeof obj.rowCountEstimate === 'number' && obj.rowCountEstimate >= 0 && (
                                                <span className="text-[9.5px] font-mono text-slate-400 shrink-0 tabular-nums">
                                                  {obj.rowCountEstimate.toLocaleString()}
                                                </span>
                                              )}
                                            </div>

                                            {objOpen && canExpandCols && (
                                              <div
                                                className={`pb-1.5 pe-2 space-y-0.5 ${
                                                  showSchemaHeader ? 'ps-14' : 'ps-11'
                                                }`}
                                              >
                                                {loadingCols ? (
                                                  <div className="flex items-center gap-1.5 py-1 text-[10px] text-slate-400">
                                                    <Loader2 className="w-2.5 h-2.5 animate-spin" />
                                                    Loading columns...
                                                  </div>
                                                ) : errCols ? (
                                                  <p className="text-[10px] text-amber-600 dark:text-amber-400 py-0.5">
                                                    {errCols}
                                                  </p>
                                                ) : visibleCols.length === 0 ? (
                                                  <p className="text-[10px] text-slate-400 py-0.5">
                                                    No columns returned.
                                                  </p>
                                                ) : (
                                                  visibleCols.map((col) => (
                                                    <div
                                                      key={col.name}
                                                      className="flex items-center justify-between gap-2 text-[10px] py-0.5"
                                                    >
                                                      <span className="inline-flex items-center gap-1 font-mono text-slate-700 dark:text-slate-300 truncate">
                                                        {col.isPrimaryKey ? (
                                                          <KeyRound className="w-2.5 h-2.5 text-amber-500 shrink-0" />
                                                        ) : (
                                                          <Columns3 className="w-2.5 h-2.5 text-slate-400 shrink-0" />
                                                        )}
                                                        <span className="truncate">{col.name}</span>
                                                      </span>
                                                      <span className="font-mono text-slate-400 shrink-0">
                                                        {col.dataType}
                                                      </span>
                                                    </div>
                                                  ))
                                                )}
                                              </div>
                                            )}
                                          </div>
                                        );
                                      })}
                                  </div>
                                );
                              })}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>

                {objSource === 'catalog' && (
                  <div className="px-2.5 py-1 bg-slate-50 dark:bg-slate-950 border-t border-slate-200 dark:border-slate-800 text-[10px] text-slate-500">
                    Loaded from synced catalog.
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-2">
                {objNotice && (
                  <p className="text-[10.5px] text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/60 rounded-md px-2 py-1.5">
                    {objNotice}
                  </p>
                )}
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-2 space-y-1.5">
                  <p className="text-[10.5px] font-medium text-slate-700 dark:text-slate-300">
                    Add object manually
                  </p>
                  <div className="grid grid-cols-[1fr_88px] gap-1.5">
                    <input
                      type="text"
                      dir="ltr"
                      placeholder="Object name"
                      value={manualName}
                      onChange={(e) => setManualName(e.target.value)}
                      className="px-2 py-1 text-[11px] font-mono rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                    />
                    <select
                      aria-label="Manual object type"
                      value={manualType}
                      onChange={(e) =>
                        setManualType(e.target.value as 'table' | 'view' | 'stored_procedure')
                      }
                      className="px-1 py-1 text-[11px] rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                    >
                      {caps.supportsTables && <option value="table">Table</option>}
                      {caps.supportsViews && <option value="view">View</option>}
                      {caps.supportsProcedures && <option value="stored_procedure">Procedure</option>}
                    </select>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {caps.supportsSchemas && (
                      <input
                        type="text"
                        dir="ltr"
                        placeholder="Schema (optional)"
                        value={manualSchema}
                        onChange={(e) => setManualSchema(e.target.value)}
                        className="flex-1 px-2 py-1 text-[11px] font-mono rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                      />
                    )}
                    <button
                      type="button"
                      disabled={!manualName.trim()}
                      onClick={submitManual}
                      className="px-2.5 py-1 text-[11px] font-medium rounded bg-violet-700 text-white hover:bg-violet-600 disabled:opacity-40 cursor-pointer shrink-0"
                    >
                      Add
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Selected queue summary */}
            {selectedCount > 0 && filteredObjects.length === 0 && (
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800">
                {Object.values(selectedObjects).map((obj) => (
                  <div key={objKey(obj)} className="flex items-center gap-1.5 px-2 py-1 text-[11px]">
                    <ObjectTypeIcon objectType={obj.objectType} className="w-3 h-3 shrink-0" />
                    <span className="flex-1 font-mono truncate">{objKey(obj)}</span>
                    <button
                      type="button"
                      aria-label={`Remove ${obj.name}`}
                      onClick={() => onToggleObject(obj)}
                      className="text-slate-400 hover:text-rose-600 cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
}

/* ============================================================================
   Destination Discovery Helper
   Discovers accessible databases & schemas ONLY — does NOT treat existing
   destination tables as source objects. Explicit target table name + mode.
   ============================================================================ */

export interface DestinationDiscoveryProps {
  connectionId: string;
  connectorType?: string | null;
  database: string;
  schema: string;
  table: string;
  createTableIfNotExists: boolean;
  onChange: (patch: {
    database?: string;
    schema?: string;
    table?: string;
    createTableIfNotExists?: boolean;
  }) => void;
}

export function DestinationDiscovery({
  connectionId,
  connectorType,
  database,
  schema,
  table,
  createTableIfNotExists,
  onChange,
}: DestinationDiscoveryProps) {
  const caps = useMemo(() => getEngineCapabilities(connectorType), [connectorType]);
  const [databases, setDatabases] = useState<string[]>([]);
  const [dbLoading, setDbLoading] = useState(false);
  const [schemas, setSchemas] = useState<string[]>([]);
  const [schemaLoading, setSchemaLoading] = useState(false);
  const [schemaError, setSchemaError] = useState<string | null>(null);
  const [schemaDiscovered, setSchemaDiscovered] = useState(false);
  const [manualSchemaMode, setManualSchemaMode] = useState(false);
  const [existingTables, setExistingTables] = useState<string[]>([]);

  const loadDatabases = useCallback(async () => {
    if (!connectionId) return;
    setDbLoading(true);
    try {
      const res = await apiRequest<{ databases: string[] }>(`/connections/${connectionId}/databases`);
      setDatabases(res.databases ?? []);
    } catch {
      setDatabases([]);
    } finally {
      setDbLoading(false);
    }
  }, [connectionId]);

  const loadSchemas = useCallback(async () => {
    if (!connectionId || !database || !caps.supportsSchemas) {
      setSchemas([]);
      setSchemaError(null);
      setSchemaDiscovered(false);
      return;
    }
    setSchemaLoading(true);
    setSchemaError(null);
    setSchemaDiscovered(false);
    try {
      const params = new URLSearchParams({ database });
      const res = await apiRequest<{
        configured?: boolean;
        source?: string;
        schemas?: string[];
        error?: string;
      }>(`/connections/${connectionId}/schemas?${params.toString()}`);
      const list = [...new Set((res.schemas ?? []).map((s) => String(s).trim()).filter(Boolean))].sort();
      setSchemas(list);
      setSchemaDiscovered(true);
      if (list.length > 0) {
        setManualSchemaMode(false);
      } else if (res.error) {
        setSchemaError(res.error);
      }
    } catch (err) {
      setSchemas([]);
      setSchemaDiscovered(true);
      setSchemaError(err instanceof Error ? err.message : 'Unable to discover schemas.');
    } finally {
      setSchemaLoading(false);
    }
  }, [connectionId, database, caps.supportsSchemas]);

  const loadTableSuggestions = useCallback(async () => {
    if (!connectionId || !database) {
      setExistingTables([]);
      return;
    }
    try {
      const params = new URLSearchParams({ database, type: 'table' });
      const res = await apiRequest<{
        objects: Array<{ schema: string; name: string }>;
      }>(`/connections/${connectionId}/objects?${params.toString()}`);
      const objs = res.objects ?? [];
      const matching = objs
        .filter((o) => !schema || o.schema === schema)
        .map((o) => o.name)
        .sort();
      setExistingTables([...new Set(matching)]);
    } catch {
      setExistingTables([]);
    }
  }, [connectionId, database, schema]);

  useEffect(() => {
    if (connectionId) void loadDatabases();
    else setDatabases([]);
  }, [connectionId, loadDatabases]);

  useEffect(() => {
    if (connectionId && database) void loadSchemas();
    else {
      setSchemas([]);
      setSchemaError(null);
      setSchemaDiscovered(false);
    }
  }, [connectionId, database, loadSchemas]);

  useEffect(() => {
    if (connectionId && database) void loadTableSuggestions();
    else setExistingTables([]);
  }, [connectionId, database, loadTableSuggestions]);

  const schemaOptions = useMemo(() => {
    if (schema && !schemas.includes(schema)) {
      return [schema, ...schemas];
    }
    return schemas;
  }, [schemas, schema]);

  return (
    <div className="space-y-2.5 rounded-lg border border-emerald-200/80 dark:border-emerald-900/60 bg-emerald-50/40 dark:bg-emerald-950/15 p-2.5 text-xs">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[10.5px] font-semibold uppercase tracking-wide text-emerald-700 dark:text-emerald-300 inline-flex items-center gap-1">
          <Database className="w-3 h-3" />
          Target Location
        </span>
        <button
          type="button"
          disabled={!connectionId || dbLoading || schemaLoading}
          onClick={() => {
            void loadDatabases();
            if (database) {
              void loadSchemas();
              void loadTableSuggestions();
            }
          }}
          className="inline-flex items-center gap-1 text-[10px] text-emerald-700 dark:text-emerald-300 hover:underline disabled:opacity-40 cursor-pointer"
        >
          <RefreshCw className={`w-2.5 h-2.5 ${dbLoading || schemaLoading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {/* Database */}
      <div className="space-y-1">
        <label className="text-[10.5px] font-medium text-slate-700 dark:text-slate-300">
          Target Database
        </label>
        {databases.length > 0 ? (
          <select
            aria-label="Target database"
            value={database}
            onChange={(e) => {
              setManualSchemaMode(false);
              onChange({ database: e.target.value, schema: '' });
            }}
            className="w-full h-7.5 px-2 text-[11px] font-mono rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-ink"
          >
            <option value="">Select database...</option>
            {databases.map((db) => (
              <option key={db} value={db}>
                {db}
              </option>
            ))}
          </select>
        ) : (
          <input
            type="text"
            dir="ltr"
            value={database}
            onChange={(e) => {
              setManualSchemaMode(false);
              onChange({ database: e.target.value, schema: '' });
            }}
            placeholder={dbLoading ? 'Discovering databases...' : 'Target database name'}
            className="w-full h-7.5 px-2 text-[11px] font-mono rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-ink"
          />
        )}
      </div>

      {/* Schema (only for engines with schemas) */}
      {caps.supportsSchemas && (
        <div className="space-y-1">
          <div className="flex items-center justify-between gap-2">
            <label className="text-[10.5px] font-medium text-slate-700 dark:text-slate-300">
              Target Schema
            </label>
            <div className="flex items-center gap-2">
              {database && !schemaLoading && schemas.length === 0 && (
                <button
                  type="button"
                  onClick={() => setManualSchemaMode((v) => !v)}
                  className="text-[10px] text-slate-500 hover:text-ink hover:underline cursor-pointer"
                >
                  {manualSchemaMode ? 'Use dropdown' : 'Enter manually'}
                </button>
              )}
              {database && (
                <button
                  type="button"
                  disabled={schemaLoading}
                  title="Refresh schemas"
                  aria-label="Refresh schemas"
                  onClick={() => void loadSchemas()}
                  className="text-emerald-700 dark:text-emerald-300 hover:opacity-80 disabled:opacity-40 cursor-pointer"
                >
                  <RefreshCw className={`w-2.5 h-2.5 ${schemaLoading ? 'animate-spin' : ''}`} />
                </button>
              )}
            </div>
          </div>

          {!manualSchemaMode ? (
            <div className="relative">
              <select
                aria-label="Target schema"
                disabled={!database || schemaLoading}
                value={schema}
                onChange={(e) => onChange({ schema: e.target.value })}
                className="w-full h-7.5 px-2 text-[11px] font-mono rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-ink disabled:opacity-60"
              >
                {!database ? (
                  <option value="">Select a database first...</option>
                ) : schemaLoading ? (
                  <option value="">Discovering schemas...</option>
                ) : schemaOptions.length > 0 ? (
                  <>
                    <option value="">Select schema...</option>
                    {schemaOptions.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </>
                ) : (
                  <option value="">No schemas found in this database</option>
                )}
              </select>
              {schemaLoading && (
                <Loader2 className="w-3 h-3 animate-spin text-emerald-600 dark:text-emerald-400 absolute end-6 top-1/2 -translate-y-1/2 pointer-events-none" />
              )}
            </div>
          ) : (
            <input
              type="text"
              dir="ltr"
              value={schema}
              onChange={(e) => onChange({ schema: e.target.value })}
              placeholder="Enter schema name"
              className="w-full h-7.5 px-2 text-[11px] font-mono rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-ink"
            />
          )}

          {schemaDiscovered && !schemaLoading && schemas.length === 0 && (
            <p className="text-[10px] text-amber-700 dark:text-amber-300 leading-snug">
              {schemaError
                ? schemaError
                : 'No schemas discovered for this database. Refresh or check database account permissions.'}
            </p>
          )}
        </div>
      )}

      {/* Explicit Target Table Name & Mode */}
      <div className="space-y-1">
        <label className="text-[10.5px] font-medium text-slate-700 dark:text-slate-300">
          Target Table Name
        </label>
        <input
          type="text"
          dir="ltr"
          list="meridian-dest-table-suggestions"
          value={table}
          onChange={(e) => onChange({ table: e.target.value })}
          placeholder="Enter new or existing table name"
          className="w-full h-7.5 px-2 text-[11px] font-mono rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-ink"
        />
        {!createTableIfNotExists && existingTables.length > 0 && (
          <datalist id="meridian-dest-table-suggestions">
            {existingTables.map((t) => (
              <option key={t} value={t} />
            ))}
          </datalist>
        )}
      </div>

      {/* Mode toggle: Create if not exists vs Use existing table */}
      <div className="grid grid-cols-2 gap-1 pt-0.5">
        <button
          type="button"
          onClick={() => onChange({ createTableIfNotExists: true })}
          className={`px-2 py-1 text-[10.5px] font-medium rounded border transition-colors cursor-pointer ${
            createTableIfNotExists
              ? 'border-emerald-500 bg-emerald-600 text-white'
              : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
          }`}
        >
          Create if missing
        </button>
        <button
          type="button"
          onClick={() => onChange({ createTableIfNotExists: false })}
          className={`px-2 py-1 text-[10.5px] font-medium rounded border transition-colors cursor-pointer ${
            !createTableIfNotExists
              ? 'border-emerald-500 bg-emerald-600 text-white'
              : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
          }`}
        >
          Use existing
        </button>
      </div>
    </div>
  );
}
