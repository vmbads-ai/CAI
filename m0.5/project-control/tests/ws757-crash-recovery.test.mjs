// WS757: crash thật kill -9 giữa execute -> audit/lease/recovery.
// Child process chạy executeLeasedTask với executor treo; parent gửi
// SIGKILL (không cleanup, không result audit), rồi kiểm chứng:
// board không DONE, audit chain verified + dangling intent hiện rõ,
// lease hết hạn -> mvp:recover sweep sang UNKNOWN (có audit),
// operator reconcile RETRY -> dispatch lại fencing mới -> DONE_VERIFIED,
// worker cũ (fencing cũ) không complete được. Recover idempotent.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { submitLocalTaskFile } from '../local-task-submit.mjs';
import {
  dispatchCreatedTask, executeLeasedTask, buildTraceReport,
  recoverCrashedTasks, reconcileUnknownTask, EXECUTION_AUDIT_DIRNAME,
} from '../local-task-dispatch.mjs';
import { verifyIntentAuditStore, reconcileIntentAuditStore } from '../dispatch-intent-audit.mjs';
import { TaskBoard } from '../task-board.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const PC = path.join(ROOT, 'm0.5/project-control');
const sha256File = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

function seed(t) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'cai-ws757-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const workspace = path.join(base, 'ws');
  const file = path.join(base, 'task.json');
  fs.writeFileSync(file, JSON.stringify({
    task_id: 'CRASH-1', description: 'Crash recovery task',
    acceptance_criteria: 'Recovered and done verified with evidence',
    task_class: 'LIGHT', request_id: 'req-crash-1', idempotency_key: 'idem-crash-1',
    approval_ref: 'owner-bundle-2026-12-23', file_ownership: ['artifacts/CRASH-1-result.txt'],
  }));
  const r = submitLocalTaskFile({ taskPath: file, workspacePath: workspace });
  assert.equal(r.ok, true, JSON.stringify(r.error || {}));
  return { base, workspace: fs.realpathSync(workspace) };
}
const allowFor = (req) => ({
  decision: 'ALLOW', granted: true, decision_id: 'dec-crash-1',
  request_id: req.request_id, task_id: req.task_id, trace_id: req.trace_id,
  expires_at: new Date(Date.now() + 60000).toISOString(),
});
const rowOf = (workspace) => new TaskBoard(path.join(workspace, 'TASK-LEDGER.json')).load().tasks[0];

