import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildDagId,
  classifyWorkerHealth,
  formatAlertPayload,
  maskAlertTarget,
  reconcileAirflowDags,
  validateAlertTarget,
} from './phase4-ops.ts';

test('classifyWorkerHealth classifies online, stale, and offline heartbeats', () => {
  const now = Date.parse('2026-12-20T12:00:00Z');
  assert.equal(classifyWorkerHealth('2026-12-20T11:59:15Z', now), 'online');
  assert.equal(classifyWorkerHealth('2026-12-20T11:57:00Z', now), 'stale');
  assert.equal(classifyWorkerHealth('2026-12-20T11:50:00Z', now), 'offline');
  assert.equal(classifyWorkerHealth('invalid-date', now), 'offline');
});

test('reconcileAirflowDags matches schedules and detects mismatches/missing DAGs', () => {
  const pipelines = [
    { id: 1, code: 'ERP_EMP', name: 'Employee', scheduleCron: '0 */2 * * *' },
    { id: 2, code: 'FACT_SALES', name: 'Sales', scheduleCron: '15 2 * * *' },
    { id: 3, code: 'CDC_LAB', name: 'Lab', scheduleCron: '*/15 * * * *' },
    { id: 4, code: 'MANUAL_ONLY', name: 'Manual', scheduleCron: null },
  ];

  // Unconfigured Airflow stays honest
  const unconfigured = reconcileAirflowDags(pipelines, null);
  assert.equal(unconfigured.length, 3);
  assert.ok(unconfigured.every((r) => r.syncStatus === 'not_configured'));

  const synced = reconcileAirflowDags(pipelines, [
    {
      dagId: buildDagId('ERP_EMP'),
      isPaused: false,
      scheduleInterval: '0 */2 * * *',
      nextDagrun: null,
      lastRunState: 'success',
    },
    {
      dagId: buildDagId('FACT_SALES'),
      isPaused: false,
      scheduleInterval: '0 3 * * *',
      nextDagrun: null,
      lastRunState: 'failed',
    },
  ]);

  assert.equal(synced.find((r) => r.pipelineId === 1)?.syncStatus, 'synced');
  assert.equal(synced.find((r) => r.pipelineId === 2)?.syncStatus, 'schedule_mismatch');
  assert.equal(synced.find((r) => r.pipelineId === 3)?.syncStatus, 'missing_in_airflow');
});

test('validateAlertTarget blocks SSRF/non-HTTPS webhooks and masks secrets', () => {
  assert.equal(validateAlertTarget('slack', 'https://hooks.slack.com/services/T00/B00/XYZ1').valid, true);
  assert.equal(validateAlertTarget('slack', 'http://hooks.slack.com/services/T00').valid, false);
  assert.equal(validateAlertTarget('webhook', 'https://127.0.0.1/hook').valid, false);
  assert.equal(validateAlertTarget('webhook', 'https://169.254.169.254/latest/meta-data').valid, false);
  assert.equal(validateAlertTarget('webhook', 'https://localhost:8080/hook').valid, false);
  assert.equal(validateAlertTarget('email', 'ops@novapharma.example').valid, true);
  assert.equal(validateAlertTarget('email', 'not-an-email').valid, false);

  assert.equal(maskAlertTarget('email', 'ops@novapharma.example'), 'op**@novapharma.example');
  const maskedHook = maskAlertTarget('slack', 'https://hooks.slack.com/services/T00/B00/ABCD');
  assert.ok(maskedHook.includes('hooks.slack.com') && !maskedHook.includes('T00/B00'));
});

test('formatAlertPayload emits Slack, Teams, and JSON structures', () => {
  const slack = formatAlertPayload('slack', {
    event: 'execution_failed',
    severity: 'ERROR',
    title: 'Pipeline Failed',
    message: 'Reconciliation mismatch',
    resource: 'ERP_EMP',
  });
  assert.ok(Array.isArray(slack.blocks));

  const teams = formatAlertPayload('teams', {
    event: 'worker_offline',
    severity: 'CRITICAL',
    title: 'Worker Offline',
    message: 'No heartbeat for 5m',
  });
  assert.equal(teams['@type'], 'MessageCard');
});
