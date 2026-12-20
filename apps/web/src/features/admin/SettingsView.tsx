'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Plus, RefreshCw } from 'lucide-react';
import { apiRequest } from '@/shared/api/client';
import type { SettingDto } from '@/shared/types/domain';
import { Button } from '@/shared/ui/Button';
import { AuthRequiredState, Dialog, ErrorBanner } from '@/shared/ui/FeedbackPrimitives';
import { INPUT_CLASS, LABEL_CLASS, TEXTAREA_CLASS } from '@/shared/ui/formStyles';
import { PageHeader, Panel } from '@/shared/ui/LayoutPrimitives';
import { useAuth } from '@/widgets/shell/AuthProvider';

export function SettingsView() {
  const { firebaseUser, loading: authLoading } = useAuth();
  const [settings, setSettings] = useState<SettingDto[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  const [key, setKey] = useState('');
  const [category, setCategory] = useState('general');
  const [jsonText, setJsonText] = useState('{\n  \n}');

  const load = useCallback(async () => {
    if (!firebaseUser) return;
    setLoading(true);
    setError(null);
    try {
      const data = await apiRequest<{ settings: SettingDto[] }>('/settings');
      setSettings(data.settings);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load settings.');
    } finally {
      setLoading(false);
    }
  }, [firebaseUser]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const parsed = JSON.parse(jsonText) as Record<string, unknown>;
      await apiRequest(`/settings/${encodeURIComponent(key.trim())}`, {
        method: 'PUT',
        body: JSON.stringify({ category, valueJson: parsed }),
      });
      setOpen(false);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save setting.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Administration"
        title="Platform Settings"
        description="Non-secret global configuration managed via /api/v1/settings. Reserved secret and internal registry keys are blocked server-side."
        actions={
          firebaseUser ? (
            <>
              <Button onClick={() => void load()} disabled={loading}>
                <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
                Refresh
              </Button>
              <Button variant="primary" onClick={() => setOpen(true)}>
                <Plus className="h-3.5 w-3.5" />
                Upsert Setting
              </Button>
            </>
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
          <Panel title={`Public Configuration Keys (${settings.length})`}>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[680px] text-start text-sm">
                <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500 dark:border-slate-800 dark:bg-slate-900/50 dark:text-slate-400">
                  <tr>
                    <th className="px-5 py-3 text-start">Key</th>
                    <th className="px-5 py-3 text-start">Category</th>
                    <th className="px-5 py-3 text-start">Value</th>
                    <th className="px-5 py-3 text-start">Updated By</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {settings.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="px-5 py-8 text-center text-xs text-slate-500">
                        {loading ? 'Loading settings…' : 'No non-secret settings stored.'}
                      </td>
                    </tr>
                  ) : (
                    settings.map((s) => (
                      <tr key={s.settingKey} className="align-top">
                        <td className="px-5 py-3 font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">
                          {s.settingKey}
                        </td>
                        <td className="px-5 py-3 font-mono text-xs text-slate-500">
                          {s.category}
                        </td>
                        <td className="px-5 py-3">
                          <pre className="max-w-md whitespace-pre-wrap break-words font-mono text-[11px] text-slate-600 dark:text-slate-400">
                            {JSON.stringify(s.valueJson, null, 2)}
                          </pre>
                        </td>
                        <td className="px-5 py-3 text-xs text-slate-500">{s.updatedBy}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </Panel>

          <Dialog
            open={open}
            title="Upsert Platform Setting"
            description="Requires platform_admin permission. Reserved secret keys are rejected."
            onClose={() => setOpen(false)}
          >
            <form className="space-y-4" onSubmit={(e) => void handleSave(e)}>
              <div>
                <label className={LABEL_CLASS}>Setting Key</label>
                <input required value={key} onChange={(e) => setKey(e.target.value)} placeholder="retention_policy" className={INPUT_CLASS} />
              </div>
              <div>
                <label className={LABEL_CLASS}>Category</label>
                <input required value={category} onChange={(e) => setCategory(e.target.value)} className={INPUT_CLASS} />
              </div>
              <div>
                <label className={LABEL_CLASS}>JSON Value</label>
                <textarea required rows={5} value={jsonText} onChange={(e) => setJsonText(e.target.value)} className={`${TEXTAREA_CLASS} font-mono text-xs`} />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <Button onClick={() => setOpen(false)}>Cancel</Button>
                <Button variant="primary" type="submit" disabled={saving}>
                  {saving ? 'Saving…' : 'Save Setting'}
                </Button>
              </div>
            </form>
          </Dialog>
        </>
      )}
    </div>
  );
}
