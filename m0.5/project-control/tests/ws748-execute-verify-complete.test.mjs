// WS748: execute/verify/complete dưới lease + heartbeat, fail-closed,
// idempotent, trace Request -> Final Report.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { submitLocalTaskFile } from '../local-task-submit.mjs';
import {
  dispatchCreatedTask, buildTraceReport, executeLeasedTask, heartbeatLeasedTask,
  EXECUTION_AUDIT_DIRNAME,
} from '../local-task-dispatch.mjs';
import { verifyIntentAuditStore } from '../dispatch-intent-audit.mjs';
import { TaskBoard } from '../task-board.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const sha256File = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

function seed(t, over = {}) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'cai-ws748-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const workspace = path.join(base, 'ws');
  const file = path.join(base, 'task.json');
  fs.writeFileSync(file, JSON.stringify({
    task_id: 'EXEC-1', description: 'Execute task', acceptance_criteria: 'Done verified with evidence',
    task_class: 'LIGHT', request_id: 'req-exec-1', idempotency_key: 'idem-exec-1',
    approval_ref: 'owner-bundle-2026-12-23', file_ownership: ['docs/LOCAL-MVP-HANDOFF.md'], ...over,
  }));
  const r = submitLocalTaskFile({ taskPath: file, workspacePath: workspace });
  assert.equal(r.ok, true, JSON.stringify(r.error || {}));
  return { base, workspace: fs.realpathSync(workspace), submission: r.submission };
}
const allowFor = (req) => ({
  decision: 'ALLOW', granted: true, decision_id: 'dec-exec-1',
  request_id: req.request_id, task_id: req.task_id, trace_id: req.trace_id,
  expires_at: new Date(Date.now() + 60000).toISOString(),
});
async function claimed(t, over = {}) {
  const s = seed(t, over);
  const d = await dispatchCreatedTask({ workspacePath: s.workspace, taskId: 'EXEC-1', workerId: 'worker-a', authorizeDispatch: allowFor });
  assert.equal(d.ok, true, JSON.stringify(d.error || {}));
  return { ...s, lease: d.dispatch.lease };
}
const rowOf = (workspace) => new TaskBoard(path.join(workspace, 'TASK-LEDGER.json')).load().tasks[0];
function artifactExecutor(counter = { calls: 0 }) {
  return async (task, { workspace, heartbeat }) => {
    counter.calls += 1;
    heartbeat('RUNNING');
    const rel = `artifacts/${task.task_id}-result.txt`;
    const abs = path.join(workspace, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, `done ${task.task_id}\n`);
    return {
      ok: true, evidence: [{ path: rel, sha256: sha256File(abs) }],
      outputs: [`artifact:${rel}`], tests: [{ name: 'unit', ok: true }], note: 'ok',
    };
  };
}

test('WS748 happy path: execute dưới lease + heartbeat -> verify -> DONE_VERIFIED + final report + trace đầu-cuối', async (t) => {
  const { workspace, submission, lease } = await claimed(t);
  const counter = { calls: 0 };
  const slow = async (task, ctx) => { await sleep(160); return artifactExecutor(counter)(task, ctx); };
  const r = await executeLeasedTask({
    workspacePath: workspace, taskId: 'EXEC-1', workerId: 'worker-a',
    leaseId: lease.leaseId, fencingToken: lease.fencingToken,
    executor: slow, leaseMs: 400, heartbeatMs: 40, executionRequestId: 'exec-req-1',
  });
  assert.equal(r.ok, true, JSON.stringify(r.error || {}));
  assert.equal(r.execution.board_state, 'DONE_VERIFIED');
  assert.equal(r.execution.verified, true);
  assert.ok(r.execution.heartbeat_count >= 2, `heartbeats: ${r.execution.heartbeat_count}`);
  assert.equal(r.execution.audit.verified, true);
  assert.equal(r.execution.final_report.conclusion, 'DONE_VERIFIED');
  assert.equal(r.execution.final_report.trace_id, submission.trace_id);
  assert.equal(r.execution.final_report.request_id, 'idem-exec-1'); // intake request identity = idempotency_key (WS746)
  const row = rowOf(workspace);
  assert.equal(row.state, 'DONE_VERIFIED');
  assert.equal(row.owner, null);
  assert.equal(row.evidence.length, 1);
  for (const ev of ['STARTED', 'VERIFY_STARTED', 'VERIFIED', 'DONE_VERIFIED', 'FINAL_REPORT']) {
    assert.ok(row.history.some(h => h.event === ev), `history missing ${ev}`);
  }
  const trace = buildTraceReport({ workspacePath: workspace, taskId: 'EXEC-1' });
  assert.equal(trace.ok, true);
  assert.equal(trace.report.integrity_ok, true);
  assert.equal(trace.report.audit.execution.verified, true);
  const stages = trace.report.timeline.map(e => e.stage);
  for (const st of ['INTAKE', 'AUTHORIZATION', 'DISPATCH_RESULT', 'EXECUTION', 'EXECUTION_RESULT', 'BOARD']) {
    assert.ok(stages.includes(st), `timeline missing ${st}`);
  }
  assert.equal(trace.report.final_reports.length, 1);
  assert.equal(trace.report.tasks[0].final_report.conclusion, 'DONE_VERIFIED');
});

