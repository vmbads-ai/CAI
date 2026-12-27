import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { appendDecisionRecord, issueGrantRecord, issueExecutionPermissionRecord, verifyStore, loadRecords, revokeGrantRecord } from '../src/delegation-records.mjs';

function tmpDir() { return fs.mkdtempSync(path.join(os.tmpdir(), 'cai-s2-')); }
const NOW = Date.parse('2026-12-06T00:00:00Z');

function decision(overrides = {}) {
  return {
    decision_id: 'dec-1', request_id: 'req-1', policy_id: 'pol-1', decision: 'ALLOW', reason: 'in_scope',
    scope: { workspace_root: '/home/user/linux-setup', action: 'create_doc', target_path: 'docs/A.md', permission: 'P1' },
    timestamp: '2026-12-06T00:00:00Z', source: 'owner-policy', ...overrides,
  };
}
function grant(overrides = {}) {
  return {
    grant_id: 'gr-1', decision_id: 'dec-1', policy_id: 'pol-1', permission_cap: 'P1', allowed_paths: ['docs/A.md'],
    max_operations: 2, issued_at: '2026-12-06T00:00:00Z', expires_at: '2026-12-31T00:00:00Z',
    revocation_status: 'ACTIVE', revoked_at: null, revocation_reason: null, ...overrides,
  };
}
function perm(overrides = {}) {
  return {
    permission_id: 'perm-1', grant_id: 'gr-1', action: 'create_doc', resource: 'docs/A.md', operation_count: 1,
    status: 'ISSUED', timestamp: '2026-12-06T00:00:00Z', ...overrides,
  };
}

test('decision append creates hash-chained auditable record', () => {
  const dir = tmpDir();
  const r = appendDecisionRecord(dir, decision());
  assert.equal(r.ok, true);
  assert.equal(r.record.type, 'decision_record');
  assert.match(r.record.record_hash, /^[a-f0-9]{64}$/);
  const v = verifyStore(dir);
  assert.equal(v.ok, true);
  assert.equal(v.record_count, 1);
});

test('grant requires existing ALLOW decision (no auto-grant)', () => {
  const dir = tmpDir();
  // no decision appended
  const r = issueGrantRecord(dir, grant(), { nowMs: NOW });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'DECISION_NOT_FOUND');
});

test('ALLOW decision can issue grant; DENY cannot', () => {
  const dir = tmpDir();
  assert.equal(appendDecisionRecord(dir, decision({ decision_id: 'dec-deny', decision: 'DENY' })).ok, true);
  const denied = issueGrantRecord(dir, grant({ grant_id: 'gr-deny', decision_id: 'dec-deny' }), { nowMs: NOW });
  assert.equal(denied.ok, false);
  assert.equal(denied.reason, 'DECISION_NOT_ALLOW');

  assert.equal(appendDecisionRecord(dir, decision({ decision_id: 'dec-ok' })).ok, true);
  const ok = issueGrantRecord(dir, grant({ grant_id: 'gr-ok', decision_id: 'dec-ok' }), { nowMs: NOW });
  assert.equal(ok.ok, true);
  assert.equal(ok.record.type, 'grant_record');
});

test('execution permission requires valid grant and budget/scope', () => {
  const dir = tmpDir();
  appendDecisionRecord(dir, decision());
  issueGrantRecord(dir, grant(), { nowMs: NOW });
  const ok = issueExecutionPermissionRecord(dir, perm(), { nowMs: NOW });
  assert.equal(ok.ok, true);
  const badPath = issueExecutionPermissionRecord(dir, perm({ permission_id: 'perm-2', resource: 'docs/NOPE.md' }), { nowMs: NOW });
  assert.equal(badPath.ok, false);
  assert.equal(badPath.reason, 'RESOURCE_NOT_IN_GRANT');
});

