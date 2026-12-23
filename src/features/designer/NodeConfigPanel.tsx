import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Edge } from '@xyflow/react';
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  Database,
  ExternalLink,
  Eye,
  Loader2,
  GitMerge,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import {
  getComponentById,
  getSupportedDriversForComponent,
  getSupportedExtractionModesForComponent,
  type ComponentConfigField,
} from '../../server/domain/component-registry';
import { apiRequest } from '../../shared/api/client';
import { downloadTableCsv } from '../../shared/lib/export-table';
import { useTableState } from '../../shared/lib/use-table-state';
import type {
  ConnectionDTO,
  DiscoveryObjectType,
  StoredProcedureParameterBinding,
  StoredProcedureParameterDTO,
} from '../../shared/types/platform';
import type { GraphValidationIssue } from '../../server/domain/dag-engine';
import { Button } from '../../shared/ui/Button';
import { CONNECTOR_LABELS, ConnectorIcon, normalizeConnectorType, ObjectTypeIcon } from '../../shared/ui/ConnectorIcon';
import {
  AddActionButton,
  AddActionGlyph,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableHeaderCell,
  TableIdCell,
  TablePagination,
  TableRow,
  TableState,
  TableToolbar,
} from '../../shared/ui/DataTable';
import { Field, inputClass } from '../../shared/ui/FormPrimitives';
import { InlineEditActions } from '../../shared/ui/InlineEditActions';
import { CATEGORY_BADGE_STYLE, CATEGORY_ROLE_LABEL, PipelineComponentIcon } from './component-icons';
import type { DesignerFlowNode } from './designer-nodes';
import { StoredProcedureParamsEditor } from './StoredProcedureParamsEditor';

type PanelTab = 'general' | 'specific' | 'io' | 'advanced' | 'validation' | 'preview';
type ObjectTab = 'config' | 'extraction' | 'columns' | 'preview';

interface DiscoveredObject {
  objectId?: string;
  schema: string;
  name: string;
  objectType: DiscoveryObjectType;
  rowCountEstimate?: number | null;
}

interface DiscoveredColumn {
  name: string;
  dataType: string;
  nullable: boolean;
  isPrimaryKey: boolean;
  ordinal: number;
}

interface JoinCondition {
  leftColumn: string;
  operator: string;
  rightColumn: string;
}

interface BackendCheck {
  key: string;
  label: string;
  status: 'pass' | 'fail' | 'warn';
  detail: string;
}

interface NodeConfigPanelProps {
  node: DesignerFlowNode;
  allNodes: DesignerFlowNode[];
  allEdges: Edge[];
  connections: ConnectionDTO[];
  issues: GraphValidationIssue[];
  onClose: () => void;
  onUpdateNode: (
    nodeId: string,
    patch: { label?: string; disabled?: boolean; config?: Record<string, unknown> },
  ) => void;
  onAddSourceNodes?: (
    objects: Array<{
      componentId: string;
      connectionId: string;
      database: string;
      schema: string;
      table: string;
      objectType?: DiscoveryObjectType;
    }>,
    replaceDraftNodeId?: string,
  ) => void;
  onManageConnections?: () => void;
  onDuplicate: (nodeId: string) => void;
  onDelete: (nodeId: string) => void;
}

const TABS: Array<{ id: PanelTab; label: string }> = [
  { id: 'general', label: 'General' },
  { id: 'specific', label: 'Config' },
  { id: 'io', label: 'I/O' },
  { id: 'advanced', label: 'Advanced' },
  { id: 'validation', label: 'Validate' },
  { id: 'preview', label: 'Preview' },
];

const JOIN_OPERATORS = ['=', '!=', '<', '<=', '>', '>='];

function parseColumnsList(raw: unknown): string[] {
  if (Array.isArray(raw)) return raw.map((c) => String(c).trim()).filter(Boolean);
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed || trimmed === '*') return [];
    return trimmed
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return [];
}

function getObjectSelectionKey(obj: { schema: string; name: string }): string {
  return obj.schema ? `${obj.schema}.${obj.name}` : obj.name;
}

function normalizeObjectType(type?: unknown): DiscoveryObjectType {
  const raw = String(type ?? 'table').toLowerCase();
  if (raw === 'stored_procedure' || raw === 'procedure' || raw === 'sp') return 'stored_procedure';
  if (raw === 'materialized_view') return 'materialized_view';
  if (raw === 'view') return 'view';
  return 'table';
}

function formatObjectTypeLabel(type?: unknown): string {
  const norm = normalizeObjectType(type);
  if (norm === 'stored_procedure') return 'Stored Procedure';
  if (norm === 'materialized_view') return 'Mat. View';
  if (norm === 'view') return 'View';
  return 'Table';
}

