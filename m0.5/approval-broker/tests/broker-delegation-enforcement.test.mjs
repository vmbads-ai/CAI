import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ApprovalBroker, loadAllowlist } from '../src/broker.js';
import { appendDecisionRecord, issueGrantRecord, issueExecutionPermissionRecord } from '../src/delegation-records.mjs';

const NOW = Date.parse('2026-12-06T00:00:00Z');
function tmpDir() { return fs.mkdtempSync(path.join(os.tmpdir(), 'cai-s3broker-')); }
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
function policy() {
  return {
    policy_id: 'pol-1', owner_ref: 'owner-1', status: 'ACTIVE',
    scope: { workspace_root: '/home/user/linux-setup', actions: ['dispatch.task'] },
    allowed_paths: ['task:CAI-1'], denied_paths: [], permission_cap: 'P1', max_operations: 5,
    expiry: '2026-12-31T00:00:00Z', revocation: { revoked: false, revoked_at: null, reason: null },
    kill_switch: false, audit_requirements: { required: true, mode: 'C06_HASH_CHAIN' },
  };
}
function seed(dir) {
  appendDecisionRecord(dir,{ decision_id:'dec-1', request_id:'req-1', policy_id:'pol-1', decision:'ALLOW', reason:'ok', scope:{ workspace_root:'/home/user/linux-setup', action:'dispatch.task', target_path:'task:CAI-1', permission:'P1' }, timestamp:'2026-12-06T00:00:00Z', source:'owner-policy' });
  issueGrantRecord(dir,{ grant_id:'gr-1', decision_id:'dec-1', policy_id:'pol-1', permission_cap:'P1', allowed_paths:['task:CAI-1'], max_operations:2, issued_at:'2026-12-06T00:00:00Z', expires_at:'2026-12-31T00:00:00Z', revocation_status:'ACTIVE', revoked_at:null, revocation_reason:null }, {nowMs:NOW});
  issueExecutionPermissionRecord(dir,{ permission_id:'perm-1', grant_id:'gr-1', action:'dispatch.task', resource:'task:CAI-1', operation_count:1, status:'ISSUED', timestamp:'2026-12-06T00:00:00Z' }, {nowMs:NOW});
}

test('default dispatch remains DENY without delegation context', async () => {
  const tmp = tmpDir();
  const broker = await makeBroker(tmp);
  const r = await broker.authorizeDispatch({ actionId:'dispatch.task', params:{ task_id:'CAI-1' }, reason:'test' });
  assert.equal(r.decision, 'DENY');
  assert.equal(r.reason, 'OWNER_APPROVAL_REQUIRED');
  assert.equal(r.execution, null);
});

test('valid delegation context passes enforcement but still DENY (no activation)', async () => {
  const tmp = tmpDir();
  const auditDir = path.join(tmp,'audit-store');
  seed(auditDir);
  const broker = await makeBroker(tmp);
  const r = await broker.authorizeDispatch({
    requestId: 'req-1', actionId:'dispatch.task', params:{ task_id:'CAI-1' }, reason:'delegated',
    delegation: { policy: policy(), auditDir, decision_id:'dec-1', grant_id:'gr-1', permission_id:'perm-1', source:'controlled-dispatch' }
  });
  assert.equal(r.decision, 'DENY');
  assert.equal(r.reason, 'DELEGATED_ENFORCEMENT_PASS_BUT_DISPATCH_NOT_ACTIVATED');
  assert.equal(r.status, 'DELEGATED_ENFORCEMENT_PASS_BUT_DISPATCH_NOT_ACTIVATED');
  assert.equal(r.execution, null);
});

test('invalid/missing audit delegation context is fail-closed DENY', async () => {
  const tmp = tmpDir();
  const broker = await makeBroker(tmp);
  const r = await broker.authorizeDispatch({
    requestId: 'req-bad', actionId:'dispatch.task', params:{ task_id:'CAI-1' },
    delegation: { policy: policy(), auditDir: path.join(tmp,'missing'), decision_id:'dec-1', grant_id:'gr-1', permission_id:'perm-1' }
  });
  assert.equal(r.decision, 'DENY');
  assert.notEqual(r.reason, 'DELEGATED_ENFORCEMENT_PASS_BUT_DISPATCH_NOT_ACTIVATED');
  assert.equal(r.execution, null);
});

test('replay/duplicate request is denied', async () => {
  const tmp = tmpDir();
  const broker = await makeBroker(tmp);
  const first = await broker.authorizeDispatch({ requestId:'req-r', actionId:'dispatch.task', params:{ task_id:'CAI-1' } });
  assert.equal(first.decision, 'DENY');
  const second = await broker.authorizeDispatch({ requestId:'req-r', actionId:'dispatch.task', params:{ task_id:'CAI-1' } });
  assert.equal(second.decision, 'DENY');
  assert.match(second.reason, /ALREADY_USED_OR_IN_FLIGHT|REPLAY|OWNER_APPROVAL_REQUIRED/);
});

test('PENDING_AUTH decision cannot produce activation', async () => {
  const tmp = tmpDir();
  const auditDir = path.join(tmp,'audit-store');
  appendDecisionRecord(auditDir,{ decision_id:'dec-p', request_id:'req-p', policy_id:'pol-1', decision:'PENDING_AUTH', reason:'wait', scope:{ workspace_root:'/home/user/linux-setup', action:'dispatch.task', target_path:'task:CAI-1', permission:'P1' }, timestamp:'2026-12-06T00:00:00Z', source:'owner-policy' });
  const broker = await makeBroker(tmp);
  const r = await broker.authorizeDispatch({ requestId:'req-p', actionId:'dispatch.task', params:{ task_id:'CAI-1' }, delegation: { policy: policy(), auditDir, decision_id:'dec-p', grant_id:'gr-x', permission_id:'perm-x' } });
  assert.equal(r.decision, 'DENY');
  assert.notEqual(r.reason, 'DELEGATED_ENFORCEMENT_PASS_BUT_DISPATCH_NOT_ACTIVATED');
  assert.equal(r.execution, null);
});
