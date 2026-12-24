import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  BrainCircuit,
  Code2,
  Copy,
  FileCode2,
  FileSearch,
  Gauge,
  GitBranch,
  History,
  Loader2,
  MessageCircle,
  PanelLeftClose,
  PanelLeftOpen,
  PencilLine,
  ScanSearch,
  Search,
  Send,
  Server,
  Sparkles,
  SquarePen,
  Trash2,
  Workflow,
  Wrench,
  X,
} from 'lucide-react';
import { apiRequest } from '../../shared/api/client';
import { useApp } from '../../shared/lib/app-context';
import { Button } from '../../shared/ui/Button';
import { IconBadge } from '../../shared/ui/IconBadge';
import { SEMANTIC_TONES, type SemanticTone } from '../../shared/ui/semantic-colors';
import { SectionHero, visibleCounts } from '../../shared/ui/SectionHero';
import { AnimatedWorkflow, type WorkflowStage } from '../../shared/ui/AnimatedWorkflow';
import { PipelinePreviewCard } from './PipelinePreviewCard';
import type {
  AiChatMessageDTO,
  AiChatMode,
  AiContextDTO,
  AiConversationDetailDTO,
  AiConversationSummaryDTO,
  AiGeneratedSqlPayload,
  AiPipelineDiffPayload,
  AiPipelinePreviewPayload,
  AiStatusDTO,
  ApplyDiffResponseDTO,
  CreatedPipelineResponseDTO,
  SqlAnalyzeResponseDTO,
} from './types';

type ComposerSkillId = Exclude<AiChatMode, 'explain_transform'> | 'sql_to_pipeline';

interface SkillOption {
  id: Exclude<ComposerSkillId, 'auto'>;
  labelEn: string;
  labelFa: string;
  tipEn: string;
  tipFa: string;
  placeholderEn: string;
  placeholderFa: string;
  icon: typeof GitBranch;
  tone: SemanticTone;
}