test('WS748 lease sai/hết hạn/không executor: fail-closed, executor không chạy, state giữ CLAIMED', async (t) => {
  const { workspace, lease } = await claimed(t);
  const counter = { calls: 0 };
  const base = { workspacePath: workspace, taskId: 'EXEC-1', workerId: 'worker-a', leaseId: lease.leaseId, fencingToken: lease.fencingToken };
  for (const bad of [
    { ...base, fencingToken: lease.fencingToken + 99, executor: artifactExecutor(counter) },
    { ...base, workerId: 'worker-b', executor: artifactExecutor(counter) },
    { ...base, leaseId: 'lease-other', executor: artifactExecutor(counter) },
    { ...base, executor: null },
  ]) {
    const r = await executeLeasedTask(bad);
    assert.equal(r.ok, false);
  }
  assert.equal(counter.calls, 0);
  assert.equal(rowOf(workspace).state, 'CLAIMED');
  // Hết hạn lease: sửa ledger expiry về quá khứ (fixture) -> fail-closed.
  const ledgerPath = path.join(workspace, 'TASK-LEDGER.json');
  const ledger = JSON.parse(fs.readFileSync(ledgerPath, 'utf8'));
  ledger.tasks[0].lease_expires_at = new Date(Date.now() - 1000).toISOString();
  fs.writeFileSync(ledgerPath, JSON.stringify(ledger, null, 2));
  const expired = await executeLeasedTask({ ...base, executor: artifactExecutor(counter) });
  assert.equal(expired.ok, false);
  assert.equal(expired.error.code, 'LEASE_INVALID');
  assert.equal(counter.calls, 0);
  const v = verifyIntentAuditStore(path.join(workspace, EXECUTION_AUDIT_DIRNAME));
  assert.equal(v.ok, true);
  assert.equal(v.record_count, 10); // 5 intent + 5 result BLOCKED
});

test('WS748 verify fail (sha mismatch / verifier reject): không complete, release READY để retry', async (t) => {
  const { workspace, lease } = await claimed(t);
  const badEvidence = async (task, { workspace: ws }) => {
    const rel = 'artifacts/EXEC-1-result.txt';
    fs.mkdirSync(path.join(ws, 'artifacts'), { recursive: true });
    fs.writeFileSync(path.join(ws, rel), 'real\n');
    return { ok: true, evidence: [{ path: rel, sha256: '0'.repeat(64) }], outputs: [] };
  };
  const base = { workspacePath: workspace, taskId: 'EXEC-1', workerId: 'worker-a', leaseId: lease.leaseId, fencingToken: lease.fencingToken };
  const r1 = await executeLeasedTask({ ...base, executor: badEvidence });
  assert.equal(r1.ok, false);
  assert.equal(r1.error.code, 'VERIFY_FAILED');
  assert.equal(rowOf(workspace).state, 'READY');
  assert.equal(rowOf(workspace).evidence.length, 0);

  // Claim lại rồi verifier reject.
  const d2 = await dispatchCreatedTask({ workspacePath: workspace, taskId: 'EXEC-1', workerId: 'worker-a', authorizeDispatch: allowFor });
  assert.equal(d2.ok, true, JSON.stringify(d2.error || {}));
  const r2 = await executeLeasedTask({
    ...base, leaseId: d2.dispatch.lease.leaseId, fencingToken: d2.dispatch.lease.fencingToken,
    executor: artifactExecutor(), verifier: async () => ({ ok: false, reasons: ['ACCEPTANCE_NOT_MET'] }),
  });
  assert.equal(r2.ok, false);
  assert.equal(r2.error.code, 'VERIFY_FAILED');
  assert.ok(r2.execution.verify_reasons.includes('ACCEPTANCE_NOT_MET'));
  assert.notEqual(rowOf(workspace).state, 'DONE_VERIFIED');
});

