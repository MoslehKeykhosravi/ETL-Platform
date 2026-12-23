import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  BrainCircuit,
  Code2,
  Database,
  Copy,
  FileCode2,
  FileSearch,
  ScanSearch,
  Gauge,
  GitBranch,
  History,
  Loader2,
  MessageSquare,
  Send,
  ShieldCheck,
  Sparkles,
  Trash2,
  Workflow,
  Wrench,
  AlertCircle,
} from 'lucide-react';
import { apiRequest } from '../../shared/api/client';
import { useApp } from '../../shared/lib/app-context';
import { Button } from '../../shared/ui/Button';
import { AddActionButton } from '../../shared/ui/DataTable';
import { SectionHero, visibleCountLabel, visibleCounts } from '../../shared/ui/SectionHero';
import { Timeline, type TimelineItem } from '../../shared/ui/Timeline';
import { PipelinePreviewCard } from './PipelinePreviewCard';
import { SqlReverseEngineerPanel } from './SqlReverseEngineerPanel';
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
} from './types';

interface PipelineSummaryItem {
  id: number;
  name: string;
  code: string;
}

type StudioTab = 'chat' | 'sql';

interface CapabilityCard {
  id: string;
  titleEn: string;
  titleFa: string;
  descEn: string;
  descFa: string;
  icon: typeof Sparkles;
  action: 'sql' | AiChatMode;
  promptEn: string;
  promptFa: string;
}

