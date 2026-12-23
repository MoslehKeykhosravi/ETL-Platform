import { useEffect, useState } from 'react';
import { CalendarClock, ChevronDown, ChevronRight } from 'lucide-react';
import {
  COMMON_TIMEZONES,
  compileScheduleToCron,
  formatScheduleRuntime,
  formatScheduleType,
  validateScheduleConfig,
  type ScheduleMode,
} from '../../server/domain/schedule-logic';
import { apiRequest } from '../../shared/api/client';
import type { PipelineScheduleDTO } from '../../shared/types/enterprise';
import { PLATFORM_TIMEZONE } from '../../shared/config/platform-defaults';
import { useApp } from '../../shared/lib/app-context';
import { Button } from '../../shared/ui/Button';
import { Dialog } from '../../shared/ui/Dialog';
import { Field, inputClass } from '../../shared/ui/FormPrimitives';

type UiSchedulePreset =
  | 'manual'
  | 'every_minutes'
  | 'hourly'
  | 'daily'
  | 'weekly'
  | 'monthly'
  | 'one_time'
  | 'custom';

interface ScheduleModalProps {
  open: boolean;
  pipelineId: number | null;
  pipelineName: string;
  initialSchedule?: PipelineScheduleDTO | null;
  onClose: () => void;
  onSaved?: (schedule: PipelineScheduleDTO) => void;
}

function presetToMode(preset: UiSchedulePreset): ScheduleMode {
  if (preset === 'every_minutes' || preset === 'hourly') return 'interval';
  if (preset === 'custom') return 'cron';
  return preset;
}

function modeToPreset(mode: ScheduleMode, intervalMinutes?: number | null): UiSchedulePreset {
  if (mode === 'interval') return (intervalMinutes ?? 60) === 60 ? 'hourly' : 'every_minutes';
  if (mode === 'cron') return 'custom';
  return mode;
}

