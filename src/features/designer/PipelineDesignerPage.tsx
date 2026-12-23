import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Background,
  Controls,
  MiniMap,
  ReactFlow,
  addEdge,
  useEdgesState,
  useNodesState,
  type Connection,
  type Edge,
  type ReactFlowInstance,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import {
  BrainCircuit,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Database,
  Eye,
  History,
  LayoutGrid,
  Play,
  Plus,
  Redo2,
  Save,
  Search,
  ShieldCheck,
  Undo2,
} from 'lucide-react';
import {
  CATEGORY_LABELS,
  COMPONENT_REGISTRY,
  getComponentById,
  type ComponentCategory,
  type EtlComponentDefinition,
} from '../../server/domain/component-registry';
import {
  autoLayoutGraph,
  isNodeConfigured,
  validatePipelineGraph,
  type GraphValidationIssue,
  type PipelineEdgeDef,
  type PipelineNodeDef,
} from '../../server/domain/dag-engine';
import { apiRequest } from '../../shared/api/client';
import { useApp } from '../../shared/lib/app-context';
import type { ConnectionDTO, DiscoveryObjectType, PipelineDTO } from '../../shared/types/platform';
import { Button } from '../../shared/ui/Button';
import { ObjectTypeIcon } from '../../shared/ui/ConnectorIcon';
import { Dialog } from '../../shared/ui/Dialog';
import { Field, inputClass } from '../../shared/ui/FormPrimitives';
import { PIPELINE_ROLE_TONES, SEMANTIC_TONES } from '../../shared/ui/semantic-colors';
import { StatusLabel } from '../../shared/ui/StatusLabel';
import {
  CATEGORY_ICON_MAP,
  PipelineComponentIcon,
} from './component-icons';
import {
  DESIGNER_NODE_TYPES,
  type DesignerFlowNode,
} from './designer-nodes';
import { NodeConfigPanel } from './NodeConfigPanel';
import { ScheduleModal } from './ScheduleModal';

const CATEGORY_ORDER: ComponentCategory[] = [
  'sources',
  'transformations',
  'data_quality',
  'custom_code',
  'destinations',
  'utilities',
];

const INITIAL_COLLAPSED: Record<string, boolean> = {
  sources: false,
  transformations: false,
  data_quality: false,
  custom_code: false,
  destinations: false,
  utilities: false,
};

function toFlowNode(n: PipelineNodeDef): DesignerFlowNode {
  const def = getComponentById(n.componentId);
  const configured = isNodeConfigured(n);
  return {
    id: n.id,
    type: 'etlNode',
    position: n.position ?? { x: 80, y: 120 },
    data: {
      componentId: n.componentId,
      label: n.label,
      category: n.category,
      shortDescription: def?.shortDescription ?? n.description,
      config: n.config ?? {},
      disabled: n.disabled,
      status: n.disabled
        ? 'disabled'
        : n.status ?? (configured ? 'configured' : 'not_configured'),
      lastRunInfo: n.lastRunInfo ?? null,
      errorMessage: n.errorMessage ?? null,
      hasInputs: (def?.inputs.max ?? 1) > 0,
      hasOutputs: (def?.outputs.max ?? 1) > 0,
      runtimeKey: def?.runtimeKey,
    },
  };
}

function toNodeDefs(nodes: DesignerFlowNode[]): PipelineNodeDef[] {
  return nodes.map((n) => ({
    id: n.id,
    componentId: n.data.componentId,
    label: n.data.label,
    category: n.data.category,
    position: n.position,
    config: n.data.config,
    disabled: n.data.disabled,
  }));
}

function toEdgeDefs(edges: Edge[]): PipelineEdgeDef[] {
  return edges.map((e) => ({
    id: e.id,
    source: e.source,
    target: e.target,
    sourceHandle: e.sourceHandle ?? undefined,
    targetHandle: e.targetHandle ?? undefined,
    label: typeof e.label === 'string' ? e.label : undefined,
  }));
}

