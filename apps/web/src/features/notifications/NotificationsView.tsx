'use client';

import { useCallback, useEffect, useState } from 'react';
import { Bell, Plus, RefreshCw, Send, Trash2 } from 'lucide-react';
import type { AlertChannelDTO, AlertChannelType, AlertEventType } from '@legacy/shared/lib/phase4-ops';
import { apiRequest } from '@/shared/api/client';
import { Button } from '@/shared/ui/Button';
import { AuthRequiredState, ErrorBanner } from '@/shared/ui/FeedbackPrimitives';
import { PageHeader, Panel, StatusLabel } from '@/shared/ui/LayoutPrimitives';
import { INPUT_CLASS, LABEL_CLASS, SELECT_CLASS } from '@/shared/ui/formStyles';
import { useAuth } from '@/widgets/shell/AuthProvider';

const ALL_EVENTS: AlertEventType[] = [
  'execution_failed',
  'schema_drift_breaking',
  'sla_breach',
  'quality_rule_failed',
  'worker_offline',
];

export function NotificationsView() {
  const { firebaseUser, loading: authLoading } = useAuth();
  const [channels, setChannels] = useState<AlertChannelDTO[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [name, setName] = useState('');
  const [channelType, setChannelType] = useState<AlertChannelType>('slack');
  const [target, setTarget] = useState('');
  const [events, setEvents] = useState<AlertEventType[]>(['execution_failed', 'worker_offline']);

  const load = useCallback(async () => {
    if (!firebaseUser) return;
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<{ channels: AlertChannelDTO[] }>('/alerts/channels');
      setChannels(res.channels);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load alert channels.');
    } finally {
      setLoading(false);
    }
  }, [firebaseUser]);

  useEffect(() => {
    void load();
  }, [load]);

  const toggleEvent = (evt: AlertEventType) => {
    setEvents((prev) => (prev.includes(evt) ? prev.filter((e) => e !== evt) : [...prev, evt]));
  };

  const createChannel = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      await apiRequest<{ channel: AlertChannelDTO }>('/alerts/channels', {
        method: 'POST',
        body: JSON.stringify({ name, channelType, target, events, enabled: true }),
      });
      setName('');
      setTarget('');
      setNotice('Alert channel saved with encrypted destination storage.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create alert channel.');
    }
  };

  const testChannel = async (id: string) => {
    setError(null);
    setNotice(null);
    try {
      const res = await apiRequest<{ delivery: { status: string; message: string } }>(
        `/alerts/channels/${encodeURIComponent(id)}/test`,
        { method: 'POST' },
      );
      setNotice(`Test delivery (${res.delivery.status}): ${res.delivery.message}`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Test delivery failed.');
    }
  };

  const removeChannel = async (id: string) => {
    setError(null);
    setNotice(null);
    try {
      await apiRequest(`/alerts/channels/${encodeURIComponent(id)}`, { method: 'DELETE' });
      setNotice('Alert channel deleted.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete alert channel.');
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Operations"
        title="Alerting & Webhooks"
        description="Encrypted Slack, Microsoft Teams, email relay, and HTTPS webhook delivery channels with outbound target validation."
        actions={
          firebaseUser ? (
            <Button onClick={() => void load()} disabled={loading}>
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </Button>
          ) : null
        }
      />

      {authLoading ? (
        <div className="text-sm text-slate-500">Checking authentication session…</div>
      ) : !firebaseUser ? (
        <AuthRequiredState />
      ) : (
        <>
          {error && <ErrorBanner message={error} />}
          {notice && (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-medium text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-200">
              {notice}
            </div>
          )}

          <Panel
            title="Register Alert Channel"
            description="Targets are encrypted via SECRET_ENCRYPTION_KEY (fail-closed) and masked on read."
          >
            <form onSubmit={(e) => void createChannel(e)} className="grid gap-4 p-5 md:grid-cols-4">
              <div>
                <label className={LABEL_CLASS}>Channel Name</label>
                <input
                  className={INPUT_CLASS}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Platform On-Call"
                  required
                />
              </div>
              <div>
                <label className={LABEL_CLASS}>Type</label>
                <select
                  className={SELECT_CLASS}
                  value={channelType}
                  onChange={(e) => setChannelType(e.target.value as AlertChannelType)}
                >
                  <option value="slack">Slack Webhook</option>
                  <option value="teams">Microsoft Teams</option>
                  <option value="email">Email (via relay)</option>
                  <option value="webhook">HTTPS Webhook</option>
                </select>
              </div>
              <div className="md:col-span-2">
                <label className={LABEL_CLASS}>
                  {channelType === 'email' ? 'Recipient Email' : 'HTTPS Webhook URL'}
                </label>
                <input
                  className={INPUT_CLASS}
                  dir="ltr"
                  value={target}
                  onChange={(e) => setTarget(e.target.value)}
                  placeholder={channelType === 'email' ? 'alerts@company.com' : 'https://hooks.slack.com/...'}
                  required
                />
              </div>

              <div className="flex flex-wrap items-center gap-4 md:col-span-3">
                {ALL_EVENTS.map((evt) => (
                  <label key={evt} className="flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-400">
                    <input
                      type="checkbox"
                      checked={events.includes(evt)}
                      onChange={() => toggleEvent(evt)}
                      className="rounded border-slate-300 text-indigo-600"
                    />
                    <span className="font-mono">{evt}</span>
                  </label>
                ))}
              </div>
              <div className="flex justify-end">
                <Button type="submit" variant="primary" disabled={events.length === 0}>
                  <Plus className="h-3.5 w-3.5" />
                  Add Channel
                </Button>
              </div>
            </form>
          </Panel>

          <Panel title={`Registered Channels (${channels.length})`}>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[680px] text-start text-sm">
                <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500 dark:border-slate-800 dark:bg-slate-900/50 dark:text-slate-400">
                  <tr>
                    <th className="px-5 py-3 text-start">Name</th>
                    <th className="px-5 py-3 text-start">Type</th>
                    <th className="px-5 py-3 text-start">Masked Target</th>
                    <th className="px-5 py-3 text-start">Last Delivery</th>
                    <th className="px-5 py-3 text-end">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {channels.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-5 py-8 text-center text-xs text-slate-500">
                        <Bell className="mx-auto mb-2 h-4 w-4 text-slate-400" />
                        {loading ? 'Loading channels…' : 'No alert channels configured yet.'}
                      </td>
                    </tr>
                  ) : (
                    channels.map((ch) => (
                      <tr key={ch.id}>
                        <td className="px-5 py-3 font-medium text-slate-900 dark:text-slate-100">
                          {ch.name}
                        </td>
                        <td className="px-5 py-3 font-mono text-xs uppercase text-slate-600 dark:text-slate-400">
                          {ch.channelType}
                        </td>
                        <td className="px-5 py-3 font-mono text-xs text-slate-500" dir="ltr">
                          {ch.targetMasked}
                        </td>
                        <td className="px-5 py-3">
                          <StatusLabel status={ch.lastStatus} />
                        </td>
                        <td className="px-5 py-3 text-end">
                          <div className="inline-flex items-center gap-2">
                            <Button size="sm" onClick={() => void testChannel(ch.id)}>
                              <Send className="h-3.5 w-3.5" />
                              Test
                            </Button>
                            <Button size="sm" variant="danger" onClick={() => void removeChannel(ch.id)}>
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </Panel>
        </>
      )}
    </div>
  );
}
