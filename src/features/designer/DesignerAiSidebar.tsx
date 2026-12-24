import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRightToLine,
  BrainCircuit,
  CheckCircle2,
  Copy,
  FileCode2,
  Gauge,
  Loader2,
  PanelLeftClose,
  Send,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { apiRequest } from '../../shared/api/client';
import { useApp } from '../../shared/lib/app-context';
import { Button } from '../../shared/ui/Button';
import type {
  AiChatMessageDTO,
  AiChatMode,
  AiPipelineDiffPayload,
  AiPipelinePreviewPayload,
  AiGeneratedSqlPayload,
  PipelineGraphDef,
  SqlAnalyzeResponseDTO,
} from '../ai/types';
import { PipelineComponentIcon } from './component-icons';

export type DesignerAiSkill = 'create_pipeline' | 'optimize_pipeline' | 'sql_to_pipeline';

interface DesignerAiSidebarProps {
  open: boolean;
  onToggleOpen: () => void;
  pipelineId: number | null;
  pipelineName: string | null;
  tenantId: number | undefined;
  onApplyGraphToCanvas: (graph: PipelineGraphDef, label?: string) => void;
}

const SKILLS: Array<{
  id: DesignerAiSkill;
  labelEn: string;
  labelFa: string;
  icon: typeof Sparkles;
}> = [
  { id: 'create_pipeline', labelEn: 'Create Pipeline', labelFa: 'ایجاد پایپ‌لاین', icon: Sparkles },
  { id: 'optimize_pipeline', labelEn: 'Optimize Pipeline', labelFa: 'بهینه‌سازی', icon: Gauge },
  { id: 'sql_to_pipeline', labelEn: 'SQL View to Pipeline', labelFa: 'تبدیل ویو SQL', icon: FileCode2 },
];