const CAPABILITY_CARDS: CapabilityCard[] = [
  {
    id: 'create',
    titleEn: 'Create Pipeline',
    titleFa: 'ایجاد پایپ‌لاین',
    descEn: 'Describe your ETL goal and generate a validated DAG from real connections.',
    descFa: 'نیاز ETL خود را توضیح دهید تا DAG معتبر از اتصالات واقعی ساخته شود.',
    icon: Sparkles,
    action: 'create_pipeline',
    promptEn: 'Extract customers and orders from our SQL Server source, join them, compute total sales per customer, and stage to Parquet.',
    promptFa: 'مشتریان و سفارش‌ها را از SQL Server استخراج کن، با هم Join کن، مجموع فروش هر مشتری را حساب کن و در مقصد ذخیره کن.',
  },
  {
    id: 'sql_view',
    titleEn: 'Convert SQL View to Pipeline',
    titleFa: 'تبدیل ویو SQL به پایپ‌لاین',
    descEn: 'Deterministically decompose complex T-SQL views into visual Meridian nodes.',
    descFa: 'تجزیه قطعی ویوهای پیچیده T-SQL به نودهای گرافیکی واقعی Meridian.',
    icon: FileCode2,
    action: 'sql',
    promptEn: '',
    promptFa: '',
  },
  {
    id: 'sources',
    titleEn: 'Analyze Data Sources',
    titleFa: 'تحلیل منابع داده',
    descEn: 'Inspect authorized connections, databases, schemas, tables, and views.',
    descFa: 'بررسی اتصالات مجاز، دیتابیس‌ها، اسکیماها، جداول و ویوها.',
    icon: Database,
    action: 'auto',
    promptEn: 'Summarize all authorized connections and catalog tables/views available in this workspace.',
    promptFa: 'خلاصه‌ای از تمام اتصالات مجاز و جداول و ویوهای موجود در این محیط ارائه بده.',
  },
  {
    id: 'optimize',
    titleEn: 'Optimize Pipeline',
    titleFa: 'بهینه‌سازی پایپ‌لاین',
    descEn: 'Spot bottlenecks, pushdown opportunities, and incremental load upgrades.',
    descFa: 'شناسایی گلوگاه‌ها، بهینه‌سازی اجرا و پیشنهاد بارگذاری افزایشی.',
    icon: Gauge,
    action: 'optimize_pipeline',
    promptEn: 'Review the selected pipeline and recommend concrete performance and reliability optimizations.',
    promptFa: 'پایپ‌لاین انتخاب‌شده را بررسی کن و پیشنهادهای عملی بهینه‌سازی عملکرد ارائه بده.',
  },
  {
    id: 'troubleshoot',
    titleEn: 'Troubleshoot Execution',
    titleFa: 'عیب‌یابی اجرا',
    descEn: 'Analyze real execution logs, failures, rejected rows, and error details.',
    descFa: 'تحلیل لاگ‌های واقعی اجرا، خطاها و رکوردهای رد شده.',
    icon: Wrench,
    action: 'troubleshoot',
    promptEn: 'Inspect recent execution logs and explain any failures or anomalies without fabricating data.',
    promptFa: 'لاگ‌های اخیر اجرا را بررسی کن و خطاها یا ناهنجاری‌های واقعی را توضیح بده.',
  },
  {
    id: 'explain',
    titleEn: 'Explain Transformations',
    titleFa: 'توضیح تبدیل‌ها',
    descEn: 'Understand Meridian components, input contracts, and best usage patterns.',
    descFa: 'آشنایی با کامپوننت‌های تبدیل Meridian و نحوه صحیح استفاده از آن‌ها.',
    icon: GitBranch,
    action: 'explain_transform',
    promptEn: 'Explain which Meridian transformation components to use for deduplication, window ranking, and null handling.',
    promptFa: 'توضیح بده برای حذف تکراری، رتبه‌بندی پنجره‌ای و مدیریت Null از کدام کامپوننت‌های Meridian استفاده کنیم.',
  },
  {
    id: 'monitor',
    titleEn: 'Monitor Infrastructure',
    titleFa: 'پایش زیرساخت',
    descEn: 'Check real connection health, active workers, and schedule posture.',
    descFa: 'بررسی سلامت اتصالات، وضعیت Workerها و زمان‌بندی‌ها.',
    icon: Activity,
    action: 'monitor_infra',
    promptEn: 'Report on infrastructure health across connections, worker heartbeats, and recent pipeline runs.',
    promptFa: 'وضعیت سلامت اتصالات، Workerها و اجراهای اخیر پایپ‌لاین را گزارش بده.',
  },
  {
    id: 'generate_sql',
    titleEn: 'Generate SQL',
    titleFa: 'تولید SQL',
    descEn: 'Write read-only T-SQL queries grounded in metadata — convert straight to DAG.',
    descFa: 'تولید کوئری فقط‌خواندنی T-SQL بر اساس متادیتا با قابلیت تبدیل مستقیم به DAG.',
    icon: Code2,
    action: 'generate_sql',
    promptEn: 'Generate a read-only SQL Server SELECT query summarizing monthly revenue per customer using available catalog objects.',
    promptFa: 'یک کوئری SELECT فقط‌خواندنی SQL Server برای گزارش درآمد ماهانه به تفکیک مشتری تولید کن.',
  },
];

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

  const [studioTab, setStudioTab] = useState<StudioTab>('chat');
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [status, setStatus] = useState<AiStatusDTO | null>(null);
  const [context, setContext] = useState<AiContextDTO | null>(null);
  const [pipelines, setPipelines] = useState<PipelineSummaryItem[]>([]);
  const [conversations, setConversations] = useState<AiConversationSummaryDTO[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<AiChatMessageDTO[]>([]);

  const [composerText, setComposerText] = useState('');
  const [chatMode, setChatMode] = useState<AiChatMode>('auto');
  const [sending, setSending] = useState(false);
  const [sqlHandoff, setSqlHandoff] = useState<string>('');
  const [createdMap, setCreatedMap] = useState<Record<string, { id: number; code: string; name: string }>>({});
  const [creatingMsgId, setCreatingMsgId] = useState<string | null>(null);
  const [appliedDiffMap, setAppliedDiffMap] = useState<Record<string, ApplyDiffResponseDTO['previousGraph']>>({});

  const effectiveTenantId =
    typeof activeTenantId === 'number' ? activeTenantId : accessibleTenants[0]?.id;

  const workflowItems = useMemo<TimelineItem[]>(() => {
    const hasUserInput = messages.some((msg) => msg.role === 'user') || studioTab === 'sql';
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
    const transformActive = sending || chatMode === 'explain_transform' || chatMode === 'generate_sql';

    const statusFor = (done: boolean, active: boolean, error = false): TimelineItem['status'] => {
      if (error) return 'error';
      if (active) return 'active';
      if (done) return 'done';
      return 'idle';
    };

    return [
      {
        id: 'input',
        title: isFa ? 'ورودی / تحلیل SQL' : 'Input / SQL Analysis',
        detail: studioTab === 'sql'
          ? (isFa ? 'حالت تبدیل ویو SQL فعال است' : 'SQL view conversion is active')
          : hasUserInput
            ? (isFa ? 'درخواست کاربر ثبت شد' : 'User request captured')
            : (isFa ? 'منتظر ورودی' : 'Waiting for input'),
        icon: FileSearch,
        tone: 'blue',
        status: statusFor(hasUserInput, studioTab === 'sql' && !hasUserInput),
      },
      {
        id: 'schema',
        title: isFa ? 'کشف اسکیما' : 'Schema Discovery',
        detail: schemaReady
          ? visibleCountLabel([
              {
                count: context?.connections.length ?? 0,
                singular: isFa ? 'اتصال' : 'connection',
                plural: isFa ? 'اتصال' : 'connections',
              },
              {
                count: context?.assetsCount ?? 0,
                singular: isFa ? 'دارایی' : 'asset',
                plural: isFa ? 'دارایی' : 'assets',
              },
            ]) ?? (isFa ? 'زمینه فضای کاری آماده است' : 'Workspace context is ready')
          : (isFa ? 'در حال بارگذاری زمینه فضای کاری' : 'Loading workspace context'),
        icon: ScanSearch,
        tone: 'cyan',
        status: statusFor(schemaReady, !schemaReady),
      },
      {
        id: 'transform',
        title: isFa ? 'تحلیل تبدیل' : 'Transformation Analysis',
        detail: transformActive
          ? (isFa ? 'تحلیل تبدیل در حال اجرا است' : 'Transformation analysis in progress')
          : sqlMsg
            ? (isFa ? 'SQL تولید شد' : 'SQL generated')
            : (isFa ? 'آماده تحلیل' : 'Ready to analyze'),
        icon: GitBranch,
        tone: 'violet',
        status: statusFor(Boolean(sqlMsg) || Boolean(previewMsg), transformActive),
      },
      {
        id: 'generate',
        title: isFa ? 'تولید پایپ‌لاین' : 'Pipeline Generation',
        detail: previewMsg
          ? (isFa ? 'پیش‌نمایش DAG آماده است' : 'DAG preview is ready')
          : (isFa ? 'هنوز DAG ساخته نشده' : 'No DAG generated yet'),
        icon: Sparkles,
        tone: 'indigo',
        status: statusFor(Boolean(previewMsg), sending && chatMode === 'create_pipeline'),
      },
      {
        id: 'validate',
        title: isFa ? 'اعتبارسنجی' : 'Validation',
        detail: previewValidation
          ? previewValidation.valid
            ? (isFa ? 'گراف معتبر است' : 'Graph validation passed')
            : (isFa ? 'خطاهای اعتبارسنجی وجود دارد' : 'Validation issues found')
          : (isFa ? 'منتظر گراف' : 'Waiting for a graph'),
        icon: ShieldCheck,
        tone: validationFailed ? 'red' : 'teal',
        status: statusFor(Boolean(previewValidation?.valid), Boolean(previewMsg) && !previewValidation, validationFailed),
      },
      {
        id: 'final',
        title: isFa ? 'پایپ‌لاین نهایی' : 'Final Pipeline',
        detail: created
          ? (isFa ? 'پایپ‌لاین در فضای کاری ذخیره شد' : 'Pipeline saved to the workspace')
          : (isFa ? 'پس از تأیید ساخته می‌شود' : 'Created after confirmation'),
        icon: Workflow,
        tone: 'green',
        status: statusFor(created, Boolean(previewValidation?.valid) && !created),
      },
    ];
  }, [messages, studioTab, context, createdMap, sending, chatMode, isFa]);

  const loadWorkspaceData = useCallback(async () => {
    try {
      const tq = typeof effectiveTenantId === 'number' ? `?tenantId=${effectiveTenantId}` : '';
      const pq = aiContextPipelineId
        ? `${tq ? `${tq}&` : '?'}pipelineId=${aiContextPipelineId}`
        : tq;
      const [statusRes, ctxRes, convRes, pipeRes] = await Promise.all([
        apiRequest<AiStatusDTO>('/ai/status').catch(() => null),
        apiRequest<AiContextDTO>(`/ai/context${pq}`).catch(() => null),
        apiRequest<{ conversations: AiConversationSummaryDTO[] }>(`/ai/conversations${tq}`).catch(() => ({
          conversations: [],
        })),
        apiRequest<{ pipelines: PipelineSummaryItem[] }>(`/pipelines${tq}`).catch(() => ({
          pipelines: [],
        })),
      ]);
      if (statusRes) setStatus(statusRes);
      if (ctxRes) setContext(ctxRes);
      setConversations(convRes.conversations ?? []);
      setPipelines(pipeRes.pipelines ?? []);
    } catch {
      // Errors surfaced on user actions
    }
  }, [effectiveTenantId, aiContextPipelineId]);

  useEffect(() => {
    void loadWorkspaceData();
  }, [loadWorkspaceData]);

  useEffect(() => {
    if (aiInitialPrompt) {
      setStudioTab('chat');
      setComposerText(aiInitialPrompt);
      clearAiInitialPrompt();
    }
  }, [aiInitialPrompt, clearAiInitialPrompt]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, sending]);

  const handleOpenConversation = async (id: string) => {
    try {
      const res = await apiRequest<{ conversation: AiConversationDetailDTO }>(`/ai/conversations/${id}`);
      setActiveConversationId(res.conversation.id);
      setMessages(res.conversation.messages ?? []);
      setStudioTab('chat');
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
    setStudioTab('chat');
    setChatMode('auto');
  };

  const sendMessage = async (textOverride?: string, modeOverride?: AiChatMode) => {
    const content = (textOverride ?? composerText).trim();
    if (!content || sending) return;
    const targetMode = modeOverride ?? chatMode;
    setStudioTab('chat');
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

  const handleCapabilityClick = (card: CapabilityCard) => {
    if (card.action === 'sql') {
      setStudioTab('sql');
      return;
    }
    setChatMode(card.action);
    const prompt = isFa ? card.promptFa : card.promptEn;
    setComposerText(prompt);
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
      >
        <Timeline items={workflowItems} orientation="horizontal" size="sm" onDark />
      </SectionHero>

      <div className="rounded-[var(--gradian-radius-card)] border border-line bg-surface soft-surface-card px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          {studioTab === 'sql' && (
            <Button size="sm" variant="secondary" onClick={() => setStudioTab('chat')}>
              {isFa ? 'بازگشت' : 'Back'}
            </Button>
          )}
          <select
            aria-label={isFa ? 'پایپ‌لاین فعال' : 'Active pipeline context'}
            className="h-8 rounded-[var(--gradian-radius-sm)] border border-line bg-surface-subtle px-2.5 text-[12px] text-ink max-w-[200px] truncate focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500/30"
            value={aiContextPipelineId ?? ''}
            onChange={(e) => setAiContextPipelineId(e.target.value ? Number(e.target.value) : null)}
          >
            <option value="">{isFa ? 'بدون پایپ‌لاین فعال' : 'No active pipeline'}</option>
            {pipelines.map((p) => (
              <option key={p.id} value={String(p.id)}>
                {p.name}
              </option>
            ))}
          </select>
        </div>

        <Button size="sm" variant="ghost" onClick={() => setSidebarOpen((v) => !v)} title="Toggle history">
          <History className="w-3.5 h-3.5" strokeWidth={1.75} />
        </Button>
      </div>

      {/* Main Split Workspace */}
      <div className="flex flex-1 gap-3.5 min-h-0">
        {/* Collapsible Conversation History Rail */}
        {sidebarOpen && studioTab === 'chat' && (
          <aside className="hidden md:flex flex-col w-60 shrink-0 rounded-[var(--gradian-radius-card)] border border-line bg-surface soft-surface-card overflow-hidden">
            <div className="p-3 border-b border-line-subtle">
              <div className="flex justify-center">
                <AddActionButton
                  icon={MessageSquare}
                  label={isFa ? 'گفتگوی جدید' : 'New Conversation'}
                  onClick={handleNewConversation}
                />
              </div>
            </div>
            <div className="flex-1 overflow-y-auto p-2 space-y-1">
              {conversations.length === 0 ? (
                <p className="px-2 py-6 text-center text-[11px] text-ink-subtle">
                  {isFa ? 'هنوز گفتگویی ثبت نشده.' : 'No saved conversations yet.'}
                </p>
              ) : (
                conversations.map((conv) => (
                  <div
                    key={conv.id}
                    className={`group flex items-center justify-between gap-1 rounded-[var(--gradian-radius-sm)] px-2.5 py-2 text-[12px] cursor-pointer transition-colors ${
                      activeConversationId === conv.id
                        ? 'bg-accent-soft text-accent-ink font-medium'
                        : 'text-ink-secondary hover:bg-surface-muted'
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
                      className="opacity-0 group-hover:opacity-100 text-ink-subtle hover:text-rose-500 p-0.5 cursor-pointer shrink-0"
                    >
                      <Trash2 className="w-3 h-3" strokeWidth={1.75} />
                    </button>
                  </div>
                ))
              )}
            </div>
            <div className="px-3 py-2 border-t border-line-subtle text-[10px] text-ink-subtle leading-relaxed">
              {isFa
                ? 'تاریخچه گفتگو در نشست سرور نگهداری می‌شود؛ لاگ‌های ممیزی در PostgreSQL ذخیره می‌شوند.'
                : 'Conversation threads persist per session; AI audit logs and pipelines save to PostgreSQL.'}
            </div>
          </aside>
        )}

        {/* Active Studio Content */}
        <div className="flex-1 min-w-0 flex flex-col">
          {studioTab === 'sql' ? (
            <SqlReverseEngineerPanel
              connections={context?.connections ?? []}
              tenantId={effectiveTenantId}
              initialSql={sqlHandoff}
              onConsumeInitialSql={() => setSqlHandoff('')}
              onOpenInDesigner={openPipelineInDesigner}
              onModifyWithAi={(prompt) => {
                setStudioTab('chat');
                setChatMode('optimize_pipeline');
                setComposerText(prompt);
              }}
            />
          ) : (
            <div className="flex-1 flex flex-col rounded-[var(--gradian-radius-card)] border border-line bg-surface soft-surface-card overflow-hidden">
              {/* Message Feed or Welcome Screen */}
              <div className="flex-1 overflow-y-auto p-4 md:p-6 space-y-5 max-h-[calc(100vh-300px)] min-h-[380px]">
                {messages.length === 0 ? (
                  <div className="max-w-4xl mx-auto space-y-6 py-4">
                    <div className="text-center space-y-1.5">
                      <h2 className="text-xl font-semibold tracking-tight text-ink">
                        {isFa
                          ? 'چطور می‌توانم در مهندسی داده کمکتان کنم؟'
                          : 'What ETL workflow are we building today?'}
                      </h2>
                      <p className="text-[13px] text-ink-muted max-w-xl mx-auto">
                        {isFa
                          ? 'پایپ‌لاین بسازید، ویوهای پیچیده SQL Server را مهندسی معکوس کنید، اجراها را عیب‌یابی کنید یا بهینه‌سازی بگیرید.'
                          : 'Design pipelines from real metadata, deterministically reverse-engineer SQL Server views, troubleshoot executions, or generate read-only T-SQL.'}
                      </p>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                      {CAPABILITY_CARDS.map((card) => {
                        const Icon = card.icon;
                        return (
                          <button
                            key={card.id}
                            type="button"
                            onClick={() => handleCapabilityClick(card)}
                            className="text-start rounded-[var(--gradian-radius-sm)] border border-line bg-surface-subtle/40 hover:bg-surface-hover hover:border-line-strong p-3.5 transition-colors cursor-pointer space-y-2"
                          >
                            <Icon className="w-4 h-4 text-accent-ink" strokeWidth={1.75} />
                            <div className="text-[13px] font-semibold text-ink">
                              {isFa ? card.titleFa : card.titleEn}
                            </div>
                            <p className="text-[11px] text-ink-muted leading-relaxed">
                              {isFa ? card.descFa : card.descEn}
                            </p>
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
                                  setChatMode('create_pipeline');
                                  setComposerText(
                                    isFa
                                      ? 'لطفاً این پایپ‌لاین را اصلاح کن: '
                                      : 'Adjust the proposed pipeline to: ',
                                  );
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
                                    onClick={() => {
                                      const sql = (msg.payload as unknown as AiGeneratedSqlPayload).sql;
                                      setSqlHandoff(sql);
                                      setStudioTab('sql');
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
                        <span>{isFa ? 'در حال تحلیل با Meridian AI...' : 'Analyzing with Meridian AI...'}</span>
                      </div>
                    )}
                    <div ref={messagesEndRef} />
                  </div>
                )}
              </div>

              {/* Composer */}
              <div className="p-3 border-t border-line-subtle bg-surface-subtle/60 space-y-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      { id: 'auto', label: isFa ? 'هوشمند' : 'Auto' },
                      ...(canCreatePipeline
                        ? [{ id: 'create_pipeline', label: isFa ? 'ایجاد پایپ‌لاین' : 'Create Pipeline' }]
                        : []),
                      ...(aiContextPipelineId && canWritePipeline
                        ? [{ id: 'modify_pipeline', label: isFa ? 'ویرایش پایپ‌لاین فعال' : 'Modify Active' }]
                        : []),
                      { id: 'optimize_pipeline', label: isFa ? 'بهینه‌سازی' : 'Optimize' },
                      { id: 'troubleshoot', label: isFa ? 'عیب‌یابی' : 'Troubleshoot' },
                      { id: 'generate_sql', label: isFa ? 'تولید SQL' : 'Generate SQL' },
                      { id: 'monitor_infra', label: isFa ? 'زیرساخت' : 'Infrastructure' },
                    ] as Array<{ id: AiChatMode; label: string }>
                  ).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setChatMode(m.id)}
                      className={`px-2.5 py-1 rounded-full text-[11px] font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                        chatMode === m.id
                          ? 'bg-accent-soft text-accent-ink'
                          : 'text-ink-muted hover:text-ink hover:bg-surface-muted'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void sendMessage();
                  }}
                  className="flex items-end gap-2"
                >
                  <textarea
                    rows={2}
                    className="flex-1 resize-none rounded-[var(--gradian-radius-sm)] border border-line bg-surface px-3.5 py-2 text-[13px] text-ink placeholder:text-ink-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500/30"
                    placeholder={
                      isFa
                        ? 'نیاز ETL خود را بنویسید، درباره خطاها بپرسید یا درخواست تولید SQL کنید...'
                        : 'Describe an ETL pipeline, troubleshoot an execution, optimize the active graph, or generate SQL...'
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
                  <Button type="submit" variant="primary" disabled={sending || !composerText.trim()}>
                    {sending ? (
                      <Loader2 className="w-4 h-4 animate-spin" strokeWidth={1.75} />
                    ) : (
                      <Send className="w-4 h-4" strokeWidth={1.75} />
                    )}
                    {isFa ? 'ارسال' : 'Send'}
                  </Button>
                </form>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
