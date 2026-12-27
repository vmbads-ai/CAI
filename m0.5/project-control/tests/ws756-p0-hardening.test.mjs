// WS756: P0 hardening theo review Edison (11 mục). Phủ crash matrix,
// race/idempotency, lease takeover, phân quyền âm tính/thu hồi, evidence
// chống symlink/task khác, audit truncation/rollback + anchor, secret
// canary, UNKNOWN reconciliation, archive apply/restore khi crash.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { submitLocalTaskFile } from '../local-task-submit.mjs';
import {
  dispatchCreatedTask, buildTraceReport, executeLeasedTask, heartbeatLeasedTask,
  reconcileUnknownTask, validateAllow, redact,
} from '../local-task-dispatch.mjs';
import { appendIntentRecord, verifyIntentAuditStore, auditAnchor, verifyAgainstAnchor } from '../dispatch-intent-audit.mjs';
import { rotateArchives, restoreArchives } from '../archive-rotation.mjs';
import { TaskBoard } from '../task-board.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

function seed(t, over = {}) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'cai-ws756-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const workspace = path.join(base, 'ws');
  const file = path.join(base, 'task.json');
  fs.writeFileSync(file, JSON.stringify({
    task_id: 'P0-1', description: 'P0 hardening task', acceptance_criteria: 'evidence verified',
    task_class: 'LIGHT', request_id: 'req-p0-1', idempotency_key: 'idem-p0-1',
    approval_ref: 'owner-bundle', file_ownership: ['artifacts/P0-1-result.txt'], ...over,
  }));
  const r = submitLocalTaskFile({ taskPath: file, workspacePath: workspace });
  assert.equal(r.ok, true, JSON.stringify(r.error || {}));
  return { base, workspace: fs.realpathSync(workspace) };
}
const allowFor = (req) => ({
  decision: 'ALLOW', granted: true, decision_id: 'dec-p0',
  request_id: req.request_id, task_id: req.task_id, trace_id: req.trace_id,
  expires_at: new Date(Date.now() + 60000).toISOString(),
});
async function claimed(t, over = {}) {
  const s = seed(t, over);
  const d = await dispatchCreatedTask({ workspacePath: s.workspace, taskId: 'P0-1', workerId: 'worker-a', authorizeDispatch: allowFor });
  assert.equal(d.ok, true, JSON.stringify(d.error || {}));
  return { ...s, lease: d.dispatch.lease };
}
const rowOf = (ws) => new TaskBoard(path.join(ws, 'TASK-LEDGER.json')).load().tasks[0];
function goodExecutor(counter = { calls: 0 }) {
  return async (task, { workspace }) => {
    counter.calls += 1;
    const rel = `artifacts/${task.task_id}-result.txt`;
    const abs = path.join(workspace, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, `done ${task.task_id}\n`);
    return { ok: true, evidence: [{ path: rel, sha256: sha(fs.readFileSync(abs)) }],
      outputs: [`artifact:${rel}`], tests: [{ name: 'unit', ok: true }], note: 'ok' };
  };
}
const execArgs = (s, extra = {}) => ({
  workspacePath: s.workspace, taskId: 'P0-1', workerId: 'worker-a',
  leaseId: s.lease.leaseId, fencingToken: s.lease.fencingToken, ...extra,
});

// P0-6: phân quyền âm tính
test('WS756 ALLOW không ràng buộc/không hạn/hết hạn/sai task đều bị từ chối', async (t) => {
  const base = { decision: 'ALLOW', granted: true, decision_id: 'd1' };
  const ctx = { requestId: 'r1', taskId: 'P0-1', traceId: 'tr1' };
  assert.equal(validateAllow({ ...base }, ctx).reason, 'ALLOW_UNBOUND_REQUEST');
  assert.equal(validateAllow({ ...base, request_id: 'r1' }, ctx).reason, 'ALLOW_UNBOUND_TASK');
  assert.equal(validateAllow({ ...base, request_id: 'r1', task_id: 'P0-1' }, ctx).reason, 'ALLOW_UNBOUND_TRACE');
  assert.equal(validateAllow({ ...base, request_id: 'r1', task_id: 'P0-1', trace_id: 'tr1' }, ctx).reason, 'ALLOW_WITHOUT_EXPIRY');
  assert.equal(validateAllow({ ...base, request_id: 'r1', task_id: 'OTHER', trace_id: 'tr1', expires_at: new Date(Date.now() + 1000).toISOString() }, ctx).reason, 'ALLOW_TASK_MISMATCH');
  assert.equal(validateAllow({ ...base, request_id: 'r1', task_id: 'P0-1', trace_id: 'tr1', expires_at: new Date(Date.now() - 1000).toISOString() }, ctx).reason, 'ALLOW_EXPIRED');
  assert.equal(validateAllow({ ...base, request_id: 'r1', task_id: 'P0-1', trace_id: 'tr1', expires_at: new Date(Date.now() + 1000).toISOString() }, ctx).ok, true);
  // dispatch với ALLOW không ràng buộc không claim được
  const s = seed(t);
  const d = await dispatchCreatedTask({ workspacePath: s.workspace, taskId: 'P0-1', workerId: 'w',
    authorizeDispatch: () => ({ decision: 'ALLOW', granted: true, decision_id: 'x' }) });
  assert.equal(d.ok, false);
  assert.equal(rowOf(s.workspace).state, 'CREATED');
});

