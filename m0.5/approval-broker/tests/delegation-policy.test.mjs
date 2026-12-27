import test from 'node:test';
import assert from 'node:assert/strict';
import { validateDelegationPolicy, evaluateDelegationRequest } from '../src/delegation-policy.mjs';

const NOW = Date.parse('2026-12-06T00:00:00Z');

function basePolicy(overrides = {}) {
  return {
    policy_id: 'pol-1',
    owner_ref: 'owner-chat-001',
    status: 'ACTIVE',
    scope: { workspace_root: '/home/user/linux-setup', actions: ['create_doc', 'update_doc'] },
    allowed_paths: ['docs/A.md', 'docs/B.md'],
    denied_paths: ['docs/SECRET.md'],
    permission_cap: 'P1',
    max_operations: 5,
    expiry: '2026-12-31T00:00:00Z',
    revocation: { revoked: false, revoked_at: null, reason: null },
    kill_switch: false,
    audit_requirements: { required: true, mode: 'C06_HASH_CHAIN' },
    ...overrides,
  };
}

function baseRequest(overrides = {}) {
  return {
    request_id: 'req-1',
    source: 'owner-policy',
    action: 'create_doc',
    target_path: 'docs/A.md',
    permission: 'P1',
    operation_count: 1,
    workspace_root: '/home/user/linux-setup',
    ...overrides,
  };
}

test('valid P1 policy passes validation', () => {
  const r = validateDelegationPolicy(basePolicy(), { nowMs: NOW });
  assert.equal(r.ok, true);
  assert.equal(r.decision, 'ALLOW');
});

test('exact in-scope request is allowed', () => {
  const r = evaluateDelegationRequest({ policy: basePolicy(), request: baseRequest(), nowMs: NOW, usedOperations: 0 });
  assert.equal(r.ok, true);
  assert.equal(r.decision, 'ALLOW');
});

test('missing/unknown fields fail closed', () => {
  const p = basePolicy();
  delete p.owner_ref;
  const missing = validateDelegationPolicy(p, { nowMs: NOW });
  assert.equal(missing.ok, false);
  assert.match(missing.reason, /POLICY_UNKNOWN_OR_MISSING_FIELDS|MISSING_FIELD:/);
  const extra = { ...basePolicy(), extra: true };
  const unknown = validateDelegationPolicy(extra, { nowMs: NOW });
  assert.equal(unknown.ok, false);
  assert.equal(unknown.reason, 'POLICY_UNKNOWN_OR_MISSING_FIELDS');
});

test('malformed fields fail closed', () => {
  assert.equal(validateDelegationPolicy(basePolicy({ expiry: 'not-a-date' }), { nowMs: NOW }).reason, 'INVALID_EXPIRY_FORMAT');
  assert.equal(validateDelegationPolicy(basePolicy({ max_operations: -1 }), { nowMs: NOW }).reason, 'INVALID_MAX_OPERATIONS');
});

test('path traversal is rejected', () => {
  const r = evaluateDelegationRequest({ policy: basePolicy({ allowed_paths: ['docs/A.md', '../x.md'] }), request: baseRequest(), nowMs: NOW });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'PATH_TRAVERSAL');
});

test('protected/canonical paths are rejected', () => {
  const p = basePolicy({ allowed_paths: ['docs/A.md', 'm0.5/project-control/TASK-LEDGER.json'] });
  const r = validateDelegationPolicy(p, { nowMs: NOW });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'PROTECTED_PATH');
});

test('expired/revoked/disabled fail closed', () => {
  assert.equal(validateDelegationPolicy(basePolicy({ expiry: '2026-01-01T00:00:00Z' }), { nowMs: NOW }).reason, 'POLICY_EXPIRED');
  assert.equal(validateDelegationPolicy(basePolicy({ revocation: { revoked: true, revoked_at: '2026-12-05T00:00:00Z', reason: 'x' } }), { nowMs: NOW }).reason, 'POLICY_REVOKED');
  assert.equal(validateDelegationPolicy(basePolicy({ status: 'DISABLED' }), { nowMs: NOW }).reason, 'POLICY_NOT_ACTIVE');
});

test('permission escalation and P2+ default disabled', () => {
  assert.equal(validateDelegationPolicy(basePolicy({ permission_cap: 'P2' }), { nowMs: NOW }).reason, 'PERMISSION_ESCALATION_CAP');
  const r = evaluateDelegationRequest({ policy: basePolicy({ permission_cap: 'P1' }), request: baseRequest({ permission: 'P2' }), nowMs: NOW });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'PERMISSION_ESCALATION_REQUEST');
});

test('linux-ops bridge source cannot auto-grant', () => {
  const r = evaluateDelegationRequest({ policy: basePolicy(), request: baseRequest({ source: 'linux-ops-bridge' }), nowMs: NOW });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'UNTRUSTED_BRIDGE_SOURCE');
});

test('kill switch and max operations enforced', () => {
  assert.equal(validateDelegationPolicy(basePolicy({ kill_switch: true }), { nowMs: NOW }).reason, 'KILL_SWITCH_ACTIVE');
  const r = evaluateDelegationRequest({ policy: basePolicy({ max_operations: 2 }), request: baseRequest({ operation_count: 2 }), nowMs: NOW, usedOperations: 1 });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'MAX_OPERATIONS_EXCEEDED');
});

test('out-of-scope path or action denied', () => {
  assert.equal(evaluateDelegationRequest({ policy: basePolicy(), request: baseRequest({ target_path: 'docs/NOPE.md' }), nowMs: NOW }).reason, 'PATH_NOT_ALLOWED');
  assert.equal(evaluateDelegationRequest({ policy: basePolicy(), request: baseRequest({ action: 'delete_repo' }), nowMs: NOW }).reason, 'ACTION_NOT_ALLOWED');
});
