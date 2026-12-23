import assert from 'node:assert/strict';
import test from 'node:test';
import { createAccess } from './access.ts';

const roles = [
  { id: 'platform_admin', name: 'Administrator', description: '', system: true, permissions: ['pipeline:read', 'user:manage', 'role:manage', 'tenant:manage'] },
  { id: 'tenant_admin', name: 'Tenant Admin', description: '', system: true, permissions: ['pipeline:read', 'user:manage'] },
  { id: 'data_analyst', name: 'Data Analyst', description: '', system: true, permissions: ['pipeline:read'] },
  { id: 'operator', name: 'Operator', description: '', system: true, permissions: ['pipeline:read', 'execution:trigger'] },
];

test('membership permissions stay inside one tenant and are never unioned', () => {
  const access = createAccess(
    'data_analyst',
    [
      { tenantId: 1, role: 'operator' },
      { tenantId: 2, role: 'data_analyst' },
    ],
    roles,
  );
  assert.deepEqual(access.scopeFor('execution:trigger'), { mode: 'ids', tenantIds: [1] });
  assert.deepEqual(access.scopeFor('pipeline:read', 'execution:trigger'), { mode: 'ids', tenantIds: [1] });
  assert.deepEqual(access.scopeFor('pipeline:read'), { mode: 'ids', tenantIds: [1, 2] });
});

test('selected tenant cannot borrow another membership grant', () => {
  const access = createAccess(
    'data_analyst',
    [
      { tenantId: 1, role: 'operator' },
      { tenantId: 2, role: 'data_analyst' },
    ],
    roles,
    2,
  );
  assert.equal(access.scopeFor('execution:trigger'), null);
  assert.deepEqual(access.scopeFor('pipeline:read'), { mode: 'ids', tenantIds: [2] });
});

test('tenant administrators can grant only permissions they already hold', () => {
  const access = createAccess('tenant_admin', [{ tenantId: 7, role: 'tenant_admin' }], roles, 7);
  assert.equal(access.canGrant('data_analyst', 7), true);
  assert.equal(access.canGrant('operator', 7), false);
  assert.equal(access.canGrant('platform_admin'), false);
  assert.equal(access.canGrant('tenant_admin', 8), false);
});

test('platform-only grants are ignored for non-admin roles', () => {
  const access = createAccess(
    'data_analyst',
    [{ tenantId: 1, role: 'custom_ops' }],
    [...roles, { id: 'custom_ops', name: 'Custom', description: '', system: false, permissions: ['pipeline:read', 'tenant:manage'] }],
  );
  assert.equal(access.scopeFor('tenant:manage'), null);
  assert.deepEqual(access.scopeFor('pipeline:read'), { mode: 'ids', tenantIds: [1] });
});