test('WS756 thu hồi quyền giữa execute -> UNKNOWN, không DONE_VERIFIED, reconcile RETRY chạy lại được', async (t) => {
  const s = await claimed(t);
  let calls = 0;
  const authorizer = (req) => { calls += 1; return calls === 1 ? allowFor(req) : { decision: 'NOT_GRANTED', reason: 'REVOKED' }; };
  const r = await executeLeasedTask(execArgs(s, { executor: goodExecutor(), authorizeDispatch: authorizer, executionRequestId: 'exec-revoke-1' }));
  assert.equal(r.ok, false);
  assert.equal(r.error.code, 'AUTHORIZATION_REVOKED');
  assert.equal(rowOf(s.workspace).state, 'UNKNOWN');
  const rec = reconcileUnknownTask({ workspacePath: s.workspace, taskId: 'P0-1', operator: 'op-1', decision: 'RETRY', reason: 'quyen da cap lai' });
  assert.equal(rec.ok, true, JSON.stringify(rec.error || {}));
  assert.equal(rowOf(s.workspace).state, 'READY');
  const d2 = await dispatchCreatedTask({ workspacePath: s.workspace, taskId: 'P0-1', workerId: 'worker-b', authorizeDispatch: allowFor });
  assert.equal(d2.ok, true);
  assert.ok(d2.dispatch.lease.fencingToken > s.lease.fencingToken);
  const r2 = await executeLeasedTask({ workspacePath: s.workspace, taskId: 'P0-1', workerId: 'worker-b',
    leaseId: d2.dispatch.lease.leaseId, fencingToken: d2.dispatch.lease.fencingToken,
    executor: goodExecutor(), authorizeDispatch: allowFor, executionRequestId: 'exec-revoke-2' });
  assert.equal(r2.ok, true, JSON.stringify(r2.error || {}));
  assert.equal(rowOf(s.workspace).state, 'DONE_VERIFIED');
});

// P0-5: lease takeover + worker cũ ghi muộn
test('WS756 lease hết hạn -> UNKNOWN; worker cũ heartbeat/execute/complete muộn đều bị chặn fencing', async (t) => {
  const s = seed(t);
  const d = await dispatchCreatedTask({ workspacePath: s.workspace, taskId: 'P0-1', workerId: 'worker-a', authorizeDispatch: allowFor, leaseMs: 30 });
  assert.equal(d.ok, true);
  await sleep(60);
  const board = new TaskBoard(path.join(s.workspace, 'TASK-LEDGER.json'));
  const rec = board.reconcileExpiredLeases({});
  assert.equal(rec.changes.length, 1);
  assert.equal(rowOf(s.workspace).state, 'UNKNOWN');
  const hb = heartbeatLeasedTask({ workspacePath: s.workspace, taskId: 'P0-1', workerId: 'worker-a',
    leaseId: d.dispatch.lease.leaseId, fencingToken: d.dispatch.lease.fencingToken });
  assert.equal(hb.ok, false);
  const ex = await executeLeasedTask({ workspacePath: s.workspace, taskId: 'P0-1', workerId: 'worker-a',
    leaseId: d.dispatch.lease.leaseId, fencingToken: d.dispatch.lease.fencingToken, executor: goodExecutor() });
  assert.equal(ex.ok, false);
  assert.notEqual(rowOf(s.workspace).state, 'DONE_VERIFIED');
});