function extractSqlAndHint(raw: string): { sql: string; hint?: string } {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:sql|tsql)?\s*([\s\S]*?)```/i);
  if (fenced) {
    const sql = fenced[1].trim();
    const prose = trimmed.replace(fenced[0], '').trim();
    return { sql, hint: prose ? prose.slice(0, 80) : undefined };
  }
  const kwMatch = trimmed.match(/\b(CREATE\s+(?:OR\s+ALTER\s+)?VIEW|WITH\s+[\w[\]]+\s+AS|SELECT)\b/i);
  if (kwMatch && typeof kwMatch.index === 'number' && kwMatch.index > 0) {
    const prefix = trimmed.slice(0, kwMatch.index).trim().replace(/[:\-]+$/, '').trim();
    const sql = trimmed.slice(kwMatch.index).trim();
    if (sql.length > 0) {
      return { sql, hint: prefix ? prefix.slice(0, 80) : undefined };
    }
  }
  return { sql: trimmed };
}

export function MeridianAiPage() {
  const {
    locale,
    activeTenantId,
    accessibleTenants,
    notify,
    openPipelineInDesigner,
    aiContextPipelineId,
    setAiContextPipelineId,
    aiInitialPrompt,
    clearAiInitialPrompt,
    can,
  } = useApp();
  const canCreatePipeline = can('pipeline:create') && can('connection:read');
  const canWritePipeline = can('pipeline:write');
  const isFa = locale === 'fa';
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const composerRef = useRef<HTMLTextAreaElement | null>(null);
  const historySearchRef = useRef<HTMLInputElement | null>(null);

  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [historySearch, setHistorySearch] = useState('');
  const [, setStatus] = useState<AiStatusDTO | null>(null);
  const [context, setContext] = useState<AiContextDTO | null>(null);
  const [conversations, setConversations] = useState<AiConversationSummaryDTO[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<AiChatMessageDTO[]>([]);

  const filteredConversations = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    if (!q) return conversations;
    return conversations.filter((conv) => conv.title.toLowerCase().includes(q));
  }, [conversations, historySearch]);

  const [composerText, setComposerText] = useState('');
  const [activeSkill, setActiveSkill] = useState<ComposerSkillId>('auto');
  const [sending, setSending] = useState(false);
  const [createdMap, setCreatedMap] = useState<Record<string, { id: number; code: string; name: string }>>({});
  const [creatingMsgId, setCreatingMsgId] = useState<string | null>(null);
  const [appliedDiffMap, setAppliedDiffMap] = useState<Record<string, ApplyDiffResponseDTO['previousGraph']>>({});

  const effectiveTenantId =
    typeof activeTenantId === 'number' ? activeTenantId : accessibleTenants[0]?.id;

  const skillOptions = useMemo<SkillOption[]>(() => {
    const items: SkillOption[] = [];
    if (canCreatePipeline) {
      items.push({
        id: 'create_pipeline',
        labelEn: 'Create Pipeline',
        labelFa: 'ایجاد پایپ‌لاین',
        tipEn: 'Create Pipeline',
        tipFa: 'ایجاد پایپ‌لاین',
        placeholderEn: 'Describe the pipeline sources, transforms, and destination...',
        placeholderFa: 'منابع، تبدیل‌ها و مقصد پایپ‌لاین را توضیح دهید...',
        icon: GitBranch,
        tone: 'violet',
      });
    }
    if (aiContextPipelineId && canWritePipeline) {
      items.push({
        id: 'modify_pipeline',
        labelEn: 'Modify Active',
        labelFa: 'ویرایش فعال',
        tipEn: 'Modify Active Pipeline',
        tipFa: 'ویرایش پایپ‌لاین فعال',
        placeholderEn: 'Describe the change to apply to the active pipeline...',
        placeholderFa: 'تغییر مورد نظر برای پایپ‌لاین فعال را توضیح دهید...',
        icon: PencilLine,
        tone: 'indigo',
      });
    }
    items.push(
      {
        id: 'sql_to_pipeline',
        labelEn: 'SQL to Pipeline',
        labelFa: 'SQL به پایپ‌لاین',
        tipEn: 'SQL to Pipeline',
        tipFa: 'تبدیل ویو SQL به پایپ‌لاین',
        placeholderEn: 'Paste a SQL view or SELECT query (with optional instructions)...',
        placeholderFa: 'ویو SQL یا کوئری SELECT را همراه با توضیحات اختیاری وارد کنید...',
        icon: FileCode2,
        tone: 'blue',
      },
      {
        id: 'optimize_pipeline',
        labelEn: 'Optimize',
        labelFa: 'بهینه‌سازی',
        tipEn: 'Optimize Pipeline',
        tipFa: 'بهینه‌سازی پایپ‌لاین',
        placeholderEn: 'Ask how to optimize performance or incremental loads...',
        placeholderFa: 'درباره بهینه‌سازی عملکرد یا بارگذاری افزایشی بپرسید...',
        icon: Gauge,
        tone: 'teal',
      },
      {
        id: 'troubleshoot',
        labelEn: 'Troubleshoot',
        labelFa: 'عیب‌یابی',
        tipEn: 'Troubleshoot Runs',
        tipFa: 'عیب‌یابی اجرا',
        placeholderEn: 'Describe the failure, log event, or error to investigate...',
        placeholderFa: 'خطا یا لاگ مورد نظر برای بررسی را بنویسید...',
        icon: Wrench,
        tone: 'amber',
      },
      {
        id: 'generate_sql',
        labelEn: 'Generate SQL',
        labelFa: 'تولید SQL',
        tipEn: 'Generate SQL',
        tipFa: 'تولید SQL',
        placeholderEn: 'Describe the read-only SQL query you want generated...',
        placeholderFa: 'کوئری SQL مورد نظر را توضیح دهید...',
        icon: Code2,
        tone: 'green',
      },
      {
        id: 'monitor_infra',
        labelEn: 'Infrastructure',
        labelFa: 'زیرساخت',
        tipEn: 'Infrastructure Status',
        tipFa: 'وضعیت زیرساخت',
        placeholderEn: 'Ask about connections, workers, or schedule health...',
        placeholderFa: 'درباره سلامت اتصالات، Workerها یا زمان‌بندی بپرسید...',
        icon: Server,
        tone: 'cyan',
      },
    );
    return items;
  }, [aiContextPipelineId, canCreatePipeline, canWritePipeline]);

  const activeSkillOption = useMemo(
    () => (activeSkill === 'auto' ? null : skillOptions.find((s) => s.id === activeSkill) ?? null),
    [activeSkill, skillOptions],
  );

  const workflowStages = useMemo<WorkflowStage[]>(() => {
    const hasUserInput = messages.some((msg) => msg.role === 'user');
    const schemaReady = Boolean(context);
    const previewMsg = [...messages].reverse().find((msg) => msg.kind === 'pipeline_preview' || msg.kind === 'pipeline_diff');
    const sqlMsg = [...messages].reverse().find((msg) => msg.kind === 'generated_sql');
    const created = Object.keys(createdMap).length > 0;
    const previewValidation =
      previewMsg?.kind === 'pipeline_preview'
        ? (previewMsg.payload as unknown as AiPipelinePreviewPayload | undefined)?.validation
        : previewMsg?.kind === 'pipeline_diff'
          ? (previewMsg.payload as unknown as AiPipelineDiffPayload | undefined)?.validation
          : undefined;
    const validationFailed = Boolean(previewValidation && !previewValidation.valid);
    const transformActive = sending || activeSkill === 'generate_sql' || activeSkill === 'sql_to_pipeline';

    const statusFor = (done: boolean, active: boolean, error = false): WorkflowStage['status'] => {
      if (error) return 'error';
      if (active) return 'active';
      if (done) return 'done';
      return 'idle';
    };

    return [
      {
        id: 'input',
        title: isFa ? 'ورودی / تحلیل SQL' : 'Input / SQL Analysis',
        icon: FileSearch,
        tone: 'blue',
        status: statusFor(hasUserInput, activeSkill === 'sql_to_pipeline' && !hasUserInput),
      },
      {
        id: 'schema',
        title: isFa ? 'کشف اسکیما' : 'Schema Discovery',
        icon: ScanSearch,
        tone: 'cyan',
        status: statusFor(schemaReady, !schemaReady),
      },
      {
        id: 'transform',
        title: isFa ? 'تبدیل' : 'Transformation',
        icon: GitBranch,
        tone: 'violet',
        status: statusFor(Boolean(sqlMsg) || Boolean(previewMsg), transformActive),
      },
      {
        id: 'generate',
        title: isFa ? 'تولید پایپ‌لاین' : 'Pipeline Generation',
        icon: Sparkles,
        tone: 'indigo',
        status: statusFor(Boolean(previewMsg) && !validationFailed, sending && activeSkill === 'create_pipeline', validationFailed),
      },
      {
        id: 'final',
        title: isFa ? 'پایپ‌لاین نهایی' : 'Final Pipeline',
        icon: Workflow,
        tone: 'green',
        status: statusFor(created, Boolean(previewValidation?.valid) && !created),
      },
    ];
  }, [messages, context, createdMap, sending, activeSkill, isFa]);

  const loadWorkspaceData = useCallback(async () => {
    try {
      const tq = typeof effectiveTenantId === 'number' ? `?tenantId=${effectiveTenantId}` : '';
      const pq = aiContextPipelineId
        ? `${tq ? `${tq}&` : '?'}pipelineId=${aiContextPipelineId}`
        : tq;
      const [statusRes, ctxRes, convRes] = await Promise.all([
        apiRequest<AiStatusDTO>('/ai/status').catch(() => null),
        apiRequest<AiContextDTO>(`/ai/context${pq}`).catch(() => null),
        apiRequest<{ conversations: AiConversationSummaryDTO[] }>(`/ai/conversations${tq}`).catch(() => ({
          conversations: [],
        })),
      ]);
      if (statusRes) setStatus(statusRes);
      if (ctxRes) setContext(ctxRes);
      setConversations(convRes.conversations ?? []);
    } catch {
      // Errors surfaced on user actions
    }
  }, [effectiveTenantId, aiContextPipelineId]);

  useEffect(() => {
    void loadWorkspaceData();
  }, [loadWorkspaceData]);

  useEffect(() => {
    if (aiInitialPrompt) {
      setComposerText(aiInitialPrompt);
      clearAiInitialPrompt();
    }
  }, [aiInitialPrompt, clearAiInitialPrompt]);

  useEffect(() => {
    const el = composerRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(Math.max(el.scrollHeight, 120), 320)}px`;
  }, [composerText]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, sending]);

  const handleOpenConversation = async (id: string) => {
    try {
      const res = await apiRequest<{ conversation: AiConversationDetailDTO }>(`/ai/conversations/${id}`);
      setActiveConversationId(res.conversation.id);
      setMessages(res.conversation.messages ?? []);
      if (res.conversation.pipelineId) {
        setAiContextPipelineId(res.conversation.pipelineId);
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to load conversation.', 'error');
    }
  };

  const handleDeleteConversation = async (id: string) => {
    try {
      await apiRequest(`/ai/conversations/${id}`, { method: 'DELETE' });
      setConversations((prev) => prev.filter((c) => c.id !== id));
      if (activeConversationId === id) {
        setActiveConversationId(null);
        setMessages([]);
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to delete conversation.', 'error');
    }
  };

  const handleNewConversation = () => {
    setActiveConversationId(null);
    setMessages([]);
    setActiveSkill('auto');
  };

  const handleSkillToggle = (skillId: Exclude<ComposerSkillId, 'auto'>) => {
    setActiveSkill((prev) => (prev === skillId ? 'auto' : skillId));
    window.requestAnimationFrame(() => composerRef.current?.focus());
  };

  const runSqlToPipelineInChat = async (rawContent: string, echoUser = true) => {
    const { sql, hint } = extractSqlAndHint(rawContent);
    if (!sql || sending) return;

    setSending(true);
    if (echoUser) {
      setComposerText('');
      setMessages((prev) => [
        ...prev,
        {
          id: `local_${Date.now()}`,
          role: 'user',
          content: rawContent,
          createdAt: new Date().toISOString(),
        },
      ]);
    }

    try {
      const res = await apiRequest<SqlAnalyzeResponseDTO>('/ai/sql/analyze', {
        method: 'POST',
        body: JSON.stringify({
          sql,
          tenantId: effectiveTenantId,
          pipelineName: hint,
        }),
      });

      const viewTitle =
        hint ||
        res.analysis.viewHeader?.viewName ||
        (isFa ? 'پایپ‌لاین تبدیل‌شده از SQL' : 'SQL Converted Pipeline');
      const nodeCount = res.generated.graph.nodes.length;
      const edgeCount = res.generated.graph.edges.length;
      const sourceCount = res.analysis.summary.totalSources;
      const joinCount = res.analysis.summary.joinsCount;
      const summaryLine = isFa
        ? `ویو SQL تحلیل شد: ${sourceCount} منبع، ${joinCount} Join، و ${nodeCount} نود (${edgeCount} یال) تولید شد.`
        : `Analyzed SQL view: ${sourceCount} source(s), ${joinCount} join(s), mapped to ${nodeCount} node(s) and ${edgeCount} edge(s).`;

      const previewPayload: AiPipelinePreviewPayload = {
        pipelineName: viewTitle,
        description:
          hint ??
          (isFa
            ? 'ایجادشده مستقیماً از تحلیل SQL در گفتگوی Meridian AI.'
            : 'Generated inline from SQL analysis in Meridian AI chat.'),
        graph: res.generated.graph,
        validation: res.generated.dagValidation,
        warnings: [],
      };

      setMessages((prev) => [
        ...prev,
        {
          id: `sql_res_${Date.now()}`,
          role: 'assistant',
          content: summaryLine,
          createdAt: new Date().toISOString(),
          kind: 'pipeline_preview',
          payload: previewPayload as unknown as Record<string, unknown>,
        },
      ]);
      void loadWorkspaceData();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to convert SQL view to pipeline.';
      notify(msg, 'error');
      setMessages((prev) => [
        ...prev,
        {
          id: `err_${Date.now()}`,
          role: 'assistant',
          content: msg,
          createdAt: new Date().toISOString(),
          kind: 'error',
        },
      ]);
    } finally {
      setSending(false);
    }
  };

  const sendMessage = async (textOverride?: string, skillOverride?: ComposerSkillId) => {
    const content = (textOverride ?? composerText).trim();
    if (!content || sending) return;
    const targetSkill = skillOverride ?? activeSkill;

    if (targetSkill === 'sql_to_pipeline') {
      await runSqlToPipelineInChat(content, true);
      return;
    }

    const targetMode = targetSkill as AiChatMode;
    setSending(true);
    setComposerText('');

    const optimisticUser: AiChatMessageDTO = {
      id: `local_${Date.now()}`,
      role: 'user',
      content,
      createdAt: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, optimisticUser]);

    try {
      const res = await apiRequest<{
        conversationId: string;
        message: AiChatMessageDTO;
      }>('/ai/chat', {
        method: 'POST',
        body: JSON.stringify({
          conversationId: activeConversationId ?? undefined,
          message: content,
          mode: targetMode,
          tenantId: effectiveTenantId,
          pipelineId: aiContextPipelineId ?? undefined,
          locale,
        }),
      });
      setActiveConversationId(res.conversationId);
      setMessages((prev) => [...prev, res.message]);
      void loadWorkspaceData();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Meridian AI request failed.';
      notify(msg, 'error');
      setMessages((prev) => [
        ...prev,
        {
          id: `err_${Date.now()}`,
          role: 'assistant',
          content: msg,
          createdAt: new Date().toISOString(),
          kind: 'error',
        },
      ]);
    } finally {
      setSending(false);
    }
  };

  const handleCreateFromPreview = async (msgId: string, payload: AiPipelinePreviewPayload) => {
    if (!effectiveTenantId) {
      notify(isFa ? 'ابتدا یک تننت فعال انتخاب کنید.' : 'Select an active tenant first.', 'warning');
      return;
    }
    setCreatingMsgId(msgId);
    try {
      const res = await apiRequest<CreatedPipelineResponseDTO>('/ai/pipelines/create', {
        method: 'POST',
        body: JSON.stringify({
          tenantId: effectiveTenantId,
          name: payload.pipelineName || 'AI Generated Pipeline',
          description: payload.description || 'Created via Meridian AI copilot.',
          environment: 'development',
          graph: payload.graph,
          tags: ['meridian-ai'],
        }),
      });
      setCreatedMap((prev) => ({ ...prev, [msgId]: res.pipeline }));
      notify(
        isFa
          ? `پایپ‌لاین «${res.pipeline.name}» ایجاد شد.`
          : `Created draft pipeline "${res.pipeline.name}" (${res.pipeline.code}).`,
        'success',
      );
      void loadWorkspaceData();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to create pipeline.', 'error');
    } finally {
      setCreatingMsgId(null);
    }
  };

  const handleApplyDiff = async (msgId: string, payload: AiPipelineDiffPayload) => {
    setCreatingMsgId(msgId);
    try {
      const res = await apiRequest<ApplyDiffResponseDTO>(`/ai/pipelines/${payload.pipelineId}/apply-diff`, {
        method: 'POST',
        body: JSON.stringify({
          graph: payload.proposedGraph,
          summary: payload.diff.summaryText,
        }),
      });
      setAppliedDiffMap((prev) => ({ ...prev, [msgId]: res.previousGraph }));
      notify(isFa ? 'تغییرات روی پایپ‌لاین ذخیره شد.' : 'Changes saved as a new pipeline version.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to apply diff.', 'error');
    } finally {
      setCreatingMsgId(null);
    }
  };

  const handleRevertDiff = async (msgId: string, pipelineId: number) => {
    const prevGraph = appliedDiffMap[msgId];
    if (!prevGraph) return;
    setCreatingMsgId(msgId);
    try {
      await apiRequest(`/ai/pipelines/${pipelineId}/apply-diff`, {
        method: 'POST',
        body: JSON.stringify({
          graph: { nodes: prevGraph.nodes, edges: prevGraph.edges },
          summary: 'Reverted previous Meridian AI modification.',
        }),
      });
      setAppliedDiffMap((prev) => {
        const next = { ...prev };
        delete next[msgId];
        return next;
      });
      notify(isFa ? 'نسخه قبلی بازگردانی شد.' : 'Reverted to previous graph version.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to revert graph.', 'error');
    } finally {
      setCreatingMsgId(null);
    }
  };

  return (
    <div className="flex flex-col gap-5 min-h-[calc(100vh-140px)]">
      <SectionHero
        eyebrow={isFa ? 'فضای کاری هوشمند' : 'INTELLIGENT WORKSPACE'}
        title={isFa ? 'هوش مصنوعی مریدین' : 'Meridian AI'}
        description={
          isFa
            ? 'ایجاد و بهینه‌سازی پایپ‌لاین، تبدیل ویوهای SQL، تحلیل منابع داده و عیب‌یابی اجرا با زمینه واقعی فضای کاری.'
            : 'Create and optimize pipelines, convert SQL views, inspect authorized data sources, and troubleshoot executions from live workspace context.'
        }
        counts={
          context
            ? visibleCounts([
                {
                  count: context.connections.length,
                  singular: isFa ? 'اتصال' : 'connection',
                  plural: isFa ? 'اتصال' : 'connections',
                  tone: 'blue',
                },
                {
                  count: context.assetsCount,
                  singular: isFa ? 'دارایی' : 'asset',
                  plural: isFa ? 'دارایی' : 'assets',
                  tone: 'cyan',
                },
              ])
            : undefined
        }
        icon={BrainCircuit}
        actions={
          <Button
            size="sm"
            variant="ghost"
            className="!text-white/80 hover:!text-white hover:!bg-white/10"
            onClick={() => setSidebarOpen((v) => !v)}
            title={isFa ? 'نمایش/مخفی تاریخچه' : 'Toggle conversation history'}
          >
            <History className="w-3.5 h-3.5" strokeWidth={1.75} />
            <span>{isFa ? 'تاریخچه' : 'History'}</span>
          </Button>
        }
      >
        <AnimatedWorkflow
          stages={workflowStages}
          onDark
          ariaLabel={isFa ? 'گردش کار هوش مصنوعی مریدین' : 'Meridian AI workflow'}
        />
      </SectionHero>

      {/* Main Split Workspace */}
      <div className="flex flex-1 gap-3.5 min-h-0">
        {/* ChatGPT-style Minimal Collapsible Conversation History Rail */}
        <aside
          aria-label={isFa ? 'تاریخچه گفتگوها' : 'Conversation history'}
          className={`hidden md:flex flex-col shrink-0 rounded-[var(--gradian-radius-card)] border border-line bg-surface soft-surface-card overflow-hidden transition-[width] duration-200 ease-out ${
            sidebarOpen ? 'w-64' : 'w-[52px]'
          }`}
        >
          {sidebarOpen ? (
            <div className="flex-1 flex flex-col min-h-0">
              {/* Expanded Header: Brand + Collapse */}
              <div className="px-3 pt-3 pb-2 flex items-center justify-between gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setSidebarOpen(false)}
                  className="inline-flex items-center gap-2 text-ink hover:opacity-80 transition-opacity cursor-pointer min-w-0"
                  title={isFa ? 'بستن سایدبار' : 'Collapse sidebar'}
                >
                  <BrainCircuit className="w-[18px] h-[18px] shrink-0 text-ink" strokeWidth={1.7} aria-hidden="true" />
                  <span className="text-[13px] font-semibold truncate">Meridian AI</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSidebarOpen(false)}
                  aria-expanded={sidebarOpen}
                  aria-label={isFa ? 'بستن سایدبار تاریخچه' : 'Collapse conversation sidebar'}
                  title={isFa ? 'بستن سایدبار' : 'Close sidebar'}
                  className="inline-flex items-center justify-center w-8 h-8 rounded-lg text-ink-secondary hover:text-ink hover:bg-surface-muted transition-colors cursor-pointer shrink-0"
                >
                  <PanelLeftClose className="w-[18px] h-[18px] rtl:scale-x-[-1]" strokeWidth={1.65} aria-hidden="true" />
                </button>
              </div>

              {/* Primary flat actions: New chat + Search */}
              <div className="px-2 pb-2 space-y-1 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    handleNewConversation();
                    window.requestAnimationFrame(() => composerRef.current?.focus());
                  }}
                  className="w-full flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] font-medium text-ink hover:bg-surface-muted transition-colors cursor-pointer"
                >
                  <SquarePen className="w-[17px] h-[17px] shrink-0 text-ink-secondary" strokeWidth={1.65} aria-hidden="true" />
                  <span className="truncate">{isFa ? 'گفتگوی جدید' : 'New chat'}</span>
                </button>

                <div className="relative flex items-center">
                  <Search
                    className="w-[16px] h-[16px] text-ink-subtle absolute start-2.5 pointer-events-none"
                    strokeWidth={1.65}
                    aria-hidden="true"
                  />
                  <input
                    ref={historySearchRef}
                    type="search"
                    value={historySearch}
                    onChange={(e) => setHistorySearch(e.target.value)}
                    placeholder={isFa ? 'جستجوی گفتگوها' : 'Search chats'}
                    aria-label={isFa ? 'جستجوی گفتگوها' : 'Search chats'}
                    className="w-full h-9 rounded-lg bg-transparent hover:bg-surface-subtle focus:bg-surface-subtle ps-8.5 pe-2.5 text-[13px] text-ink placeholder:text-ink-subtle focus:outline-none transition-colors"
                  />
                </div>
              </div>

              {/* Chats List */}
              <div className="flex-1 overflow-y-auto px-2 pb-2 min-h-0">
                <div className="px-2.5 pt-2 pb-1.5 flex items-center gap-1.5 text-[11px] font-medium text-ink-subtle">
                  <MessageCircle className="w-3.5 h-3.5 shrink-0" strokeWidth={1.65} aria-hidden="true" />
                  <span>{isFa ? 'گفتگوها' : 'Chats'}</span>
                </div>
                <div role="list" className="space-y-0.5">
                  {filteredConversations.length === 0 ? (
                    <p role="listitem" className="px-2.5 py-2 text-[12px] text-ink-subtle">
                      {historySearch.trim()
                        ? isFa
                          ? 'گفتگویی یافت نشد'
                          : 'No matching chats'
                        : isFa
                          ? 'هنوز گفتگویی ثبت نشده'
                          : 'No saved conversations yet'}
                    </p>
                  ) : (
                    filteredConversations.map((conv) => (
                      <div
                        key={conv.id}
                        role="listitem"
                        className={`group flex items-center justify-between gap-1 rounded-lg px-2.5 py-2 text-[13px] cursor-pointer transition-colors ${
                          activeConversationId === conv.id
                            ? 'bg-surface-muted text-ink font-medium'
                            : 'text-ink-secondary hover:bg-surface-subtle hover:text-ink'
                        }`}
                        onClick={() => void handleOpenConversation(conv.id)}
                      >
                        <span className="truncate min-w-0">{conv.title}</span>
                        <button
                          type="button"
                          aria-label="Delete conversation"
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleDeleteConversation(conv.id);
                          }}
                          className="opacity-0 group-hover:opacity-100 text-ink-subtle hover:text-rose-500 p-0.5 cursor-pointer shrink-0 transition-opacity"
                        >
                          <Trash2 className="w-3.5 h-3.5" strokeWidth={1.65} />
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </div>

              <div className="px-3.5 py-2.5 border-t border-line-subtle text-[10px] text-ink-subtle leading-relaxed shrink-0">
                {isFa
                  ? 'تاریخچه گفتگو در نشست سرور نگهداری می‌شود؛ لاگ‌های ممیزی در PostgreSQL ذخیره می‌شوند.'
                  : 'Conversation threads persist per session; AI audit logs and pipelines save to PostgreSQL.'}
              </div>
            </div>
          ) : (
            /* Collapsed vertical icon rail matching the minimal ChatGPT reference */
            <div className="flex-1 flex flex-col items-center py-3.5 gap-1.5">
              {/* Top Brand / Expand Icon */}
              <button
                type="button"
                onClick={() => setSidebarOpen(true)}
                aria-expanded={sidebarOpen}
                aria-label={isFa ? 'باز کردن سایدبار تاریخچه' : 'Expand sidebar'}
                title={isFa ? 'باز کردن سایدبار' : 'Open sidebar'}
                className="group relative inline-flex items-center justify-center w-9 h-9 rounded-lg text-ink hover:bg-surface-muted transition-colors cursor-pointer mb-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500/30"
              >
                <BrainCircuit
                  className="w-[19px] h-[19px] transition-opacity duration-150 group-hover:opacity-0"
                  strokeWidth={1.65}
                  aria-hidden="true"
                />
                <PanelLeftOpen
                  className="w-[18px] h-[18px] absolute opacity-0 transition-opacity duration-150 group-hover:opacity-100 rtl:scale-x-[-1]"
                  strokeWidth={1.65}
                  aria-hidden="true"
                />
              </button>

              {/* New Chat */}
              <button
                type="button"
                onClick={() => {
                  handleNewConversation();
                  window.requestAnimationFrame(() => composerRef.current?.focus());
                }}
                aria-label={isFa ? 'گفتگوی جدید' : 'New chat'}
                title={isFa ? 'گفتگوی جدید' : 'New chat'}
                className="inline-flex items-center justify-center w-9 h-9 rounded-lg text-ink-secondary hover:text-ink hover:bg-surface-muted transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500/30"
              >
                <SquarePen className="w-[18px] h-[18px]" strokeWidth={1.65} aria-hidden="true" />
              </button>

              {/* Search Chats */}
              <button
                type="button"
                onClick={() => {
                  setSidebarOpen(true);
                  window.setTimeout(() => historySearchRef.current?.focus(), 220);
                }}
                aria-label={isFa ? 'جستجوی گفتگوها' : 'Search chats'}
                title={isFa ? 'جستجوی گفتگوها' : 'Search chats'}
                className="inline-flex items-center justify-center w-9 h-9 rounded-lg text-ink-secondary hover:text-ink hover:bg-surface-muted transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500/30"
              >
                <Search className="w-[18px] h-[18px]" strokeWidth={1.65} aria-hidden="true" />
              </button>

              {/* Chats / History */}
              <button
                type="button"
                onClick={() => setSidebarOpen(true)}
                aria-label={isFa ? 'نمایش گفتگوها' : 'Chats'}
                title={isFa ? 'گفتگوها' : 'Chats'}
                className="inline-flex items-center justify-center w-9 h-9 rounded-lg text-ink-secondary hover:text-ink hover:bg-surface-muted transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500/30"
              >
                <MessageCircle className="w-[18px] h-[18px]" strokeWidth={1.65} aria-hidden="true" />
              </button>
            </div>
          )}
        </aside>

        {/* Active Chat Workspace */}
        <div className="flex-1 min-w-0 flex flex-col">
          <div className="flex-1 flex flex-col rounded-[var(--gradian-radius-card)] border border-line bg-surface soft-surface-card overflow-hidden">
            {/* Message Feed or Clean Welcome */}
            <div className="flex-1 overflow-y-auto p-4 md:p-6 space-y-5 min-h-[240px]">
              {messages.length === 0 ? (
                <div className="h-full flex flex-col items-center justify-center text-center max-w-2xl mx-auto py-8 space-y-4">
                  <div className="space-y-1.5">
                    <h2 className="text-xl font-semibold tracking-tight text-ink">
                      {isFa
                        ? 'چطور می‌توانم در مهندسی داده کمکتان کنم؟'
                        : 'What ETL workflow are we building today?'}
                    </h2>
                    <p className="text-[13px] text-ink-muted">
                      {isFa
                        ? 'یک آیکون مهارت انتخاب کنید یا درخواست و کوئری SQL خود را مستقیماً بنویسید.'
                        : 'Pick a skill below or start typing your request or SQL view directly.'}
                    </p>
                  </div>

                  <div className="grid grid-cols-3 gap-2 sm:gap-3 w-full max-w-lg mx-auto pt-1">
                    {skillOptions.slice(0, 6).map((skill) => {
                      const selected = activeSkill === skill.id;
                      const label = isFa ? skill.labelFa : skill.labelEn;
                      const semantic = SEMANTIC_TONES[skill.tone];
                      return (
                        <button
                          key={skill.id}
                          type="button"
                          onClick={() => handleSkillToggle(skill.id)}
                          title={isFa ? skill.tipFa : skill.tipEn}
                          aria-pressed={selected}
                          className={`group flex flex-col items-center justify-center gap-2 rounded-2xl border px-2.5 py-3 text-center transition-all duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500/30 ${
                            selected
                              ? `${semantic.borderAccent} bg-accent-soft/60 ring-2 ring-violet-500/20 shadow-xs`
                              : 'border-line bg-surface-subtle/50 hover:bg-surface hover:border-line-strong hover:shadow-xs'
                          }`}
                        >
                          <IconBadge
                            icon={skill.icon}
                            tone={skill.tone}
                            size="md"
                            interactive
                            className={selected ? 'ring-2 ring-violet-400/50 scale-105' : ''}
                          />
                          <span className="text-[11px] sm:text-[12px] font-medium leading-tight text-ink-secondary group-hover:text-ink">
                            {label}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : (
                <div className="max-w-4xl mx-auto space-y-4">
                  {messages.map((msg) => {
                    const isUser = msg.role === 'user';
                    const isError = msg.kind === 'error';
                    return (
                      <div
                        key={msg.id}
                        className={`flex flex-col gap-2 ${isUser ? 'items-end' : 'items-start'}`}
                      >
                        <div
                          className={`max-w-[88%] rounded-[var(--gradian-radius-card)] px-4 py-2.5 text-[13px] leading-relaxed whitespace-pre-wrap ${
                            isUser
                              ? 'bg-obsidian text-[var(--gradian-obsidian-fg)]'
                              : isError
                                ? 'border border-rose-300 dark:border-rose-800 bg-rose-50/70 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300'
                                : 'border border-line bg-surface-subtle/70 text-ink'
                          }`}
                        >
                          {isError && (
                            <div className="flex items-center gap-1.5 font-semibold mb-1 text-[12px]">
                              <AlertCircle className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
                              {isFa ? 'خطا' : 'Error'}
                            </div>
                          )}
                          {msg.content}
                        </div>

                        {/* Rich Structured Payloads */}
                        {msg.kind === 'pipeline_preview' && msg.payload && (
                          <div className="w-full">
                            <PipelinePreviewCard
                              title={(msg.payload as unknown as AiPipelinePreviewPayload).pipelineName || 'Generated Pipeline'}
                              description={(msg.payload as unknown as AiPipelinePreviewPayload).description}
                              graph={(msg.payload as unknown as AiPipelinePreviewPayload).graph}
                              validation={(msg.payload as unknown as AiPipelinePreviewPayload).validation}
                              warnings={(msg.payload as unknown as AiPipelinePreviewPayload).warnings}
                              locale={locale}
                              mode="create"
                              creating={creatingMsgId === msg.id}
                              createdPipeline={createdMap[msg.id] ?? null}
                              onCreatePipeline={
                                canCreatePipeline
                                  ? () =>
                                      void handleCreateFromPreview(
                                        msg.id,
                                        msg.payload as unknown as AiPipelinePreviewPayload,
                                      )
                                  : undefined
                              }
                              onModifyWithAi={() => {
                                setActiveSkill('create_pipeline');
                                setComposerText(
                                  isFa
                                    ? 'لطفاً این پایپ‌لاین را اصلاح کن: '
                                    : 'Adjust the proposed pipeline to: ',
                                );
                                window.requestAnimationFrame(() => composerRef.current?.focus());
                              }}
                              onOpenInDesigner={openPipelineInDesigner}
                            />
                          </div>
                        )}

                        {msg.kind === 'pipeline_diff' && msg.payload && (
                          <div className="w-full">
                            <PipelinePreviewCard
                              title={`Diff · ${(msg.payload as unknown as AiPipelineDiffPayload).pipelineName}`}
                              graph={(msg.payload as unknown as AiPipelineDiffPayload).proposedGraph}
                              validation={(msg.payload as unknown as AiPipelineDiffPayload).validation}
                              diff={(msg.payload as unknown as AiPipelineDiffPayload).diff}
                              locale={locale}
                              mode="diff"
                              creating={creatingMsgId === msg.id}
                              appliedDiff={msg.id in appliedDiffMap}
                              canRevert={Boolean(appliedDiffMap[msg.id])}
                              onApplyDiff={
                                canWritePipeline
                                  ? () =>
                                      void handleApplyDiff(msg.id, msg.payload as unknown as AiPipelineDiffPayload)
                                  : undefined
                              }
                              onRevertDiff={
                                canWritePipeline
                                  ? () =>
                                      void handleRevertDiff(
                                        msg.id,
                                        (msg.payload as unknown as AiPipelineDiffPayload).pipelineId,
                                      )
                                  : undefined
                              }
                              onOpenInDesigner={openPipelineInDesigner}
                            />
                          </div>
                        )}

                        {msg.kind === 'generated_sql' && msg.payload && (
                          <div className="w-full rounded-[var(--gradian-radius-card)] border border-line bg-surface overflow-hidden">
                            <div className="px-4 py-2 border-b border-line-subtle bg-surface-subtle flex items-center justify-between gap-2">
                              <span className="text-[11px] font-medium text-ink-muted">
                                {isFa ? 'کوئری T-SQL تولیدشده' : 'Read-only SQL Server Query'}
                              </span>
                              <div className="flex items-center gap-1.5">
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  onClick={() => {
                                    const sql = (msg.payload as unknown as AiGeneratedSqlPayload).sql;
                                    void navigator.clipboard.writeText(sql);
                                    notify(isFa ? 'کپی شد.' : 'SQL copied to clipboard.', 'success');
                                  }}
                                >
                                  <Copy className="w-3.5 h-3.5" strokeWidth={1.75} />
                                  {isFa ? 'کپی' : 'Copy'}
                                </Button>
                                <Button
                                  size="sm"
                                  variant="outlineAccent"
                                  disabled={sending}
                                  onClick={() => {
                                    const sql = (msg.payload as unknown as AiGeneratedSqlPayload).sql;
                                    setActiveSkill('sql_to_pipeline');
                                    void runSqlToPipelineInChat(sql, false);
                                  }}
                                >
                                  <FileCode2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                                  {isFa ? 'تبدیل به پایپ‌لاین' : 'Convert to Pipeline'}
                                </Button>
                              </div>
                            </div>
                            <pre
                              dir="ltr"
                              className="p-4 text-[12px] font-mono text-ink overflow-x-auto leading-relaxed bg-canvas/50"
                            >
                              {(msg.payload as unknown as AiGeneratedSqlPayload).sql}
                            </pre>
                          </div>
                        )}
                      </div>
                    );
                  })}

                  {sending && (
                    <div className="flex items-center gap-2 text-[12px] text-ink-muted py-1">
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-accent-ink" strokeWidth={1.75} />
                      <span>
                        {activeSkill === 'sql_to_pipeline'
                          ? isFa
                            ? 'در حال تبدیل SQL به پایپ‌لاین...'
                            : 'Converting SQL view to pipeline...'
                          : isFa
                            ? 'در حال تحلیل با Meridian AI...'
                            : 'Analyzing with Meridian AI...'}
                      </span>
                    </div>
                  )}
                  <div ref={messagesEndRef} />
                </div>
              )}
            </div>

            {/* Spacious Unified Chat Composer with Icon-Only Skill Selector */}
            <div className="p-3.5 sm:p-5 border-t border-line-subtle bg-surface-subtle/40">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void sendMessage();
                }}
                className="max-w-4xl mx-auto rounded-[18px] border border-line bg-surface shadow-[var(--gradian-shadow-card)] focus-within:border-[var(--gradian-primary-border)] focus-within:ring-2 focus-within:ring-violet-500/20 transition-all overflow-hidden"
              >
                {/* Selected skill visual indicator inside the input */}
                {activeSkillOption && (() => {
                  const SelectedIcon = activeSkillOption.icon;
                  const semantic = SEMANTIC_TONES[activeSkillOption.tone];
                  return (
                    <div className="px-4 pt-3 flex items-center">
                      <span
                        title={isFa ? activeSkillOption.tipFa : activeSkillOption.tipEn}
                        className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium ${semantic.softBadge}`}
                      >
                        <SelectedIcon className={`w-3.5 h-3.5 shrink-0 ${semantic.iconColor}`} strokeWidth={1.85} aria-hidden="true" />
                        <span>{isFa ? activeSkillOption.labelFa : activeSkillOption.labelEn}</span>
                        <button
                          type="button"
                          onClick={() => {
                            setActiveSkill('auto');
                            window.requestAnimationFrame(() => composerRef.current?.focus());
                          }}
                          title={isFa ? 'حذف مهارت' : 'Clear skill'}
                          aria-label={isFa ? 'حذف مهارت' : 'Clear skill'}
                          className="ms-0.5 rounded-full p-0.5 hover:bg-black/10 dark:hover:bg-white/10 cursor-pointer"
                        >
                          <X className="w-3 h-3" strokeWidth={2} />
                        </button>
                      </span>
                    </div>
                  );
                })()}

                <div className="relative">
                  <textarea
                    ref={composerRef}
                    rows={5}
                    className="w-full min-h-[120px] max-h-[320px] resize-y overflow-y-auto bg-transparent px-4 py-3.5 pe-12 text-[13.5px] leading-relaxed text-ink placeholder:text-ink-subtle focus:outline-none"
                    placeholder={
                      activeSkillOption
                        ? isFa
                          ? activeSkillOption.placeholderFa
                          : activeSkillOption.placeholderEn
                        : isFa
                          ? 'درخواست ETL یا کوئری SQL خود را بنویسید...'
                          : 'Describe your ETL pipeline, paste a SQL view, or ask a question...'
                    }
                    value={composerText}
                    onChange={(e) => setComposerText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        void sendMessage();
                      }
                    }}
                  />
                  <button
                    type="submit"
                    disabled={sending || !composerText.trim()}
                    aria-label={isFa ? 'ارسال پیام' : 'Send message'}
                    title={isFa ? 'ارسال (Enter)' : 'Send (Enter)'}
                    className="absolute bottom-3 end-3 inline-flex items-center justify-center w-8 h-8 rounded-full text-accent-ink hover:bg-accent-soft/70 disabled:text-ink-subtle/40 disabled:hover:bg-transparent disabled:cursor-not-allowed transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500/35"
                  >
                    {sending ? (
                      <Loader2 className="w-4 h-4 animate-spin" strokeWidth={1.75} />
                    ) : (
                      <Send className="w-4 h-4 rtl:-scale-x-100" strokeWidth={1.75} />
                    )}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
