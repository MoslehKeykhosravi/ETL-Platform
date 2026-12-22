import assert from 'node:assert/strict';
import test from 'node:test';
import { computeRetryBackoffSeconds, resolveWorkerDispatchMode } from '../modules/executions/queue';

test('resolveWorkerDispatchMode defaults to pull to prevent push+pull double execution', () => {
  const prev = process.env['ETL_WORKER_DISPATCH_MODE'];
  try {
    delete process.env['ETL_WORKER_DISPATCH_MODE'];
    assert.equal(resolveWorkerDispatchMode(), 'pull');

    process.env['ETL_WORKER_DISPATCH_MODE'] = 'PULL';
    assert.equal(resolveWorkerDispatchMode(), 'pull');

    process.env['ETL_WORKER_DISPATCH_MODE'] = 'unknown';
    assert.equal(resolveWorkerDispatchMode(), 'pull');

    process.env['ETL_WORKER_DISPATCH_MODE'] = 'push';
    assert.equal(resolveWorkerDispatchMode(), 'push');
  } finally {
    if (prev === undefined) delete process.env['ETL_WORKER_DISPATCH_MODE'];
    else process.env['ETL_WORKER_DISPATCH_MODE'] = prev;
  }
});

test('computeRetryBackoffSeconds enforces bounded exponential schedule', () => {
  assert.equal(computeRetryBackoffSeconds(1), 15);
  assert.equal(computeRetryBackoffSeconds(2), 30);
  assert.equal(computeRetryBackoffSeconds(3), 60);
  assert.equal(computeRetryBackoffSeconds(10), 300);
});
