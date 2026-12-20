import test from 'node:test';
import assert from 'node:assert/strict';
import { isAllowedConnectionHost, isValidCronExpression } from './validation';

test('isAllowedConnectionHost blocks metadata and protocol-prefixed inputs', () => {
  assert.equal(isAllowedConnectionHost('169.254.169.254').valid, false);
  assert.equal(isAllowedConnectionHost('metadata.google.internal').valid, false);
  assert.equal(isAllowedConnectionHost('https://db.example.com').valid, false);
  assert.equal(isAllowedConnectionHost('sql-erp.example.com').valid, true);
});

test('isValidCronExpression validates standard 5-field cron schedules', () => {
  assert.equal(isValidCronExpression('0 */2 * * *'), true);
  assert.equal(isValidCronExpression('30 6 * * 1-5'), true);
  assert.equal(isValidCronExpression('invalid cron'), false);
  assert.equal(isValidCronExpression('0 0 * *'), false);
});