test('expired or revoked grant is rejected (fail-closed)', () => {
  const dir = tmpDir();
  appendDecisionRecord(dir, decision({ decision_id: 'dec-exp' }));
  // cannot issue an already-expired grant
  const expiredGrant = issueGrantRecord(dir, grant({ grant_id: 'gr-exp', decision_id: 'dec-exp', issued_at: '2026-11-01T00:00:00Z', expires_at: '2026-12-01T00:00:00Z' }), { nowMs: NOW });
  assert.equal(expiredGrant.ok, false);
  assert.equal(expiredGrant.reason, 'GRANT_EXPIRED');
  // valid grant becomes expired at execution time
  const dir1 = tmpDir();
  appendDecisionRecord(dir1, decision({ decision_id: 'dec-exp2' }));
  assert.equal(issueGrantRecord(dir1, grant({ grant_id: 'gr-exp2', decision_id: 'dec-exp2', expires_at: '2026-12-31T00:00:00Z' }), { nowMs: NOW }).ok, true);
  const expiredAtUse = issueExecutionPermissionRecord(dir1, perm({ permission_id: 'perm-exp2', grant_id: 'gr-exp2' }), { nowMs: Date.parse('2027-01-01T00:00:00Z') });
  assert.equal(expiredAtUse.ok, false);
  assert.equal(expiredAtUse.reason, 'GRANT_EXPIRED');

  const dir2 = tmpDir();
  appendDecisionRecord(dir2, decision());
  issueGrantRecord(dir2, grant(), { nowMs: NOW });
  const rev = revokeGrantRecord(dir2, { record_id: 'rec:gr-1-revoke', grant_id: 'gr-1', revoked_at: '2026-12-06T01:00:00Z', reason: 'owner_revoke' });
  assert.equal(rev.ok, true);
  const blocked = issueExecutionPermissionRecord(dir2, perm({ permission_id: 'perm-rev' }), { nowMs: Date.parse('2026-12-06T02:00:00Z') });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.reason, 'GRANT_REVOKED');
});

test('duplicate IDs are rejected', () => {
  const dir = tmpDir();
  assert.equal(appendDecisionRecord(dir, decision()).ok, true);
  const dup = appendDecisionRecord(dir, decision());
  assert.equal(dup.ok, false);
  assert.equal(dup.reason, 'DUPLICATE_RECORD_ID');
});

test('tampering is detected and store fails closed', () => {
  const dir = tmpDir();
  appendDecisionRecord(dir, decision());
  const recPath = path.join(dir, 'delegation-records.jsonl');
  const line = JSON.parse(fs.readFileSync(recPath, 'utf8').trim());
  line.reason = 'tampered';
  fs.writeFileSync(recPath, JSON.stringify(line) + '\n');
  const v = verifyStore(dir);
  assert.equal(v.ok, false);
  assert.match(v.reason, /HASH_CHAIN_MISMATCH|RECORD_HASH_MISMATCH/);
  const blocked = issueGrantRecord(dir, grant(), { nowMs: NOW });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.reason, 'STORE_NOT_VERIFIED');
});

test('linux-ops bridge source cannot create grant', () => {
  const dir = tmpDir();
  appendDecisionRecord(dir, decision({ source: 'linux-ops-bridge' }));
  const r = issueGrantRecord(dir, grant(), { nowMs: NOW });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'UNTRUSTED_BRIDGE_SOURCE');
});

test('P2 escalation and protected path are rejected', () => {
  const dir = tmpDir();
  appendDecisionRecord(dir, decision({ decision_id: 'dec-p2', scope: { workspace_root: '/home/user/linux-setup', action: 'create_doc', target_path: 'docs/A.md', permission: 'P2' } }));
  const r = issueGrantRecord(dir, grant({ decision_id: 'dec-p2', permission_cap: 'P2' }), { nowMs: NOW });
  assert.equal(r.ok, false);
  assert.match(r.reason, /GRANT_PERMISSION_ESCALATION|INVALID_SCOPE_PERMISSION/);

  const dir2 = tmpDir();
  appendDecisionRecord(dir2, decision({ decision_id: 'dec-prot', scope: { workspace_root: '/home/user/linux-setup', action: 'update_doc', target_path: 'm0.5/project-control/TASK-LEDGER.json', permission: 'P1' } }));
  const r2 = issueGrantRecord(dir2, grant({ grant_id: 'gr-prot', decision_id: 'dec-prot', allowed_paths: ['m0.5/project-control/TASK-LEDGER.json'] }), { nowMs: NOW });
  assert.equal(r2.ok, false);
});

test('operation budget is enforced', () => {
  const dir = tmpDir();
  appendDecisionRecord(dir, decision());
  issueGrantRecord(dir, grant({ max_operations: 1 }), { nowMs: NOW });
  assert.equal(issueExecutionPermissionRecord(dir, perm({ permission_id: 'perm-a', operation_count: 1 }), { nowMs: NOW }).ok, true);
  const over = issueExecutionPermissionRecord(dir, perm({ permission_id: 'perm-b', operation_count: 1 }), { nowMs: NOW });
  assert.equal(over.ok, false);
  assert.equal(over.reason, 'GRANT_OPERATION_BUDGET_EXCEEDED');
});