export function DesignerAiSidebar({
  open,
  onToggleOpen,
  pipelineId,
  pipelineName,
  tenantId,
  onApplyGraphToCanvas,
}: DesignerAiSidebarProps) {
  const { locale, notify } = useApp();
  const isFa = locale === 'fa';

  const [activeSkill, setActiveSkill] = useState<DesignerAiSkill>('create_pipeline');
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<AiChatMessageDTO[]>([]);
  const [composerText, setComposerText] = useState('');
  const [sending, setSending] = useState(false);

  // SQL View to Pipeline state (preserved across collapse/expand)
  const [sqlText, setSqlText] = useState('');
  const [sqlDescription, setSqlDescription] = useState('');
  const [sqlAnalyzing, setSqlAnalyzing] = useState(false);
  const [sqlError, setSqlError] = useState<string | null>(null);
  const [sqlResult, setSqlResult] = useState<SqlAnalyzeResponseDTO | null>(null);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (open && activeSkill !== 'sql_to_pipeline') {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, sending, open, activeSkill]);

  const handleSend = useCallback(
    async (textOverride?: string, skillOverride?: DesignerAiSkill) => {
      const targetSkill = skillOverride ?? activeSkill;
      if (targetSkill === 'sql_to_pipeline') return;

      const content = (textOverride ?? composerText).trim();
      if (!content || sending) return;

      setSending(true);
      setComposerText('');

      const optimisticUser: AiChatMessageDTO = {
        id: `local_${Date.now()}`,
        role: 'user',
        content,
        createdAt: new Date().toISOString(),
      };
      setMessages((prev) => [...prev, optimisticUser]);

      const mode: AiChatMode =
        targetSkill === 'optimize_pipeline' ? 'optimize_pipeline' : 'create_pipeline';

      try {
        const res = await apiRequest<{
          conversationId: string;
          message: AiChatMessageDTO;
        }>('/ai/chat', {
          method: 'POST',
          body: JSON.stringify({
            conversationId: conversationId ?? undefined,
            message: content,
            mode,
            tenantId,
            pipelineId: pipelineId ?? undefined,
            locale,
          }),
        });
        setConversationId(res.conversationId);
        setMessages((prev) => [...prev, res.message]);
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
    },
    [activeSkill, composerText, conversationId, locale, notify, pipelineId, sending, tenantId],
  );

  const handleAnalyzeSql = useCallback(async () => {
    const trimmed = sqlText.trim();
    if (!trimmed || sqlAnalyzing) return;
    setSqlAnalyzing(true);
    setSqlError(null);
    try {
      const res = await apiRequest<SqlAnalyzeResponseDTO>('/ai/sql/analyze', {
        method: 'POST',
        body: JSON.stringify({
          sql: trimmed,
          tenantId,
          pipelineName: sqlDescription.trim() ? sqlDescription.trim().slice(0, 80) : undefined,
        }),
      });
      setSqlResult(res);
      notify(
        isFa
          ? 'ویو SQL تحلیل شد و پایپ‌لاین پیشنهادی آماده است.'
          : 'SQL view analyzed. Review the proposed pipeline below.',
        'success',
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to analyze SQL view.';
      setSqlError(msg);
      notify(msg, 'error');
    } finally {
      setSqlAnalyzing(false);
    }
  }, [isFa, notify, sqlAnalyzing, sqlDescription, sqlText, tenantId]);

  const handleClearConversation = () => {
    setConversationId(null);
    setMessages([]);
  };

  const quickPromptForSkill = (skill: DesignerAiSkill) => {
    if (skill === 'create_pipeline') {
      return isFa
        ? 'استخراج مشتریان و سفارش‌ها از SQL Server، ادغام آن‌ها و ذخیره در مقصد.'
        : 'Extract customers and orders from our SQL Server source, join them, aggregate revenue per customer, and load to destination.';
    }
    if (skill === 'optimize_pipeline') {
      return isFa
        ? 'این پایپ‌لاین را بررسی کن و پیشنهادهای بهینه‌سازی ارائه بده.'
        : 'Review the active pipeline and propose performance and reliability optimizations.';
    }
    return '';
  };

  return (
    <aside
      aria-label="Meridian AI Sidebar"
      className={`relative shrink-0 border-e border-line-subtle bg-surface flex flex-col overflow-hidden transition-[width] duration-250 ease-[cubic-bezier(0.16,1,0.3,1)] ${
        open ? 'w-[340px] sm:w-[368px]' : 'w-11'
      }`}
    >
      {/* Collapsed vertical rail */}
      {!open ? (
        <div className="flex flex-col items-center justify-between h-full py-3 gap-2">
          <div className="flex flex-col items-center gap-2">
            <button
              type="button"
              onClick={onToggleOpen}
              title={isFa ? 'باز کردن هوش مصنوعی مریدین' : 'Open Meridian AI'}
              aria-label={isFa ? 'باز کردن هوش مصنوعی مریدین' : 'Open Meridian AI'}
              className="w-8 h-8 rounded-[10px] bg-accent-soft border border-[var(--gradian-primary-border)] text-accent-ink hover:bg-[var(--gradian-primary-soft-hover)] flex items-center justify-center transition-all duration-150 cursor-pointer shadow-xs"
            >
              <BrainCircuit className="w-4 h-4" strokeWidth={1.75} />
            </button>
          </div>

          <button
            type="button"
            onClick={onToggleOpen}
            title={isFa ? 'باز کردن هوش مصنوعی مریدین' : 'Open Meridian AI'}
            aria-label={isFa ? 'باز کردن هوش مصنوعی مریدین' : 'Open Meridian AI'}
            className="text-[10px] font-semibold uppercase tracking-[0.18em] text-ink-subtle hover:text-accent-ink transition-colors cursor-pointer [writing-mode:vertical-rl] rotate-180 select-none py-2"
          >
            Meridian AI
          </button>

          <button
            type="button"
            onClick={onToggleOpen}
            title={isFa ? 'باز کردن هوش مصنوعی مریدین' : 'Open Meridian AI'}
            aria-label={isFa ? 'باز کردن هوش مصنوعی مریدین' : 'Open Meridian AI'}
            className="w-7 h-7 rounded-lg text-ink-subtle hover:text-accent-ink hover:bg-accent-soft flex items-center justify-center transition-colors cursor-pointer"
          >
            <BrainCircuit className="w-3.5 h-3.5" strokeWidth={1.65} />
          </button>
        </div>
      ) : (
        /* Expanded Meridian AI Panel (mounted once open, kept alive via parent? Note: state lives in DesignerAiSidebar so collapsing keeps ALL chat & SQL state intact!) */
        <div className="flex flex-col h-full min-w-[320px]">
          {/* Compact Header */}
          <div className="px-3.5 py-2.5 border-b border-line-subtle bg-surface-subtle/60 flex items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              <span className="w-7 h-7 rounded-[9px] bg-accent-soft border border-[var(--gradian-primary-border)] text-accent-ink flex items-center justify-center shrink-0">
                <BrainCircuit className="w-4 h-4" strokeWidth={1.75} />
              </span>
              <div className="min-w-0">
                <h2 className="text-[13px] font-semibold tracking-tight text-ink leading-tight truncate">
                  Meridian AI
                </h2>
                {pipelineName && (
                  <p className="text-[10px] text-ink-subtle truncate leading-tight">
                    {pipelineName}
                  </p>
                )}
              </div>
            </div>

            {activeSkill !== 'sql_to_pipeline' && messages.length > 0 && (
              <button
                type="button"
                onClick={handleClearConversation}
                title={isFa ? 'پاک کردن گفتگو' : 'Clear conversation'}
                aria-label={isFa ? 'پاک کردن گفتگو' : 'Clear conversation'}
                className="p-1.5 rounded-md text-ink-subtle hover:text-rose-500 hover:bg-surface-muted transition-colors cursor-pointer shrink-0"
              >
                <Trash2 className="w-3.5 h-3.5" strokeWidth={1.65} />
              </button>
            )}
          </div>

          {/* Compact Skill / Action Selector (no unnecessary descriptions) */}
          <div className="px-2.5 py-2 border-b border-line-subtle bg-surface flex items-center gap-1 shrink-0">
            {SKILLS.map((skill) => {
              const Icon = skill.icon;
              const active = activeSkill === skill.id;
              return (
                <button
                  key={skill.id}
                  type="button"
                  onClick={() => setActiveSkill(skill.id)}
                  className={`flex-1 min-w-0 inline-flex items-center justify-center gap-1 px-2 py-1.5 rounded-[8px] text-[10.5px] font-medium whitespace-nowrap transition-colors cursor-pointer ${
                    active
                      ? 'bg-accent-soft text-accent-ink border border-[var(--gradian-primary-border)]'
                      : 'text-ink-muted hover:text-ink hover:bg-surface-muted border border-transparent'
                  }`}
                  title={isFa ? skill.labelFa : skill.labelEn}
                >
                  <Icon className="w-3 h-3 shrink-0" strokeWidth={1.75} />
                  <span className="truncate">
                    {skill.id === 'sql_to_pipeline'
                      ? isFa ? 'SQL به پایپ‌لاین' : 'SQL View'
                      : skill.id === 'optimize_pipeline'
                        ? isFa ? 'بهینه‌سازی' : 'Optimize'
                        : isFa ? 'ایجاد' : 'Create'}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Body: SQL View to Pipeline OR Chat Interface */}
          {activeSkill === 'sql_to_pipeline' ? (
            <div className="flex-1 overflow-y-auto p-3 space-y-3 min-h-0">
              <div className="space-y-1.5">
                <label className="text-[11px] font-semibold text-ink">
                  {isFa ? 'ویو یا کوئری SQL' : 'SQL View'}
                </label>
                <textarea
                  dir="ltr"
                  rows={8}
                  value={sqlText}
                  onChange={(e) => setSqlText(e.target.value)}
                  placeholder={`CREATE VIEW dbo.vw_customer_sales AS\nSELECT c.customer_id, SUM(o.amount) AS total_sales\nFROM dbo.customers c\nJOIN dbo.orders o ON o.customer_id = c.customer_id\nGROUP BY c.customer_id;`}
                  className="w-full min-h-[160px] max-h-[260px] resize-y rounded-[10px] border border-line bg-surface-subtle/60 px-3 py-2 text-[11.5px] font-mono leading-relaxed text-ink placeholder:text-ink-subtle focus:outline-none focus:border-[var(--gradian-primary-border)] focus:ring-2 focus:ring-violet-500/20"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-[11px] font-medium text-ink-secondary">
                  {isFa ? 'توضیح تبدیل (اختیاری)' : 'Desired transformation (optional)'}
                </label>
                <input
                  type="text"
                  value={sqlDescription}
                  onChange={(e) => setSqlDescription(e.target.value)}
                  placeholder={isFa ? 'نام یا توضیح کوتاه پایپ‌لاین...' : 'Pipeline name or goal...'}
                  className="w-full h-8 rounded-[8px] border border-line bg-surface px-2.5 text-[11.5px] text-ink placeholder:text-ink-subtle focus:outline-none focus:border-[var(--gradian-primary-border)] focus:ring-2 focus:ring-violet-500/20"
                />
              </div>

              <Button
                variant="primary"
                size="sm"
                className="w-full justify-center"
                disabled={sqlAnalyzing || !sqlText.trim()}
                onClick={() => void handleAnalyzeSql()}
              >
                {sqlAnalyzing ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <FileCode2 className="w-3.5 h-3.5" />
                )}
                {sqlAnalyzing
                  ? isFa ? 'در حال تحلیل SQL...' : 'Analyzing SQL...'
                  : isFa ? 'تحلیل SQL' : 'Analyze SQL'}
              </Button>

              {sqlError && (
                <div className="rounded-[10px] border border-rose-200 dark:border-rose-800/70 bg-rose-50/70 dark:bg-rose-950/30 p-2.5 text-[11px] text-rose-700 dark:text-rose-300 flex items-start gap-2">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span>{sqlError}</span>
                </div>
              )}

              {sqlResult && (
                <div className="rounded-[12px] border border-line bg-surface-subtle/50 p-3 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-[11.5px] font-semibold text-ink">
                      {sqlResult.generated.dagValidation?.valid ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                      ) : (
                        <AlertTriangle className="w-3.5 h-3.5 text-amber-500" />
                      )}
                      {isFa ? 'پایپ‌لاین پیشنهادی' : 'Proposed Pipeline'}
                    </span>
                    <span className="text-[10px] font-mono tabular-nums text-ink-muted">
                      {sqlResult.generated.graph.nodes.length} nodes · {sqlResult.generated.graph.edges.length} edges
                    </span>
                  </div>

                  <div className="flex flex-wrap gap-1.5 text-[10px] text-ink-muted">
                    <span className="px-1.5 py-0.5 rounded bg-surface border border-line-subtle">
                      Sources: {sqlResult.analysis.summary.totalSources}
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-surface border border-line-subtle">
                      Joins: {sqlResult.analysis.summary.joinsCount}
                    </span>
                  </div>

                  <div className="space-y-1 max-h-40 overflow-y-auto pe-0.5">
                    {sqlResult.generated.graph.nodes.map((n) => (
                      <div
                        key={n.id}
                        className="flex items-center gap-2 rounded-md bg-surface border border-line-subtle px-2 py-1 text-[11px]"
                      >
                        <PipelineComponentIcon
                          componentId={n.componentId}
                          category={n.category}
                          size="xs"
                        />
                        <span className="truncate font-medium text-ink">{n.label}</span>
                      </div>
                    ))}
                  </div>

                  <Button
                    variant="primary"
                    size="sm"
                    className="w-full justify-center"
                    onClick={() =>
                      onApplyGraphToCanvas(
                        sqlResult.generated.graph,
                        sqlResult.analysis.viewHeader?.viewName ?? 'SQL View Pipeline',
                      )
                    }
                  >
                    <ArrowRightToLine className="w-3.5 h-3.5" />
                    {isFa ? 'اعمال روی بوم طراح' : 'Apply to Designer'}
                  </Button>
                </div>
              )}
            </div>
          ) : (
            <>
              {/* Conversation History */}
              <div className="flex-1 overflow-y-auto p-3 space-y-3 min-h-0">
                {messages.length === 0 ? (
                  <div className="py-6 px-2 text-center space-y-3">
                    <span className="mx-auto w-10 h-10 rounded-2xl bg-accent-soft border border-[var(--gradian-primary-border)] text-accent-ink flex items-center justify-center">
                      <BrainCircuit className="w-5 h-5" strokeWidth={1.65} />
                    </span>
                    <p className="text-[12.5px] font-semibold text-ink">
                      {activeSkill === 'optimize_pipeline'
                        ? isFa ? 'بهینه‌سازی پایپ‌لاین فعال' : 'Optimize active pipeline'
                        : isFa ? 'ساخت پایپ‌لاین با زبان طبیعی' : 'Describe your pipeline'}
                    </p>
                    <button
                      type="button"
                      onClick={() => setComposerText(quickPromptForSkill(activeSkill))}
                      className="text-[11px] font-medium text-accent-ink hover:underline cursor-pointer"
                    >
                      {isFa ? 'درج یک نمونه درخواست' : 'Insert sample prompt'}
                    </button>
                  </div>
                ) : (
                  messages.map((msg) => {
                    const isUser = msg.role === 'user';
                    const isError = msg.kind === 'error';
                    const previewPayload =
                      msg.kind === 'pipeline_preview'
                        ? (msg.payload as unknown as AiPipelinePreviewPayload | undefined)
                        : undefined;
                    const diffPayload =
                      msg.kind === 'pipeline_diff'
                        ? (msg.payload as unknown as AiPipelineDiffPayload | undefined)
                        : undefined;
                    const sqlPayload =
                      msg.kind === 'generated_sql'
                        ? (msg.payload as unknown as AiGeneratedSqlPayload | undefined)
                        : undefined;

                    return (
                      <div
                        key={msg.id}
                        className={`flex flex-col gap-1.5 ${isUser ? 'items-end' : 'items-start'}`}
                      >
                        <div
                          className={`max-w-[92%] rounded-[12px] px-3 py-2 text-[12px] leading-relaxed whitespace-pre-wrap ${
                            isUser
                              ? 'bg-obsidian text-[var(--gradian-obsidian-fg)]'
                              : isError
                                ? 'border border-rose-300 dark:border-rose-800 bg-rose-50/70 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300'
                                : 'border border-line bg-surface-subtle/70 text-ink'
                          }`}
                        >
                          {isError && (
                            <div className="flex items-center gap-1 font-semibold mb-0.5 text-[11px]">
                              <AlertCircle className="w-3 h-3 shrink-0" />
                              {isFa ? 'خطا' : 'Error'}
                            </div>
                          )}
                          {msg.content}
                        </div>

                        {previewPayload?.graph && (
                          <div className="w-full rounded-[10px] border border-line bg-surface p-2.5 space-y-2">
                            <div className="flex items-center justify-between gap-2 text-[11px]">
                              <span className="font-semibold text-ink truncate">
                                {previewPayload.pipelineName || 'Proposed Pipeline'}
                              </span>
                              <span className="font-mono text-[10px] text-ink-muted shrink-0">
                                {previewPayload.graph.nodes.length} nodes
                              </span>
                            </div>
                            <Button
                              size="sm"
                              variant="primary"
                              className="w-full justify-center"
                              onClick={() =>
                                onApplyGraphToCanvas(
                                  previewPayload.graph,
                                  previewPayload.pipelineName,
                                )
                              }
                            >
                              <ArrowRightToLine className="w-3.5 h-3.5" />
                              {isFa ? 'اعمال روی بوم طراح' : 'Apply to Designer'}
                            </Button>
                          </div>
                        )}

                        {diffPayload?.proposedGraph && (
                          <div className="w-full rounded-[10px] border border-line bg-surface p-2.5 space-y-2">
                            <div className="flex items-center justify-between gap-2 text-[11px]">
                              <span className="font-semibold text-ink truncate">
                                {diffPayload.pipelineName || 'Updated Pipeline'}
                              </span>
                              <span className="font-mono text-[10px] text-ink-muted shrink-0">
                                {diffPayload.proposedGraph.nodes.length} nodes
                              </span>
                            </div>
                            <Button
                              size="sm"
                              variant="primary"
                              className="w-full justify-center"
                              onClick={() =>
                                onApplyGraphToCanvas(
                                  diffPayload.proposedGraph,
                                  diffPayload.pipelineName,
                                )
                              }
                            >
                              <ArrowRightToLine className="w-3.5 h-3.5" />
                              {isFa ? 'اعمال تغییرات' : 'Apply to Designer'}
                            </Button>
                          </div>
                        )}

                        {sqlPayload?.sql && (
                          <div className="w-full rounded-[10px] border border-line bg-surface overflow-hidden">
                            <div className="px-2.5 py-1.5 border-b border-line-subtle bg-surface-subtle flex items-center justify-between gap-1">
                              <span className="text-[10px] font-medium text-ink-muted">SQL</span>
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => {
                                    void navigator.clipboard.writeText(sqlPayload.sql);
                                    notify(isFa ? 'کپی شد.' : 'SQL copied.', 'success');
                                  }}
                                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] text-ink-muted hover:text-ink hover:bg-surface-muted cursor-pointer"
                                >
                                  <Copy className="w-2.5 h-2.5" />
                                  Copy
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setSqlText(sqlPayload.sql);
                                    setActiveSkill('sql_to_pipeline');
                                  }}
                                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium text-accent-ink hover:bg-accent-soft cursor-pointer"
                                >
                                  <FileCode2 className="w-2.5 h-2.5" />
                                  Convert
                                </button>
                              </div>
                            </div>
                            <pre
                              dir="ltr"
                              className="p-2.5 text-[10.5px] font-mono text-ink overflow-x-auto leading-relaxed bg-canvas/40"
                            >
                              {sqlPayload.sql}
                            </pre>
                          </div>
                        )}
                      </div>
                    );
                  })
                )}

                {sending && (
                  <div className="flex items-center gap-2 text-[11.5px] text-ink-muted py-1">
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-accent-ink" />
                    <span>{isFa ? 'در حال تحلیل با Meridian AI...' : 'Thinking...'}</span>
                  </div>
                )}
                <div ref={messagesEndRef} />
              </div>

              {/* Chat Input */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleSend();
                }}
                className="p-2.5 border-t border-line-subtle bg-surface-subtle/50 space-y-2 shrink-0"
              >
                <textarea
                  rows={3}
                  value={composerText}
                  onChange={(e) => setComposerText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      void handleSend();
                    }
                  }}
                  placeholder={
                    activeSkill === 'optimize_pipeline'
                      ? isFa
                        ? 'درباره بهینه‌سازی این پایپ‌لاین بپرسید...'
                        : 'Ask to optimize this pipeline...'
                      : isFa
                        ? 'پایپ‌لاین مورد نظر خود را توضیح دهید...'
                        : 'Describe the pipeline you want to build...'
                  }
                  className="w-full min-h-[84px] max-h-[180px] resize-y rounded-[10px] border border-line bg-surface px-3 py-2 text-[12px] leading-relaxed text-ink placeholder:text-ink-subtle focus:outline-none focus:border-[var(--gradian-primary-border)] focus:ring-2 focus:ring-violet-500/20"
                />
                <div className="flex justify-end">
                  <Button
                    type="submit"
                    variant="primary"
                    size="sm"
                    disabled={sending || !composerText.trim()}
                    className="px-3.5"
                  >
                    {sending ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Send className="w-3.5 h-3.5" />
                    )}
                    {isFa ? 'ارسال' : 'Send'}
                  </Button>
                </div>
              </form>
            </>
          )}

          {/* Bottom Collapse Button */}
          <div className="px-2.5 py-2 border-t border-line-subtle bg-surface-subtle/60 shrink-0">
            <button
              type="button"
              onClick={onToggleOpen}
              title={isFa ? 'جمع کردن پنل هوش مصنوعی' : 'Collapse Meridian AI'}
              aria-label={isFa ? 'جمع کردن پنل هوش مصنوعی' : 'Collapse Meridian AI'}
              className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-[9px] text-[11.5px] font-medium text-ink-secondary hover:text-accent-ink hover:bg-accent-soft transition-colors cursor-pointer"
            >
              <span className="inline-flex items-center gap-2 min-w-0">
                <BrainCircuit className="w-4 h-4 text-accent-ink shrink-0" strokeWidth={1.75} />
                <span className="truncate">Meridian AI</span>
              </span>
              <PanelLeftClose className="w-3.5 h-3.5 shrink-0 rtl:scale-x-[-1]" strokeWidth={1.65} />
            </button>
          </div>
        </div>
      )}
    </aside>
  );
}
