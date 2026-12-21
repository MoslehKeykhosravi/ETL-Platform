import { useEffect, useState } from 'react';
import { CalendarClock } from 'lucide-react';
import {
  COMMON_TIMEZONES,
  compileScheduleToCron,
  describeSchedule,
  validateScheduleConfig,
  type ScheduleMode,
} from '../../server/domain/schedule-logic';
import { apiRequest } from '../../shared/api/client';
import type { PipelineScheduleDTO } from '../../shared/types/enterprise';
import { useApp } from '../../shared/lib/app-context';
import { Button } from '../../shared/ui/Button';
import { Dialog } from '../../shared/ui/Dialog';
import { Field, inputClass } from '../../shared/ui/FormPrimitives';

interface ScheduleModalProps {
  open: boolean;
  pipelineId: number | null;
  pipelineName: string;
  initialSchedule?: PipelineScheduleDTO | null;
  onClose: () => void;
  onSaved?: (schedule: PipelineScheduleDTO) => void;
}

export function ScheduleModal({
  open,
  pipelineId,
  pipelineName,
  initialSchedule,
  onClose,
  onSaved,
}: ScheduleModalProps) {
  const { isLiveMode, notify } = useApp();
  const [saving, setSaving] = useState(false);
  const [mode, setMode] = useState<ScheduleMode>('daily');
  const [enabled, setEnabled] = useState(true);
  const [cronExpression, setCronExpression] = useState('0 2 * * *');
  const [intervalMinutes, setIntervalMinutes] = useState(60);
  const [runAtTime, setRunAtTime] = useState('02:00');
  const [dayOfWeek, setDayOfWeek] = useState(1);
  const [dayOfMonth, setDayOfMonth] = useState(1);
  const [oneTimeAt, setOneTimeAt] = useState('');
  const [timezone, setTimezone] = useState('UTC');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [retryCount, setRetryCount] = useState(2);
  const [retryDelaySeconds, setRetryDelaySeconds] = useState(60);
  const [maxConcurrentRuns, setMaxConcurrentRuns] = useState(1);
  const [timeoutSeconds, setTimeoutSeconds] = useState(3600);
  const [catchup, setCatchup] = useState(false);
  const [backfillEnabled, setBackfillEnabled] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (initialSchedule) {
      setMode(initialSchedule.mode);
      setEnabled(initialSchedule.enabled);
      setCronExpression(initialSchedule.cronExpression ?? '0 2 * * *');
      setIntervalMinutes(initialSchedule.intervalMinutes ?? 60);
      setRunAtTime(initialSchedule.runAtTime ?? '02:00');
      setDayOfWeek(initialSchedule.dayOfWeek ?? 1);
      setDayOfMonth(initialSchedule.dayOfMonth ?? 1);
      setOneTimeAt(initialSchedule.oneTimeAt ?? '');
      setTimezone(initialSchedule.timezone || 'UTC');
      setStartDate(initialSchedule.startDate ?? '');
      setEndDate(initialSchedule.endDate ?? '');
      setRetryCount(initialSchedule.retryCount);
      setRetryDelaySeconds(initialSchedule.retryDelaySeconds);
      setMaxConcurrentRuns(initialSchedule.maxConcurrentRuns);
      setTimeoutSeconds(initialSchedule.timeoutSeconds);
      setCatchup(initialSchedule.catchup);
      setBackfillEnabled(initialSchedule.backfillEnabled);
    }
  }, [open, initialSchedule]);

  const configPreview = {
    mode,
    enabled,
    timezone,
    cronExpression: mode === 'cron' ? cronExpression : null,
    intervalMinutes: mode === 'interval' ? intervalMinutes : null,
    runAtTime: ['daily', 'weekly', 'monthly'].includes(mode) ? runAtTime : null,
    dayOfWeek: mode === 'weekly' ? dayOfWeek : null,
    dayOfMonth: mode === 'monthly' ? dayOfMonth : null,
    oneTimeAt: mode === 'one_time' ? oneTimeAt || null : null,
    startDate: startDate || null,
    endDate: endDate || null,
    retryCount,
    retryDelaySeconds,
    maxConcurrentRuns,
    timeoutSeconds,
    catchup,
    backfillEnabled,
  };

  const compiledCron = compileScheduleToCron(configPreview);
  const summaryText = describeSchedule(configPreview);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pipelineId) return;
    const validation = validateScheduleConfig(configPreview);
    if (!validation.valid) {
      notify(validation.errors[0] ?? 'Invalid schedule configuration.', 'error');
      return;
    }

    if (!isLiveMode) {
      const localDto: PipelineScheduleDTO = {
        id: initialSchedule?.id ?? Date.now(),
        tenantId: initialSchedule?.tenantId ?? 1,
        pipelineId,
        pipelineName,
        mode,
        enabled: enabled && mode !== 'manual',
        cronExpression: compiledCron,
        intervalMinutes: configPreview.intervalMinutes,
        runAtTime: configPreview.runAtTime,
        dayOfWeek: configPreview.dayOfWeek,
        dayOfMonth: configPreview.dayOfMonth,
        oneTimeAt: configPreview.oneTimeAt,
        timezone,
        startDate: configPreview.startDate,
        endDate: configPreview.endDate,
        retryCount,
        retryDelaySeconds,
        maxConcurrentRuns,
        timeoutSeconds,
        catchup,
        backfillEnabled,
        airflowDagId: `meridian_preview_p${pipelineId}`,
        lastSyncedAt: new Date().toISOString(),
        updatedBy: 'preview-user',
        updatedAt: new Date().toISOString(),
      };
      onSaved?.(localDto);
      notify(`Schedule updated for "${pipelineName}" (preview state).`, 'success');
      onClose();
      return;
    }

    setSaving(true);
    try {
      const res = await apiRequest<{ schedule: PipelineScheduleDTO }>(
        `/pipelines/${pipelineId}/schedule`,
        {
          method: 'PUT',
          body: JSON.stringify(configPreview),
        },
      );
      onSaved?.(res.schedule);
      notify(`Schedule saved for "${pipelineName}". Synced with Airflow metadata.`, 'success');
      onClose();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to save schedule.', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open={open}
      title={`Schedule Pipeline — ${pipelineName}`}
      description="Persists orchestration metadata in PostgreSQL and keeps Airflow DAG reconciliation synchronized."
      onClose={onClose}
      maxWidthClass="max-w-2xl"
    >
      <form onSubmit={handleSave} className="space-y-4">
        <div className="rounded-lg border border-violet-200 dark:border-violet-900/70 bg-violet-50/70 dark:bg-violet-950/30 px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs">
          <span className="inline-flex items-center gap-2 font-medium text-violet-900 dark:text-violet-200">
            <CalendarClock className="w-4 h-4 shrink-0" />
            {summaryText}
          </span>
          {compiledCron && (
            <span className="font-mono text-[11px] text-violet-700 dark:text-violet-400" dir="ltr">
              {compiledCron}
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Field label="Schedule Type" htmlFor="sch-mode">
            <select
              id="sch-mode"
              className={inputClass}
              value={mode}
              onChange={(e) => setMode(e.target.value as ScheduleMode)}
            >
              <option value="manual">Manual Only</option>
              <option value="one_time">One-Time</option>
              <option value="interval">Interval</option>
              <option value="daily">Daily</option>
              <option value="weekly">Weekly</option>
              <option value="monthly">Monthly</option>
              <option value="cron">Cron Expression</option>
            </select>
          </Field>

          <Field label="Timezone" htmlFor="sch-tz">
            <select id="sch-tz" className={inputClass} value={timezone} onChange={(e) => setTimezone(e.target.value)}>
              {COMMON_TIMEZONES.map((tz) => (
                <option key={tz} value={tz}>
                  {tz}
                </option>
              ))}
            </select>
          </Field>

          {mode === 'interval' && (
            <Field label="Run Every (minutes)" htmlFor="sch-int">
              <input
                id="sch-int"
                type="number"
                min={1}
                max={10080}
                className={`${inputClass} font-mono tabular-nums`}
                value={intervalMinutes}
                onChange={(e) => setIntervalMinutes(Number(e.target.value))}
              />
            </Field>
          )}

          {['daily', 'weekly', 'monthly'].includes(mode) && (
            <Field label="Run Time (HH:MM)" htmlFor="sch-time">
              <input
                id="sch-time"
                type="time"
                className={`${inputClass} font-mono`}
                value={runAtTime}
                onChange={(e) => setRunAtTime(e.target.value)}
              />
            </Field>
          )}

          {mode === 'weekly' && (
            <Field label="Day of Week" htmlFor="sch-dow">
              <select
                id="sch-dow"
                className={inputClass}
                value={dayOfWeek}
                onChange={(e) => setDayOfWeek(Number(e.target.value))}
              >
                <option value={0}>Sunday</option>
                <option value={1}>Monday</option>
                <option value={2}>Tuesday</option>
                <option value={3}>Wednesday</option>
                <option value={4}>Thursday</option>
                <option value={5}>Friday</option>
                <option value={6}>Saturday</option>
              </select>
            </Field>
          )}

          {mode === 'monthly' && (
            <Field label="Day of Month (1–28)" htmlFor="sch-dom">
              <input
                id="sch-dom"
                type="number"
                min={1}
                max={28}
                className={`${inputClass} font-mono tabular-nums`}
                value={dayOfMonth}
                onChange={(e) => setDayOfMonth(Number(e.target.value))}
              />
            </Field>
          )}

          {mode === 'cron' && (
            <Field label="Cron Expression (5 fields)" htmlFor="sch-cron">
              <input
                id="sch-cron"
                dir="ltr"
                className={`${inputClass} font-mono`}
                value={cronExpression}
                onChange={(e) => setCronExpression(e.target.value)}
                placeholder="0 2 * * *"
              />
            </Field>
          )}

          {mode === 'one_time' && (
            <Field label="Execution Timestamp" htmlFor="sch-once">
              <input
                id="sch-once"
                type="datetime-local"
                className={`${inputClass} font-mono`}
                value={oneTimeAt}
                onChange={(e) => setOneTimeAt(e.target.value)}
              />
            </Field>
          )}

          <Field label="Start Date (optional)" htmlFor="sch-start">
            <input id="sch-start" type="date" className={inputClass} value={startDate} onChange={(e) => setStartDate(e.target.value)} />
          </Field>
          <Field label="End Date (optional)" htmlFor="sch-end">
            <input id="sch-end" type="date" className={inputClass} value={endDate} onChange={(e) => setEndDate(e.target.value)} />
          </Field>

          <Field label="Retry Count" htmlFor="sch-retry">
            <input
              id="sch-retry"
              type="number"
              min={0}
              max={10}
              className={`${inputClass} font-mono tabular-nums`}
              value={retryCount}
              onChange={(e) => setRetryCount(Number(e.target.value))}
            />
          </Field>
          <Field label="Retry Delay (seconds)" htmlFor="sch-rdelay">
            <input
              id="sch-rdelay"
              type="number"
              min={5}
              max={3600}
              className={`${inputClass} font-mono tabular-nums`}
              value={retryDelaySeconds}
              onChange={(e) => setRetryDelaySeconds(Number(e.target.value))}
            />
          </Field>
          <Field label="Max Concurrent Runs" htmlFor="sch-conc">
            <input
              id="sch-conc"
              type="number"
              min={1}
              max={10}
              className={`${inputClass} font-mono tabular-nums`}
              value={maxConcurrentRuns}
              onChange={(e) => setMaxConcurrentRuns(Number(e.target.value))}
            />
          </Field>
          <Field label="Timeout (seconds)" htmlFor="sch-timeout">
            <input
              id="sch-timeout"
              type="number"
              min={30}
              max={86400}
              className={`${inputClass} font-mono tabular-nums`}
              value={timeoutSeconds}
              onChange={(e) => setTimeoutSeconds(Number(e.target.value))}
            />
          </Field>
        </div>

        <div className="flex flex-wrap gap-5 pt-1 text-xs">
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} className="rounded border-slate-300 text-violet-700" />
            Enable schedule
          </label>
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input type="checkbox" checked={catchup} onChange={(e) => setCatchup(e.target.checked)} className="rounded border-slate-300 text-violet-700" />
            Enable catchup
          </label>
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input type="checkbox" checked={backfillEnabled} onChange={(e) => setBackfillEnabled(e.target.checked)} className="rounded border-slate-300 text-violet-700" />
            Allow backfill
          </label>
        </div>

        <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" disabled={saving}>
            {saving ? 'Saving...' : 'Save Schedule'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