// P0-4: race/idempotency
test('WS756 dispatch đồng thời cùng task chỉ 1 claim; execute trùng request chỉ 1 side effect', async (t) => {
  const s = seed(t);
  const [d1, d2] = await Promise.all([
    dispatchCreatedTask({ workspacePath: s.workspace, taskId: 'P0-1', workerId: 'worker-a', authorizeDispatch: allowFor }),
    dispatchCreatedTask({ workspacePath: s.workspace, taskId: 'P0-1', workerId: 'worker-b', authorizeDispatch: allowFor }),
  ]);
  assert.equal([d1, d2].filter(x => x.ok).length, 1, JSON.stringify([d1.error, d2.error]));
  const winner = d1.ok ? { w: 'worker-a', lease: d1.dispatch.lease } : { w: 'worker-b', lease: d2.dispatch.lease };
  const counter = { calls: 0 };
  const args = { workspacePath: s.workspace, taskId: 'P0-1', workerId: winner.w,
    leaseId: winner.lease.leaseId, fencingToken: winner.lease.fencingToken,
    executor: goodExecutor(counter), executionRequestId: 'exec-race-1' };
  const r1 = await executeLeasedTask(args);
  const r2 = await executeLeasedTask(args);
  assert.equal(r1.ok, true); assert.equal(r2.ok, true);
  assert.equal(r2.execution.idempotent_replay, true);
  assert.equal(counter.calls, 1);
});

test('WS756 audit append đồng thời nhiều tiến trình không fork chuỗi, trùng request bị chặn', async (t) => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'cai-ws756-audit-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const dir = path.join(base, 'audit');
  const script = `import { appendIntentRecord } from ${JSON.stringify(path.join(ROOT, 'm0.5/project-control/dispatch-intent-audit.mjs'))};
    const [dir, i] = process.argv.slice(2);
    const r = appendIntentRecord(dir, { intent_id: 'intent-' + i, request_id: 'req-' + i, task_id: 'T' });
    console.log(JSON.stringify(r.ok));`;
  const file = path.join(base, 'child.mjs'); fs.writeFileSync(file, script);
  const run = (i) => new Promise((resolve) => {
    const c = spawn(process.execPath, [file, dir, String(i)], { encoding: 'utf8' });
    let out = ''; c.stdout.on('data', d => { out += d; }); c.on('close', () => resolve(out.trim()));
  });
  const results = await Promise.all(Array.from({ length: 8 }, (_, i) => run(i)));
  assert.deepEqual(results, Array(8).fill('true'));
  const v = verifyIntentAuditStore(dir);
  assert.equal(v.ok, true, v.reason);
  assert.equal(v.record_count, 8);
  const dup = appendIntentRecord(dir, { intent_id: 'intent-x', request_id: 'req-0', task_id: 'T' });
  assert.equal(dup.ok, false); assert.equal(dup.reason, 'DUPLICATE_REQUEST_ID');
});

// P0-3 crash matrix + P0-8 audit integrity
test('WS756 crash matrix: intent không result, checkpoint mất/hỏng, truncation+rollback bị anchor phát hiện', async (t) => {
  const s = await claimed(t);
  const r = await executeLeasedTask(execArgs(s, { executor: goodExecutor(), executionRequestId: 'exec-crash-1' }));
  assert.equal(r.ok, true);
  const execDir = path.join(s.workspace, 'execution-audit');
  const anchor = auditAnchor(execDir);
  assert.equal(anchor.ok, true); assert.equal(anchor.record_count, 2);
  assert.equal(verifyAgainstAnchor(execDir, anchor).ok, true);
  // truncation: cắt record cuối + rollback checkpoint về trạng thái 1 record
  const recordsFile = path.join(execDir, 'dispatch-intent-audit.jsonl');
  const lines = fs.readFileSync(recordsFile, 'utf8').trim().split('\n');
  const first = JSON.parse(lines[0]);
  fs.writeFileSync(recordsFile, lines[0] + '\n');
  fs.writeFileSync(path.join(execDir, 'dispatch-intent-audit.checkpoint.json'), JSON.stringify({
    schema: 'cai-dispatch-intent-audit-checkpoint-v1', updated_at: new Date().toISOString(),
    last_record_id: first.record_id, last_hash: first.record_hash, record_count: 1,
    file_sha256: sha(Buffer.from(lines[0] + '\n')),
  }));
  assert.equal(verifyIntentAuditStore(execDir).ok, true, 'chuỗi tự verify xanh sau rollback (đây là lý do cần anchor)');
  const av = verifyAgainstAnchor(execDir, anchor);
  assert.equal(av.ok, false); assert.equal(av.reason, 'AUDIT_TRUNCATED_VS_ANCHOR');
  // trace vẫn liệt kê intent thiếu result để đối soát
  const trace = buildTraceReport({ workspacePath: s.workspace, taskId: 'P0-1' });
  assert.equal(trace.ok, true);
  assert.ok(trace.report.audit.execution.unknown_needs_reconcile.length >= 1);
  assert.ok(trace.report.audit_anchors.execution.record_count >= 1);
  // checkpoint mất -> verify fail-closed
  fs.rmSync(path.join(execDir, 'dispatch-intent-audit.checkpoint.json'));
  assert.equal(verifyIntentAuditStore(execDir).ok, false);
});

