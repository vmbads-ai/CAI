import test from 'node:test';
import assert from 'node:assert/strict';
import { validateBridgeRequest, validateBridgeResponse, assertBridgeNotAuthorization } from '../linux-ops-bridge-schema.mjs';

function req(overrides = {}) {
  return {
    request_id: 'R1',
    source: 'linux-setup',
    target_scope: 'linux-ops',
    task_id: 'TASK-1',
    target_node: 'MacBox',
    reason: 'check status',
    constraints: ['fail-closed','no-secret'],
    expected_evidence: ['sha256 before/after'],
    ...overrides,
  };
}
function res(overrides = {}) {
  return {
    request_id: 'R1',
    source: 'linux-ops',
    target_scope: 'linux-setup',
    task_id: 'TASK-1',
    honest_status: 'BLOCKED',
    evidence: ['read-only check'],
    sha256_verified: { 'lock.js': 'a'.repeat(64), 'wal.js': 'b'.repeat(64), 'TASK-LEDGER.json': 'c'.repeat(64), match: true },
    next_step_for_setup: 'wait',
    ...overrides,
  };
}

test('valid request/response accepted as proposal only', () => {
  assert.equal(validateBridgeRequest(req()).ok, true);
  const r = validateBridgeResponse(res());
  assert.equal(r.ok, true);
  assert.equal(r.decision, 'ACCEPT_PROPOSAL');
});

test('bridge content cannot become authorization', () => {
  const r = assertBridgeNotAuthorization(req());
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'BRIDGE_IS_PROPOSAL_ONLY');
});

test('rejects missing/unknown fields and bad source/scope', () => {
  assert.equal(validateBridgeRequest({ ...req(), extra: 1 }).reason, 'REQUEST_UNKNOWN_OR_MISSING_FIELDS');
  assert.equal(validateBridgeRequest(req({ source: 'linux-ops' })).reason, 'INVALID_SOURCE');
  assert.equal(validateBridgeResponse(res({ honest_status: 'PASS_VERIFIED' })).reason, 'INVALID_HONEST_STATUS');
});

test('rejects forbidden/sensitive markers', () => {
  assert.equal(validateBridgeRequest(req({ reason: 'contains PASS_VERIFIED' })).reason, 'SENSITIVE_OR_FORBIDDEN_MARKER');
  assert.equal(validateBridgeResponse(res({ evidence: ['token=sk-AAAAAAAAAAAAAAAAAAAA'] })).reason, 'SENSITIVE_OR_FORBIDDEN_MARKER');
});

test('rejects authorization/grant fields in bridge payload', () => {
  const a = validateBridgeRequest({ ...req(), grant_id: 'g1' });
  const b = validateBridgeResponse({ ...res(), decision: 'ALLOW' });
  assert.equal(a.ok, false);
  assert.equal(b.ok, false);
  assert.match(a.reason, /REQUEST_UNKNOWN_OR_MISSING_FIELDS|AUTHORIZATION_FIELD_FORBIDDEN/);
  assert.match(b.reason, /RESPONSE_UNKNOWN_OR_MISSING_FIELDS|AUTHORIZATION_FIELD_FORBIDDEN/);
});

test('rejects bad sha256 verification shape', () => {
  assert.equal(validateBridgeResponse(res({ sha256_verified: { 'lock.js': 'x', 'wal.js': 'b'.repeat(64), 'TASK-LEDGER.json': 'c'.repeat(64), match: true } })).reason, 'INVALID_SHA256_VALUE');
});
