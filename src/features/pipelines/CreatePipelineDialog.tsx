import { useEffect, useState, type FormEvent } from 'react';
import { apiRequest } from '../../shared/api/client';
import { useApp } from '../../shared/lib/app-context';
import { PIPELINE_TEMPLATES } from '../../shared/lib/pipeline-phase3';
import type { PipelineDTO } from '../../shared/types/platform';
import { Button } from '../../shared/ui/Button';
import { Dialog } from '../../shared/ui/Dialog';
import { Field, inputClass } from '../../shared/ui/FormPrimitives';

const EMPTY_FORM = {
  name: '',
  description: '',
  tenantId: '',
  environment: 'production',
};

export function CreatePipelineDialog({
  open,
  onClose,
  onCreated,
  initial,
  initialTemplateId,
}: {
  open: boolean;
  onClose: () => void;
  onCreated: (pipeline: PipelineDTO) => void | Promise<void>;
  initial?: Partial<typeof EMPTY_FORM>;
  initialTemplateId?: string | null;
}) {
  const { notify, accessibleTenants, activeTenantId, isPlatformAdmin, isLiveMode } = useApp();
  const [form, setForm] = useState({ ...EMPTY_FORM, ...initial });
  const [selectedTemplateId, setSelectedTemplateId] = useState<string | null>(initialTemplateId ?? null);
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    if (open) {
      setForm({ ...EMPTY_FORM, ...initial });
      setSelectedTemplateId(initialTemplateId ?? null);
    }
    // Reset the shared dialog whenever it opens, including template defaults.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialTemplateId]);

  const selectedTemplate = selectedTemplateId
    ? PIPELINE_TEMPLATES.find((tpl) => tpl.id === selectedTemplateId) ?? null
    : null;

  const close = () => {
    if (creating) return;
    onClose();
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const tenantId = Number(form.tenantId || (typeof activeTenantId === 'number' ? activeTenantId : accessibleTenants[0]?.id));
    if (!tenantId) {
      notify('Select a tenant for the new pipeline.', 'warning');
      return;
    }
    if (!isLiveMode) {
      notify('Sign in to persist pipeline definitions in PostgreSQL.', 'warning');
      return;
    }
    setCreating(true);
    try {
      const payload: Record<string, unknown> = {
        tenantId,
        name: form.name.trim(),
        description: form.description.trim(),
        environment: form.environment,
      };
      if (selectedTemplate) {
        payload.pipelineType = selectedTemplate.pipelineType;
        payload.extractionStrategy = selectedTemplate.extractionStrategy;
        payload.loadStrategy = selectedTemplate.loadStrategy;
        payload.batchSize = selectedTemplate.batchSize;
        payload.parallelism = selectedTemplate.parallelism;
        payload.tags = selectedTemplate.tags;
        if (selectedTemplate.watermarkColumn) payload.watermarkColumn = selectedTemplate.watermarkColumn;
        if (selectedTemplate.primaryKeyColumn) payload.primaryKeyColumn = selectedTemplate.primaryKeyColumn;
        if (selectedTemplate.scheduleCron) payload.scheduleCron = selectedTemplate.scheduleCron;
      }
      const res = await apiRequest<{ pipeline: PipelineDTO }>('/pipelines', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      notify(
        selectedTemplate
          ? `Pipeline "${res.pipeline.name}" (${res.pipeline.code}) created from "${selectedTemplate.name}".`
          : `Pipeline "${res.pipeline.name}" (${res.pipeline.code}) created.`,
        'success',
      );
      setForm(EMPTY_FORM);
      setSelectedTemplateId(null);
      onClose();
      await onCreated(res.pipeline);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to create pipeline.', 'error');
    } finally {
      setCreating(false);
    }
  };

  return (
    <Dialog
      open={open}
      title="Create New Pipeline"
      description={
        selectedTemplate
          ? `Creating pipeline from template "${selectedTemplate.name}".`
          : 'Create a blank pipeline and configure connections and DAG nodes in the designer.'
      }
      onClose={close}
      maxWidthClass="max-w-lg"
    >
      <form onSubmit={(event) => void submit(event)} className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="sm:col-span-2">
            <Field label="Pipeline Name" htmlFor="new-pipe-name">
              <input
                id="new-pipe-name"
                required
                minLength={2}
                className={inputClass}
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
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
                value={form.tenantId}
                onChange={(e) => setForm({ ...form, tenantId: e.target.value })}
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
          <Field label="Environment" htmlFor="new-pipe-env">
            <select
              id="new-pipe-env"
              className={inputClass}
              value={form.environment}
              onChange={(e) => setForm({ ...form, environment: e.target.value })}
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
            value={form.description}
            onChange={(e) => setForm({ ...form, description: e.target.value })}
            placeholder="Extracts orders and customers from SQL Server and loads analytics warehouse."
          />
        </Field>
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="secondary" onClick={close}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" disabled={creating}>
            {creating ? 'Creating...' : 'Create Pipeline'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