test('WS757 kill -9 giữa execute: audit verified + dangling intent, recover -> UNKNOWN, reconcile RETRY -> DONE_VERIFIED fencing mới', async (t) => {
  const { base, workspace } = seed(t);
  const d = await dispatchCreatedTask({
    workspacePath: workspace, taskId: 'CRASH-1', workerId: 'worker-a',
    authorizeDispatch: allowFor, leaseMs: 1200,
  });
  assert.equal(d.ok, true, JSON.stringify(d.error || {}));
  const lease = d.dispatch.lease;

  // Child: executor ghi marker rồi treo vô hạn; heartbeat tắt bằng
  // leaseMs dài trong execute? Không: leaseMs ngắn để hết hạn sau crash,
  // heartbeatMs lớn để child không gia hạn trước khi bị giết.
  const marker = path.join(base, 'executor-started.txt');
  const childScript = path.join(base, 'child.mjs');
  fs.writeFileSync(childScript, `
import fs from 'node:fs';
import { executeLeasedTask } from ${JSON.stringify(path.join(PC, 'local-task-dispatch.mjs'))};
const [workspace, leaseId, fencing] = process.argv.slice(2);
const executor = async () => {
  fs.writeFileSync(${JSON.stringify(marker)}, 'started');
  setInterval(() => {}, 1000); await new Promise(() => {}); // treo có handle: mô phỏng worker đang chạy dở
};
await executeLeasedTask({
  workspacePath: workspace, taskId: 'CRASH-1', workerId: 'worker-a',
  leaseId, fencingToken: Number(fencing), executor,
  leaseMs: 1200, heartbeatMs: 60000, executionRequestId: 'exec-crash-1',
});
`);
  const child = spawn(process.execPath,
    [childScript, workspace, lease.leaseId, String(lease.fencingToken)],
    { cwd: ROOT, stdio: 'ignore' });
  const exited = new Promise(r => child.on('exit', (code, signal) => r({ code, signal })));
  for (let i = 0; i < 100 && !fs.existsSync(marker); i++) await sleep(50);
  assert.ok(fs.existsSync(marker), 'executor must start before kill');
  child.kill('SIGKILL'); // kill -9 thật: không handler, không cleanup
  const { signal } = await exited;
  assert.equal(signal, 'SIGKILL');

  // Sau crash: không DONE, còn RUNNING, audit chain nguyên vẹn nhưng
  // intent execute không có result (dangling) -> hiện rõ để đối soát.
  assert.equal(rowOf(workspace).state, 'RUNNING');
  const auditDir = path.join(workspace, EXECUTION_AUDIT_DIRNAME);
  const verify = verifyIntentAuditStore(auditDir);
  assert.equal(verify.ok, true, JSON.stringify(verify));
  const dangling = reconcileIntentAuditStore(auditDir).unknown_needs_reconcile || [];
  assert.equal(dangling.length, 1, JSON.stringify(dangling));
  const trace1 = buildTraceReport({ workspacePath: workspace, taskId: 'CRASH-1' });
  assert.equal(trace1.report.integrity_ok, true);
  assert.equal(trace1.report.audit.execution.unknown_needs_reconcile.length, 1);

  // Recover trước khi lease hết hạn: không cướp lease còn sống.
  const early = recoverCrashedTasks({ workspacePath: workspace, operator: 'operator-1' });
  assert.equal(early.ok, true, JSON.stringify(early.error || {}));
  assert.equal(early.recovery.recovered_count, 0);
  assert.equal(rowOf(workspace).state, 'RUNNING');

  // Chờ lease hết hạn thật rồi recover: RUNNING -> UNKNOWN + audit.
  await sleep(1400);
  const rec = recoverCrashedTasks({ workspacePath: workspace, operator: 'operator-1' });
  assert.equal(rec.ok, true, JSON.stringify(rec.error || {}));
  assert.equal(rec.recovery.recovered_count, 1);
  assert.equal(rec.recovery.recovered[0].next_state, 'UNKNOWN');
  assert.equal(rec.recovery.dangling_intents.length, 1);
  assert.equal(rec.recovery.audit.verified, true);
  assert.equal(rowOf(workspace).state, 'UNKNOWN');
  assert.equal(rowOf(workspace).owner, null);
  assert.ok(rowOf(workspace).history.some(h => h.event === 'LEASE_EXPIRED_RECONCILED'));

  // Idempotent: recover lần nữa không đổi gì.
  const again = recoverCrashedTasks({ workspacePath: workspace, operator: 'operator-1' });
  assert.equal(again.ok, true);
  assert.equal(again.recovery.recovered_count, 0);
  assert.equal(rowOf(workspace).state, 'UNKNOWN');

  // Worker cũ với fencing cũ không execute/complete được nữa.
  let oldCalls = 0;
  const oldTry = await executeLeasedTask({
    workspacePath: workspace, taskId: 'CRASH-1', workerId: 'worker-a',
    leaseId: lease.leaseId, fencingToken: lease.fencingToken,
    executor: async () => { oldCalls += 1; return { ok: true, evidence: [] }; },
    executionRequestId: 'exec-crash-old-retry',
  });
  assert.equal(oldTry.ok, false);
  assert.equal(oldCalls, 0);

  // Operator reconcile RETRY -> READY -> dispatch fencing mới -> DONE.
  const recon = reconcileUnknownTask({
    workspacePath: workspace, taskId: 'CRASH-1', operator: 'operator-1',
    decision: 'RETRY', reason: 'kill -9 verified, safe to retry',
  });
  assert.equal(recon.ok, true, JSON.stringify(recon.error || {}));
  assert.equal(rowOf(workspace).state, 'READY');
  const d2 = await dispatchCreatedTask({
    workspacePath: workspace, taskId: 'CRASH-1', workerId: 'worker-b', authorizeDispatch: allowFor,
  });
  assert.equal(d2.ok, true, JSON.stringify(d2.error || {}));
  assert.ok(d2.dispatch.lease.fencingToken > lease.fencingToken, 'fencing must increase');
  const done = await executeLeasedTask({
    workspacePath: workspace, taskId: 'CRASH-1', workerId: 'worker-b',
    leaseId: d2.dispatch.lease.leaseId, fencingToken: d2.dispatch.lease.fencingToken,
    executor: async (task, { workspace: ws }) => {
      const rel = `artifacts/${task.task_id}-result.txt`;
      fs.mkdirSync(path.join(ws, 'artifacts'), { recursive: true });
      fs.writeFileSync(path.join(ws, rel), 'recovered\n');
      return { ok: true, evidence: [{ path: rel, sha256: sha256File(path.join(ws, rel)) }], outputs: [], tests: [{ name: 'unit', ok: true }] };
    },
    executionRequestId: 'exec-crash-2',
  });
  assert.equal(done.ok, true, JSON.stringify(done.error || {}));
  assert.equal(rowOf(workspace).state, 'DONE_VERIFIED');
  const trace2 = buildTraceReport({ workspacePath: workspace, taskId: 'CRASH-1' });
  assert.equal(trace2.report.integrity_ok, true);
  assert.equal(trace2.report.final_reports.length, 1);
});

test('WS757 recover fail-closed: thiếu operator / audit tamper thì không đổi board; CLI mvp:recover', async (t) => {
  const { workspace } = seed(t);
  const d = await dispatchCreatedTask({
    workspacePath: workspace, taskId: 'CRASH-1', workerId: 'worker-a',
    authorizeDispatch: allowFor, leaseMs: 50,
  });
  assert.equal(d.ok, true);
  await sleep(80);
  const noOp = recoverCrashedTasks({ workspacePath: workspace });
  assert.equal(noOp.ok, false);
  assert.equal(rowOf(workspace).state, 'CLAIMED');

  const cli = path.join(PC, 'local-task-dispatch.mjs');
  const run = spawnSync(process.execPath,
    [cli, 'recover', '--workspace', workspace, '--operator', 'operator-cli', '--json'],
    { cwd: ROOT, encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(JSON.parse(run.stdout).recovered_count, 1);
  assert.equal(rowOf(workspace).state, 'UNKNOWN');

  // Tamper audit -> recover fail-closed, board giữ nguyên.
  const file = path.join(workspace, EXECUTION_AUDIT_DIRNAME, 'dispatch-intent-audit.jsonl');
  const lines = fs.readFileSync(file, 'utf8').trim().split('\n');
  const rec0 = JSON.parse(lines[0]);
  rec0.meta = { ...(rec0.meta || {}), operator: 'tampered' };
  lines[0] = JSON.stringify(rec0);
  fs.writeFileSync(file, lines.join('\n') + '\n');
  const tampered = recoverCrashedTasks({ workspacePath: workspace, operator: 'operator-1' });
  assert.equal(tampered.ok, false);
  assert.match(tampered.error.code, /AUDIT_TAMPERED/);
  assert.equal(rowOf(workspace).state, 'UNKNOWN');
});
