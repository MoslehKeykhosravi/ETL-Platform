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
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Eye,
  History,
  LayoutGrid,
  Play,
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
import { DEMO_CONNECTIONS, DEMO_PIPELINES } from '../../shared/api/demo-seed';
import { DEMO_NODE_EXECUTIONS, DEMO_PIPELINE_GRAPHS } from '../../shared/api/demo-seed-enterprise';
import { useApp } from '../../shared/lib/app-context';
import type { ConnectionDTO, PipelineDTO } from '../../shared/types/platform';
import { Button } from '../../shared/ui/Button';
import { Dialog } from '../../shared/ui/Dialog';
import { StatusLabel } from '../../shared/ui/StatusLabel';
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

function toFlowNode(n: PipelineNodeDef): DesignerFlowNode {
  const def = getComponentById(n.componentId);
  const configured = isNodeConfigured(n);
  const demoExec = DEMO_NODE_EXECUTIONS.find((e) => e.nodeId === n.id);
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
        : n.status ?? demoExec?.status ?? (configured ? 'configured' : 'not_configured'),
      lastRunInfo:
        n.lastRunInfo ??
        (demoExec
          ? `${demoExec.outputRows.toLocaleString()} out · ${demoExec.durationMs}ms`
          : null),
      errorMessage: n.errorMessage ?? demoExec?.errorMessage ?? demoExec?.warningMessage ?? null,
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
  const { isLiveMode, notify } = useApp();
  const [pipelines, setPipelines] = useState<PipelineDTO[]>([]);
  const [connections, setConnections] = useState<ConnectionDTO[]>([]);
  const [selectedPipelineId, setSelectedPipelineId] = useState<number>(1);
  const [nodes, setNodes, onNodesChange] = useNodesState<DesignerFlowNode>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([]);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [expanded, setExpanded] = useState<Record<string, boolean>>({
    sources: true,
    transformations: true,
    data_quality: true,
    custom_code: false,
    destinations: true,
    utilities: false,
  });
  const [issues, setIssues] = useState<GraphValidationIssue[]>([]);
  const [execStatus, setExecStatus] = useState<string>('partially_succeeded');
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [undoStack, setUndoStack] = useState<Array<{ nodes: DesignerFlowNode[]; edges: Edge[] }>>([]);
  const [redoStack, setRedoStack] = useState<Array<{ nodes: DesignerFlowNode[]; edges: Edge[] }>>([]);
  const clipboardRef = useRef<DesignerFlowNode | null>(null);
  const rfInstance = useRef<ReactFlowInstance<DesignerFlowNode, Edge> | null>(null);

  const selectedPipeline = pipelines.find((p) => p.id === selectedPipelineId) ?? pipelines[0];
  const selectedNode = nodes.find((n) => n.id === selectedNodeId) ?? null;

  const pushHistory = useCallback(() => {
    setUndoStack((prev) => [...prev.slice(-24), { nodes, edges }]);
    setRedoStack([]);
  }, [nodes, edges]);

  const loadContext = async () => {
    if (!isLiveMode) {
      setPipelines(DEMO_PIPELINES);
      setConnections(DEMO_CONNECTIONS);
      const pid = DEMO_PIPELINES[0]?.id ?? 1;
      setSelectedPipelineId(pid);
      const g = DEMO_PIPELINE_GRAPHS[pid] ?? DEMO_PIPELINE_GRAPHS[1];
      setNodes(g.nodes.map(toFlowNode));
      setEdges(
        g.edges.map((e) => ({
          id: e.id,
          source: e.source,
          target: e.target,
          label: e.label,
          animated: false,
        })),
      );
      return;
    }
    try {
      const [pRes, cRes] = await Promise.all([
        apiRequest<{ pipelines: PipelineDTO[] }>('/pipelines'),
        apiRequest<{ connections: ConnectionDTO[] }>('/connections'),
      ]);
      setPipelines(pRes.pipelines);
      setConnections(cRes.connections);
      const pid = pRes.pipelines[0]?.id ?? 1;
      setSelectedPipelineId(pid);
      await loadPipelineGraph(pid);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to load designer context.', 'error');
    }
  };

  const loadPipelineGraph = async (pid: number) => {
    if (!isLiveMode) {
      const g = DEMO_PIPELINE_GRAPHS[pid] ?? DEMO_PIPELINE_GRAPHS[1];
      setNodes(g.nodes.map(toFlowNode));
      setEdges(g.edges.map((e) => ({ id: e.id, source: e.source, target: e.target, label: e.label })));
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
        const g = DEMO_PIPELINE_GRAPHS[1];
        setNodes(g.nodes.map(toFlowNode));
        setEdges(g.edges.map((e) => ({ id: e.id, source: e.source, target: e.target, label: e.label })));
      }
      setSelectedNodeId(null);
      setIssues([]);
    } catch {
      const g = DEMO_PIPELINE_GRAPHS[1];
      setNodes(g.nodes.map(toFlowNode));
      setEdges(g.edges.map((e) => ({ id: e.id, source: e.source, target: e.target, label: e.label })));
    }
  };

  useEffect(() => {
    void loadContext();
  }, [isLiveMode]);

  const onConnect = useCallback(
    (conn: Connection) => {
      if (conn.source === conn.target) {
        notify('Self-loop connections are not allowed.', 'warning');
        return;
      }
      pushHistory();
      setEdges((eds) => addEdge({ ...conn, id: `e_${Date.now()}` }, eds));
    },
    [pushHistory, notify],
  );

  const addComponentNode = (comp: EtlComponentDefinition, position?: { x: number; y: number }) => {
    pushHistory();
    const id = `n_${comp.id}_${Date.now().toString(36)}`;
    const pos = position ?? {
      x: 180 + (nodes.length % 5) * 60,
      y: 120 + (nodes.length % 4) * 55,
    };
    const newNode = toFlowNode({
      id,
      componentId: comp.id,
      label: comp.name,
      category: comp.category,
      position: pos,
      config: { ...comp.defaultConfig },
    });
    setNodes((prev) => [...prev, newNode]);
    setSelectedNodeId(id);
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
    const res = handleValidate();
    if (!isLiveMode) {
      notify(`Saved graph locally in preview mode (${nodes.length} nodes, ${edges.length} edges).`, 'success');
      return;
    }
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
    const val = handleValidate();
    if (!val.valid) return;
    if (!isLiveMode) {
      setExecStatus('partially_succeeded');
      notify('Simulated DAG run: 100,000 extracted, 99,997 loaded, 3 quarantined.', 'warning');
      return;
    }
    try {
      await apiRequest(`/pipelines/${selectedPipelineId}/execute`, { method: 'POST' });
      setExecStatus('queued');
      notify('Execution queued for Python Data Plane worker.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to trigger run.', 'error');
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

  return (
    <div className="flex flex-col h-[calc(100vh-140px)] min-h-[600px] rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
      {/* Top Toolbar */}
      <div className="px-3 py-2 border-b border-slate-200 dark:border-slate-800 flex flex-wrap xl:flex-nowrap items-center justify-between gap-2 bg-slate-50/70 dark:bg-slate-950/60">
        <div className="flex items-center gap-2 min-w-0 shrink">
          <select
            aria-label="Select pipeline"
            className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-semibold text-slate-900 dark:text-slate-100 max-w-[220px] truncate"
            value={selectedPipelineId}
            onChange={(e) => {
              const pid = Number(e.target.value);
              setSelectedPipelineId(pid);
              void loadPipelineGraph(pid);
            }}
          >
            {pipelines.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <span className="shrink-0 whitespace-nowrap">
            <StatusLabel status={execStatus} />
          </span>
        </div>

        <div className="flex flex-wrap xl:flex-nowrap items-center gap-1 shrink-0">
          <Button size="sm" variant="ghost" onClick={handleUndo} disabled={undoStack.length === 0} title="Undo (Ctrl+Z)" className="px-2">
            <Undo2 className="w-3.5 h-3.5" />
          </Button>
          <Button size="sm" variant="ghost" onClick={handleRedo} disabled={redoStack.length === 0} title="Redo (Ctrl+Shift+Z)" className="px-2">
            <Redo2 className="w-3.5 h-3.5" />
          </Button>
          <Button size="sm" variant="ghost" onClick={handleAutoLayout} title="Auto Layout" className="px-2 whitespace-nowrap">
            <LayoutGrid className="w-3.5 h-3.5" />
            Layout
          </Button>
          <Button size="sm" variant="secondary" onClick={handleValidate} className="px-2.5 whitespace-nowrap">
            <ShieldCheck className="w-3.5 h-3.5" />
            Validate
          </Button>
          <Button size="sm" variant="secondary" onClick={() => setPreviewOpen(true)} className="px-2.5 whitespace-nowrap">
            <Eye className="w-3.5 h-3.5" />
            Preview
          </Button>
          <Button size="sm" variant="secondary" onClick={() => setHistoryOpen(true)} className="px-2.5 whitespace-nowrap">
            <History className="w-3.5 h-3.5" />
            Versions
          </Button>
          <Button size="sm" variant="secondary" onClick={() => setScheduleOpen(true)} className="px-2.5 whitespace-nowrap">
            <CalendarClock className="w-3.5 h-3.5" />
            Schedule
          </Button>
          <Button size="sm" variant="secondary" onClick={() => void handleSave()} className="px-2.5 whitespace-nowrap">
            <Save className="w-3.5 h-3.5" />
            Save
          </Button>
          <Button size="sm" variant="primary" onClick={() => void handleRun()} className="px-3 whitespace-nowrap">
            <Play className="w-3.5 h-3.5" />
            Run
          </Button>
        </div>
      </div>

      {/* Main 3-pane Workspace */}
      <div className="flex-1 flex min-h-0">
        {/* Left Component Palette */}
        <aside className="hidden md:flex w-[250px] shrink-0 border-e border-slate-200 dark:border-slate-800 flex-col bg-white dark:bg-slate-900">
          <div className="p-2.5 border-b border-slate-100 dark:border-slate-800">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute start-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder="Search components..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="w-full ps-8 pe-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-violet-600"
              />
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-2 space-y-1">
            {groupedPalette.map((group) => {
              const isOpen = expanded[group.category] ?? true;
              return (
                <div key={group.category}>
                  <button
                    type="button"
                    onClick={() =>
                      setExpanded((prev) => ({ ...prev, [group.category]: !isOpen }))
                    }
                    className="w-full flex items-center justify-between px-2 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
                  >
                    <span>
                      {group.label} ({group.items.length})
                    </span>
                    {isOpen ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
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
                          className="px-2.5 py-2 rounded-lg border border-slate-100 dark:border-slate-800 hover:border-violet-400 dark:hover:border-violet-600 hover:bg-violet-50/40 dark:hover:bg-violet-950/20 cursor-grab active:cursor-grabbing transition-colors"
                        >
                          <p className="text-xs font-medium text-slate-800 dark:text-slate-200 truncate">
                            {comp.name}
                          </p>
                          <p className="text-[10px] text-slate-400 line-clamp-1">{comp.shortDescription}</p>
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
            nodes={nodes}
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
            className="bg-slate-50 dark:bg-slate-950"
          >
            <Background gap={18} size={1} />
            <Controls position="bottom-left" />
            <MiniMap
              position="bottom-right"
              className="!bg-white dark:!bg-slate-900 !border !border-slate-200 dark:!border-slate-800 !rounded-lg"
            />
          </ReactFlow>

          {issues.length > 0 && (
            <div className="absolute top-3 start-3 max-w-md rounded-lg border border-amber-200 dark:border-amber-800 bg-white/95 dark:bg-slate-900/95 px-3 py-2 text-[11px] shadow-md space-y-1">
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
            connections={connections}
            issues={issues}
            onClose={() => setSelectedNodeId(null)}
            onUpdateNode={handleUpdateNode}
            onDuplicate={handleDuplicate}
            onDelete={handleDeleteNode}
          />
        )}
      </div>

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
                  <div key={i} className="rounded-lg border border-slate-200 dark:border-slate-800 px-3 py-2 flex items-center gap-2">
                    <span className="font-mono text-[11px] text-violet-700 dark:text-violet-400 font-semibold">
                      Stage {i + 1}
                    </span>
                    <span className="text-slate-600 dark:text-slate-300">
                      {stage.map((id) => nodes.find((n) => n.id === id)?.data.label ?? id).join(' · ')}
                    </span>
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
                  <Copy className="w-3.5 h-3.5" />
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
        <div className="space-y-2 text-xs">
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3 flex items-center justify-between">
            <div>
              <p className="font-medium text-slate-800 dark:text-slate-200">
                Current v{selectedPipeline?.currentVersion ?? 1}
              </p>
              <p className="text-slate-500">{nodes.length} nodes · {edges.length} edges</p>
            </div>
            <StatusLabel status="published" />
          </div>
          <p className="text-[11px] text-slate-500">
            Use the Version Control page for side-by-side diffs and immutable version rollbacks.
          </p>
        </div>
      </Dialog>
    </div>
  );
}
