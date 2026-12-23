import assert from 'node:assert/strict';
import test from 'node:test';
import {
  compileExecutionPlan,
  validatePipelineGraph,
  validateStoredProcedureValueByType,
} from './dag-engine.ts';
import { ALLOWED_TAG_COLORS, slugifyTagName } from '../repositories/tags-repo.ts';

test('validateStoredProcedureValueByType checks SQL types accurately', () => {
  assert.equal(validateStoredProcedureValueByType('int', 42), null);
  assert.equal(validateStoredProcedureValueByType('int', '100'), null);
  assert.ok(validateStoredProcedureValueByType('int', '12.5'));
  assert.ok(validateStoredProcedureValueByType('int', 'abc'));

  assert.equal(validateStoredProcedureValueByType('decimal(18,2)', '123.45'), null);
  assert.ok(validateStoredProcedureValueByType('decimal(18,2)', 'not-a-num'));

  assert.equal(validateStoredProcedureValueByType('bit', true), null);
  assert.equal(validateStoredProcedureValueByType('bit', '1'), null);
  assert.ok(validateStoredProcedureValueByType('bit', 'maybe'));

  assert.equal(validateStoredProcedureValueByType('date', '2026-05-01'), null);
  assert.ok(validateStoredProcedureValueByType('date', 'invalid-date'));

  assert.equal(validateStoredProcedureValueByType('nvarchar(100)', 'hello'), null);
});

test('validatePipelineGraph rejects missing required stored procedure parameters', () => {
  const result = validatePipelineGraph({
    nodes: [
      {
        id: 'sp_1',
        componentId: 'src_sqlserver',
        label: 'sp_GetSales',
        category: 'sources',
        position: { x: 0, y: 0 },
        config: {
          connectionId: '1',
          database: 'ERP',
          schema: 'dbo',
          table: 'sp_GetSales',
          objectType: 'stored_procedure',
          parameters: [
            {
              name: '@StartDate',
              dataType: 'date',
              direction: 'IN',
              nullable: false,
              hasDefault: false,
              valueMode: 'constant',
              constantValue: '',
            },
            {
              name: '@Region',
              dataType: 'nvarchar(50)',
              direction: 'IN',
              nullable: false,
              hasDefault: false,
              valueMode: 'variable',
              variableName: '',
            },
          ],
        },
      },
      {
        id: 'dst_1',
        componentId: 'dst_clickhouse',
        label: 'fact_sales',
        category: 'destinations',
        position: { x: 300, y: 0 },
        config: {
          connectionId: '2',
          table: 'fact_sales',
        },
      },
    ],
    edges: [{ id: 'e1', source: 'sp_1', target: 'dst_1' }],
  });

  assert.equal(result.valid, false);
  const errorMessages = result.issues.filter((i) => i.severity === 'error').map((i) => i.message);
  assert.ok(errorMessages.some((m) => m.includes('@StartDate')));
  assert.ok(errorMessages.some((m) => m.includes('@Region')));
});

test('compileExecutionPlan preserves parameterized stored procedure metadata', () => {
  const plan = compileExecutionPlan({
    nodes: [
      {
        id: 'sp_1',
        componentId: 'src_sqlserver',
        label: 'sp_GetSales',
        category: 'sources',
        position: { x: 0, y: 0 },
        config: {
          connectionId: '10',
          database: 'SalesDB',
          schema: 'dbo',
          table: 'sp_GetSales',
          objectType: 'stored_procedure',
          parameters: [
            {
              name: '@Year',
              dataType: 'int',
              direction: 'IN',
              nullable: false,
              hasDefault: false,
              valueMode: 'constant',
              constantValue: 2026,
            },
          ],
        },
      },
      {
        id: 'dst_1',
        componentId: 'dst_clickhouse',
        label: 'sales_out',
        category: 'destinations',
        position: { x: 300, y: 0 },
        config: {
          connectionId: '20',
          table: 'sales_out',
        },
      },
    ],
    edges: [{ id: 'e1', source: 'sp_1', target: 'dst_1' }],
  });

  assert.equal(plan.sourceObjects.length, 1);
  assert.equal(plan.sourceObjects[0].objectType, 'stored_procedure');
  assert.equal(plan.sourceObjects[0].extractionMode, 'stored_procedure');
  assert.equal(plan.sourceObjects[0].parameters?.length, 1);
  assert.equal(plan.sourceObjects[0].parameters?.[0].name, '@Year');
  assert.equal(plan.sourceObjects[0].parameters?.[0].constantValue, 2026);
});

test('tag slugify supports English & Persian labels and validates palette tokens', () => {
  assert.equal(slugifyTagName('  Finance / Production  '), 'finance-production');
  assert.equal(slugifyTagName('مالی - تولید'), 'مالی-تولید');
  assert.ok(ALLOWED_TAG_COLORS.has('violet'));
  assert.ok(ALLOWED_TAG_COLORS.has('blue'));
  assert.ok(!ALLOWED_TAG_COLORS.has('neon-pink'));
});
