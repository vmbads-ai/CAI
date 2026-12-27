// CAI-WORK-531 (CAI-GRANT-P2-WS26-RCU) S1-S4 unification negative/contract tests.
// TEST_ONLY: injected authorizer/executors are test doubles; no broker, no model spawn.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { adaptModelResult, createModelAdapterExecutor } from '../model-adapter.mjs';
import { validateTaskResult, RESULT_SCHEMA_VERSION } from '../result-schema.mjs';
import { TaskBoard } from '../task-board.mjs';
import { isAuthorized } from '../controlled-executor.mjs';
import { appendIntentRecord, appendResultRecord, reconcileIntentAuditStore } from '../dispatch-intent-audit.mjs';
import { runCoordinatorCycle } from '../coordinator.mjs';
import { executeItem } from '../backlog-executor.mjs';

function tmpDir() { return fs.mkdtempSync(path.join(os.tmpdir(), 'rcu531-')); }
function baseTask(id, extra = {}) {
  const now = new Date().toISOString();
  return {
    task_id: id, state: 'READY', task_class: 'LIGHT', priority: 'P2',
    dependencies: [], assigned_to: 'AUTO', owner: null, lease_id: null,
    lease_expires_at: null, fencing_token: 0, attempt_count: 0,
    required_capabilities: [], required_tools: [], required_model_capabilities: [],
    resource_requirements: { ram_mb: 256, cpu_cores: 1, disk_mb: 256 },
    acceptance_criteria: '', evidence: [], outputs: [], history: [],
    created_at: now, updated_at: now, ...extra,
  };
}
function writeLedger(dir, tasks) {
  const p = path.join(dir, 'ledger.json');
  fs.writeFileSync(p, JSON.stringify({ schema: 'cai-task-board-v2', version: '2.0.0', updatedAt: new Date().toISOString(), tasks, duration_samples: [] }, null, 2) + '\n');
  return p;
}
const ALLOW_TEST = async () => ({ decision: 'ALLOW', reason: 'TEST_ONLY_ALLOW', auditIntegrityOk: true }); // TEST_ONLY

test('S1/D1: adapter emits canonical version field (no result_schema_version) and validates directly', () => {
  const out = adaptModelResult({ ok: true, version:'cai-result-v1', evidence: ['ev-1'], outputs: [] }, { taskId: 'T1' });
  assert.equal(out.status, 'COMPLETED');
  assert.equal(out.version, RESULT_SCHEMA_VERSION);
  assert.equal('result_schema_version' in out, false);
  // No caller stamping needed: validator accepts the adapter object as-is.
  const v = validateTaskResult(out);
  assert.equal(v.ok, true, JSON.stringify(v.reasons));
});

test('S1/D2: validator rejects empty evidence entries, accepts artifact-object entries', () => {
  const bad = validateTaskResult({ version: RESULT_SCHEMA_VERSION, status: 'COMPLETED', evidence: [''], task_id: 'T1' });
  assert.equal(bad.ok, false);
  assert.ok(bad.reasons.includes('BAD_EVIDENCE_ENTRY'));
  const sha = 'a'.repeat(64);
  const art = validateTaskResult({ version: RESULT_SCHEMA_VERSION, status: 'COMPLETED', evidence: [{ path: 'out.bin', sha256: sha }], task_id: 'T1' });
  assert.equal(art.ok, true, JSON.stringify(art.reasons));
  const badArt = validateTaskResult({ version: RESULT_SCHEMA_VERSION, status: 'COMPLETED', evidence: [{ path: 'out.bin' }], task_id: 'T1' });
  assert.equal(badArt.ok, false);
});

test('S1/D2: adapter COMPLETED without evidence stays UNKNOWN (model claim never self-verifies)', async () => {
  const exec = createModelAdapterExecutor({ runtimeExecutor: async () => ({ ok: true, version:'cai-result-v1', evidence: [] }) });
  const r = await exec(baseTask('T1'), { leaseId: 'l1', fencingToken: 1 });
  assert.equal(r.ok, false);
  assert.equal(r.status, 'UNKNOWN');
  assert.equal(r.reason, 'MISSING_EVIDENCE');
});

test('S2/D4: release() can never establish DONE_VERIFIED/VERIFIED', () => {
  const dir = tmpDir();
  const ledgerPath = writeLedger(dir, [baseTask('T1')]);
  const board = new TaskBoard(ledgerPath);
  const claim = board.claim('T1', { owner: 'w1', machine: 'MACBOX', ctx: {}, leaseMs: 15 * 60 * 1000 });
  assert.equal(claim.ok, true);
  for (const nextState of ['DONE_VERIFIED', 'VERIFIED']) {
    const rel = board.release('T1', { owner: 'w1', leaseId: claim.lease.leaseId, fencingToken: claim.lease.fencingToken, reason: 'probe', nextState });
    assert.equal(rel.ok, false, nextState);
    assert.equal(rel.reason, 'NEXT_STATE_NOT_ALLOWED');
    assert.equal(board.load().tasks[0].state, 'CLAIMED');
  }
});