test('WS756 crash giữa execute (timeout) -> UNKNOWN + reconcile FAIL có audit quyết định', async (t) => {
  const s = await claimed(t);
  const slow = async () => { await sleep(300); return { ok: true, evidence: [], outputs: [], tests: [] }; };
  const r = await executeLeasedTask(execArgs(s, { executor: slow, timeoutMs: 40, executionRequestId: 'exec-timeout-1' }));
  assert.equal(r.ok, false); assert.equal(rowOf(s.workspace).state, 'UNKNOWN');
  const bad = reconcileUnknownTask({ workspacePath: s.workspace, taskId: 'P0-1', operator: '', decision: 'FAIL', reason: '' });
  assert.equal(bad.ok, false);
  const rec = reconcileUnknownTask({ workspacePath: s.workspace, taskId: 'P0-1', operator: 'op-2', decision: 'FAIL', reason: 'executor treo, khong co evidence' });
  assert.equal(rec.ok, true); assert.equal(rowOf(s.workspace).state, 'FAILED');
  const trace = buildTraceReport({ workspacePath: s.workspace, taskId: 'P0-1' });
  assert.ok(trace.report.timeline.some(e => e.meta?.decision === 'FAIL' || e.kind === 'UNKNOWN_RECONCILED' || JSON.stringify(e).includes('UNKNOWN_RECONCILED')));
  // reconcile lần hai bị chặn vì không còn UNKNOWN
  assert.equal(reconcileUnknownTask({ workspacePath: s.workspace, taskId: 'P0-1', operator: 'op-2', decision: 'RETRY', reason: 'x' }).ok, false);
});

// P0-7 evidence
test('WS756 evidence symlink ra ngoài, artifacts task khác, test fail, file rỗng đều fail-closed', async (t) => {
  const cases = [
    ['symlink', async (task, { workspace }) => {
      const outside = path.join(path.dirname(workspace), 'outside.txt');
      fs.writeFileSync(outside, 'secret-ish\n');
      fs.mkdirSync(path.join(workspace, 'artifacts'), { recursive: true });
      fs.symlinkSync(outside, path.join(workspace, 'artifacts/P0-1-result.txt'));
      return { ok: true, evidence: [{ path: 'artifacts/P0-1-result.txt', sha256: sha(fs.readFileSync(outside)) }],
        outputs: [], tests: [{ name: 'unit', ok: true }] };
    }],
    ['other-task', async (task, { workspace }) => {
      const rel = 'artifacts/OTHER-9-result.txt'; const abs = path.join(workspace, rel);
      fs.mkdirSync(path.dirname(abs), { recursive: true }); fs.writeFileSync(abs, 'done\n');
      return { ok: true, evidence: [{ path: rel, sha256: sha(fs.readFileSync(abs)) }],
        outputs: [], tests: [{ name: 'unit', ok: true }] };
    }],
    ['tests-fail', async (task, { workspace }) => {
      const rel = 'artifacts/P0-1-result.txt'; const abs = path.join(workspace, rel);
      fs.mkdirSync(path.dirname(abs), { recursive: true }); fs.writeFileSync(abs, 'done\n');
      return { ok: true, evidence: [{ path: rel, sha256: sha(fs.readFileSync(abs)) }],
        outputs: [], tests: [{ name: 'unit', ok: false }] };
    }],
    ['empty', async (task, { workspace }) => {
      const rel = 'artifacts/P0-1-result.txt'; const abs = path.join(workspace, rel);
      fs.mkdirSync(path.dirname(abs), { recursive: true }); fs.writeFileSync(abs, '');
      return { ok: true, evidence: [{ path: rel, sha256: sha(Buffer.alloc(0)) }],
        outputs: [], tests: [{ name: 'unit', ok: true }] };
    }],
  ];
  for (const [name, executor] of cases) {
    const s = await claimed(t);
    const r = await executeLeasedTask(execArgs(s, { executor, executionRequestId: `exec-ev-${name}` }));
    assert.equal(r.ok, false, `${name} phải fail-closed`);
    assert.notEqual(rowOf(s.workspace).state, 'DONE_VERIFIED', name);
  }
});