export function PipelineDesignerPage() {
  const {
    notify,
    navigate,
    accessibleTenants,
    activeTenantId,
    isPlatformAdmin,
    pendingDesignerPipelineId,
    clearPendingDesignerPipelineId,
    openMeridianAi,
  } = useApp();
  const [pipelines, setPipelines] = useState<PipelineDTO[]>([]);
  const [connections, setConnections] = useState<ConnectionDTO[]>([]);
  const [selectedPipelineId, setSelectedPipelineId] = useState<number | null>(null);
  const [nodes, setNodes, onNodesChange] = useNodesState<DesignerFlowNode>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([]);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [expanded, setExpanded] = useState<Record<string, boolean>>(INITIAL_COLLAPSED);
  const [issues, setIssues] = useState<GraphValidationIssue[]>([]);
  const [execStatus, setExecStatus] = useState<string>('draft');
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [addSourceOpen, setAddSourceOpen] = useState(false);
  const [newPipelineOpen, setNewPipelineOpen] = useState(false);
  const [creatingPipeline, setCreatingPipeline] = useState(false);
  const [newPipelineForm, setNewPipelineForm] = useState({
    name: '',
    description: '',
    pipelineType: 'incremental',
    environment: 'production',
    tenantId: '' as string,
  });
  const [undoStack, setUndoStack] = useState<Array<{ nodes: DesignerFlowNode[]; edges: Edge[] }>>([]);
  const [redoStack, setRedoStack] = useState<Array<{ nodes: DesignerFlowNode[]; edges: Edge[] }>>([]);
  const clipboardRef = useRef<DesignerFlowNode | null>(null);
  const rfInstance = useRef<ReactFlowInstance<DesignerFlowNode, Edge> | null>(null);

  const selectedPipeline = pipelines.find((p) => p.id === selectedPipelineId) ?? null;
  const selectedNode = nodes.find((n) => n.id === selectedNodeId) ?? null;

  const pushHistory = useCallback(() => {
    setUndoStack((prev) => [...prev.slice(-24), { nodes, edges }]);
    setRedoStack([]);
  }, [nodes, edges]);

  const loadPipelineGraph = useCallback(async (pid: number | null) => {
    if (!pid) {
      setNodes([]);
      setEdges([]);
      setSelectedNodeId(null);
      setIssues([]);
      return;
    }
    try {
      const res = await apiRequest<{
        graph: { nodes: PipelineNodeDef[]; edges: PipelineEdgeDef[] } | null;
      }>(`/pipelines/${pid}/graph`);
      if (res.graph && res.graph.nodes.length > 0) {
        setNodes(res.graph.nodes.map(toFlowNode));
        setEdges(
          res.graph.edges.map((e) => ({ id: e.id, source: e.source, target: e.target, label: e.label })),
        );
      } else {
        setNodes([]);
        setEdges([]);
      }
      setSelectedNodeId(null);
      setIssues([]);
    } catch {
      setNodes([]);
      setEdges([]);
    }
  }, [setNodes, setEdges]);

  const loadContext = useCallback(async (preferredPipelineId?: number | null) => {
    try {
      const tenantQuery =
        typeof activeTenantId === 'number' ? `?tenantId=${activeTenantId}` : '';
      const [pRes, cRes] = await Promise.all([
        apiRequest<{ pipelines: PipelineDTO[] }>(`/pipelines${tenantQuery}`),
        apiRequest<{ connections: ConnectionDTO[] }>(`/connections${tenantQuery}`),
      ]);
      setPipelines(pRes.pipelines);
      setConnections(cRes.connections);
      const target =
        (preferredPipelineId && pRes.pipelines.some((p) => p.id === preferredPipelineId)
          ? preferredPipelineId
          : pRes.pipelines[0]?.id) ?? null;
      setSelectedPipelineId(target);
      const found = pRes.pipelines.find((p) => p.id === target);
      setExecStatus(found?.lastExecutionStatus || found?.status || 'draft');
      await loadPipelineGraph(target);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to load designer context.', 'error');
    }
  }, [activeTenantId, loadPipelineGraph, notify]);

  const handledPendingRef = useRef<number | null>(null);
  const initialLoadDoneRef = useRef(false);

  useEffect(() => {
    if (pendingDesignerPipelineId && handledPendingRef.current !== pendingDesignerPipelineId) {
      handledPendingRef.current = pendingDesignerPipelineId;
      initialLoadDoneRef.current = true;
      clearPendingDesignerPipelineId();
      void loadContext(pendingDesignerPipelineId);
      return;
    }
    if (!initialLoadDoneRef.current) {
      initialLoadDoneRef.current = true;
      void loadContext();
    }
  }, [loadContext, pendingDesignerPipelineId, clearPendingDesignerPipelineId]);

  useEffect(() => {
    if (typeof activeTenantId === 'number') {
      setNewPipelineForm((prev) => ({ ...prev, tenantId: String(activeTenantId) }));
    } else if (accessibleTenants[0] && !newPipelineForm.tenantId) {
      setNewPipelineForm((prev) => ({ ...prev, tenantId: String(accessibleTenants[0].id) }));
    }
  }, [activeTenantId, accessibleTenants, newPipelineForm.tenantId]);

  const onConnect = useCallback(
    (conn: Connection) => {
      if (conn.source === conn.target) {
        notify('Self-loop connections are not allowed.', 'warning');
        return;
      }
      pushHistory();
      setEdges((eds) => addEdge({ ...conn, id: `e_${Date.now()}` }, eds));
    },
    [pushHistory, notify, setEdges],
  );

  const addComponentNode = (comp: EtlComponentDefinition, position?: { x: number; y: number }) => {
    pushHistory();
    const id = `n_${comp.id}_${Date.now().toString(36)}`;
    const pos = position ?? {
      x: 120 + (nodes.length % 5) * 60,
      y: 100 + (nodes.length % 4) * 60,
    };
    const isConnectorSource = comp.category === 'sources' && Boolean(comp.requiresConnection);
    const newNode = toFlowNode({
      id,
      componentId: comp.id,
      label: comp.name,
      category: comp.category,
      position: pos,
      config: isConnectorSource
        ? { ...comp.defaultConfig, _sourceSetup: true }
        : { ...comp.defaultConfig },
    });
    setNodes((prev) => [...prev, newNode]);
    setSelectedNodeId(id);
  };

  const handleAddSourceObjects = (
    objects: Array<{
      componentId: string;
      connectionId: string;
      database: string;
      schema: string;
      table: string;
      objectType?: DiscoveryObjectType;
    }>,
    replaceDraftNodeId?: string,
  ) => {
    if (objects.length === 0) return;
    pushHistory();
    const draftNode = replaceDraftNodeId
      ? nodes.find((n) => n.id === replaceDraftNodeId)
      : undefined;
    const baseNodes = replaceDraftNodeId
      ? nodes.filter((n) => n.id !== replaceDraftNodeId)
      : nodes;
    const added: DesignerFlowNode[] = [];
    const existingKeys = new Set(
      baseNodes
        .filter((n) => n.data.category === 'sources' && String(n.data.config.table ?? '').trim())
        .map((n) => `${n.data.config.connectionId}|${n.data.config.database}|${n.data.config.schema}|${n.data.config.table}`),
    );
    let skipped = 0;
    const startX = draftNode?.position.x ?? 80;
    const startY = draftNode?.position.y ?? 80 + baseNodes.filter((n) => n.data.category === 'sources').length * 116;

    objects.forEach((obj, idx) => {
      const sig = `${obj.connectionId}|${obj.database}|${obj.schema}|${obj.table}`;
      if (existingKeys.has(sig)) {
        skipped += 1;
        return;
      }
      existingKeys.add(sig);
      const comp = getComponentById(obj.componentId) ?? getComponentById('src_sqlserver');
      if (!comp) return;
      const id = `n_src_${Date.now().toString(36)}_${idx}`;
      const matchedConn = connections.find((c) => String(c.id) === String(obj.connectionId));
      const normalizedType: DiscoveryObjectType =
        obj.objectType === 'stored_procedure'
          ? 'stored_procedure'
          : obj.objectType === 'view'
            ? 'view'
            : obj.objectType === 'materialized_view'
              ? 'materialized_view'
              : 'table';
      const flowNode = toFlowNode({
        id,
        componentId: comp.id,
        label: obj.table,
        category: 'sources',
        position: {
          x: startX,
          y: startY + added.length * 136,
        },
        config: {
          ...comp.defaultConfig,
          connectionId: obj.connectionId,
          database: obj.database,
          schema: obj.schema,
          table: obj.table,
          objectType: normalizedType,
          ...(normalizedType === 'stored_procedure' ? { parameters: [] } : {}),
          _sourceSetup: false,
        },
      });
      flowNode.data.connectionName = matchedConn?.name ?? null;
      flowNode.data.connectionType = matchedConn?.type ?? null;
      added.push(flowNode);
    });

    if (added.length > 0) {
      setNodes([...baseNodes, ...added]);
      if (replaceDraftNodeId) {
        setEdges((prev) => prev.filter((e) => e.source !== replaceDraftNodeId && e.target !== replaceDraftNodeId));
      }
      setSelectedNodeId(added[0].id);
      notify(
        `Added ${added.length} source object(s)${skipped > 0 ? ` (${skipped} duplicate skipped)` : ''}.`,
        'success',
      );
    } else if (skipped > 0) {
      if (replaceDraftNodeId) {
        setNodes(baseNodes);
        setEdges((prev) => prev.filter((e) => e.source !== replaceDraftNodeId && e.target !== replaceDraftNodeId));
        setSelectedNodeId(null);
      }
      notify('Selected objects are already present in the pipeline.', 'info');
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    const compId = e.dataTransfer.getData('application/meridian-component');
    const comp = getComponentById(compId);
    if (!comp) return;
    const pos = rfInstance.current?.screenToFlowPosition({ x: e.clientX, y: e.clientY });
    addComponentNode(comp, pos);
  };

  const handleUpdateNode = (
    nodeId: string,
    patch: { label?: string; disabled?: boolean; config?: Record<string, unknown> },
  ) => {
    setNodes((prev) =>
      prev.map((n) => {
        if (n.id !== nodeId) return n;
        const nextConfig = patch.config ?? n.data.config;
        const nextDisabled = patch.disabled ?? n.data.disabled;
        const configured = isNodeConfigured({
          id: n.id,
          componentId: n.data.componentId,
          label: patch.label ?? n.data.label,
          category: n.data.category,
          config: nextConfig,
          disabled: nextDisabled,
        });
        return {
          ...n,
          data: {
            ...n.data,
            label: patch.label ?? n.data.label,
            disabled: nextDisabled,
            config: nextConfig,
            status: nextDisabled ? 'disabled' : configured ? 'configured' : 'not_configured',
          },
        };
      }),
    );
  };

  const handleDuplicate = (nodeId: string) => {
    const src = nodes.find((n) => n.id === nodeId);
    if (!src) return;
    pushHistory();
    const copyId = `n_${Date.now().toString(36)}`;
    setNodes((prev) => [
      ...prev,
      {
        ...src,
        id: copyId,
        position: { x: src.position.x + 40, y: src.position.y + 40 },
        data: { ...src.data, label: `${src.data.label} (copy)` },
      },
    ]);
    setSelectedNodeId(copyId);
  };

  const handleDeleteNode = (nodeId: string) => {
    pushHistory();
    setNodes((prev) => prev.filter((n) => n.id !== nodeId));
    setEdges((prev) => prev.filter((e) => e.source !== nodeId && e.target !== nodeId));
    if (selectedNodeId === nodeId) setSelectedNodeId(null);
  };

  const handleUndo = () => {
    const prev = undoStack[undoStack.length - 1];
    if (!prev) return;
    setRedoStack((r) => [...r, { nodes, edges }]);
    setUndoStack((u) => u.slice(0, -1));
    setNodes(prev.nodes);
    setEdges(prev.edges);
  };

  const handleRedo = () => {
    const next = redoStack[redoStack.length - 1];
    if (!next) return;
    setUndoStack((u) => [...u, { nodes, edges }]);
    setRedoStack((r) => r.slice(0, -1));
    setNodes(next.nodes);
    setEdges(next.edges);
  };

  const handleAutoLayout = () => {
    pushHistory();
    const laidOut = autoLayoutGraph({ nodes: toNodeDefs(nodes), edges: toEdgeDefs(edges) });
    const posMap = new Map(laidOut.nodes.map((n) => [n.id, n.position]));
    setNodes((prev) =>
      prev.map((n) => ({ ...n, position: posMap.get(n.id) ?? n.position })),
    );
    setTimeout(() => rfInstance.current?.fitView({ padding: 0.16 }), 60);
    notify('Applied topological auto-layout.', 'info');
  };

  const handleValidate = () => {
    const res = validatePipelineGraph({ nodes: toNodeDefs(nodes), edges: toEdgeDefs(edges) });
    setIssues(res.issues);
    const errCount = res.issues.filter((i) => i.severity === 'error').length;
    if (res.valid) {
      notify(`DAG valid: ${res.executionOrder.length} node(s) compiled across ${res.stages.length} stage(s).`, 'success');
    } else {
      notify(`Validation found ${errCount} error(s). Inspect highlighted nodes.`, 'error');
    }
    return res;
  };

  const handleSave = async () => {
    if (!selectedPipelineId) {
      notify('Create or select a pipeline before saving.', 'warning');
      return;
    }
    const res = handleValidate();
    try {
      await apiRequest(`/pipelines/${selectedPipelineId}/graph`, {
        method: 'PUT',
        body: JSON.stringify({
          nodes: toNodeDefs(nodes),
          edges: toEdgeDefs(edges),
          viewport: rfInstance.current?.getViewport(),
        }),
      });
      notify(`Saved DAG graph (${res.valid ? 'valid' : 'with warnings/errors'}).`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to save graph.', 'error');
    }
  };

  const handleRun = async () => {
    if (!selectedPipelineId) {
      notify('Create or select a pipeline first.', 'warning');
      return;
    }
    const val = handleValidate();
    if (!val.valid) return;
    try {
      await apiRequest(`/pipelines/${selectedPipelineId}/execute`, { method: 'POST' });
      setExecStatus('queued');
      notify('Execution queued for Python Data Plane worker.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to trigger run.', 'error');
    }
  };

  const handleCreatePipeline = async (e: React.FormEvent) => {
    e.preventDefault();
    const tenantId = Number(newPipelineForm.tenantId || activeTenantId || accessibleTenants[0]?.id);
    if (!tenantId) {
      notify('Select a tenant for the new pipeline.', 'warning');
      return;
    }
    setCreatingPipeline(true);
    try {
      const res = await apiRequest<{ pipeline: PipelineDTO }>('/pipelines', {
        method: 'POST',
        body: JSON.stringify({
          tenantId,
          name: newPipelineForm.name.trim(),
          description: newPipelineForm.description.trim(),
          pipelineType: newPipelineForm.pipelineType,
          environment: newPipelineForm.environment,
        }),
      });
      notify(`Pipeline "${res.pipeline.name}" (${res.pipeline.code}) created.`, 'success');
      setNewPipelineOpen(false);
      setNewPipelineForm((prev) => ({ ...prev, name: '', description: '' }));
      await loadContext(res.pipeline.id);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to create pipeline.', 'error');
    } finally {
      setCreatingPipeline(false);
    }
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void handleSave();
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'c' && selectedNode) {
        clipboardRef.current = selectedNode;
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'v' && clipboardRef.current) {
        handleDuplicate(clipboardRef.current.id);
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && selectedNode) {
        handleDeleteNode(selectedNode.id);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const hasSearch = search.trim().length > 0;
  const groupedPalette = useMemo(() => {
    const q = search.trim().toLowerCase();
    return CATEGORY_ORDER.map((cat) => ({
      category: cat,
      label: CATEGORY_LABELS[cat],
      items: COMPONENT_REGISTRY.filter((c) => {
        if (c.category !== cat) return false;
        if (!q) return true;
        return c.name.toLowerCase().includes(q) || c.shortDescription.toLowerCase().includes(q);
      }),
    })).filter((g) => g.items.length > 0);
  }, [search]);

  const scopedConnections = useMemo(() => {
    if (selectedPipeline?.tenantId) {
      return connections.filter((c) => c.tenantId === selectedPipeline.tenantId);
    }
    if (typeof activeTenantId === 'number') {
      return connections.filter((c) => c.tenantId === activeTenantId);
    }
    return connections;
  }, [connections, selectedPipeline, activeTenantId]);

  const enrichedNodes = useMemo(() => {
    const connMap = new Map(connections.map((c) => [String(c.id), c]));
    return nodes.map((n) => {
      const cid = String(n.data.config.connectionId ?? '').trim();
      const matched = cid ? connMap.get(cid) : undefined;
      if (!matched) return n;
      if (
        n.data.connectionName === matched.name &&
        n.data.connectionType === matched.type
      ) {
        return n;
      }
      return {
        ...n,
        data: {
          ...n.data,
          connectionName: matched.name,
          connectionType: matched.type,
        },
      };
    });
  }, [nodes, connections]);

  const legendItems: Array<{ category: ComponentCategory; label: string }> = [
    { category: 'sources', label: 'Source' },
    { category: 'destinations', label: 'Destination' },
    { category: 'transformations', label: 'Transformation' },
    { category: 'data_quality', label: 'Data Quality' },
    { category: 'custom_code', label: 'Custom Code' },
  ];

  return (
    <div className="flex flex-col h-[calc(100vh-140px)] min-h-[600px] rounded-[var(--gradian-radius-card)] border border-line bg-surface soft-surface-card overflow-hidden">
      {/* Top Toolbar */}
      <div className="px-3 py-2 border-b border-line flex flex-wrap xl:flex-nowrap items-center justify-between gap-2 bg-surface-subtle">
        <div className="flex items-center gap-2 min-w-0 shrink">
          <select
            aria-label="Select pipeline"
            className="h-[var(--gradian-control-h-sm)] rounded-[var(--gradian-radius-sm)] border border-line bg-surface px-2.5 text-[length:var(--gradian-fs-input)] font-semibold text-ink max-w-[220px] truncate focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500/30"
            value={selectedPipelineId ?? ''}
            onChange={(e) => {
              const pid = e.target.value ? Number(e.target.value) : null;
              setSelectedPipelineId(pid);
              const found = pipelines.find((p) => p.id === pid);
              setExecStatus(found?.lastExecutionStatus || found?.status || 'draft');
              void loadPipelineGraph(pid);
            }}
          >
            {pipelines.length === 0 ? (
              <option value="">No pipelines yet</option>
            ) : (
              pipelines.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))
            )}
          </select>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => setNewPipelineOpen(true)}
            className="px-2.5 whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" strokeWidth={1.65} />
            New Pipeline
          </Button>
          {selectedPipeline && (
            <span className="shrink-0 whitespace-nowrap flex items-center gap-1.5">
              <span className="hidden 2xl:inline font-mono text-[length:var(--gradian-fs-meta)] text-ink-muted">
                {selectedPipeline.code}
              </span>
              <StatusLabel status={execStatus} />
            </span>
          )}
        </div>

        <div className="flex flex-wrap xl:flex-nowrap items-center gap-1 shrink-0">
          <Button
            size="sm"
            variant="outlineAccent"
            onClick={() => openMeridianAi({ pipelineId: selectedPipelineId })}
            className="px-2.5 whitespace-nowrap"
          >
            <BrainCircuit className="w-3.5 h-3.5" strokeWidth={1.65} />
            Meridian AI
          </Button>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => setAddSourceOpen(true)}
            className="px-2.5 whitespace-nowrap"
          >
            <Database className="w-3.5 h-3.5" strokeWidth={1.65} />
            Add Source
          </Button>
          <Button size="sm" variant="ghost" onClick={handleUndo} disabled={undoStack.length === 0} title="Undo (Ctrl+Z)" className="px-2">
            <Undo2 className="w-3.5 h-3.5" strokeWidth={1.65} />
          </Button>
          <Button size="sm" variant="ghost" onClick={handleRedo} disabled={redoStack.length === 0} title="Redo (Ctrl+Shift+Z)" className="px-2">
            <Redo2 className="w-3.5 h-3.5" strokeWidth={1.65} />
          </Button>
          <Button size="sm" variant="ghost" onClick={handleAutoLayout} title="Auto Layout" className="px-2 whitespace-nowrap">
            <LayoutGrid className="w-3.5 h-3.5" strokeWidth={1.65} />
            Layout
          </Button>
          <Button size="sm" variant="secondary" onClick={handleValidate} className="px-2.5 whitespace-nowrap">
            <ShieldCheck className="w-3.5 h-3.5" strokeWidth={1.65} />
            Validate
          </Button>
          <Button size="sm" variant="secondary" onClick={() => setPreviewOpen(true)} className="px-2.5 whitespace-nowrap">
            <Eye className="w-3.5 h-3.5" strokeWidth={1.65} />
            Preview
          </Button>
          <Button size="sm" variant="secondary" onClick={() => setHistoryOpen(true)} className="px-2.5 whitespace-nowrap">
            <History className="w-3.5 h-3.5" strokeWidth={1.65} />
            Versions
          </Button>
          <Button size="sm" variant="secondary" onClick={() => setScheduleOpen(true)} disabled={!selectedPipelineId} className="px-2.5 whitespace-nowrap">
            <CalendarClock className="w-3.5 h-3.5" strokeWidth={1.65} />
            Schedule
          </Button>
          <Button size="sm" variant="secondary" onClick={() => void handleSave()} disabled={!selectedPipelineId} className="px-2.5 whitespace-nowrap">
            <Save className="w-3.5 h-3.5" strokeWidth={1.65} />
            Save
          </Button>
          <Button size="sm" variant="primary" onClick={() => void handleRun()} disabled={!selectedPipelineId} className="px-3 whitespace-nowrap">
            <Play className="w-3.5 h-3.5" strokeWidth={1.65} />
            Run
          </Button>
        </div>
      </div>

      {/* Semantic Role & Object Legend Bar */}
      <div className="px-4 py-1.5 border-b border-line-subtle bg-surface flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-[11px] text-ink-muted">
        <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1">
          <span className="font-semibold text-ink-subtle uppercase tracking-wider text-[10px]">
            Legend
          </span>
          {legendItems.map((item) => {
            const tone = SEMANTIC_TONES[PIPELINE_ROLE_TONES[item.category]];
            return (
              <span key={item.category} className="inline-flex items-center gap-1.5 whitespace-nowrap">
                <span className={`w-2 h-2 rounded-full ${tone.dot}`} aria-hidden="true" />
                <span className="font-medium text-ink-secondary">{item.label}</span>
              </span>
            );
          })}
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-ink-subtle">
          <span className="inline-flex items-center gap-1 whitespace-nowrap">
            <ObjectTypeIcon objectType="table" className="w-3 h-3" />
            Table
          </span>
          <span className="inline-flex items-center gap-1 whitespace-nowrap">
            <ObjectTypeIcon objectType="view" className="w-3 h-3" />
            View
          </span>
          <span className="inline-flex items-center gap-1 whitespace-nowrap">
            <ObjectTypeIcon objectType="stored_procedure" className="w-3 h-3" />
            Stored Procedure
          </span>
        </div>
      </div>

      {/* Main 3-pane Workspace */}
      <div className="flex-1 flex min-h-0">
        {/* Left Component Palette */}
        <aside className="hidden md:flex w-[248px] shrink-0 border-e border-line-subtle flex-col bg-surface">
          <div className="p-2.5 border-b border-line-subtle">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-ink-subtle absolute start-2.5 top-1/2 -translate-y-1/2" strokeWidth={1.65} />
              <input
                type="text"
                placeholder="Search components..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="w-full h-[var(--gradian-control-h-sm)] ps-8 pe-2.5 rounded-[var(--gradian-radius-sm)] border border-line bg-surface-subtle text-[length:var(--gradian-fs-input)] text-ink placeholder:text-ink-subtle focus:outline-none focus:border-[var(--gradian-primary-border)] focus:ring-2 focus:ring-violet-500/20"
              />
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-2 space-y-1">
            {groupedPalette.map((group) => {
              const isOpen = hasSearch ? true : Boolean(expanded[group.category]);
              const CatIcon = CATEGORY_ICON_MAP[group.category];
              return (
                <div key={group.category}>
                  <button
                    type="button"
                    onClick={() =>
                      setExpanded((prev) => ({ ...prev, [group.category]: !isOpen }))
                    }
                    className="w-full flex items-center justify-between px-2 py-1.5 text-[length:var(--gradian-fs-table-head)] font-semibold uppercase tracking-wide text-ink-muted hover:text-ink cursor-pointer rounded-md hover:bg-surface-subtle transition-colors"
                  >
                    <span className="inline-flex items-center gap-1.5">
                      <CatIcon className="w-3.5 h-3.5 shrink-0 text-ink-subtle" strokeWidth={1.65} />
                      {group.label} ({group.items.length})
                    </span>
                    {isOpen ? (
                      <ChevronDown className="w-3 h-3" strokeWidth={1.65} />
                    ) : (
                      <ChevronRight className="w-3 h-3 rtl:rotate-180" strokeWidth={1.65} />
                    )}
                  </button>
                  {isOpen && (
                    <div className="space-y-1 mt-0.5 mb-2">
                      {group.items.map((comp) => (
                        <div
                          key={comp.id}
                          draggable
                          onDragStart={(e) =>
                            e.dataTransfer.setData('application/meridian-component', comp.id)
                          }
                          onClick={() => addComponentNode(comp)}
                          className="group px-2.5 py-2 rounded-[var(--gradian-radius-sm)] border border-line-subtle bg-surface hover:border-[var(--gradian-primary-border)] hover:bg-accent-soft cursor-grab active:cursor-grabbing transition-colors flex items-start gap-2.5"
                        >
                          <PipelineComponentIcon
                            componentId={comp.id}
                            category={comp.category}
                            size="sm"
                            className="mt-0.5"
                          />
                          <div className="min-w-0">
                            <p className="text-[length:var(--gradian-fs-table-body)] font-medium text-ink truncate group-hover:text-accent-ink">
                              {comp.name}
                            </p>
                            <p className="text-[length:var(--gradian-fs-badge)] text-ink-subtle line-clamp-1">{comp.shortDescription}</p>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </aside>

        {/* React Flow Canvas */}
        <div
          className="flex-1 min-w-0 h-full relative"
          dir="ltr"
          onDragOver={(e) => e.preventDefault()}
          onDrop={handleDrop}
        >
          <ReactFlow
            nodes={enrichedNodes}
            edges={edges}
            nodeTypes={DESIGNER_NODE_TYPES}
            onInit={(inst) => {
              rfInstance.current = inst;
            }}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onConnect={onConnect}
            onNodeClick={(_, n) => setSelectedNodeId(n.id)}
            onPaneClick={() => setSelectedNodeId(null)}
            fitView
            fitViewOptions={{ padding: 0.16 }}
            deleteKeyCode={null}
            className="bg-canvas"
          >
            <Background gap={18} size={1} />
            <Controls position="bottom-left" />
            <MiniMap
              position="bottom-right"
              className="!bg-surface !border !border-line !rounded-[var(--gradian-radius-sm)]"
            />
          </ReactFlow>

          {nodes.length === 0 && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-6">
              <div className="pointer-events-auto max-w-sm text-center rounded-[var(--gradian-radius-card)] border border-dashed border-line bg-surface/95 soft-surface-card px-6 py-5 space-y-3">
                <div>
                  <p className="text-[length:var(--gradian-fs-card-title)] font-semibold text-ink">
                    {selectedPipeline ? 'Start building your pipeline' : 'Create your first pipeline'}
                  </p>
                  <p className="text-[length:var(--gradian-fs-table-body)] text-ink-muted mt-1">
                    {selectedPipeline
                      ? 'Click "Add Source" to pick a data source and add tables, views, or stored procedures directly to the canvas.'
                      : 'Click "New Pipeline" in the toolbar to create a pipeline in your active tenant.'}
                  </p>
                </div>
                {selectedPipeline && (
                  <Button size="sm" variant="primary" onClick={() => setAddSourceOpen(true)}>
                    <Database className="w-3.5 h-3.5" strokeWidth={1.65} />
                    Add Source
                  </Button>
                )}
              </div>
            </div>
          )}

          {issues.length > 0 && (
            <div className="absolute top-3 start-3 max-w-md rounded-[var(--gradian-radius-sm)] border border-amber-200 dark:border-amber-800 bg-surface/95 px-3 py-2 text-[length:var(--gradian-fs-meta)] shadow-md space-y-1">
              {issues.slice(0, 3).map((iss, i) => (
                <p
                  key={`${iss.code}-${i}`}
                  className={iss.severity === 'error' ? 'text-red-700 dark:text-red-400' : 'text-amber-700 dark:text-amber-400'}
                >
                  <span className="font-mono font-semibold">{iss.code}:</span> {iss.message}
                </p>
              ))}
            </div>
          )}
        </div>

        {/* Right Node Configuration Panel */}
        {selectedNode && (
          <NodeConfigPanel
            node={selectedNode}
            allNodes={nodes}
            allEdges={edges}
            connections={scopedConnections}
            issues={issues}
            onClose={() => setSelectedNodeId(null)}
            onUpdateNode={handleUpdateNode}
            onAddSourceNodes={handleAddSourceObjects}
            onManageConnections={() => navigate('connections')}
            onDuplicate={handleDuplicate}
            onDelete={handleDeleteNode}
          />
        )}
      </div>

      {/* Add Source Component Selector */}
      <Dialog
        open={addSourceOpen}
        title="Add Source"
        description="Select a source type to add to the pipeline, then choose its connection, database, and tables, views, or stored procedures."
        onClose={() => setAddSourceOpen(false)}
        maxWidthClass="max-w-2xl"
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
          {COMPONENT_REGISTRY.filter((c) => c.category === 'sources').map((comp) => (
            <button
              key={comp.id}
              type="button"
              onClick={() => {
                addComponentNode(comp);
                setAddSourceOpen(false);
              }}
              className="group text-start p-3 rounded-[14px] border border-line bg-surface hover:border-[var(--gradian-primary-border)] hover:bg-accent-soft transition-colors cursor-pointer flex items-start gap-2.5"
            >
              <PipelineComponentIcon componentId={comp.id} category="sources" size="md" className="mt-0.5" />
              <div className="min-w-0">
                <p className="text-[length:var(--gradian-fs-table-body)] font-semibold text-ink group-hover:text-accent-ink">
                  {comp.name}
                </p>
                <p className="text-[length:var(--gradian-fs-meta)] text-ink-muted line-clamp-2 mt-0.5">
                  {comp.shortDescription}
                </p>
              </div>
            </button>
          ))}
        </div>
      </Dialog>

      {/* New Pipeline Modal */}
      <Dialog
        open={newPipelineOpen}
        title="Create New Pipeline"
        description="Define a pipeline workspace and start designing its DAG immediately."
        onClose={() => setNewPipelineOpen(false)}
        maxWidthClass="max-w-lg"
      >
        <form onSubmit={handleCreatePipeline} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="sm:col-span-2">
              <Field label="Pipeline Name" htmlFor="new-pipe-name">
                <input
                  id="new-pipe-name"
                  required
                  className={inputClass}
                  value={newPipelineForm.name}
                  onChange={(e) => setNewPipelineForm({ ...newPipelineForm, name: e.target.value })}
                  placeholder="ERP Sales Orders Sync"
                />
              </Field>
            </div>
            {(isPlatformAdmin || accessibleTenants.length > 1) && (
              <Field label="Tenant" htmlFor="new-pipe-tenant">
                <select
                  id="new-pipe-tenant"
                  required
                  className={inputClass}
                  value={newPipelineForm.tenantId}
                  onChange={(e) => setNewPipelineForm({ ...newPipelineForm, tenantId: e.target.value })}
                >
                  <option value="">Select tenant...</option>
                  {accessibleTenants.map((ten) => (
                    <option key={ten.id} value={ten.id}>
                      {ten.name} ({ten.code})
                    </option>
                  ))}
                </select>
              </Field>
            )}
            <Field label="Pipeline Type" htmlFor="new-pipe-type">
              <select
                id="new-pipe-type"
                className={inputClass}
                value={newPipelineForm.pipelineType}
                onChange={(e) => setNewPipelineForm({ ...newPipelineForm, pipelineType: e.target.value })}
              >
                <option value="full">Full / Batch</option>
                <option value="incremental">Incremental</option>
                <option value="cdc">CDC</option>
                <option value="snapshot">Snapshot</option>
                <option value="transformation">Transformation</option>
              </select>
            </Field>
            <Field label="Environment" htmlFor="new-pipe-env">
              <select
                id="new-pipe-env"
                className={inputClass}
                value={newPipelineForm.environment}
                onChange={(e) => setNewPipelineForm({ ...newPipelineForm, environment: e.target.value })}
              >
                <option value="production">Production</option>
                <option value="staging">Staging</option>
                <option value="test">Test</option>
                <option value="development">Development</option>
              </select>
            </Field>
          </div>
          <Field label="Description" htmlFor="new-pipe-desc">
            <textarea
              id="new-pipe-desc"
              rows={2}
              className={inputClass}
              value={newPipelineForm.description}
              onChange={(e) => setNewPipelineForm({ ...newPipelineForm, description: e.target.value })}
              placeholder="Extracts orders and customers from SQL Server and loads analytics warehouse."
            />
          </Field>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={() => setNewPipelineOpen(false)}>
              Cancel
            </Button>
            <Button variant="primary" type="submit" disabled={creatingPipeline}>
              {creatingPipeline ? 'Creating...' : 'Create Pipeline'}
            </Button>
          </div>
        </form>
      </Dialog>

      <ScheduleModal
        open={scheduleOpen}
        pipelineId={selectedPipeline?.id ?? null}
        pipelineName={selectedPipeline?.name ?? 'Pipeline'}
        onClose={() => setScheduleOpen(false)}
      />

      <Dialog
        open={previewOpen}
        title="Compiled Execution Plan Preview"
        description="Backend topological stages are compiled strictly from DAG edges and are independent of canvas coordinates."
        onClose={() => setPreviewOpen(false)}
        maxWidthClass="max-w-lg"
      >
        {(() => {
          const val = validatePipelineGraph({ nodes: toNodeDefs(nodes), edges: toEdgeDefs(edges) });
          return (
            <div className="space-y-3 text-xs">
              <p className="inline-flex items-center gap-1.5 font-medium">
                <CheckCircle2 className={`w-4 h-4 ${val.valid ? 'text-emerald-600' : 'text-amber-600'}`} />
                {val.valid ? 'Valid DAG ready for execution' : `${val.issues.length} issue(s) must be reviewed`}
              </p>
              <div className="space-y-1.5">
                {val.stages.map((stage, i) => (
                  <div key={i} className="rounded-[var(--gradian-radius-sm)] border border-line bg-surface-subtle px-3 py-2 flex flex-wrap items-center gap-2">
                    <span className="font-mono text-[length:var(--gradian-fs-meta)] text-accent-ink font-semibold shrink-0">
                      Stage {i + 1}
                    </span>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {stage.map((id) => {
                        const n = nodes.find((item) => item.id === id);
                        return (
                          <span
                            key={id}
                            className="inline-flex items-center gap-1.5 rounded-md border border-line bg-surface px-2 py-0.5 text-ink"
                          >
                            {n && (
                              <PipelineComponentIcon
                                componentId={n.data.componentId}
                                category={n.data.category}
                                size="xs"
                              />
                            )}
                            <span>{n?.data.label ?? id}</span>
                          </span>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <Button size="sm" variant="secondary" onClick={() => setPreviewOpen(false)}>
                  Close
                </Button>
                <Button
                  size="sm"
                  variant="primary"
                  onClick={() => {
                    navigator.clipboard?.writeText(JSON.stringify({ nodes: toNodeDefs(nodes), edges: toEdgeDefs(edges) }, null, 2));
                    notify('Copied pipeline DAG JSON to clipboard.', 'success');
                  }}
                >
                  <Copy className="w-3.5 h-3.5" strokeWidth={1.65} />
                  Copy JSON
                </Button>
              </div>
            </div>
          );
        })()}
      </Dialog>

      <Dialog
        open={historyOpen}
        title="Pipeline Graph Version History"
        description="Graph snapshots are versioned whenever saved in PostgreSQL."
        onClose={() => setHistoryOpen(false)}
        maxWidthClass="max-w-md"
      >
        <div className="space-y-2 text-[length:var(--gradian-fs-table-body)]">
          <div className="rounded-[var(--gradian-radius-sm)] border border-line bg-surface-subtle p-3 flex items-center justify-between">
            <div>
              <p className="font-medium text-ink">
                Current v{selectedPipeline?.currentVersion ?? 1}
              </p>
              <p className="text-ink-muted">{nodes.length} nodes · {edges.length} edges</p>
            </div>
            <StatusLabel status="published" />
          </div>
          <p className="text-[length:var(--gradian-fs-meta)] text-ink-muted">
            Use the Version Control page for side-by-side diffs and immutable version rollbacks.
          </p>
        </div>
      </Dialog>
    </div>
  );
}