test('WS748 executor fail/blocked/unknown/timeout mapping fail-closed', async (t) => {
  const cases = [
    { executor: async () => ({ ok: false, reason: 'BOOM' }), code: 'EXECUTION_FAILED', state: 'READY' },
    { executor: async () => ({ ok: false, reason: 'NEED_OWNER', blocked: true }), code: 'EXECUTION_FAILED', state: 'BLOCKED' },
    { executor: async () => ({ ok: false, reason: 'UNCLEAR', unknown: true }), code: 'EXECUTION_UNKNOWN', state: 'UNKNOWN' },
    { executor: async () => { throw new Error('kaboom'); }, code: 'EXECUTION_FAILED', state: 'READY' },
  ];
  for (const c of cases) {
    const { workspace, lease } = await claimed(t);
    const r = await executeLeasedTask({
      workspacePath: workspace, taskId: 'EXEC-1', workerId: 'worker-a',
      leaseId: lease.leaseId, fencingToken: lease.fencingToken, executor: c.executor,
    });
    assert.equal(r.ok, false);
    assert.equal(r.error.code, c.code);
    assert.equal(rowOf(workspace).state, c.state);
  }
  const { workspace, lease } = await claimed(t);
  const timed = await executeLeasedTask({
    workspacePath: workspace, taskId: 'EXEC-1', workerId: 'worker-a',
    leaseId: lease.leaseId, fencingToken: lease.fencingToken,
    executor: async () => { await sleep(300); return { ok: true, evidence: [], outputs: [] }; },
    timeoutMs: 50,
  });
  assert.equal(timed.ok, false);
  assert.equal(timed.error.code, 'EXECUTION_UNKNOWN');
  assert.equal(rowOf(workspace).state, 'UNKNOWN');
});

test('WS748 idempotent replay cùng executionRequestId: không chạy lại; request khác sau DONE bị chặn', async (t) => {
  const { workspace, lease } = await claimed(t);
  const counter = { calls: 0 };
  const base = {
    workspacePath: workspace, taskId: 'EXEC-1', workerId: 'worker-a',
    leaseId: lease.leaseId, fencingToken: lease.fencingToken, executor: artifactExecutor(counter),
  };
  const first = await executeLeasedTask({ ...base, executionRequestId: 'exec-idem-1' });
  assert.equal(first.ok, true);
  const replay = await executeLeasedTask({ ...base, executionRequestId: 'exec-idem-1' });
  assert.equal(replay.ok, true);
  assert.equal(replay.execution.idempotent_replay, true);
  assert.equal(replay.execution.final_report.conclusion, 'DONE_VERIFIED');
  assert.equal(counter.calls, 1);
  const other = await executeLeasedTask({ ...base, executionRequestId: 'exec-idem-2' });
  assert.equal(other.ok, false);
  assert.equal(counter.calls, 1);
  assert.equal(rowOf(workspace).state, 'DONE_VERIFIED');
  assert.equal(rowOf(workspace).evidence.length, 1);
});

test('WS748 heartbeat standalone: gia hạn lease, seq trùng idempotent, seq lùi/sai fencing fail-closed', async (t) => {
  const { workspace, lease } = await claimed(t);
  const base = { workspacePath: workspace, taskId: 'EXEC-1', workerId: 'worker-a', leaseId: lease.leaseId, fencingToken: lease.fencingToken };
  const h1 = heartbeatLeasedTask({ ...base, seq: 5, leaseMs: 60000 });
  assert.equal(h1.ok, true, JSON.stringify(h1.error || {}));
  assert.equal(h1.heartbeat.duplicate, false);
  assert.ok(Date.parse(h1.heartbeat.lease_expires_at) > Date.now() + 30000);
  const dup = heartbeatLeasedTask({ ...base, seq: 5 });
  assert.equal(dup.ok, true);
  assert.equal(dup.heartbeat.duplicate, true);
  const back = heartbeatLeasedTask({ ...base, seq: 4 });
  assert.equal(back.ok, false);
  const wrong = heartbeatLeasedTask({ ...base, fencingToken: lease.fencingToken + 1, seq: 6 });
  assert.equal(wrong.ok, false);
  assert.equal(wrong.error.code, 'LEASE_INVALID');
});