export function NodeConfigPanel({
  node,
  allNodes,
  allEdges,
  connections,
  issues,
  onClose,
  onUpdateNode,
  onAddSourceNodes,
  onManageConnections,
  onDuplicate,
  onDelete,
}: NodeConfigPanelProps) {
  const [tab, setTab] = useState<PanelTab>('specific');
  const [objectTab, setObjectTab] = useState<ObjectTab>('config');
  const def = getComponentById(node.data.componentId);
  const nodeIssues = issues.filter((i) => i.nodeId === node.id);

  const isSource = def?.category === 'sources';
  const isDestination = def?.category === 'destinations';
  const isJoin = node.data.componentId === 'tr_join';
  const isConnectorSource = isSource && Boolean(def?.requiresConnection);

  const selectedConnectionId = String(node.data.config.connectionId ?? '').trim();
  const selectedDatabase = String(node.data.config.database ?? '').trim();
  const selectedSchema = String(node.data.config.schema ?? '').trim();
  const selectedTable = String(node.data.config.table ?? '').trim();
  const selectedObjectTypeRaw = normalizeObjectType(node.data.config.objectType);
  const selectedObjectType = formatObjectTypeLabel(selectedObjectTypeRaw);
  const isStoredProcedureObject = selectedObjectTypeRaw === 'stored_procedure';

  // Clean workflow separation:
  // 1) Initial Source Setup = Connection + Database + Views/Tables/Stored Procedures (multi-select)
  // 2) Individual Object Configuration = Sections A-F for a confirmed source object node
  const isInitialSourceSetup =
    isConnectorSource && (!selectedTable || node.data.config._sourceSetup === true);
  const isIndividualSourceObject = isConnectorSource && !isInitialSourceSetup;

  // Discovery state
  const [databases, setDatabases] = useState<string[]>([]);
  const [dbSource, setDbSource] = useState<'worker' | 'catalog' | 'connection' | 'none'>('none');
  const [dbLoading, setDbLoading] = useState(false);
  const [dbNotice, setDbNotice] = useState<string | null>(null);
  const [dbSearch, setDbSearch] = useState('');

  const [objects, setObjects] = useState<DiscoveredObject[]>([]);
  const [objSource, setObjSource] = useState<'worker' | 'catalog' | 'none'>('none');
  const [objLoading, setObjLoading] = useState(false);
  const [objNotice, setObjNotice] = useState<string | null>(null);
  const [objSearch, setObjSearch] = useState('');
  const [objTypeFilter, setObjTypeFilter] = useState<'all' | 'table' | 'view' | 'stored_procedure'>('all');
  const [selectedObjMap, setSelectedObjMap] = useState<Record<string, DiscoveredObject>>({});

  // Manual fallback entry (only shown when live/catalog discovery returns no list)
  const [manualName, setManualName] = useState('');
  const [manualSchema, setManualSchema] = useState('');
  const [manualType, setManualType] = useState<'table' | 'view' | 'stored_procedure'>('table');

  const [columns, setColumns] = useState<DiscoveredColumn[]>([]);
  const [colLoading, setColLoading] = useState(false);
  const [colNotice, setColNotice] = useState<string | null>(null);
  const [colSearch, setColSearch] = useState('');

  // Stored procedure parameter state
  const [spParams, setSpParams] = useState<StoredProcedureParameterDTO[]>([]);
  const [spLoading, setSpLoading] = useState(false);
  const [spNotice, setSpNotice] = useState<string | null>(null);
  const [spValidationErrors, setSpValidationErrors] = useState<Array<{ parameter: string; message: string }>>([]);

  const [backendChecks, setBackendChecks] = useState<BackendCheck[] | null>(null);
  const [validatingBackend, setValidatingBackend] = useState(false);

  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewLoaded, setPreviewLoaded] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewCols, setPreviewCols] = useState<string[]>([]);
  const [previewRows, setPreviewRows] = useState<Array<Record<string, unknown>>>([]);
  type PreviewTableRow = { __id: number } & Record<string, unknown>;
  const previewTableRows = useMemo(
    () => previewRows.map((row, idx) => ({ __id: idx + 1, ...row }) as PreviewTableRow),
    [previewRows],
  );
  const previewTable = useTableState<PreviewTableRow, string>({
    rows: previewTableRows,
    searchText: (row) => previewCols.map((col) => String(row[col] ?? '')).join(' '),
    sortValue: (row, key) => {
      if (key === 'id') return Number(row.__id);
      return String(row[key] ?? '');
    },
    initialSort: 'id',
    pageSize: 10,
  });
  const [editingLabel, setEditingLabel] = useState(false);
  const [draftLabel, setDraftLabel] = useState(node.data.label);

  useEffect(() => {
    setEditingLabel(false);
    setDraftLabel(node.data.label);
  }, [node.id, node.data.label]);

  const commitNodeLabel = useCallback(() => {
    const trimmed = draftLabel.trim();
    if (trimmed && trimmed !== node.data.label) {
      onUpdateNode(node.id, { label: trimmed });
    }
    setEditingLabel(false);
  }, [draftLabel, node.data.label, node.id, onUpdateNode]);

  const setConfigKey = useCallback(
    (key: string, value: unknown) => {
      onUpdateNode(node.id, {
        config: {
          ...node.data.config,
          [key]: value,
        },
      });
    },
    [node.id, node.data.config, onUpdateNode],
  );

  // Strict role + database type filtering (never fall back to incompatible connections)
  const compatibleConnections = useMemo(() => {
    return connections.filter((c) => {
      const roleMatch = isSource
        ? c.role === 'source' || c.role === 'both'
        : isDestination
          ? c.role === 'destination' || c.role === 'both'
          : true;
      if (!roleMatch) return false;
      if (def?.connectionType && c.type !== def.connectionType) return false;
      return true;
    });
  }, [connections, def?.connectionType, isSource, isDestination]);

  const selectedConnection = useMemo(
    () => compatibleConnections.find((c) => String(c.id) === selectedConnectionId) ?? null,
    [compatibleConnections, selectedConnectionId],
  );

  const compatibleDrivers = useMemo(
    () => getSupportedDriversForComponent(node.data.componentId),
    [node.data.componentId],
  );

  const compatibleModes = useMemo(
    () => getSupportedExtractionModesForComponent(node.data.componentId),
    [node.data.componentId],
  );

  const activeDriver = String(
    node.data.config.driver ?? compatibleDrivers[0]?.value ?? '',
  );
  const activeMode = String(
    node.data.config.extractionMode ?? compatibleModes[0]?.value ?? 'full',
  );

  const loadDatabases = useCallback(async () => {
    if (!isConnectorSource || !selectedConnectionId) return;
    setDbLoading(true);
    setDbNotice(null);
    try {
      const res = await apiRequest<{
        configured: boolean;
        source?: 'worker' | 'catalog' | 'connection' | 'none';
        databases: string[];
        error?: string;
      }>(`/connections/${selectedConnectionId}/databases`);
      setDatabases(res.databases ?? []);
      setDbSource(res.source ?? (res.configured ? 'worker' : 'none'));
      if (!res.configured || res.error) {
        setDbNotice(
          res.error || 'Automatic database discovery is unavailable. Enter a database name below.',
        );
      }
    } catch (err) {
      setDatabases([]);
      setDbSource('none');
      setDbNotice(err instanceof Error ? err.message : 'Unable to discover databases.');
    } finally {
      setDbLoading(false);
    }
  }, [isConnectorSource, selectedConnectionId]);

  const loadObjects = useCallback(async () => {
    if (!isConnectorSource || !selectedConnectionId || !selectedDatabase) return;
    setObjLoading(true);
    setObjNotice(null);
    try {
      const params = new URLSearchParams({
        database: selectedDatabase,
        type: objTypeFilter,
      });
      if (objSearch.trim()) params.set('search', objSearch.trim());
      const res = await apiRequest<{
        configured: boolean;
        source?: 'worker' | 'catalog' | 'none';
        objects: Array<{
          objectId?: string;
          schema: string;
          name: string;
          objectType?: string;
          type?: string;
          rowCountEstimate?: number | null;
        }>;
        error?: string;
      }>(`/connections/${selectedConnectionId}/objects?${params.toString()}`);
      const normalized: DiscoveredObject[] = (res.objects ?? []).map((o) => ({
        objectId: o.objectId,
        schema: o.schema ?? '',
        name: o.name,
        objectType: normalizeObjectType(o.objectType ?? o.type ?? 'table'),
        rowCountEstimate: o.rowCountEstimate ?? null,
      }));
      setObjects(normalized);
      setObjSource(res.source ?? (res.configured ? 'worker' : 'none'));
      if (!res.configured || res.error) {
        setObjNotice(
          res.error ||
            'Automatic object discovery requires a configured ETL worker or synced catalog metadata.',
        );
      }
    } catch (err) {
      setObjects([]);
      setObjSource('none');
      setObjNotice(err instanceof Error ? err.message : 'Unable to discover views and tables.');
    } finally {
      setObjLoading(false);
    }
  }, [isConnectorSource, selectedConnectionId, selectedDatabase, objTypeFilter, objSearch]);

  const loadColumns = useCallback(async () => {
    if (!isConnectorSource || !selectedConnectionId || !selectedDatabase || !selectedTable) return;
    setColLoading(true);
    setColNotice(null);
    try {
      const objectId = encodeURIComponent(
        selectedSchema ? `${selectedSchema}.${selectedTable}` : selectedTable,
      );
      const query = new URLSearchParams({
        database: selectedDatabase,
        table: selectedTable,
      });
      if (selectedSchema) query.set('schema', selectedSchema);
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
      }>(`/connections/${selectedConnectionId}/objects/${objectId}/columns?${query.toString()}`);
      setColumns(
        (res.columns ?? []).map((c, idx) => ({
          name: c.name,
          dataType: c.dataType,
          nullable: Boolean(c.nullable),
          isPrimaryKey: Boolean(c.isPrimaryKey ?? c.primaryKey),
          ordinal: Number(c.ordinal ?? c.ordinalPosition ?? idx + 1),
        })),
      );
      if (!res.configured || res.error) {
        setColNotice(res.error || 'Column discovery requires a configured ETL worker or synced catalog.');
      }
    } catch (err) {
      setColumns([]);
      setColNotice(err instanceof Error ? err.message : 'Unable to discover columns.');
    } finally {
      setColLoading(false);
    }
  }, [isConnectorSource, selectedConnectionId, selectedDatabase, selectedSchema, selectedTable]);

  const loadProcedureParameters = useCallback(async () => {
    if (!isStoredProcedureObject || !selectedConnectionId || !selectedDatabase || !selectedTable) return;
    setSpLoading(true);
    setSpNotice(null);
    try {
      const objectId = encodeURIComponent(
        selectedSchema ? `${selectedSchema}.${selectedTable}` : selectedTable,
      );
      const query = new URLSearchParams({
        database: selectedDatabase,
        procedure: selectedTable,
      });
      if (selectedSchema) query.set('schema', selectedSchema);
      const res = await apiRequest<{
        configured: boolean;
        parameters: StoredProcedureParameterDTO[];
        error?: string;
      }>(`/connections/${selectedConnectionId}/objects/${objectId}/parameters?${query.toString()}`);
      const discovered = res.parameters ?? [];
      setSpParams(discovered);
      if (discovered.length > 0) {
        const existing = Array.isArray(node.data.config.parameters)
          ? (node.data.config.parameters as StoredProcedureParameterBinding[])
          : [];
        const existingMap = new Map(existing.map((b) => [b.name.toLowerCase(), b]));
        const merged: StoredProcedureParameterBinding[] = discovered.map((p) => {
          const prev = existingMap.get(p.name.toLowerCase());
          return (
            prev ?? {
              name: p.name,
              dataType: p.dataType,
              direction: p.direction,
              nullable: p.nullable,
              hasDefault: p.hasDefault,
              valueMode: 'constant',
              constantValue: p.defaultValue ?? '',
            }
          );
        });
        setConfigKey('parameters', merged);
      }
      if (!res.configured || res.error) {
        setSpNotice(
          res.error || 'Automatic parameter discovery requires a configured ETL worker with SQL Server access.',
        );
      }
    } catch (err) {
      setSpParams([]);
      setSpNotice(err instanceof Error ? err.message : 'Unable to discover stored procedure parameters.');
    } finally {
      setSpLoading(false);
    }
  }, [
    isStoredProcedureObject,
    selectedConnectionId,
    selectedDatabase,
    selectedSchema,
    selectedTable,
    node.data.config.parameters,
    setConfigKey,
  ]);

  useEffect(() => {
    setBackendChecks(null);
    setPreviewCols([]);
    setPreviewRows([]);
    setPreviewError(null);
    setPreviewLoaded(false);
    setSelectedObjMap({});
    setObjectTab('config');
    setManualName('');
    setManualSchema('');
    setSpParams([]);
    setSpNotice(null);
    setSpValidationErrors([]);
  }, [node.id]);

  useEffect(() => {
    if (isInitialSourceSetup && selectedConnectionId) {
      void loadDatabases();
    } else if (isInitialSourceSetup) {
      setDatabases([]);
      setDbSource('none');
      setDbNotice(null);
    }
  }, [isInitialSourceSetup, selectedConnectionId, loadDatabases]);

  useEffect(() => {
    if (isInitialSourceSetup && selectedConnectionId && selectedDatabase) {
      void loadObjects();
    } else if (isInitialSourceSetup) {
      setObjects([]);
      setObjSource('none');
      setObjNotice(null);
    }
  }, [isInitialSourceSetup, selectedConnectionId, selectedDatabase, loadObjects]);

  useEffect(() => {
    if (isIndividualSourceObject && !isStoredProcedureObject && selectedConnectionId && selectedDatabase && selectedTable) {
      void loadColumns();
    }
  }, [isIndividualSourceObject, isStoredProcedureObject, selectedConnectionId, selectedDatabase, selectedTable, loadColumns]);

  useEffect(() => {
    if (isIndividualSourceObject && isStoredProcedureObject && selectedConnectionId && selectedDatabase && selectedTable) {
      void loadProcedureParameters();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isIndividualSourceObject, isStoredProcedureObject, selectedConnectionId, selectedDatabase, selectedTable]);

  useEffect(() => {
    if (isIndividualSourceObject && objectTab === 'preview' && selectedConnectionId && selectedDatabase && selectedTable) {
      void loadSamplePreview();
    }
    // Load the first rows whenever the Preview tab is opened for this object.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isIndividualSourceObject, objectTab, selectedConnectionId, selectedDatabase, selectedSchema, selectedTable, node.id]);

  const spBindings: StoredProcedureParameterBinding[] = Array.isArray(node.data.config.parameters)
    ? (node.data.config.parameters as StoredProcedureParameterBinding[])
    : [];

  const runBackendValidation = async () => {
    if (!selectedConnectionId) return;
    setValidatingBackend(true);
    try {
      if (isStoredProcedureObject) {
        setSpValidationErrors([]);
        const res = await apiRequest<{
          valid: boolean;
          errors: Array<{ parameter: string; message: string }>;
        }>(`/connections/${selectedConnectionId}/validate-procedure`, {
          method: 'POST',
          body: JSON.stringify({
            database: selectedDatabase,
            schema: selectedSchema || 'dbo',
            procedure: selectedTable,
            parameters: spBindings,
          }),
        });
        setSpValidationErrors(res.errors ?? []);
        setBackendChecks(
          res.valid
            ? [
                {
                  key: 'procedure_params',
                  label: 'Stored Procedure Parameters',
                  status: 'pass',
                  detail: `${spBindings.length} parameter binding(s) validated for parameterized execution.`,
                },
              ]
            : (res.errors ?? []).map((e, idx) => ({
                key: `sp_err_${idx}`,
                label: e.parameter,
                status: 'fail' as const,
                detail: e.message,
              })),
        );
        return;
      }

      const res = await apiRequest<{ checks: BackendCheck[] }>(
        `/connections/${selectedConnectionId}/validate-source`,
        {
          method: 'POST',
          body: JSON.stringify({
            ...node.data.config,
            driver: activeDriver,
            extractionMode: activeMode,
            selectedColumns: parseColumnsList(node.data.config.columns),
          }),
        },
      );
      setBackendChecks(res.checks ?? []);
    } catch (err) {
      setBackendChecks([
        {
          key: 'request',
          label: 'Validation Request',
          status: 'fail',
          detail: err instanceof Error ? err.message : 'Validation request failed.',
        },
      ]);
    } finally {
      setValidatingBackend(false);
    }
  };

  const loadSamplePreview = async () => {
    if (!selectedConnectionId) return;
    setPreviewLoading(true);
    setPreviewLoaded(false);
    setPreviewError(null);
    try {
      const selectedCols = parseColumnsList(node.data.config.columns);
      const res = await apiRequest<{
        configured: boolean;
        columns: string[];
        rows: Array<Record<string, unknown>>;
        error?: string;
      }>(`/connections/${selectedConnectionId}/preview`, {
        method: 'POST',
        body: JSON.stringify({
          database: selectedDatabase,
          schema: selectedSchema || undefined,
          table: selectedTable || undefined,
          columns: selectedCols.length > 0 ? selectedCols : undefined,
          customSql: activeMode === 'custom_sql' ? String(node.data.config.customSql ?? '') : undefined,
          limit: 25,
        }),
      });
      setPreviewCols(res.columns ?? []);
      setPreviewRows(res.rows ?? []);
      if (!res.configured || res.error) {
        setPreviewError(res.error || 'Live preview requires ETL_WORKER_API_URL to be configured.');
      }
    } catch (err) {
      setPreviewError(err instanceof Error ? err.message : 'Failed to load sample preview.');
      setPreviewCols([]);
      setPreviewRows([]);
    } finally {
      setPreviewLoading(false);
      setPreviewLoaded(true);
    }
  };

  // Join helpers
  const upstreamNodes = useMemo(() => {
    const incomingIds = new Set(allEdges.filter((e) => e.target === node.id).map((e) => e.source));
    return allNodes.filter((n) => incomingIds.has(n.id));
  }, [allEdges, allNodes, node.id]);

  const leftInputId = String(node.data.config.leftInputId ?? upstreamNodes[0]?.id ?? '');
  const rightInputId = String(node.data.config.rightInputId ?? upstreamNodes[1]?.id ?? '');
  const leftNode = upstreamNodes.find((n) => n.id === leftInputId);
  const rightNode = upstreamNodes.find((n) => n.id === rightInputId);
  const leftColumns = parseColumnsList(leftNode?.data.config.columns);
  const rightColumns = parseColumnsList(rightNode?.data.config.columns);
  const joinType = String(node.data.config.joinType ?? 'INNER').toUpperCase();
  const joinConditions: JoinCondition[] = Array.isArray(node.data.config.conditions)
    ? (node.data.config.conditions as JoinCondition[])
    : [{ leftColumn: '', operator: '=', rightColumn: '' }];

  const updateJoinCondition = (idx: number, patch: Partial<JoinCondition>) => {
    const next = joinConditions.map((c, i) => (i === idx ? { ...c, ...patch } : c));
    setConfigKey('conditions', next);
  };

  const selectedColsSet = useMemo(
    () => new Set(parseColumnsList(node.data.config.columns)),
    [node.data.config.columns],
  );

  const toggleColumnSelection = (colName: string) => {
    const next = new Set(selectedColsSet);
    if (next.has(colName)) next.delete(colName);
    else next.add(colName);
    setConfigKey('columns', Array.from(next).join(', '));
  };

  const filteredDatabases = databases.filter((db) =>
    db.toLowerCase().includes(dbSearch.trim().toLowerCase()),
  );

  const filteredColumns = columns.filter((col) =>
    col.name.toLowerCase().includes(colSearch.trim().toLowerCase()),
  );

  const selectedObjectsList = useMemo(() => Object.values(selectedObjMap), [selectedObjMap]);

  const toggleObjectSelection = (obj: DiscoveredObject) => {
    const key = getObjectSelectionKey(obj);
    setSelectedObjMap((prev) => {
      const next = { ...prev };
      if (next[key]) delete next[key];
      else next[key] = obj;
      return next;
    });
  };

  const selectAllVisibleObjects = () => {
    setSelectedObjMap((prev) => {
      const next = { ...prev };
      for (const obj of objects) {
        next[getObjectSelectionKey(obj)] = obj;
      }
      return next;
    });
  };

  const clearSelectedObjects = () => setSelectedObjMap({});

  const addManualObjectToSelection = () => {
    const name = manualName.trim();
    if (!name) return;
    const obj: DiscoveredObject = {
      schema: manualSchema.trim(),
      name,
      objectType: manualType,
    };
    setSelectedObjMap((prev) => ({
      ...prev,
      [getObjectSelectionKey(obj)]: obj,
    }));
    setManualName('');
    setManualSchema('');
  };

  const confirmSelectedObjects = () => {
    if (!onAddSourceNodes || selectedObjectsList.length === 0 || !selectedConnectionId || !selectedDatabase) {
      return;
    }
    const items = selectedObjectsList.map((obj) => ({
      componentId: node.data.componentId,
      connectionId: selectedConnectionId,
      database: selectedDatabase,
      schema: obj.schema,
      table: obj.name,
      objectType: obj.objectType,
    }));
    onAddSourceNodes(items, node.id);
    setSelectedObjMap({});
  };

  const batchSizeVal = Number(node.data.config.batchSize ?? 50000);
  const fetchSizeVal = Number(node.data.config.fetchSize ?? 10000);
  const timeoutVal = Number(node.data.config.queryTimeoutSec ?? 120);
  const parallelVal = Number(node.data.config.parallelism ?? 2);

  const renderField = (field: ComponentConfigField) => {
    const val = node.data.config[field.key] ?? field.defaultValue ?? '';

    if (field.type === 'connection') {
      return (
        <Field
          key={field.key}
          label={`${field.label}${field.required ? ' *' : ''}`}
          htmlFor={`cfg-${field.key}`}
          hint={field.helpText}
        >
          <select
            id={`cfg-${field.key}`}
            className={inputClass}
            value={String(val)}
            onChange={(e) => setConfigKey(field.key, e.target.value)}
          >
            <option value="">
              {compatibleConnections.length > 0
                ? 'Select saved connection...'
                : `No compatible ${def?.connectionType ?? ''} ${isSource ? 'source' : 'destination'} connections`}
            </option>
            {compatibleConnections.map((c) => (
              <option key={c.id} value={String(c.id)}>
                {c.name} ({c.type})
              </option>
            ))}
          </select>
          {selectedConnection && (
            <div className="mt-1.5 flex items-center gap-2 text-[11px] text-slate-500">
              <ConnectorIcon type={selectedConnection.type} className="w-4 h-4" />
              <span className="truncate font-mono">
                {selectedConnection.host}:{selectedConnection.port}
              </span>
            </div>
          )}
        </Field>
      );
    }

    if (field.type === 'boolean') {
      return (
        <label key={field.key} className="flex items-start gap-2.5 py-1 cursor-pointer">
          <input
            type="checkbox"
            checked={Boolean(val)}
            onChange={(e) => setConfigKey(field.key, e.target.checked)}
            className="mt-0.5 rounded border-slate-300 text-violet-700 focus:ring-violet-600"
          />
          <span>
            <span className="block text-xs font-medium text-slate-800 dark:text-slate-200">
              {field.label}
            </span>
            {field.helpText && <span className="block text-[11px] text-slate-500">{field.helpText}</span>}
          </span>
        </label>
      );
    }

    if (field.type === 'select') {
      return (
        <Field
          key={field.key}
          label={`${field.label}${field.required ? ' *' : ''}`}
          htmlFor={`cfg-${field.key}`}
          hint={field.helpText}
        >
          <select
            id={`cfg-${field.key}`}
            className={inputClass}
            value={String(val)}
            onChange={(e) => setConfigKey(field.key, e.target.value)}
          >
            {(field.options ?? []).map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </Field>
      );
    }

    if (field.type === 'sql' || field.type === 'python' || field.type === 'textarea' || field.type === 'json') {
      return (
        <Field
          key={field.key}
          label={`${field.label}${field.required ? ' *' : ''}`}
          htmlFor={`cfg-${field.key}`}
          hint={field.helpText}
        >
          <textarea
            id={`cfg-${field.key}`}
            rows={field.type === 'sql' || field.type === 'python' ? 5 : 3}
            dir="ltr"
            className={`${inputClass} font-mono text-xs leading-relaxed`}
            value={String(val)}
            onChange={(e) => setConfigKey(field.key, e.target.value)}
            placeholder={field.placeholder}
          />
        </Field>
      );
    }

    return (
      <Field
        key={field.key}
        label={`${field.label}${field.required ? ' *' : ''}`}
        htmlFor={`cfg-${field.key}`}
        hint={field.helpText}
      >
        <input
          id={`cfg-${field.key}`}
          type={field.type === 'number' ? 'number' : 'text'}
          dir="ltr"
          className={`${inputClass} ${field.type === 'number' ? 'font-mono tabular-nums' : ''}`}
          value={String(val)}
          onChange={(e) =>
            setConfigKey(field.key, field.type === 'number' ? Number(e.target.value) : e.target.value)
          }
          placeholder={field.placeholder}
        />
      </Field>
    );
  };

  const fields = def?.configFields ?? [];
  const specificFields = fields.filter((f) => !f.group || f.group === 'specific');
  const ioFields = fields.filter((f) => f.group === 'input' || f.group === 'output');
  const advancedFields = fields.filter((f) => f.group === 'advanced');

  // Determine whether fetchSize / parallelism are relevant for the selected driver/mode
  const showParallelAndFetch = activeDriver !== 'duckdb';

  return (
    <aside className="w-full lg:w-[372px] shrink-0 border-s border-line bg-surface flex flex-col h-full">
      {/* Header with canonical component icon & inline label edit */}
      <div className="px-4 py-3 border-b border-line-subtle flex items-center justify-between gap-2 bg-surface-subtle/60">
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          <PipelineComponentIcon
            componentId={node.data.componentId}
            category={node.data.category}
            size="md"
          />
          <div className="min-w-0 flex-1">
            {editingLabel ? (
              <div className="flex items-center gap-1.5">
                <input
                  autoFocus
                  type="text"
                  aria-label="Node name"
                  value={draftLabel}
                  onChange={(e) => setDraftLabel(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      commitNodeLabel();
                    } else if (e.key === 'Escape') {
                      e.preventDefault();
                      setDraftLabel(node.data.label);
                      setEditingLabel(false);
                    }
                  }}
                  className="w-full h-7 rounded-[var(--gradian-radius-sm)] border border-[var(--gradian-primary-border)] bg-surface px-2 text-[length:var(--gradian-fs-input)] font-semibold text-ink focus:outline-none focus:ring-2 focus:ring-violet-500/25"
                />
                <InlineEditActions
                  onSave={commitNodeLabel}
                  onCancel={() => {
                    setDraftLabel(node.data.label);
                    setEditingLabel(false);
                  }}
                  disabled={!draftLabel.trim()}
                  saveLabel="Apply"
                  cancelLabel="Cancel"
                />
              </div>
            ) : (
              <div className="flex items-center gap-1 min-w-0">
                <p className="text-[length:var(--gradian-fs-card-title)] font-semibold text-ink truncate">
                  {node.data.label}
                </p>
                <button
                  type="button"
                  title="Rename node"
                  aria-label="Rename node"
                  onClick={() => {
                    setDraftLabel(node.data.label);
                    setEditingLabel(true);
                  }}
                  className="p-1 rounded-md text-ink-subtle hover:text-accent-ink hover:bg-accent-soft transition-colors cursor-pointer shrink-0"
                >
                  <Pencil className="w-3 h-3" strokeWidth={1.65} aria-hidden="true" />
                </button>
              </div>
            )}
            <div className="flex items-center gap-1.5 mt-0.5 min-w-0">
              <span
                className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase tracking-wide shrink-0 ${
                  CATEGORY_BADGE_STYLE[node.data.category]
                }`}
              >
                {CATEGORY_ROLE_LABEL[node.data.category]}
              </span>
              <p className="text-[length:var(--gradian-fs-meta)] text-ink-muted truncate">
                {isInitialSourceSetup
                  ? `${def?.name ?? 'Source'} · Select objects`
                  : isIndividualSourceObject
                    ? `${def?.name ?? 'Source'} · ${selectedObjectType}`
                    : def?.name ?? node.data.componentId}
              </p>
            </div>
          </div>
        </div>
        {!editingLabel && (
          <div className="flex items-center gap-1 shrink-0">
            {!isInitialSourceSetup && (
              <button
                type="button"
                title="Duplicate node"
                aria-label="Duplicate node"
                onClick={() => onDuplicate(node.id)}
                className="p-1.5 rounded-[var(--gradian-radius-sm)] text-ink-subtle hover:text-ink hover:bg-surface-muted transition-colors cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5" strokeWidth={1.65} />
              </button>
            )}
            <button
              type="button"
              title="Delete node"
              aria-label="Delete node"
              onClick={() => onDelete(node.id)}
              className="p-1.5 rounded-[var(--gradian-radius-sm)] text-ink-subtle hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" strokeWidth={1.65} />
            </button>
            <button
              type="button"
              title="Close panel"
              aria-label="Close panel"
              onClick={onClose}
              className="p-1.5 rounded-[var(--gradian-radius-sm)] text-ink-subtle hover:text-ink hover:bg-surface-muted transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" strokeWidth={1.65} />
            </button>
          </div>
        )}
      </div>

      {/* ================== WORKFLOW 1: INITIAL SOURCE CONFIGURATION (3 SECTIONS ONLY) ================== */}
      {isInitialSourceSetup && (
        <>
          <div className="flex-1 overflow-y-auto p-4 space-y-5 text-xs">
            {/* Section 1: Connection */}
            <section className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  1. Connection
                </h3>
                {onManageConnections && (
                  <button
                    type="button"
                    onClick={onManageConnections}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-violet-700 dark:text-violet-400 hover:underline cursor-pointer"
                  >
                    Manage
                    <ExternalLink className="w-3 h-3" />
                  </button>
                )}
              </div>
              <select
                aria-label="Select connection"
                className={inputClass}
                value={selectedConnectionId}
                onChange={(e) => {
                  const nextConnId = e.target.value;
                  const connObj = compatibleConnections.find((c) => String(c.id) === nextConnId);
                  setSelectedObjMap({});
                  onUpdateNode(node.id, {
                    config: {
                      ...node.data.config,
                      connectionId: nextConnId,
                      database: connObj?.databaseName ?? '',
                      schema: '',
                      table: '',
                      _sourceSetup: true,
                    },
                  });
                }}
              >
                <option value="">
                  {compatibleConnections.length > 0
                    ? 'Select connection...'
                    : `No compatible ${def?.name ?? ''} source connections`}
                </option>
                {compatibleConnections.map((c) => (
                  <option key={c.id} value={String(c.id)}>
                    {c.name} ({c.type})
                  </option>
                ))}
              </select>
              {selectedConnection && (
                <div className="flex items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5 text-[11px] text-slate-600 dark:text-slate-300">
                  <ConnectorIcon type={selectedConnection.type} className="w-4 h-4" />
                  <span className="font-medium truncate">{selectedConnection.name}</span>
                  <span className="text-slate-400 ms-auto uppercase text-[10px]">
                    {selectedConnection.type}
                  </span>
                </div>
              )}
            </section>

            {/* Section 2: Database */}
            <section className="space-y-2 pt-4 border-t border-slate-100 dark:border-slate-800">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  2. Database
                </h3>
                <button
                  type="button"
                  disabled={!selectedConnectionId || dbLoading}
                  onClick={() => void loadDatabases()}
                  className="inline-flex items-center gap-1 text-[11px] text-violet-700 dark:text-violet-400 hover:underline disabled:opacity-40 cursor-pointer"
                >
                  <RefreshCw className={`w-3 h-3 ${dbLoading ? 'animate-spin' : ''}`} />
                  Refresh
                </button>
              </div>
              {databases.length > 0 ? (
                <div className="space-y-1.5">
                  {databases.length > 6 && (
                    <input
                      type="search"
                      placeholder="Filter databases..."
                      value={dbSearch}
                      onChange={(e) => setDbSearch(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-[11px] rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                    />
                  )}
                  <select
                    aria-label="Select database"
                    className={inputClass}
                    value={selectedDatabase}
                    onChange={(e) => {
                      setSelectedObjMap({});
                      setConfigKey('database', e.target.value);
                    }}
                  >
                    <option value="">Select database...</option>
                    {filteredDatabases.map((db) => (
                      <option key={db} value={db}>
                        {db}
                      </option>
                    ))}
                  </select>
                  {dbSource === 'catalog' && (
                    <p className="text-[11px] text-slate-500">
                      Showing databases from synced metadata catalog.
                    </p>
                  )}
                </div>
              ) : (
                <input
                  aria-label="Database name"
                  dir="ltr"
                  disabled={!selectedConnectionId}
                  className={`${inputClass} font-mono`}
                  value={selectedDatabase}
                  onChange={(e) => {
                    setSelectedObjMap({});
                    setConfigKey('database', e.target.value);
                  }}
                  placeholder={selectedConnectionId ? 'Enter database name...' : 'Select a connection first'}
                />
              )}
              {dbNotice && selectedConnectionId && (
                <p className="text-[11px] text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/60 rounded-md px-2.5 py-1.5">
                  {dbNotice}
                </p>
              )}
            </section>

            {/* Section 3: Tables, Views & Stored Procedures (ALL schemas combined) */}
            <section className="space-y-2.5 pt-4 border-t border-slate-100 dark:border-slate-800">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  3. Objects (Tables / Views / Procedures)
                </h3>
                <div className="flex items-center gap-2">
                  {selectedObjectsList.length > 0 && (
                    <button
                      type="button"
                      onClick={clearSelectedObjects}
                      className="text-[11px] text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 hover:underline cursor-pointer"
                    >
                      Clear ({selectedObjectsList.length})
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={!selectedConnectionId || !selectedDatabase || objLoading}
                    onClick={() => void loadObjects()}
                    className="inline-flex items-center gap-1 text-[11px] text-violet-700 dark:text-violet-400 hover:underline disabled:opacity-40 cursor-pointer"
                  >
                    <RefreshCw className={`w-3 h-3 ${objLoading ? 'animate-spin' : ''}`} />
                    Refresh
                  </button>
                </div>
              </div>

              {!selectedConnectionId || !selectedDatabase ? (
                <div className="rounded-lg border border-dashed border-slate-200 dark:border-slate-800 px-3 py-5 text-center text-[11px] text-slate-500">
                  Select a connection and database to browse all tables and views across every schema.
                </div>
              ) : (
                <>
                  <div className="flex items-center gap-1.5">
                    <div className="relative flex-1">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute start-2.5 top-1/2 -translate-y-1/2" />
                      <input
                        type="search"
                        placeholder="Search tables, views, procedures..."
                        value={objSearch}
                        onChange={(e) => setObjSearch(e.target.value)}
                        className="w-full ps-8 pe-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 focus:outline-none focus:ring-1 focus:ring-violet-600"
                      />
                    </div>
                    <select
                      aria-label="Filter object type"
                      value={objTypeFilter}
                      onChange={(e) =>
                        setObjTypeFilter(e.target.value as 'all' | 'table' | 'view' | 'stored_procedure')
                      }
                      className="px-2 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                    >
                      <option value="all">All</option>
                      <option value="table">Tables</option>
                      <option value="view">Views</option>
                      <option value="stored_procedure">Procedures</option>
                    </select>
                  </div>

                  {objLoading ? (
                    <div className="flex items-center justify-center gap-2 py-6 text-[11px] text-slate-500">
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      Loading views and tables...
                    </div>
                  ) : objects.length > 0 ? (
                    <div className="rounded-lg border border-slate-200 dark:border-slate-800 overflow-hidden">
                      <div className="px-2.5 py-1.5 bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between text-[11px] text-slate-500">
                        <span>{objects.length} object(s) across all schemas</span>
                        <button
                          type="button"
                          onClick={selectAllVisibleObjects}
                          className="text-violet-700 dark:text-violet-400 hover:underline cursor-pointer"
                        >
                          Select all
                        </button>
                      </div>
                      <div className="max-h-64 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/80">
                        {objects.map((obj) => {
                          const key = getObjectSelectionKey(obj);
                          const checked = Boolean(selectedObjMap[key]);
                          const typeLabel = formatObjectTypeLabel(obj.objectType);
                          return (
                            <label
                              key={key}
                              className={`flex items-center gap-2 px-2.5 py-2 cursor-pointer transition-colors ${
                                checked
                                  ? 'bg-violet-50/70 dark:bg-violet-950/30'
                                  : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleObjectSelection(obj)}
                                className="rounded border-slate-300 text-violet-700 focus:ring-violet-600 shrink-0"
                              />
                              <ConnectorIcon
                                type={selectedConnection?.type ?? def?.connectionType}
                                className="w-4 h-4 rounded-md"
                              />
                              <ObjectTypeIcon objectType={obj.objectType} className="w-3.5 h-3.5" />
                              <span className="flex-1 min-w-0 font-medium text-slate-900 dark:text-slate-100 truncate" title={key}>
                                {obj.name}
                              </span>
                              <span className="text-[10px] text-slate-500 dark:text-slate-400 shrink-0">
                                {typeLabel === 'Stored Procedure' ? 'SP' : typeLabel}
                              </span>
                              <span
                                className="text-[10px] font-mono text-slate-400 dark:text-slate-500 shrink-0 max-w-[68px] truncate text-end"
                                title={obj.schema || 'default'}
                              >
                                {obj.schema || '—'}
                              </span>
                            </label>
                          );
                        })}
                      </div>
                      {objSource === 'catalog' && (
                        <div className="px-2.5 py-1.5 bg-slate-50 dark:bg-slate-950 border-t border-slate-200 dark:border-slate-800 text-[10px] text-slate-500">
                          Loaded from synced metadata catalog (live worker not configured).
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      {objNotice && (
                        <p className="text-[11px] text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/60 rounded-md px-2.5 py-1.5">
                          {objNotice}
                        </p>
                      )}
                      <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-2.5 space-y-2">
                        <p className="text-[11px] font-medium text-slate-700 dark:text-slate-300">
                          Add object manually
                        </p>
                        <div className="grid grid-cols-[1fr_92px] gap-1.5">
                          <input
                            type="text"
                            dir="ltr"
                            placeholder="Table, view, or procedure"
                            value={manualName}
                            onChange={(e) => setManualName(e.target.value)}
                            className="px-2 py-1.5 text-xs font-mono rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                          />
                          <select
                            aria-label="Manual object type"
                            value={manualType}
                            onChange={(e) =>
                              setManualType(e.target.value as 'table' | 'view' | 'stored_procedure')
                            }
                            className="px-1.5 py-1.5 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                          >
                            <option value="table">Table</option>
                            <option value="view">View</option>
                            <option value="stored_procedure">Procedure</option>
                          </select>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <input
                            type="text"
                            dir="ltr"
                            placeholder="Schema (optional metadata)"
                            value={manualSchema}
                            onChange={(e) => setManualSchema(e.target.value)}
                            className="flex-1 px-2 py-1.5 text-xs font-mono rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                          />
                          <AddActionButton
                            icon={Database}
                            label="Queue object"
                            disabled={!manualName.trim()}
                            onClick={addManualObjectToSelection}
                          />
                        </div>
                      </div>

                      {selectedObjectsList.length > 0 && (
                        <div className="rounded-lg border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800">
                          {selectedObjectsList.map((obj) => {
                            const key = getObjectSelectionKey(obj);
                            return (
                              <div key={key} className="flex items-center gap-2 px-2.5 py-1.5">
                                <ConnectorIcon
                                  type={selectedConnection?.type ?? def?.connectionType}
                                  className="w-4 h-4 rounded-md"
                                />
                                <ObjectTypeIcon objectType={obj.objectType} className="w-3.5 h-3.5" />
                                <span className="flex-1 font-medium text-slate-800 dark:text-slate-200 truncate">
                                  {obj.name}
                                </span>
                                <span className="text-[10px] text-slate-500">
                                  {formatObjectTypeLabel(obj.objectType)}
                                </span>
                                {obj.schema && (
                                  <span className="text-[10px] font-mono text-slate-400">
                                    {obj.schema}
                                  </span>
                                )}
                                <button
                                  type="button"
                                  aria-label={`Remove ${obj.name}`}
                                  onClick={() => toggleObjectSelection(obj)}
                                  className="text-slate-400 hover:text-red-600 cursor-pointer"
                                >
                                  <X className="w-3 h-3" />
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}
                </>
              )}
            </section>
          </div>

          <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
            <Button size="sm" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button
              size="sm"
              variant="primary"
              disabled={selectedObjectsList.length === 0 || !selectedConnectionId || !selectedDatabase}
              onClick={confirmSelectedObjects}
            >
              <AddActionGlyph icon={Database} />
              Add Selected ({selectedObjectsList.length})
            </Button>
          </div>
        </>
      )}

      {/* ================== WORKFLOW 2: INDIVIDUAL SOURCE OBJECT CONFIGURATION (SECTIONS A-F) ================== */}
      {isIndividualSourceObject && (
        <>
          <div className="px-3 pt-1.5 border-b border-slate-200 dark:border-slate-800 flex items-center gap-3 overflow-x-auto">
            {([
              ['config', 'Configuration'],
              ['extraction', 'Extraction'],
              ['columns', 'Columns'],
              ['preview', 'Preview'],
            ] as Array<[ObjectTab, string]>).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setObjectTab(id)}
                className={`px-1 py-1.5 text-xs font-medium border-b-2 transition-colors cursor-pointer ${
                  objectTab === id
                    ? 'border-violet-700 text-violet-700 dark:text-violet-400'
                    : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex-1 overflow-y-auto p-4 space-y-5 text-xs">
            {objectTab === 'config' && (
              <>
                {/* A. General Information */}
                <section className="space-y-2.5">
                  <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    A. General Information
                  </h3>
                  <Field label="Pipeline Node Name" htmlFor="obj-node-label" hint="Renaming this node does not change the database object name.">
                    <input
                      id="obj-node-label"
                      className={inputClass}
                      value={node.data.label}
                      onChange={(e) => onUpdateNode(node.id, { label: e.target.value })}
                    />
                  </Field>
                  <dl className="grid grid-cols-2 gap-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3 text-[11px]">
                    <div>
                      <dt className="text-slate-400">Object Name</dt>
                      <dd className="font-mono font-medium text-slate-900 dark:text-slate-100 truncate" title={selectedTable}>
                        {selectedTable}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-slate-400">Schema</dt>
                      <dd className="font-mono text-slate-700 dark:text-slate-300 truncate">
                        {selectedSchema || '—'}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-slate-400">Database</dt>
                      <dd className="font-mono text-slate-700 dark:text-slate-300 truncate" title={selectedDatabase}>
                        {selectedDatabase || '—'}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-slate-400">Object Type</dt>
                      <dd className="inline-flex items-center gap-1.5 text-slate-700 dark:text-slate-300 mt-0.5">
                        <ObjectTypeIcon objectType={selectedObjectTypeRaw} className="w-3.5 h-3.5" />
                        <span>{selectedObjectType}</span>
                      </dd>
                    </div>
                    <div className="col-span-2">
                      <dt className="text-slate-400">Connection</dt>
                      <dd className="flex items-center gap-1.5 mt-0.5 text-slate-800 dark:text-slate-200">
                        {selectedConnection ? (
                          <>
                            <ConnectorIcon type={selectedConnection.type} className="w-4 h-4" />
                            <span className="font-medium truncate">{selectedConnection.name}</span>
                            <span className="text-slate-400 text-[10px] uppercase ms-auto">
                              {def?.name ?? selectedConnection.type}
                            </span>
                          </>
                        ) : (
                          <span className="text-amber-600">Connection #{selectedConnectionId || 'missing'}</span>
                        )}
                      </dd>
                    </div>
                  </dl>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(node.data.disabled)}
                      onChange={(e) => onUpdateNode(node.id, { disabled: e.target.checked })}
                      className="rounded border-slate-300 text-violet-700"
                    />
                    <span className="text-slate-700 dark:text-slate-300">Disable this object during execution</span>
                  </label>
                </section>

                {/* E. Advanced Configuration */}
                <section className="space-y-2.5 pt-4 border-t border-slate-100 dark:border-slate-800">
                  <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    Advanced Configuration
                  </h3>
                  <div className="grid grid-cols-2 gap-2">
                    <Field label="Chunk / Batch Size" htmlFor="obj-batch-size">
                      <input
                        id="obj-batch-size"
                        type="number"
                        dir="ltr"
                        className={`${inputClass} font-mono tabular-nums`}
                        value={batchSizeVal}
                        onChange={(e) => setConfigKey('batchSize', Number(e.target.value))}
                      />
                    </Field>
                    <Field label="Query Timeout (s)" htmlFor="obj-timeout">
                      <input
                        id="obj-timeout"
                        type="number"
                        dir="ltr"
                        className={`${inputClass} font-mono tabular-nums`}
                        value={timeoutVal}
                        onChange={(e) => setConfigKey('queryTimeoutSec', Number(e.target.value))}
                      />
                    </Field>
                    {showParallelAndFetch && (
                      <>
                        <Field label="Fetch Size" htmlFor="obj-fetch-size">
                          <input
                            id="obj-fetch-size"
                            type="number"
                            dir="ltr"
                            className={`${inputClass} font-mono tabular-nums`}
                            value={fetchSizeVal}
                            onChange={(e) => setConfigKey('fetchSize', Number(e.target.value))}
                          />
                        </Field>
                        <Field label="Parallel Readers" htmlFor="obj-parallelism">
                          <input
                            id="obj-parallelism"
                            type="number"
                            dir="ltr"
                            className={`${inputClass} font-mono tabular-nums`}
                            value={parallelVal}
                            onChange={(e) => setConfigKey('parallelism', Number(e.target.value))}
                          />
                        </Field>
                      </>
                    )}
                  </div>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={node.data.config.readOnly !== false}
                      onChange={(e) => setConfigKey('readOnly', e.target.checked)}
                      className="rounded border-slate-300 text-violet-700"
                    />
                    <span className="text-slate-700 dark:text-slate-300">
                      Enforce Read-Only Extraction
                    </span>
                  </label>
                  <div className="space-y-1 text-[11px]">
                    {(batchSizeVal < 100 || batchSizeVal > 1_000_000) && (
                      <p className="text-amber-700 dark:text-amber-400">Batch Size must be between 100 and 1,000,000.</p>
                    )}
                    {showParallelAndFetch && (fetchSizeVal < 100 || fetchSizeVal > 500_000) && (
                      <p className="text-amber-700 dark:text-amber-400">Fetch Size must be between 100 and 500,000.</p>
                    )}
                    {(timeoutVal < 5 || timeoutVal > 3600) && (
                      <p className="text-amber-700 dark:text-amber-400">Query Timeout must be between 5 and 3,600 seconds.</p>
                    )}
                    {showParallelAndFetch && (parallelVal < 1 || parallelVal > 32) && (
                      <p className="text-amber-700 dark:text-amber-400">Parallel Readers must be between 1 and 32.</p>
                    )}
                  </div>
                </section>

                {/* F. Validation */}
                <section className="space-y-2.5 pt-4 border-t border-slate-100 dark:border-slate-800">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      Validation
                    </h3>
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={validatingBackend || !selectedConnectionId}
                      onClick={() => void runBackendValidation()}
                    >
                      {validatingBackend ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          Validating...
                        </>
                      ) : (
                        'Validate Object'
                      )}
                    </Button>
                  </div>

                  {backendChecks && (
                    <div className="space-y-1.5">
                      {backendChecks.map((chk) => (
                        <div
                          key={chk.key}
                          className={`rounded-lg border px-2.5 py-2 text-[11px] flex items-start gap-2 ${
                            chk.status === 'pass'
                              ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300'
                              : chk.status === 'warn'
                                ? 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-300'
                                : 'border-red-200 bg-red-50 text-red-800 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300'
                          }`}
                        >
                          {chk.status === 'pass' ? (
                            <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                          ) : chk.status === 'warn' ? (
                            <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                          ) : (
                            <XCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                          )}
                          <div>
                            <p className="font-semibold">{chk.label}</p>
                            <p>{chk.detail}</p>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {nodeIssues.length > 0 && (
                    <div className="space-y-1.5">
                      {nodeIssues.map((issue, idx) => (
                        <div
                          key={`${issue.code}-${idx}`}
                          className={`rounded-lg border p-2.5 text-[11px] flex items-start gap-2 ${
                            issue.severity === 'error'
                              ? 'border-red-200 bg-red-50 text-red-800 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300'
                              : 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-300'
                          }`}
                        >
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                          <div>
                            <p className="font-mono font-semibold">{issue.code}</p>
                            <p>{issue.message}</p>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {!backendChecks && nodeIssues.length === 0 && (
                    <p className="text-[11px] text-slate-500">
                      Run validation to verify connection availability, database accessibility, object existence, column validity, driver compatibility, and extraction parameters.
                    </p>
                  )}
                </section>
              </>
            )}

            {objectTab === 'extraction' && (
              <>
                {/* B. Extraction Driver */}
                <section className="space-y-2">
                  <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    Extraction Driver
                  </h3>
                  <select
                    aria-label="Extraction driver"
                    className={inputClass}
                    value={activeDriver}
                    onChange={(e) => setConfigKey('driver', e.target.value)}
                  >
                    {compatibleDrivers.map((drv) => (
                      <option key={drv.value} value={drv.value}>
                        {drv.label}
                      </option>
                    ))}
                  </select>
                  <p className="text-[11px] text-slate-500">
                    Showing only drivers compatible with {def?.name}.
                  </p>
                </section>

                {/* C. Extraction Mode OR Stored Procedure Parameters */}
                {isStoredProcedureObject ? (
                  <StoredProcedureParamsEditor
                    schema={selectedSchema || 'dbo'}
                    procedure={selectedTable}
                    discoveredParams={spParams}
                    bindings={spBindings}
                    upstreamNodes={upstreamNodes}
                    loading={spLoading}
                    notice={spNotice}
                    validationErrors={spValidationErrors}
                    onRefresh={() => void loadProcedureParameters()}
                    onChangeBindings={(next) => setConfigKey('parameters', next)}
                  />
                ) : (
                <section className="space-y-2.5 pt-4 border-t border-slate-100 dark:border-slate-800">
                  <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    Extraction Mode
                  </h3>
                  <select
                    aria-label="Extraction mode"
                    className={inputClass}
                    value={activeMode}
                    onChange={(e) => setConfigKey('extractionMode', e.target.value)}
                  >
                    {compatibleModes.map((mode) => (
                      <option key={mode.value} value={mode.value}>
                        {mode.label}
                      </option>
                    ))}
                  </select>

                  {(activeMode === 'incremental' || activeMode === 'date_range') && (
                    <Field label="Watermark / Date Column *" htmlFor="obj-wm-col">
                      <input
                        id="obj-wm-col"
                        dir="ltr"
                        className={`${inputClass} font-mono`}
                        value={String(node.data.config.watermarkColumn ?? '')}
                        onChange={(e) => setConfigKey('watermarkColumn', e.target.value)}
                        placeholder="ModifiedAt"
                      />
                    </Field>
                  )}

                  {activeMode === 'date_range' && (
                    <div className="grid grid-cols-2 gap-2">
                      <Field label="Start Date" htmlFor="obj-date-from">
                        <input
                          id="obj-date-from"
                          type="date"
                          className={inputClass}
                          value={String(node.data.config.dateFrom ?? '')}
                          onChange={(e) => setConfigKey('dateFrom', e.target.value)}
                        />
                      </Field>
                      <Field label="End Date" htmlFor="obj-date-to">
                        <input
                          id="obj-date-to"
                          type="date"
                          className={inputClass}
                          value={String(node.data.config.dateTo ?? '')}
                          onChange={(e) => setConfigKey('dateTo', e.target.value)}
                        />
                      </Field>
                    </div>
                  )}

                  {activeMode === 'custom_sql' ? (
                    <Field label="Custom SQL Query *" htmlFor="obj-custom-sql">
                      <textarea
                        id="obj-custom-sql"
                        rows={5}
                        dir="ltr"
                        className={`${inputClass} font-mono text-xs leading-relaxed`}
                        value={String(node.data.config.customSql ?? '')}
                        onChange={(e) => setConfigKey('customSql', e.target.value)}
                        placeholder={`SELECT * FROM ${selectedSchema ? `${selectedSchema}.` : ''}${selectedTable}`}
                      />
                    </Field>
                  ) : (
                    <Field label="WHERE Filter (optional)" htmlFor="obj-where-filter">
                      <input
                        id="obj-where-filter"
                        dir="ltr"
                        className={`${inputClass} font-mono`}
                        value={String(node.data.config.whereFilter ?? '')}
                        onChange={(e) => setConfigKey('whereFilter', e.target.value)}
                        placeholder="IsDeleted = 0"
                      />
                    </Field>
                  )}
                </section>
                )}
              </>
            )}

            {objectTab === 'columns' && (
              <>
                {/* D. Column Selection */}
                {isStoredProcedureObject ? (
                  <p className="text-[11px] text-slate-500">
                    Stored procedure results use the columns returned by the procedure.
                  </p>
                ) : (
                <section className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      Column Selection ({selectedColsSet.size || 'All'})
                    </h3>
                    <button
                      type="button"
                      disabled={colLoading}
                      onClick={() => void loadColumns()}
                      className="inline-flex items-center gap-1 text-[11px] text-violet-700 dark:text-violet-400 hover:underline cursor-pointer"
                    >
                      <RefreshCw className={`w-3 h-3 ${colLoading ? 'animate-spin' : ''}`} />
                      Refresh
                    </button>
                  </div>

                  {colNotice && (
                    <p className="text-[11px] text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/60 rounded-md px-2.5 py-1.5">
                      {colNotice}
                    </p>
                  )}

                  {columns.length > 0 ? (
                    <>
                      <div className="flex items-center gap-2">
                        <div className="relative flex-1">
                          <Search className="w-3 h-3 text-slate-400 absolute start-2 top-1/2 -translate-y-1/2" />
                          <input
                            type="search"
                            placeholder="Search columns..."
                            value={colSearch}
                            onChange={(e) => setColSearch(e.target.value)}
                            className="w-full ps-6 pe-2 py-1 text-[11px] rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                          />
                        </div>
                        <button
                          type="button"
                          onClick={() => setConfigKey('columns', columns.map((c) => c.name).join(', '))}
                          className="text-[11px] text-violet-700 dark:text-violet-400 hover:underline cursor-pointer whitespace-nowrap"
                        >
                          Select all
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfigKey('columns', '')}
                          className="text-[11px] text-slate-500 hover:underline cursor-pointer whitespace-nowrap"
                        >
                          Clear
                        </button>
                      </div>
                      <div className="rounded-lg border border-slate-200 dark:border-slate-800 max-h-56 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                        {filteredColumns.map((col) => (
                          <label
                            key={col.name}
                            className="flex items-center gap-2 px-2.5 py-1.5 hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer"
                          >
                            <input
                              type="checkbox"
                              checked={selectedColsSet.has(col.name)}
                              onChange={() => toggleColumnSelection(col.name)}
                              className="rounded border-slate-300 text-violet-700"
                            />
                            <div className="min-w-0 flex-1 flex items-center justify-between gap-2">
                              <span className="font-mono text-[11px] text-slate-800 dark:text-slate-200 truncate">
                                {col.name}
                                {col.isPrimaryKey && (
                                  <span className="ms-1 text-[10px] font-sans font-semibold text-amber-600">
                                    PK
                                  </span>
                                )}
                              </span>
                              <span className="text-[10px] font-mono text-slate-400 shrink-0">
                                {col.dataType}
                              </span>
                            </div>
                          </label>
                        ))}
                      </div>
                    </>
                  ) : (
                    <Field
                      label="Selected Columns (comma-separated)"
                      htmlFor="obj-manual-cols"
                      hint="Leave blank to extract all columns."
                    >
                      <input
                        id="obj-manual-cols"
                        dir="ltr"
                        className={`${inputClass} font-mono`}
                        value={String(node.data.config.columns ?? '')}
                        onChange={(e) => setConfigKey('columns', e.target.value)}
                        placeholder="* (all columns)"
                      />
                    </Field>
                  )}
                </section>
                )}
              </>
            )}


            {objectTab === 'preview' && (
              <div className="space-y-3">
                {selectedConnectionId && (
                  <Button
                    size="sm"
                    variant="secondary"
                    className="w-full justify-center"
                    disabled={previewLoading}
                    onClick={() => void loadSamplePreview()}
                  >
                    {previewLoading ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        Loading sample...
                      </>
                    ) : (
                      'Refresh top rows'
                    )}
                  </Button>
                )}

                {previewError && (
                  <div className="rounded-lg border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/30 p-2.5 text-[11px] text-amber-800 dark:text-amber-300">
                    {previewError}
                  </div>
                )}

                {previewCols.length > 0 && previewRows.length > 0 && (
                  <TableContainer
                    toolbar={
                      <TableToolbar
                        className="!border-0 !rounded-none !shadow-none !bg-transparent !p-0"
                        searchValue={previewTable.search}
                        onSearchChange={previewTable.onSearchChange}
                        searchPlaceholder="Search preview rows..."
                      />
                    }
                    footer={
                      <TablePagination
                        page={previewTable.page}
                        pageSize={previewTable.pageSize}
                        totalItems={previewTable.filtered.length}
                        onPageChange={previewTable.setPage}
                        onPageSizeChange={previewTable.setPageSize}
                        exportLabel="Export displayed preview rows"
                        onExport={() =>
                          downloadTableCsv(
                            'node-sample-preview',
                            ['ID', ...previewCols],
                            previewTable.pageRows.map((row) => [
                              row.__id,
                              ...previewCols.map((col) => (row[col] == null ? 'NULL' : String(row[col]))),
                            ]),
                          )
                        }
                      />
                    }
                  >
                    <Table>
                      <TableHead>
                        <tr>
                          <TableHeaderCell
                            className="w-[56px]"
                            sortDir={previewTable.sortKey === 'id' ? previewTable.sortDir : null}
                            onSort={() => previewTable.toggleSort('id')}
                          >
                            ID
                          </TableHeaderCell>
                          {previewCols.map((col) => (
                            <TableHeaderCell
                              key={col}
                              sortDir={previewTable.sortKey === col ? previewTable.sortDir : null}
                              onSort={() => previewTable.toggleSort(col)}
                            >
                              {col}
                            </TableHeaderCell>
                          ))}
                        </tr>
                      </TableHead>
                      <TableBody>
                        {previewTable.pageRows.length === 0 ? (
                          <TableState colSpan={previewCols.length + 1}>No preview rows match this search.</TableState>
                        ) : (
                          previewTable.pageRows.map((row) => (
                            <TableRow key={String(row.__id)}>
                              <TableIdCell id={Number(row.__id)} />
                              {previewCols.map((col) => (
                                <TableCell key={col} mono className="whitespace-nowrap max-w-[180px] truncate">
                                  {row[col] == null ? 'NULL' : String(row[col])}
                                </TableCell>
                              ))}
                            </TableRow>
                          ))
                        )}
                      </TableBody>
                    </Table>
                  </TableContainer>
                )}

                {previewLoading && (
                  <p className="text-[11px] text-slate-500">Loading the first rows of this object...</p>
                )}

                {previewLoaded && !previewLoading && !previewError && previewRows.length === 0 && (
                  <p className="text-[11px] text-slate-500">No rows returned for this object.</p>
                )}
              </div>
            )}
          </div>

          <div className="px-4 py-2.5 border-t border-slate-200 dark:border-slate-800 flex justify-end">
            <Button size="sm" variant="secondary" onClick={onClose}>
              Done
            </Button>
          </div>
        </>
      )}

      {/* ================== WORKFLOW 3: NON-CONNECTOR COMPONENTS (TRANSFORMS, DQ, CODE, DESTINATIONS, FILES, UTILITIES) ================== */}
      {!isConnectorSource && (
        <>
          <div className="px-1.5 pt-1.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-0.5 overflow-x-auto">
            {TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`px-1.5 py-1.5 text-[11px] font-medium border-b-2 transition-colors whitespace-nowrap cursor-pointer shrink-0 ${
                  tab === t.id
                    ? 'border-violet-700 text-violet-700 dark:text-violet-400'
                    : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                {t.label}
                {t.id === 'validation' && nodeIssues.length > 0 && (
                  <span className="ms-0.5 text-red-600 font-mono">({nodeIssues.length})</span>
                )}
              </button>
            ))}
          </div>

          <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs">
            {tab === 'general' && (
              <>
                <Field label="Node Label" htmlFor="node-label">
                  <input
                    id="node-label"
                    className={inputClass}
                    value={node.data.label}
                    onChange={(e) => onUpdateNode(node.id, { label: e.target.value })}
                  />
                </Field>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(node.data.disabled)}
                    onChange={(e) => onUpdateNode(node.id, { disabled: e.target.checked })}
                    className="rounded border-slate-300 text-violet-700"
                  />
                  <span className="text-slate-700 dark:text-slate-300">Disable this node during execution</span>
                </label>
                {def && (
                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3 space-y-1.5 bg-slate-50 dark:bg-slate-950">
                    <p className="font-medium text-slate-800 dark:text-slate-200">{def.name}</p>
                    <p className="text-slate-500">{def.shortDescription}</p>
                    <p className="text-[11px] text-slate-500">Compatibility: {def.compatibilityRequirements}</p>
                  </div>
                )}
              </>
            )}

            {tab === 'specific' && isJoin && (
              <div className="space-y-4">
                {renderField(specificFields[0])}
                <div className="grid grid-cols-1 gap-3">
                  <Field label="Left Input" htmlFor="join-left">
                    <select
                      id="join-left"
                      className={inputClass}
                      value={leftInputId}
                      onChange={(e) => setConfigKey('leftInputId', e.target.value)}
                    >
                      <option value="">Select left upstream node...</option>
                      {upstreamNodes.map((un) => (
                        <option key={un.id} value={un.id}>
                          {un.data.label}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label="Right Input" htmlFor="join-right">
                    <select
                      id="join-right"
                      className={inputClass}
                      value={rightInputId}
                      onChange={(e) => setConfigKey('rightInputId', e.target.value)}
                    >
                      <option value="">Select right upstream node...</option>
                      {upstreamNodes.map((un) => (
                        <option key={un.id} value={un.id}>
                          {un.data.label}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label="Join Type" htmlFor="join-type">
                    <select
                      id="join-type"
                      className={inputClass}
                      value={joinType}
                      onChange={(e) => setConfigKey('joinType', e.target.value)}
                    >
                      <option value="INNER">INNER JOIN</option>
                      <option value="LEFT">LEFT JOIN</option>
                      <option value="RIGHT">RIGHT JOIN</option>
                      <option value="FULL OUTER">FULL OUTER JOIN</option>
                      <option value="CROSS">CROSS JOIN</option>
                    </select>
                  </Field>
                </div>

                {upstreamNodes.length < 2 && (
                  <div className="rounded-lg border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/40 px-3 py-2 text-[11px] text-amber-800 dark:text-amber-200">
                    Connect at least 2 upstream nodes to this Join node to configure key conditions.
                  </div>
                )}

                {joinType !== 'CROSS' && (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <p className="font-medium text-slate-800 dark:text-slate-200">Join Conditions</p>
                      <button
                        type="button"
                        onClick={() =>
                          setConfigKey('conditions', [
                            ...joinConditions,
                            { leftColumn: '', operator: '=', rightColumn: '' },
                          ])
                        }
                        className="inline-flex items-center gap-1 text-ink-muted hover:text-ink cursor-pointer"
                        title="Add Condition"
                        aria-label="Add Condition"
                      >
                        <Plus className="w-3 h-3" strokeWidth={1.9} />
                        <GitMerge className="w-3 h-3" strokeWidth={1.7} />
                      </button>
                    </div>

                    <datalist id="join-left-cols">
                      {leftColumns.map((c) => (
                        <option key={c} value={c} />
                      ))}
                    </datalist>
                    <datalist id="join-right-cols">
                      {rightColumns.map((c) => (
                        <option key={c} value={c} />
                      ))}
                    </datalist>

                    {joinConditions.map((cond, idx) => (
                      <div key={idx} className="grid grid-cols-[1fr_56px_1fr_24px] gap-1.5 items-center">
                        <input
                          list="join-left-cols"
                          placeholder="Left col"
                          value={cond.leftColumn}
                          onChange={(e) => updateJoinCondition(idx, { leftColumn: e.target.value })}
                          className="px-2 py-1.5 text-[11px] font-mono rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                        />
                        <select
                          value={cond.operator || '='}
                          onChange={(e) => updateJoinCondition(idx, { operator: e.target.value })}
                          className="px-1 py-1.5 text-[11px] font-mono rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                        >
                          {JOIN_OPERATORS.map((op) => (
                            <option key={op} value={op}>
                              {op}
                            </option>
                          ))}
                        </select>
                        <input
                          list="join-right-cols"
                          placeholder="Right col"
                          value={cond.rightColumn}
                          onChange={(e) => updateJoinCondition(idx, { rightColumn: e.target.value })}
                          className="px-2 py-1.5 text-[11px] font-mono rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                        />
                        <button
                          type="button"
                          aria-label="Remove condition"
                          disabled={joinConditions.length <= 1}
                          onClick={() =>
                            setConfigKey(
                              'conditions',
                              joinConditions.filter((_, i) => i !== idx),
                            )
                          }
                          className="text-slate-400 hover:text-rose-600 disabled:opacity-30 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {tab === 'specific' && !isJoin && (
              <>
                {specificFields.length === 0 ? (
                  <p className="text-slate-500">No component-specific parameters defined.</p>
                ) : (
                  specificFields.map(renderField)
                )}

                {isDestination && (
                  <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-3">
                    {(selectedConnection || selectedTable) && (
                      <div className="rounded-lg border border-emerald-200/85 dark:border-emerald-500/35 bg-emerald-50/60 dark:bg-emerald-950/20 px-3 py-2.5 space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wide text-emerald-700 dark:text-emerald-300">
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                            Destination Target
                          </span>
                          <span className="text-[10px] font-medium text-emerald-700 dark:text-emerald-300">
                            {selectedConnection
                              ? CONNECTOR_LABELS[normalizeConnectorType(selectedConnection.type)]
                              : def?.name ?? 'Destination'}
                          </span>
                        </div>
                        {selectedConnection && (
                          <div className="flex items-center gap-2 text-xs text-ink">
                            <ConnectorIcon type={selectedConnection.type} className="w-5 h-5" />
                            <span className="font-medium truncate">{selectedConnection.name}</span>
                          </div>
                        )}
                        {selectedTable && (
                          <div className="flex items-center gap-1.5 text-[11px] font-mono text-ink-secondary">
                            <ObjectTypeIcon objectType="table" className="w-3.5 h-3.5" />
                            <span className="truncate">
                              {selectedSchema ? `${selectedSchema}.` : ''}
                              {selectedTable}
                            </span>
                          </div>
                        )}
                      </div>
                    )}
                    {node.data.componentId === 'dst_parquet' && (
                      <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 px-3 py-2 space-y-1">
                        <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">Saved file</p>
                        <p className="text-[11px] text-slate-700 dark:text-slate-200 font-mono break-all">
                          {String(node.data.config.outputDirectory ?? '').replace(/[\\/]+$/, '') || '/data/staging'}
                          /
                          {String(node.data.config.fileNaming ?? 'part-{index}-{execution_id}.parquet')}
                        </p>
                        <p className="text-[11px] text-slate-500">
                          Parquet parts are written to this directory using the saved file name.
                        </p>
                      </div>
                    )}
                    <Field
                      label="Column Mapping (JSON)"
                      htmlFor="cfg-col-mapping"
                      hint='Optional source-to-target map, e.g. {"Amount":"total_amount"}'
                    >
                      <textarea
                        id="cfg-col-mapping"
                        rows={3}
                        dir="ltr"
                        className={`${inputClass} font-mono text-xs`}
                        value={String(node.data.config.columnMapping ?? '')}
                        onChange={(e) => setConfigKey('columnMapping', e.target.value)}
                        placeholder='{"OrderID": "order_id"}'
                      />
                    </Field>
                  </div>
                )}
              </>
            )}

            {tab === 'io' && (
              <div className="space-y-3">
                {ioFields.length > 0 ? (
                  ioFields.map(renderField)
                ) : (
                  <div className="space-y-2 text-slate-500">
                    <p>
                      Inputs accepted:{' '}
                      <span className="font-mono text-slate-800 dark:text-slate-200">
                        {def?.inputs.min ?? 0}–{def?.inputs.max ?? 1}
                      </span>
                    </p>
                    <p>
                      Outputs produced:{' '}
                      <span className="font-mono text-slate-800 dark:text-slate-200">
                        {def?.outputs.min ?? 0}–{def?.outputs.max ?? 1}
                      </span>
                    </p>
                    <p className="text-[11px]">
                      Schema propagation runs automatically during topological validation on the backend.
                    </p>
                  </div>
                )}
              </div>
            )}

            {tab === 'advanced' && (
              <>
                {advancedFields.length > 0 ? (
                  advancedFields.map(renderField)
                ) : (
                  <>
                    <Field label="Retry Count" htmlFor="cfg-retries">
                      <input
                        id="cfg-retries"
                        type="number"
                        min={0}
                        max={5}
                        className={`${inputClass} font-mono tabular-nums`}
                        value={Number(node.data.config.retries ?? 1)}
                        onChange={(e) => setConfigKey('retries', Number(e.target.value))}
                      />
                    </Field>
                    <Field label="Timeout (seconds)" htmlFor="cfg-timeout">
                      <input
                        id="cfg-timeout"
                        type="number"
                        min={10}
                        max={3600}
                        className={`${inputClass} font-mono tabular-nums`}
                        value={Number(node.data.config.timeoutSeconds ?? 300)}
                        onChange={(e) => setConfigKey('timeoutSeconds', Number(e.target.value))}
                      />
                    </Field>
                  </>
                )}
                {def?.id === 'code_python' && (
                  <p className="text-[11px] text-amber-700 dark:text-amber-400">
                    Custom Python runs inside an isolated worker subprocess with AST validation and timeout limits — never inside the API server process.
                  </p>
                )}
              </>
            )}

            {tab === 'validation' && (
              <div className="space-y-3">
                {nodeIssues.length === 0 ? (
                  <div className="flex items-center gap-2 text-emerald-700 dark:text-emerald-400">
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    <span>No graph validation issues detected on this node.</span>
                  </div>
                ) : (
                  nodeIssues.map((issue, idx) => (
                    <div
                      key={`${issue.code}-${idx}`}
                      className={`rounded-lg border p-2.5 text-[11px] flex items-start gap-2 ${
                        issue.severity === 'error'
                          ? 'border-red-200 bg-red-50 text-red-800 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300'
                          : 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-300'
                      }`}
                    >
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      <div>
                        <p className="font-mono font-semibold">{issue.code}</p>
                        <p>{issue.message}</p>
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}

            {tab === 'preview' && (
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3 space-y-1.5">
                <p className="font-medium text-slate-800 dark:text-slate-200 inline-flex items-center gap-1.5">
                  <Eye className="w-3.5 h-3.5" />
                  Configuration Snapshot
                </p>
                <pre
                  dir="ltr"
                  className="font-mono text-[10px] text-slate-600 dark:text-slate-400 overflow-x-auto whitespace-pre-wrap"
                >
                  {JSON.stringify(node.data.config, null, 2)}
                </pre>
              </div>
            )}
          </div>

          <div className="px-4 py-2.5 border-t border-slate-200 dark:border-slate-800 flex justify-end">
            <Button size="sm" variant="secondary" onClick={onClose}>
              Done
            </Button>
          </div>
        </>
      )}
    </aside>
  );
}
