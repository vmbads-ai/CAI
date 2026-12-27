import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ApprovalBroker, loadAllowlist } from '../src/broker.js';
import { appendDecisionRecord, issueGrantRecord, issueExecutionPermissionRecord } from '../src/delegation-records.mjs';

const NOW = Date.parse('2026-12-06T00:00:00Z');
function tmpDir() { return fs.mkdtempSync(path.join(os.tmpdir(), 'cai-ws113a-')); }
async function makeBroker(tmp) {
  const allowlist = await loadAllowlist(new URL('../config/allowlist.json', import.meta.url));
  return ApprovalBroker.create({
    allowlist,
    logDir: path.join(tmp,'log'),
    stateFile: path.join(tmp,'state.json'),
    lockFile: path.join(tmp,'lock'),
    walFile: path.join(tmp,'wal.jsonl'),
    now: () => NOW,
  });
}
function seedDelegation(dir) {
  appendDecisionRecord(dir,{ decision_id:'dec-1', request_id:'req-1', policy_id:'pol-1', decision:'ALLOW', reason:'ok', scope:{ workspace_root:'/home/user/linux-setup', action:'dispatch.task', target_path:'task:CAI-1', permission:'P1' }, timestamp:'2026-12-06T00:00:00Z', source:'owner-policy' });
  issueGrantRecord(dir,{ grant_id:'gr-1', decision_id:'dec-1', policy_id:'pol-1', permission_cap:'P1', allowed_paths:['task:CAI-1'], max_operations:2, issued_at:'2026-12-06T00:00:00Z', expires_at:'2026-12-31T00:00:00Z', revocation_status:'ACTIVE', revoked_at:null, revocation_reason:null }, {nowMs:NOW});
  issueExecutionPermissionRecord(dir,{ permission_id:'perm-1', grant_id:'gr-1', action:'dispatch.task', resource:'task:CAI-1', operation_count:1, status:'ISSUED', timestamp:'2026-12-06T00:00:00Z' }, {nowMs:NOW});
}
const policy = {
  policy_id: 'pol-1', owner_ref: 'owner-1', status: 'ACTIVE',
  scope: { workspace_root: '/home/user/linux-setup', actions: ['dispatch.task'] },
  allowed_paths: ['task:CAI-1'], denied_paths: [], permission_cap: 'P1', max_operations: 5,
  expiry: '2026-12-31T00:00:00Z', revocation: { revoked: false, revoked_at: null, reason: null },
  kill_switch: false, audit_requirements: { required: true, mode: 'C06_HASH_CHAIN' },
};

test('authorizeDispatch default DENY (no mock execution path)', async () => {
  const broker = await makeBroker(tmpDir());
  const r = await broker.authorizeDispatch({ actionId:'dispatch.task', params:{ task_id:'CAI-1' }, reason:'test' });
  assert.equal(r.decision, 'DENY');
  assert.equal(r.reason, 'OWNER_APPROVAL_REQUIRED');
  assert.equal(r.execution, null);
});

test('authorizeDispatch delegation pass still DENY (not activated)', async () => {
  const tmp = tmpDir();
  const auditDir = path.join(tmp,'audit-store');
  seedDelegation(auditDir);
  const broker = await makeBroker(tmp);
  const r = await broker.authorizeDispatch({
    requestId: 'req-1', actionId:'dispatch.task', params:{ task_id:'CAI-1' },
    delegation: { policy, auditDir, decision_id:'dec-1', grant_id:'gr-1', permission_id:'perm-1', source:'controlled-dispatch' }
  });
  assert.equal(r.decision, 'DENY');
  assert.equal(r.reason, 'DELEGATED_ENFORCEMENT_PASS_BUT_DISPATCH_NOT_ACTIVATED');
  assert.equal(r.execution, null);
});

test('decide() cannot mock-execute controlled-dispatch actions', async () => {
  const broker = await makeBroker(tmpDir());
  const req = await broker.createRequest({ actionId:'dispatch.task', params:{ task_id:'CAI-1' }, reason:'mock' });
  // request may be created as PENDING (allowlist valid) but execution must be blocked
  const r = await broker.decide({ requestId: req.requestId, decision:'APPROVE', fingerprint: req.fingerprint });
  assert.equal(r.decision, 'REJECT');
  assert.match(r.status, /MOCK_EXECUTION_FORBIDDEN_FOR_DISPATCH|DENY|REJECT/);
  assert.equal(r.execution ?? null, null);
});

test('decideWithProof() cannot mock-execute controlled-dispatch actions', async () => {
  const tmp = tmpDir();
  const allowlist = await loadAllowlist(new URL('../config/allowlist.json', import.meta.url));
  const broker = await ApprovalBroker.create({
    allowlist,
    logDir: path.join(tmp,'log'),
    stateFile: path.join(tmp,'state.json'),
    lockFile: path.join(tmp,'lock'),
    walFile: path.join(tmp,'wal.jsonl'),
    now: () => NOW,
    approvalSecret: 'test-secret',
  });
  const req = await broker.createRequest({ actionId:'dispatch.task', params:{ task_id:'CAI-1' }, reason:'mock' });
  const ch = broker.issueChallenge(req.requestId);
  assert.equal(ch.ok, true);
  // craft proof sig? easier to observe that even before proof check, dispatch is blocked post-approval intent.
  // We call decideWithProof with bad/missing proof; should not execute mock. It will fail proof or forbidden check.
  const r = await broker.decideWithProof({ requestId: req.requestId, decision:'APPROVE', fingerprint: req.fingerprint, proof: { challengeId: ch.challenge.challengeId, nonce: ch.challenge.nonce, sig: ch.challenge.sig } });
  assert.notEqual(r.status, 'EXECUTED_MOCK');
  assert.equal(r.execution ?? null, null);
});

test('mock-only flow still works for non-dispatch action', async () => {
  const broker = await makeBroker(tmpDir());
  const req = await broker.createRequest({ actionId:'mock.create_directory', params:{ path:'/var/lib/cai/workspaces/demo', mode:'0755' }, reason:'ok' });
  assert.equal(req.status, 'PENDING');
  const r = await broker.decide({ requestId: req.requestId, decision:'APPROVE', fingerprint: req.fingerprint });
  assert.equal(r.decision, 'APPROVE');
  assert.equal(r.status, 'EXECUTED_MOCK');
  assert.equal(r.execution?.mock, true);
});