test('WS748 tamper execution audit -> trace integrity false + execute kế tiếp fail-closed', async (t) => {
  const { workspace, lease } = await claimed(t);
  const base = { workspacePath: workspace, taskId: 'EXEC-1', workerId: 'worker-a', leaseId: lease.leaseId, fencingToken: lease.fencingToken };
  const fail = await executeLeasedTask({ ...base, executor: async () => ({ ok: false, reason: 'BOOM' }) });
  assert.equal(fail.ok, false);
  const file = path.join(workspace, EXECUTION_AUDIT_DIRNAME, 'dispatch-intent-audit.jsonl');
  const lines = fs.readFileSync(file, 'utf8').trim().split('\n');
  const rec = JSON.parse(lines[0]);
  rec.meta.worker_id = 'tampered';
  lines[0] = JSON.stringify(rec);
  fs.writeFileSync(file, lines.join('\n') + '\n');
  const trace = buildTraceReport({ workspacePath: workspace, taskId: 'EXEC-1' });
  assert.equal(trace.report.integrity_ok, false);
  assert.equal(trace.report.audit.execution.verified, false);
  const d2 = await dispatchCreatedTask({ workspacePath: workspace, taskId: 'EXEC-1', workerId: 'worker-a', authorizeDispatch: allowFor });
  assert.equal(d2.ok, true, JSON.stringify(d2.error || {}));
  const counter = { calls: 0 };
  const r = await executeLeasedTask({
    ...base, leaseId: d2.dispatch.lease.leaseId, fencingToken: d2.dispatch.lease.fencingToken,
    executor: artifactExecutor(counter),
  });
  assert.equal(r.ok, false);
  assert.equal(r.error.code, 'EXECUTION_AUDIT_TAMPERED');
  assert.equal(counter.calls, 0);
});

test('WS748 CLI: mvp:execute không fixture fail-closed; --fixture-executor hoàn tất + mvp:heartbeat', async (t) => {
  const { workspace } = seed(t);
  const cli = path.join(ROOT, 'm0.5/project-control/local-task-dispatch.mjs');
  const run = (args) => spawnSync(process.execPath, [cli, ...args], { cwd: ROOT, encoding: 'utf8' });
  const disp = run(['--workspace', workspace, '--task-id', 'EXEC-1', '--worker', 'worker-a', '--fixture-allow', '--json']);
  assert.equal(disp.status, 0, disp.stderr);
  const lease = JSON.parse(disp.stdout).lease;
  const leaseArgs = ['--workspace', workspace, '--task-id', 'EXEC-1', '--worker', 'worker-a',
    '--lease-id', lease.leaseId, '--fencing-token', String(lease.fencingToken), '--json'];
  const hb = run(['heartbeat', ...leaseArgs, '--seq', '1']);
  assert.equal(hb.status, 0, hb.stderr);
  const noFixture = run(['execute', ...leaseArgs]);
  assert.equal(noFixture.status, 1);
  assert.match(noFixture.stderr, /EXECUTOR_NOT_CONFIGURED/);
  assert.equal(rowOf(workspace).state, 'CLAIMED');
  const done = run(['execute', ...leaseArgs, '--fixture-executor', '--request-id', 'exec-cli-1']);
  assert.equal(done.status, 0, done.stderr);
  const out = JSON.parse(done.stdout);
  assert.equal(out.board_state, 'DONE_VERIFIED');
  assert.equal(out.final_report.conclusion, 'DONE_VERIFIED');
  assert.equal(rowOf(workspace).state, 'DONE_VERIFIED');
  assert.ok(fs.existsSync(path.join(workspace, 'artifacts/EXEC-1-result.txt')));
});