export function ScheduleModal({
  open,
  pipelineId,
  pipelineName,
  initialSchedule,
  onClose,
  onSaved,
}: ScheduleModalProps) {
  const { notify } = useApp();
  const defaultTz = PLATFORM_TIMEZONE;

  const [saving, setSaving] = useState(false);
  const [preset, setPreset] = useState<UiSchedulePreset>('daily');
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [enabled, setEnabled] = useState(true);
  const [cronExpression, setCronExpression] = useState('0 2 * * *');
  const [intervalMinutes, setIntervalMinutes] = useState(15);
  const [runAtTime, setRunAtTime] = useState('02:00');
  const [dayOfWeek, setDayOfWeek] = useState(1);
  const [dayOfMonth, setDayOfMonth] = useState(1);
  const [oneTimeAt, setOneTimeAt] = useState('');
  const [timezone, setTimezone] = useState<string>(defaultTz);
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
      setPreset(modeToPreset(initialSchedule.mode, initialSchedule.intervalMinutes));
      setEnabled(initialSchedule.enabled);
      setCronExpression(initialSchedule.cronExpression ?? '0 2 * * *');
      setIntervalMinutes(initialSchedule.intervalMinutes ?? 15);
      setRunAtTime(initialSchedule.runAtTime ?? '02:00');
      setDayOfWeek(initialSchedule.dayOfWeek ?? 1);
      setDayOfMonth(initialSchedule.dayOfMonth ?? 1);
      setOneTimeAt(initialSchedule.oneTimeAt ?? '');
      setTimezone(initialSchedule.timezone || defaultTz);
      setStartDate(initialSchedule.startDate ?? '');
      setEndDate(initialSchedule.endDate ?? '');
      setRetryCount(initialSchedule.retryCount);
      setRetryDelaySeconds(initialSchedule.retryDelaySeconds);
      setMaxConcurrentRuns(initialSchedule.maxConcurrentRuns);
      setTimeoutSeconds(initialSchedule.timeoutSeconds);
      setCatchup(initialSchedule.catchup);
      setBackfillEnabled(initialSchedule.backfillEnabled);
      setShowAdvanced(initialSchedule.mode === 'cron');
    } else {
      setTimezone(defaultTz);
      setShowAdvanced(false);
    }
  }, [open, initialSchedule, defaultTz]);

  const mode = presetToMode(preset);
  const effectiveInterval = preset === 'hourly' ? 60 : preset === 'every_minutes' ? intervalMinutes : null;

  const configPreview = {
    mode,
    enabled,
    timezone,
    cronExpression: mode === 'cron' ? cronExpression : null,
    intervalMinutes: effectiveInterval,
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
  const readableType = formatScheduleType(configPreview);
  const readableRuntime = formatScheduleRuntime(configPreview);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pipelineId) return;
    const validation = validateScheduleConfig(configPreview);
    if (!validation.valid) {
      notify(validation.errors[0] ?? 'Invalid schedule configuration.', 'error');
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
      notify(`Schedule saved for "${pipelineName}".`, 'success');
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
      title={`Schedule Policy — ${pipelineName}`}
      description="Persists schedule policies in PostgreSQL and keeps Airflow DAG metadata synchronized."
      onClose={onClose}
      maxWidthClass="max-w-xl"
    >
      <form onSubmit={handleSave} className="space-y-4">
        <div className="rounded-lg border border-violet-200 dark:border-violet-900/70 bg-violet-50/70 dark:bg-violet-950/30 px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs">
          <span className="inline-flex items-center gap-2 font-medium text-violet-900 dark:text-violet-200">
            <CalendarClock className="w-4 h-4 shrink-0" />
            <span>{readableType}</span>
          </span>
          <span className="text-violet-700 dark:text-violet-300 font-medium">{readableRuntime}</span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Field label="Schedule Type" htmlFor="sch-preset">
            <select
              id="sch-preset"
              className={inputClass}
              value={preset}
              onChange={(e) => {
                const next = e.target.value as UiSchedulePreset;
                setPreset(next);
                if (next === 'custom') setShowAdvanced(true);
              }}
            >
              <option value="every_minutes">Every X Minutes</option>
              <option value="hourly">Hourly</option>
              <option value="daily">Daily</option>
              <option value="weekly">Weekly</option>
              <option value="monthly">Monthly</option>
              <option value="one_time">One-Time</option>
              <option value="manual">Manual Only</option>
              <option value="custom">Custom Schedule</option>
            </select>
          </Field>

          <Field label="Timezone" htmlFor="sch-tz">
            <select
              id="sch-tz"
              className={inputClass}
              value={timezone}
              onChange={(e) => setTimezone(e.target.value)}
            >
              {!COMMON_TIMEZONES.includes(timezone) && <option value={timezone}>{timezone}</option>}
              {COMMON_TIMEZONES.map((tz) => (
                <option key={tz} value={tz}>
                  {tz}
                </option>
              ))}
            </select>
          </Field>

          {preset === 'every_minutes' && (
            <Field label="Run Every (minutes)" htmlFor="sch-int">
              <input
                id="sch-int"
                type="number"
                min={1}
                max={1440}
                className={`${inputClass} font-mono tabular-nums`}
                value={intervalMinutes}
                onChange={(e) => setIntervalMinutes(Number(e.target.value))}
              />
            </Field>
          )}

          {['daily', 'weekly', 'monthly'].includes(preset) && (
            <Field label="Run Time" htmlFor="sch-time">
              <input
                id="sch-time"
                type="time"
                className={`${inputClass} font-mono`}
                value={runAtTime}
                onChange={(e) => setRunAtTime(e.target.value)}
              />
            </Field>
          )}

          {preset === 'weekly' && (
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

          {preset === 'monthly' && (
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

          {preset === 'one_time' && (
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
        </div>

        <div className="flex flex-wrap gap-5 text-xs">
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(e) => setEnabled(e.target.checked)}
              className="rounded border-slate-300 text-violet-700"
            />
            Enable schedule
          </label>
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={catchup}
              onChange={(e) => setCatchup(e.target.checked)}
              className="rounded border-slate-300 text-violet-700"
            />
            Enable catchup
          </label>
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={backfillEnabled}
              onChange={(e) => setBackfillEnabled(e.target.checked)}
              className="rounded border-slate-300 text-violet-700"
            />
            Allow backfill
          </label>
        </div>

        {/* Advanced Options (Cron tucked here) */}
        <div className="border-t border-slate-100 dark:border-slate-800 pt-2">
          <button
            type="button"
            onClick={() => setShowAdvanced((prev) => !prev)}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
          >
            {showAdvanced ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
            Advanced Options
          </button>

          {showAdvanced && (
            <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-3">
              {preset === 'custom' && (
                <div className="sm:col-span-2">
                  <Field label="Custom Cron Expression (5 fields)" htmlFor="sch-cron">
                    <input
                      id="sch-cron"
                      dir="ltr"
                      className={`${inputClass} font-mono`}
                      value={cronExpression}
                      onChange={(e) => setCronExpression(e.target.value)}
                      placeholder="0 2 * * *"
                    />
                  </Field>
                </div>
              )}
              {preset !== 'custom' && compiledCron && (
                <div className="sm:col-span-2 text-[11px] text-slate-500">
                  Compiled expression: <span className="font-mono text-slate-700 dark:text-slate-300">{compiledCron}</span>
                </div>
              )}
              <Field label="Start Date (optional)" htmlFor="sch-start">
                <input id="sch-start" type="date" className={inputClass} value={startDate} onChange={(e) => setStartDate(e.target.value)} />
              </Field>
              <Field label="End Date (optional)" htmlFor="sch-end">
                <input id="sch-end" type="date" className={inputClass} value={endDate} onChange={(e) => setEndDate(e.target.value)} />
              </Field>
              <Field label="Retry Count" htmlFor="sch-retry">
                <input id="sch-retry" type="number" min={0} max={10} className={`${inputClass} font-mono tabular-nums`} value={retryCount} onChange={(e) => setRetryCount(Number(e.target.value))} />
              </Field>
              <Field label="Retry Delay (seconds)" htmlFor="sch-rdelay">
                <input id="sch-rdelay" type="number" min={5} max={3600} className={`${inputClass} font-mono tabular-nums`} value={retryDelaySeconds} onChange={(e) => setRetryDelaySeconds(Number(e.target.value))} />
              </Field>
              <Field label="Max Concurrent Runs" htmlFor="sch-conc">
                <input id="sch-conc" type="number" min={1} max={50} className={`${inputClass} font-mono tabular-nums`} value={maxConcurrentRuns} onChange={(e) => setMaxConcurrentRuns(Number(e.target.value))} />
              </Field>
              <Field label="Timeout (seconds)" htmlFor="sch-timeout">
                <input id="sch-timeout" type="number" min={10} max={86400} className={`${inputClass} font-mono tabular-nums`} value={timeoutSeconds} onChange={(e) => setTimeoutSeconds(Number(e.target.value))} />
              </Field>
            </div>
          )}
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
