import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { evaluateDelegatedDispatch } from '../src/delegation-enforcer.mjs';
import { appendDecisionRecord, issueGrantRecord, issueExecutionPermissionRecord } from '../src/delegation-records.mjs';

function tmpDir() { return fs.mkdtempSync(path.join(os.tmpdir(), 'cai-s3-')); }
const NOW = Date.parse('2026-12-06T00:00:00Z');
function policy(overrides = {}) {
  return {
    policy_id: 'pol-1', owner_ref: 'owner-1', status: 'ACTIVE',
    scope: { workspace_root: '/home/user/linux-setup', actions: ['dispatch.task'] },
    allowed_paths: ['task:CAI-1'], denied_paths: [], permission_cap: 'P1', max_operations: 5,
    expiry: '2026-12-31T00:00:00Z', revocation: { revoked: false, revoked_at: null, reason: null },
    kill_switch: false, audit_requirements: { required: true, mode: 'C06_HASH_CHAIN' }, ...overrides,
  };
}
function seedValid(dir) {
  const d = { decision_id:'dec-1', request_id:'req-1', policy_id:'pol-1', decision:'ALLOW', reason:'ok',
    scope:{ workspace_root:'/home/user/linux-setup', action:'dispatch.task', target_path:'task:CAI-1', permission:'P1' },
    timestamp:'2026-12-06T00:00:00Z', source:'owner-policy' };
  const g = { grant_id:'gr-1', decision_id:'dec-1', policy_id:'pol-1', permission_cap:'P1', allowed_paths:['task:CAI-1'], max_operations:2, issued_at:'2026-12-06T00:00:00Z', expires_at:'2026-12-31T00:00:00Z', revocation_status:'ACTIVE', revoked_at:null, revocation_reason:null };
  const p = { permission_id:'perm-1', grant_id:'gr-1', action:'dispatch.task', resource:'task:CAI-1', operation_count:1, status:'ISSUED', timestamp:'2026-12-06T00:00:00Z' };
  assert.equal(appendDecisionRecord(dir,d).ok, true);
  assert.equal(issueGrantRecord(dir,g,{nowMs:NOW}).ok, true);
  assert.equal(issueExecutionPermissionRecord(dir,p,{nowMs:NOW}).ok, true);
}
function req(overrides = {}) {
  return { actionId:'dispatch.task', params:{ task_id:'CAI-1' }, requestId:'req-1', decision_id:'dec-1', grant_id:'gr-1', permission_id:'perm-1', source:'controlled-dispatch', ...overrides };
}

test('valid scoped delegation passes enforcement (but caller must still deny activation)', () => {
  const dir = tmpDir(); seedValid(dir);
  const r = evaluateDelegatedDispatch({ policy: policy(), request: req(), auditDir: dir, nowMs: NOW });
  assert.equal(r.ok, true);
  assert.equal(r.reason, 'DELEGATED_ENFORCEMENT_PASS_BUT_DISPATCH_NOT_ACTIVATED');
});

test('missing/corrupt audit store fails closed', () => {
  const dir = tmpDir();
  const missing = evaluateDelegatedDispatch({ policy: policy(), request: req(), auditDir: path.join(dir,'nope'), nowMs: NOW });
  assert.equal(missing.ok, false);
  assert.match(missing.reason, /AUDIT_STORE_NOT_VERIFIED|AUDIT_STORE_LOAD_FAILED|AUDIT_STORE_EMPTY/);

  seedValid(dir);
  const recPath = path.join(dir,'delegation-records.jsonl');
  const line = JSON.parse(fs.readFileSync(recPath,'utf8').trim().split('\n')[0]);
  line.reason='tampered';
  fs.writeFileSync(recPath, JSON.stringify(line)+'\n');
  const corrupt = evaluateDelegatedDispatch({ policy: policy(), request: req(), auditDir: dir, nowMs: NOW });
  assert.equal(corrupt.ok, false);
  assert.equal(corrupt.reason, 'AUDIT_STORE_NOT_VERIFIED');
});

test('expired/revoked grant and kill switch denied', () => {
  const dir = tmpDir(); seedValid(dir);
  const expired = evaluateDelegatedDispatch({ policy: policy({ expiry:'2026-01-01T00:00:00Z' }), request: req(), auditDir: dir, nowMs: NOW });
  assert.equal(expired.ok, false);

  const dir2 = tmpDir(); seedValid(dir2);
  const revoked = evaluateDelegatedDispatch({ policy: policy({ revocation:{revoked:true,revoked_at:'2026-12-05T00:00:00Z',reason:'x'} }), request: req(), auditDir: dir2, nowMs: NOW });
  assert.equal(revoked.ok, false);
  assert.equal(revoked.reason, 'POLICY_INVALID');

  const dir3 = tmpDir(); seedValid(dir3);
  const kill = evaluateDelegatedDispatch({ policy: policy({ kill_switch:true }), request: req(), auditDir: dir3, nowMs: NOW });
  assert.equal(kill.ok, false);
});

test('scope mismatch and P2 escalation denied', () => {
  const dir = tmpDir(); seedValid(dir);
  const mismatch = evaluateDelegatedDispatch({ policy: policy(), request: req({ params:{ task_id:'OTHER' } }), auditDir: dir, nowMs: NOW });
  assert.equal(mismatch.ok, false);

  const dir2 = tmpDir(); seedValid(dir2);
  const p2 = evaluateDelegatedDispatch({ policy: policy({ permission_cap:'P2' }), request: req(), auditDir: dir2, nowMs: NOW });
  assert.equal(p2.ok, false);
});

test('PENDING_AUTH / bridge source / replay-style binding mismatch denied', () => {
  const dir = tmpDir();
  const d = { decision_id:'dec-p', request_id:'req-1', policy_id:'pol-1', decision:'PENDING_AUTH', reason:'wait',
    scope:{ workspace_root:'/home/user/linux-setup', action:'dispatch.task', target_path:'task:CAI-1', permission:'P1' },
    timestamp:'2026-12-06T00:00:00Z', source:'owner-policy' };
  appendDecisionRecord(dir,d);
  // grant cannot be issued because decision not ALLOW; enforcement should fail on missing grant/decision rule
  const r = evaluateDelegatedDispatch({ policy: policy(), request: req({ decision_id:'dec-p' }), auditDir: dir, nowMs: NOW });
  assert.equal(r.ok, false);

  const dir2 = tmpDir();
  const d2 = { ...d, decision_id:'dec-b', decision:'ALLOW', source:'linux-ops-bridge' };
  appendDecisionRecord(dir2,d2);
  issueGrantRecord(dir2,{ grant_id:'gr-b', decision_id:'dec-b', policy_id:'pol-1', permission_cap:'P1', allowed_paths:['task:CAI-1'], max_operations:2, issued_at:'2026-12-06T00:00:00Z', expires_at:'2026-12-31T00:00:00Z', revocation_status:'ACTIVE', revoked_at:null, revocation_reason:null }, {nowMs:NOW});
  issueExecutionPermissionRecord(dir2,{ permission_id:'perm-b', grant_id:'gr-b', action:'dispatch.task', resource:'task:CAI-1', operation_count:1, status:'ISSUED', timestamp:'2026-12-06T00:00:00Z' }, {nowMs:NOW});
  const bridge = evaluateDelegatedDispatch({ policy: policy(), request: req({ decision_id:'dec-b', grant_id:'gr-b', permission_id:'perm-b' }), auditDir: dir2, nowMs: NOW });
  assert.equal(bridge.ok, false);
  assert.equal(bridge.reason, 'UNTRUSTED_BRIDGE_SOURCE');
});