// P0-9 secret canary
test('WS756 secret canary không xuất hiện nguyên văn trong trace/final report/audit', async (t) => {
  const canary = 'sk-CANARYws756secret1234567890';
  const s = await claimed(t, { description: `task ${canary}` });
  const executor = async (task, { workspace }) => {
    const rel = 'artifacts/P0-1-result.txt'; const abs = path.join(workspace, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true }); fs.writeFileSync(abs, 'done\n');
    return { ok: true, evidence: [{ path: rel, sha256: sha(fs.readFileSync(abs)) }],
      outputs: [`log ${canary}`], tests: [{ name: `t ${canary}`, ok: true }], note: `note ${canary}` };
  };
  const r = await executeLeasedTask(execArgs(s, { executor, executionRequestId: 'exec-canary-1' }));
  assert.equal(r.ok, true, JSON.stringify(r.error || {}));
  assert.equal(JSON.stringify(r).includes(canary), false);
  const trace = buildTraceReport({ workspacePath: s.workspace, taskId: 'P0-1' });
  assert.equal(JSON.stringify(trace).includes(canary), false);
  for (const d of ['intake-audit', 'dispatch-audit', 'execution-audit']) {
    const f = path.join(s.workspace, d, 'dispatch-intent-audit.jsonl');
    if (fs.existsSync(f)) assert.equal(fs.readFileSync(f, 'utf8').includes(canary), false, d);
  }
  assert.equal(redact(`x ${canary} AKIAIOSFODNN7EXAMPLE`).includes('AKIA'), false);
});

// P0-11 archive
test('WS756 archive apply crash giữa chừng rollback; restore verify hash 100%; manifest lệch fail-closed', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cai-ws756-arch-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const mk = (name, content, ageMs) => {
    fs.writeFileSync(path.join(dir, name), content);
    fs.writeFileSync(path.join(dir, name.replace(/\.tar\.zst$/, '.sha256')), `${sha(Buffer.from(content))}  ${name}\n`);
    const when = new Date(Date.now() - ageMs); fs.utimesSync(path.join(dir, name), when, when);
  };
  mk('supervisor-state-20261220T000000.tar.zst', 'old-1', 3000);
  mk('supervisor-state-20261221T000000.tar.zst', 'old-2', 2000);
  mk('supervisor-state-20261222T000000.tar.zst', 'new-3', 1000);
  // crash/disk-full ở rename thứ hai -> rollback toàn bộ
  let n = 0;
  const crash = rotateArchives(dir, { keepPerGroup: 1, apply: true,
    renameImpl: (a, b) => { n += 1; if (n === 3) throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' }); fs.renameSync(a, b); } });
  assert.equal(crash.ok, false);
  assert.equal(fs.readdirSync(dir).filter(x => x.endsWith('.tar.zst')).length, 3, 'rollback đưa mọi archive về chỗ cũ');
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'archive-rotation-manifest.json'), 'utf8'));
  assert.equal(manifest.status, 'ROLLED_BACK');
  // apply thật rồi restore
  const applied = rotateArchives(dir, { keepPerGroup: 1, apply: true });
  assert.equal(applied.ok, true); assert.equal(applied.moved.length, 2);
  const dry = restoreArchives(dir, {});
  assert.equal(dry.restored.length, 2);
  const restored = restoreArchives(dir, { apply: true });
  assert.equal(restored.ok, true);
  for (const r of restored.restored) assert.equal(sha(fs.readFileSync(path.join(dir, r.name))), r.sha256);
  // hash lệch -> restore/rotate fail-closed
  fs.appendFileSync(path.join(dir, 'supervisor-state-20261220T000000.tar.zst'), 'tamper'); const old = new Date(Date.now() - 3000); fs.utimesSync(path.join(dir, 'supervisor-state-20261220T000000.tar.zst'), old, old);
  const again = rotateArchives(dir, { keepPerGroup: 1, apply: true });
  assert.equal(again.ok, false); assert.equal(again.error.code, 'HASH_NOT_VERIFIED');
});
