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
  ArrowLeft,
  CalendarClock,
  CheckCircle2,
  Copy,
  Cpu,
  Eye,
  GitBranch,
  History,
  Layers,
  LayoutGrid,
  Loader2,
  Play,
  Redo2,
  Save,
  ShieldCheck,
  Undo2,
} from 'lucide-react';
import {
  getComponentById,
  type EtlComponentDefinition,
} from '../../server/domain/component-registry';
import {
  autoLayoutGraph,
  isNodeConfigured,
  validatePipelineGraph,
  type GraphValidationIssue,
  type PipelineEdgeDef,
  type PipelineGraphDef,
  type PipelineNodeDef,
} from '../../server/domain/dag-engine';
import { apiRequest } from '../../shared/api/client';
import { useApp } from '../../shared/lib/app-context';
import type { ConnectionDTO, DiscoveryObjectType, ExecutionDTO, PipelineDTO } from '../../shared/types/platform';
import type { PipelineTemplate } from '../../shared/lib/pipeline-phase3';
import { CreatePipelineDialog } from '../pipelines/CreatePipelineDialog';
import { PipelineTemplatesDialog } from '../pipelines/PipelineTemplatesDialog';
import { Button } from '../../shared/ui/Button';
import { ActionIconButton, AddActionButton } from '../../shared/ui/DataTable';
import { Dialog } from '../../shared/ui/Dialog';
import { StatusLabel } from '../../shared/ui/StatusLabel';
import { PipelineComponentIcon } from './component-icons';
import {
  DESIGNER_NODE_TYPES,
  type DesignerFlowNode,
} from './designer-nodes';
import { DesignerAiSidebar } from './DesignerAiSidebar';
import { DesignerComponentsMenu } from './DesignerComponentsMenu';
import { NodeConfigPanel } from './NodeConfigPanel';
import { ScheduleModal } from './ScheduleModal';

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
    locale,
    activeTenantId,
    accessibleTenants,
    pendingDesignerPipelineId,
    clearPendingDesignerPipelineId,
    can,
    canAccessRoute,
  } = useApp();
  const canWrite = can('pipeline:write');
  const canRun = can('execution:trigger');
  const canSchedule = can('schedule:write') || can('schedule:read');
  const canUseAi = canAccessRoute('meridian_ai');
  const [pipelines, setPipelines] = useState<PipelineDTO[]>([]);
  const [connections, setConnections] = useState<ConnectionDTO[]>([]);
  const [selectedPipelineId, setSelectedPipelineId] = useState<number | null>(null);
  const [loadingContext, setLoadingContext] = useState(true);
  const [loadingGraph, setLoadingGraph] = useState(false);
  const [nodes, setNodes, onNodesChange] = useNodesState<DesignerFlowNode>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([]);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [componentsMenuOpen, setComponentsMenuOpen] = useState(false);
  const [aiSidebarOpen, setAiSidebarOpen] = useState(false);
  const [issues, setIssues] = useState<GraphValidationIssue[]>([]);
  const [execStatus, setExecStatus] = useState<string>('draft');
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [newPipelineOpen, setNewPipelineOpen] = useState(false);
  const [createSeed, setCreateSeed] = useState<{ name?: string; description?: string; templateId?: string | null }>({});
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [undoStack, setUndoStack] = useState<Array<{ nodes: DesignerFlowNode[]; edges: Edge[] }>>([]);
  const [redoStack, setRedoStack] = useState<Array<{ nodes: DesignerFlowNode[]; edges: Edge[] }>>([]);
  const clipboardRef = useRef<DesignerFlowNode | null>(null);
  const rfInstance = useRef<ReactFlowInstance<DesignerFlowNode, Edge> | null>(null);
  const contextReqRef = useRef(0);
  const graphReqRef = useRef(0);
  const lastTenantRef = useRef<typeof activeTenantId>(activeTenantId);

  const selectedPipeline = pipelines.find((p) => p.id === selectedPipelineId) ?? null;
  const selectedNode = nodes.find((n) => n.id === selectedNodeId) ?? null;
  const pushHistory = useCallback(() => {
    setUndoStack((prev) => [...prev.slice(-24), { nodes, edges }]);
    setRedoStack([]);
  }, [nodes, edges]);

  const loadPipelineGraph = useCallback(async (pid: number | null) => {
    const reqId = ++graphReqRef.current;
    setNodes([]);
    setEdges([]);
    setSelectedNodeId(null);
    setIssues([]);
    if (!pid) {
      setLoadingGraph(false);
      return;
    }
    setLoadingGraph(true);
    try {
      const res = await apiRequest<{
        graph: { nodes: PipelineNodeDef[]; edges: PipelineEdgeDef[] } | null;
      }>(`/pipelines/${pid}/graph`);
      if (reqId !== graphReqRef.current) return;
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
      if (reqId !== graphReqRef.current) return;
      setNodes([]);
      setEdges([]);
    } finally {
      if (reqId === graphReqRef.current) {
        setLoadingGraph(false);
      }
    }
  }, [setNodes, setEdges]);

  const loadContext = useCallback(async (preferredPipelineId?: number | null) => {
    const reqId = ++contextReqRef.current;
    setLoadingContext(true);
    setNodes([]);
    setEdges([]);
    setSelectedNodeId(null);
    setIssues([]);
    try {
      const tenantQuery =
        typeof activeTenantId === 'number' ? `?tenantId=${activeTenantId}` : '';
      const [pRes, cRes] = await Promise.all([
        apiRequest<{ pipelines: PipelineDTO[] }>(`/pipelines${tenantQuery}`),
        apiRequest<{ connections: ConnectionDTO[] }>(`/connections${tenantQuery}`),
      ]);
      if (reqId !== contextReqRef.current) return;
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
      if (reqId !== contextReqRef.current) return;
      notify(err instanceof Error ? err.message : 'Failed to load designer context.', 'error');
    } finally {
      if (reqId === contextReqRef.current) {
        setLoadingContext(false);
      }
    }
  }, [activeTenantId, loadPipelineGraph, notify, setEdges, setNodes]);

  const handledPendingRef = useRef<number | null>(null);
  const initialLoadDoneRef = useRef(false);

  useEffect(() => {
    if (pendingDesignerPipelineId && handledPendingRef.current !== pendingDesignerPipelineId) {
      handledPendingRef.current = pendingDesignerPipelineId;
      initialLoadDoneRef.current = true;
      lastTenantRef.current = activeTenantId;
      clearPendingDesignerPipelineId();
      void loadContext(pendingDesignerPipelineId);
      return;
    }
    if (!initialLoadDoneRef.current) {
      initialLoadDoneRef.current = true;
      lastTenantRef.current = activeTenantId;
      void loadContext();
      return;
    }
    if (lastTenantRef.current !== activeTenantId) {
      lastTenantRef.current = activeTenantId;
      void loadContext();
    }
  }, [activeTenantId, loadContext, pendingDesignerPipelineId, clearPendingDesignerPipelineId]);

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

  const addComponentNode = (
    comp: EtlComponentDefinition,
    position?: { x: number; y: number },
    initialConfig?: Record<string, unknown>,
    customLabel?: string,
    connectionMeta?: { connectionName?: string | null; connectionType?: string | null },
  ) => {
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
      label: customLabel ?? comp.name,
      category: comp.category,
      position: pos,
      config: isConnectorSource
        ? { ...comp.defaultConfig, _sourceSetup: true, ...(initialConfig ?? {}) }
        : { ...comp.defaultConfig, ...(initialConfig ?? {}) },
    });
    if (connectionMeta?.connectionName) newNode.data.connectionName = connectionMeta.connectionName;
    if (connectionMeta?.connectionType) newNode.data.connectionType = connectionMeta.connectionType;
    setNodes((prev) => [...prev, newNode]);
    setSelectedNodeId(id);
  };

  const handleSelectSourceConnection = (
    connection: ConnectionDTO,
    comp: EtlComponentDefinition,
  ) => {
    addComponentNode(
      comp,
      undefined,
      {
        connectionId: String(connection.id),
        database: connection.databaseName ?? '',
        schema: '',
        table: '',
        _sourceSetup: true,
      },
      connection.name,
      { connectionName: connection.name, connectionType: connection.type },
    );
  };

  const handleSelectDestinationConnection = (
    connection: ConnectionDTO,
    comp: EtlComponentDefinition,
  ) => {
    addComponentNode(
      comp,
      undefined,
      {
        connectionId: String(connection.id),
        database: connection.databaseName ?? '',
        schema: '',
        table: '',
      },
      connection.name,
      { connectionName: connection.name, connectionType: connection.type },
    );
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
    handleValidate();
    try {
      await apiRequest(`/pipelines/${selectedPipelineId}/graph`, {
        method: 'PUT',
        body: JSON.stringify({
          nodes: toNodeDefs(nodes),
          edges: toEdgeDefs(edges),
          viewport: rfInstance.current?.getViewport(),
        }),
      });
      const hasDestination = nodes.some((node) => getComponentById(node.data.componentId)?.category === 'destinations');
      notify(
        hasDestination
          ? 'Pipeline saved.'
          : 'Pipeline saved. Add a destination before running it.',
        'success',
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to save graph.', 'error');
    }
  };

  const TERMINAL_RUN_STATUSES = new Set(['succeeded', 'partially_succeeded', 'failed', 'cancelled', 'timed_out', 'skipped']);

  const pollManualRun = async (executionId: number) => {
    for (let attempt = 0; attempt < 90; attempt += 1) {
      await new Promise((resolve) => window.setTimeout(resolve, 2000));
      try {
        const res = await apiRequest<{ execution: ExecutionDTO }>(`/executions/${executionId}`);
        setExecStatus(res.execution.status);
        if (TERMINAL_RUN_STATUSES.has(res.execution.status)) {
          notify(
            res.execution.status === 'succeeded' || res.execution.status === 'partially_succeeded'
              ? `Pipeline run ${res.execution.executionCode} finished.`
              : `Pipeline run ${res.execution.executionCode} ended as ${res.execution.status}.`,
            res.execution.status === 'failed' || res.execution.status === 'timed_out' ? 'error' : 'success',
          );
          return;
        }
      } catch {
        return;
      }
    }
  };

  const handleRun = async () => {
    if (!selectedPipelineId) {
      notify('Create or select a pipeline first.', 'warning');
      return;
    }
    const val = handleValidate();
    if (!val.valid) return;
    const hasDestination = nodes.some((node) => getComponentById(node.data.componentId)?.category === 'destinations');
    if (!hasDestination) {
      notify('Add a destination node before running this pipeline.', 'warning');
      return;
    }
    try {
      if (canWrite) {
        await apiRequest(`/pipelines/${selectedPipelineId}/graph`, {
          method: 'PUT',
          body: JSON.stringify({
            nodes: toNodeDefs(nodes),
            edges: toEdgeDefs(edges),
            viewport: rfInstance.current?.getViewport(),
          }),
        });
      }
      const res = await apiRequest<{
        execution: ExecutionDTO;
        workerDispatch: { message: string; dispatched: boolean };
      }>(`/pipelines/${selectedPipelineId}/execute`, {
        method: 'POST',
        body: JSON.stringify({ triggerType: 'manual' }),
      });
      setExecStatus(res.execution.status || 'running');
      notify(res.workerDispatch.message || 'Pipeline started on the Python worker now.', 'success');
      void pollManualRun(res.execution.id);
    } catch (err) {
      setExecStatus('failed');
      notify(err instanceof Error ? err.message : 'Failed to start the pipeline run.', 'error');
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

  const toggleComponentsMenu = () => {
    setComponentsMenuOpen((prev) => !prev);
  };

  const effectiveTenantId =
    selectedPipeline?.tenantId ??
    (typeof activeTenantId === 'number' ? activeTenantId : accessibleTenants[0]?.id);

  const handleApplyAiGraph = useCallback(
    (graph: PipelineGraphDef, label?: string) => {
      if (!graph.nodes || graph.nodes.length === 0) {
        notify('The proposed pipeline contains no nodes.', 'warning');
        return;
      }
      pushHistory();
      const laidOut = autoLayoutGraph({ nodes: graph.nodes, edges: graph.edges ?? [] });
      setNodes(laidOut.nodes.map(toFlowNode));
      setEdges(
        laidOut.edges.map((e) => ({
          id: e.id,
          source: e.source,
          target: e.target,
          sourceHandle: e.sourceHandle,
          targetHandle: e.targetHandle,
          label: e.label,
        })),
      );
      setSelectedNodeId(null);
      setIssues([]);
      setTimeout(() => rfInstance.current?.fitView({ padding: 0.16 }), 60);
      notify(
        `Applied ${label ? `"${label}"` : 'proposed pipeline'} (${laidOut.nodes.length} nodes) to the designer canvas.`,
        'success',
      );
    },
    [notify, pushHistory, setEdges, setNodes],
  );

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



  return (
    <div className="flex-1 min-h-0 w-full min-w-0 flex flex-col rounded-[var(--gradian-radius-card)] border border-line bg-surface soft-surface-card overflow-hidden">
      {/* Top Toolbar */}
      <div className="px-3 py-2 border-b border-line flex flex-wrap items-center justify-between gap-2 bg-surface-subtle shrink-0">
        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
          <ActionIconButton
            label={locale === 'fa' ? 'بازگشت به پایپ‌لاین‌ها' : 'Back to pipelines'}
            onClick={() => navigate('pipelines')}
          >
            <ArrowLeft className="w-4 h-4 rtl:rotate-180" strokeWidth={1.7} />
          </ActionIconButton>
          <select
            aria-label="Select pipeline"
            className="h-[var(--gradian-control-h-sm)] rounded-[var(--gradian-radius-sm)] border border-line bg-surface px-2.5 text-[length:var(--gradian-fs-input)] font-semibold text-ink max-w-[200px] truncate focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500/30"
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
              <option value="">{loadingContext ? 'Loading pipelines…' : 'No pipelines yet'}</option>
            ) : (
              pipelines.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))
            )}
          </select>
          {selectedPipeline && (
            <>
              <button
                type="button"
                data-components-menu-trigger="true"
                onClick={toggleComponentsMenu}
                title="Components"
                aria-label="Components"
                aria-expanded={componentsMenuOpen}
                aria-haspopup="dialog"
                className={`inline-flex items-center justify-center w-[var(--gradian-control-h-sm)] h-[var(--gradian-control-h-sm)] rounded-[var(--gradian-radius-sm)] border transition-colors duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500/35 shrink-0 ${
                  componentsMenuOpen
                    ? 'border-[var(--gradian-primary-border)] bg-accent-soft text-accent-ink ring-2 ring-violet-500/20'
                    : 'border-line bg-surface text-ink-secondary hover:text-ink hover:bg-surface-hover hover:border-line-strong'
                }`}
              >
                <Cpu className="w-4 h-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
              </button>
              <span className="shrink-0 whitespace-nowrap flex items-center gap-1.5 ms-1">
                <span className="hidden 2xl:inline font-mono text-[length:var(--gradian-fs-meta)] text-ink-muted">
                  {selectedPipeline.code}
                </span>
                {execStatus.toLowerCase() !== 'draft' && <StatusLabel status={execStatus} />}
              </span>
            </>
          )}
        </div>

        <div className="flex flex-wrap xl:flex-nowrap items-center gap-1 shrink-0">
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
          <Button
            size="sm"
            variant="secondary"
            onClick={() => setTemplatesOpen(true)}
            title="Pipeline Templates"
            aria-label="Pipeline Templates"
            className={`px-2.5 whitespace-nowrap ${
              templatesOpen
                ? '!border-[var(--gradian-primary-border)] !bg-accent-soft !text-accent-ink ring-2 ring-violet-500/20'
                : ''
            }`}
          >
            <Layers className="w-3.5 h-3.5" strokeWidth={1.65} aria-hidden="true" />
            Template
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
          {canSchedule && (
            <Button size="sm" variant="secondary" onClick={() => setScheduleOpen(true)} disabled={!selectedPipelineId} className="px-2.5 whitespace-nowrap">
              <CalendarClock className="w-3.5 h-3.5" strokeWidth={1.65} />
              Schedule
            </Button>
          )}
          {canWrite && (
            <Button size="sm" variant="secondary" onClick={() => void handleSave()} disabled={!selectedPipelineId} className="px-2.5 whitespace-nowrap">
              <Save className="w-3.5 h-3.5" strokeWidth={1.65} />
              Save
            </Button>
          )}
          {canRun && (
            <Button size="sm" variant="primary" onClick={() => void handleRun()} disabled={!selectedPipelineId} className="px-3 whitespace-nowrap">
              <Play className="w-3.5 h-3.5" strokeWidth={1.65} />
              Run
            </Button>
          )}
        </div>
      </div>

      {/* Main Workspace: Collapsible Meridian AI Sidebar + Canvas + Config Panel */}
      <div className="flex-1 flex min-h-0 min-w-0 overflow-hidden">
        {canUseAi && (
          <DesignerAiSidebar
            open={aiSidebarOpen}
            onToggleOpen={() => setAiSidebarOpen((prev) => !prev)}
            pipelineId={selectedPipelineId}
            pipelineName={selectedPipeline?.name ?? null}
            tenantId={effectiveTenantId}
            onApplyGraphToCanvas={handleApplyAiGraph}
          />
        )}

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

          <DesignerComponentsMenu
            open={componentsMenuOpen}
            onClose={() => setComponentsMenuOpen(false)}
            connections={scopedConnections}
            onSelectSourceConnection={handleSelectSourceConnection}
            onSelectDestinationConnection={handleSelectDestinationConnection}
            onSelectComponent={(comp) => addComponentNode(comp)}
            onCreateConnection={() => navigate('connections')}
          />

          {(loadingContext || loadingGraph) && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-canvas/60 backdrop-blur-[1px]">
              <div className="inline-flex items-center gap-2 rounded-[var(--gradian-radius-sm)] border border-line bg-surface/95 px-3.5 py-2 text-xs text-ink-muted shadow-xs">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-accent-ink" strokeWidth={1.75} aria-hidden="true" />
                <span>{locale === 'fa' ? 'در حال بارگذاری پایپ‌لاین…' : 'Loading pipeline…'}</span>
              </div>
            </div>
          )}

          {!loadingContext && !loadingGraph && nodes.length === 0 && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-6">
              {selectedPipeline ? (
                <div className="pointer-events-auto max-w-sm text-center rounded-[var(--gradian-radius-card)] border border-dashed border-line bg-surface/95 soft-surface-card px-6 py-5 space-y-3">
                  <div>
                    <p className="text-[length:var(--gradian-fs-card-title)] font-semibold text-ink">
                      Start building your pipeline
                    </p>
                    <p className="text-[length:var(--gradian-fs-table-body)] text-ink-muted mt-1">
                      Open Components to add connections or transforms, or pick a saved template.
                    </p>
                  </div>
                  <div className="flex items-center justify-center">
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => setComponentsMenuOpen(true)}
                    >
                      <Cpu className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
                      Components
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="pointer-events-auto max-w-xs text-center rounded-[var(--gradian-radius-card)] border border-dashed border-line bg-surface/95 soft-surface-card px-7 py-6 space-y-4">
                  <p className="text-[length:var(--gradian-fs-card-title)] font-semibold text-ink">
                    Create your first pipeline
                  </p>
                  <div className="flex items-center justify-center gap-2">
                    <AddActionButton
                      icon={GitBranch}
                      label="New Pipeline"
                      onClick={() => {
                        setCreateSeed({});
                        setNewPipelineOpen(true);
                      }}
                    />
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => setTemplatesOpen(true)}
                      title="Pipeline Templates"
                      aria-label="Pipeline Templates"
                      className={`px-2.5 whitespace-nowrap ${
                        templatesOpen
                          ? '!border-[var(--gradian-primary-border)] !bg-accent-soft !text-accent-ink ring-2 ring-violet-500/20'
                          : ''
                      }`}
                    >
                      <Layers className="w-3.5 h-3.5" strokeWidth={1.65} aria-hidden="true" />
                      Template
                    </Button>
                  </div>
                </div>
              )}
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



      <PipelineTemplatesDialog
        open={templatesOpen}
        onClose={() => setTemplatesOpen(false)}
        onSelectTemplate={(tpl: PipelineTemplate) => {
          setCreateSeed({
            name: tpl.name,
            description: tpl.summary,
            templateId: tpl.id,
          });
          setTemplatesOpen(false);
          setNewPipelineOpen(true);
          notify(`Loaded template "${tpl.name}". Confirm the pipeline name and tenant to create it.`, 'info');
        }}
      />

      <CreatePipelineDialog
        open={newPipelineOpen}
        initial={createSeed}
        initialTemplateId={createSeed.templateId}
        onClose={() => {
          setNewPipelineOpen(false);
          setCreateSeed({});
        }}
        onCreated={(pipeline) => loadContext(pipeline.id)}
      />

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