test('S2/D4: complete() rejects a non-claimed source state even with matching fencing', () => {
  const dir = tmpDir();
  const future = new Date(Date.now() + 15 * 60 * 1000).toISOString();
  // White-box: READY state but lease fields populated (crafted ledger) isolates the source-state guard.
  const t = baseTask('T1', { state: 'READY', owner: 'w1', lease_id: 'lease-x', lease_expires_at: future, fencing_token: 3 });
  const ledgerPath = writeLedger(dir, [t]);
  const board = new TaskBoard(ledgerPath);
  const done = board.complete('T1', { owner: 'w1', leaseId: 'lease-x', fencingToken: 3, evidence: ['ev'], outputs: [] });
  assert.equal(done.ok, false);
  assert.equal(done.reason, 'INVALID_SOURCE_STATE');
  assert.equal(board.load().tasks[0].state, 'READY');
});

test('S4/D6(c): isAuthorized rejects ALLOW when broker audit integrity failed', () => {
  assert.equal(isAuthorized({ decision: 'ALLOW', auditIntegrityOk: false }), false);
  assert.equal(isAuthorized({ decision: 'ALLOW', auditIntegrityOk: true }), true);
  assert.equal(isAuthorized({ decision: 'ALLOW' }), true);
  assert.equal(isAuthorized({ decision: 'DENY', auditIntegrityOk: true }), false);
  assert.equal(isAuthorized(null), false);
});

test('S4/D6: result-audit write rejects board-state statuses; reconcile flags board_ok:false', () => {
  const dir = tmpDir();
  assert.equal(appendIntentRecord(dir, { intent_id: 'i1', request_id: 'r1', task_id: 'T1', action: 'x' }).ok, true);
  const bad = appendResultRecord(dir, { intent_id: 'i1', status: 'DONE_VERIFIED' });
  assert.equal(bad.ok, false);
  assert.equal(bad.reason, 'RESULT_STATUS_INVALID');
  const ok = appendResultRecord(dir, { intent_id: 'i1', status: 'COMPLETED', meta: { board_ok: false } });
  assert.equal(ok.ok, true);
  const rec = reconcileIntentAuditStore(dir);
  assert.equal(rec.ok, true);
  assert.ok(rec.unknown_needs_reconcile.some(x => x.intent_id === 'i1' && x.reason === 'BOARD_NOT_COMPLETED'));
});

test('DF-9: executor result without declared version is rejected (no boundary stamp)', async () => {
  const dir = tmpDir();
  const ledgerPath = writeLedger(dir, [baseTask('T1')]);
  const res = await runCoordinatorCycle({
    ledgerPath, machine: 'MACBOX', owner: 'test-coordinator',
    authorizeDispatch: ALLOW_TEST, // TEST_ONLY authorizer
    executor: async () => ({ ok: true, evidence: ['ev'], outputs: [] }), // no version declared (intentional)
  });
  assert.equal(res.results[0].action, 'UNKNOWN');
  assert.equal(new TaskBoard(ledgerPath).load().tasks[0].state, 'UNKNOWN');
});

test('DF-5 option2: report.only handler never self-attests completion', async () => {
  const r = await executeItem({ id: 'R1', title: 'anything', handler: 'report.only' }, { root: process.cwd() });
  assert.equal(r.ok, false);
  assert.equal(r.unknown, true);
  assert.equal(r.reason, 'REPORT_ONLY_NO_ARTIFACT');
});

test('S3/D5: coordinator without configured executor fails closed (never DONE_VERIFIED)', async () => {
  const dir = tmpDir();
  const ledgerPath = writeLedger(dir, [baseTask('T1')]);
  const res = await runCoordinatorCycle({
    ledgerPath, machine: 'MACBOX', owner: 'test-coordinator',
    authorizeDispatch: ALLOW_TEST, // TEST_ONLY authorizer
    // executor intentionally omitted -> fail-closed default (S3)
  });
  assert.equal(res.results[0].action, 'UNKNOWN');
  const state = new TaskBoard(ledgerPath).load().tasks[0].state;
  assert.notEqual(state, 'DONE_VERIFIED');
  assert.notEqual(state, 'VERIFIED');
  assert.equal(state, 'UNKNOWN');
});
