// CAI-WORK-776 — file ownership enforcement, fencing & reassignment safety.
// Proves: (1) claim-time FILE_OWNERSHIP_CONFLICT gate (atomic under the
// board lock), (2) ownership frees on release/complete/recovery,
// (3) stale worker fencing rejected after reassignment,
// (4) multi-process contention serializes via the gate with exactly-once
// execution. Filesystem-level writes by a rogue executor are NOT fenced
// (documented limitation in the WS776 report) — ledger truth is.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { decomposeRequirements } from '../batch-workorder.mjs';
import { createBatchLedger, openBatchBoard, loadBatchLedger, reconcileBatch, verifyBatch } from '../batch-ledger.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const sha256 = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const sleepMs = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

function tmp(t, prefix = 'ws776-own-') {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
}
function ledgerWith(t, dir, batchId, reqs) {
  const { tasks } = decomposeRequirements(reqs, { batchId });
  const ledgerPath = path.join(dir, `${batchId}-ledger.json`);
  createBatchLedger(ledgerPath, { batchId, requirements: reqs, tasks });
  return { ledgerPath, board: openBatchBoard(ledgerPath), tasks };
}
function completeWithEvidence(board, dir, taskId, lease, owner) {
  const task = board.load().tasks.find((x) => x.task_id === taskId);
  const rel = (task.file_ownership && task.file_ownership[0]) || `out/${taskId}.txt`;
  const abs = path.join(dir, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, `${taskId} done\n`);
  return board.complete(taskId, { owner, leaseId: lease.leaseId, fencingToken: lease.fencingToken, evidence: [{ path: rel, sha256: sha256(abs) }], outputs: [rel] });
}

test('WS776-F1 ownership conflict blocks concurrent claim; completes frees the file', (t) => {
  const dir = tmp(t);
  const reqs = [
    { id: 'R1', text: 'first writer', depends_on: [], command: null, file_ownership: ['out/shared.txt'], acceptance: null },
    { id: 'R2', text: 'second writer same file', depends_on: [], command: null, file_ownership: ['out/shared.txt'], acceptance: null },
    { id: 'R3', text: 'other file', depends_on: [], command: null, file_ownership: ['out/other.txt'], acceptance: null },
  ];
  const { board, tasks } = ledgerWith(t, dir, 'WS776-F1', reqs);
  const [t1, t2, t3] = tasks.map((x) => x.task_id);
  const c1 = board.claim(t1, { owner: 'w-a', machine: 'MACBOX', leaseMs: 60000 });
  assert.equal(c1.ok, true);
  const ev2 = board.evaluateTask(t2, { machine: 'MACBOX' });
  assert.equal(ev2.ok, false);
  assert.ok(ev2.reasons.some((r) => r.startsWith('FILE_OWNERSHIP_CONFLICT:out/shared.txt:')), JSON.stringify(ev2.reasons));
  const c2blocked = board.claim(t2, { owner: 'w-b', machine: 'MACBOX', leaseMs: 60000 });
  assert.equal(c2blocked.ok, false);
  assert.equal(c2blocked.reason, 'NOT_ELIGIBLE');
  // Distinct file is unaffected by the conflict.
  const ev3 = board.evaluateTask(t3, { machine: 'MACBOX' });
  assert.equal(ev3.ok, true, JSON.stringify(ev3.reasons));
  // Completion of holder frees the file.
  const done1 = completeWithEvidence(board, dir, t1, c1.lease, 'w-a');
  assert.equal(done1.ok, true);
  assert.equal(board.evaluateTask(t2, { machine: 'MACBOX' }).ok, true);
  const c2 = board.claim(t2, { owner: 'w-b', machine: 'MACBOX', leaseMs: 60000 });
  assert.equal(c2.ok, true);
});

test('WS776-F2 release frees ownership; empty ownership is never gated', (t) => {
  const dir = tmp(t);
  const reqs = [
    { id: 'R1', text: 'holder', depends_on: [], command: null, file_ownership: ['out/x.txt'], acceptance: null },
    { id: 'R2', text: 'waiter', depends_on: [], command: null, file_ownership: ['out/x.txt'], acceptance: null },
    { id: 'R3', text: 'unowned a', depends_on: [], command: null, file_ownership: [], acceptance: null },
    { id: 'R4', text: 'unowned b', depends_on: [], command: null, file_ownership: [], acceptance: null },
  ];
  const { board, tasks } = ledgerWith(t, dir, 'WS776-F2', reqs);
  const [t1, t2, t3, t4] = tasks.map((x) => x.task_id);
  // Unowned tasks never conflict with anything.
  assert.equal(board.evaluateTask(t3, { machine: 'MACBOX' }).ok, true);
  assert.equal(board.evaluateTask(t4, { machine: 'MACBOX' }).ok, true);
  const c1 = board.claim(t1, { owner: 'w-a', machine: 'MACBOX', leaseMs: 60000 });
  assert.equal(c1.ok, true);
  assert.equal(board.evaluateTask(t2, { machine: 'MACBOX' }).ok, false);
  const wrongRelease = board.release(t1, { owner: 'w-b', leaseId: c1.lease.leaseId, fencingToken: c1.lease.fencingToken, reason: 'steal' });
  assert.equal(wrongRelease.ok, false);
  assert.equal(wrongRelease.reason, 'FENCING_MISMATCH');
  const rel = board.release(t1, { owner: 'w-a', leaseId: c1.lease.leaseId, fencingToken: c1.lease.fencingToken, reason: 'done-ish' });
  assert.equal(rel.ok, true);
  assert.equal(board.evaluateTask(t2, { machine: 'MACBOX' }).ok, true);
});

test('WS776-F3 expiry + recovery: stale worker fencing rejected after reassignment', async (t) => {
  const dir = tmp(t);
  const reqs = [
    { id: 'R1', text: 'crashy task', depends_on: [], command: null, file_ownership: ['out/y.txt'], acceptance: null },
    { id: 'R2', text: 'same file waiter', depends_on: [], command: null, file_ownership: ['out/y.txt'], acceptance: null },
  ];
  const { ledgerPath, board, tasks } = ledgerWith(t, dir, 'WS776-F3', reqs);
  const [t1, t2] = tasks.map((x) => x.task_id);
  const c1 = board.claim(t1, { owner: 'stale-w', machine: 'MACBOX', leaseMs: 80 });
  assert.equal(c1.ok, true);
  sleepMs(160); // lease expires
  const hb = board.heartbeat(t1, { owner: 'stale-w', leaseId: c1.lease.leaseId, fencingToken: c1.lease.fencingToken, leaseMs: 60000 });
  assert.equal(hb.ok, false);
  assert.equal(hb.reason, 'LEASE_EXPIRED');
  // Ownership still held (state CLAIMED) until reconciliation recovers it.
  assert.equal(board.evaluateTask(t2, { machine: 'MACBOX' }).ok, false);
  const rec = reconcileBatch(ledgerPath, { recover: true });
  assert.deepEqual(rec.recovered, [t1]);
  // Reassignment: new worker claims with a strictly higher fencing token.
  const c2 = board.claim(t1, { owner: 'fresh-w', machine: 'MACBOX', leaseMs: 60000 });
  assert.equal(c2.ok, true);
  assert.ok(c2.lease.fencingToken > c1.lease.fencingToken, `tokens ${c1.lease.fencingToken} -> ${c2.lease.fencingToken}`);
  // Stale worker can no longer heartbeat / complete / release.
  assert.equal(board.heartbeat(t1, { owner: 'stale-w', leaseId: c1.lease.leaseId, fencingToken: c1.lease.fencingToken, leaseMs: 60000 }).reason, 'FENCING_MISMATCH');
  assert.equal(board.complete(t1, { owner: 'stale-w', leaseId: c1.lease.leaseId, fencingToken: c1.lease.fencingToken, evidence: [{ path: 'out/y.txt', sha256: '0'.repeat(64) }] }).reason, 'FENCING_MISMATCH');
  assert.equal(board.release(t1, { owner: 'stale-w', leaseId: c1.lease.leaseId, fencingToken: c1.lease.fencingToken }).reason, 'FENCING_MISMATCH');
  // Rightful owner completes; the file waiter is then free.
  const done = completeWithEvidence(board, dir, t1, c2.lease, 'fresh-w');
  assert.equal(done.ok, true);
  assert.equal(board.evaluateTask(t2, { machine: 'MACBOX' }).ok, true);
  const ledger = loadBatchLedger(ledgerPath);
  const crashed = ledger.tasks.find((x) => x.task_id === t1);
  assert.equal(crashed.attempt_count, 2, 'crashed attempt stayed counted');
});

test('WS776-F4 multi-process ownership contention serializes with exactly-once execution', { timeout: 120000 }, async (t) => {
  const dir = tmp(t, 'ws776-multi-');
  const reqs = [
    { id: 'R1', text: 'writer A', depends_on: [], command: null, file_ownership: ['out/shared.txt'], acceptance: null },
    { id: 'R2', text: 'writer B', depends_on: [], command: null, file_ownership: ['out/shared.txt'], acceptance: null },
  ];
  const { tasks } = decomposeRequirements(reqs, { batchId: 'WS776-F4' });
  const ledgerPath = path.join(dir, 'WS776-F4-ledger.json');
  createBatchLedger(ledgerPath, { batchId: 'WS776-F4', requirements: reqs, tasks });
  const workerSrc = `
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
const { runBatch } = await import(${JSON.stringify('file://' + path.join(ROOT, 'm0.5/project-control/batch-engine.mjs'))});
const [ledgerPath, owner] = process.argv.slice(2);
const ledgerDir = path.dirname(ledgerPath);
const sha256 = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const executor = async (task) => {
  const marker = path.join(ledgerDir, 'claims', task.task_id + '.marker');
  fs.mkdirSync(path.dirname(marker), { recursive: true });
  try { fs.writeFileSync(marker, owner + '\\n', { flag: 'wx' }); }
  catch (e) { if (e?.code === 'EEXIST') return { ok: false, reason: 'DOUBLE_CLAIM_DETECTED', outputs: [] }; throw e; }
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500);
  const rel = task.file_ownership[0];
  const abs = path.join(ledgerDir, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, task.task_id + ' by ' + owner + '\\n');
  return { ok: true, evidence: [{ path: rel, sha256: sha256(abs) }], outputs: [rel] };
};
const run = await runBatch({ ledgerPath, executor, concurrency: 1, maxAttempts: 3, leaseMs: 60000, owner, machine: 'MACBOX' });
console.log(JSON.stringify({ owner, conclusion: run.verification.conclusion, stats: run.stats }));
`;
  const workerPath = path.join(dir, 'worker.mjs');
  fs.writeFileSync(workerPath, workerSrc);
  const spawnWorker = (owner) => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [workerPath, ledgerPath, owner], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, out, err }));
  });
  const first = await Promise.all([spawnWorker('mp-w1'), spawnWorker('mp-w2')]);
  assert.ok(first.every((r) => r.code === 0), first.map((r) => r.err).join('\n'));
  // A worker that lost the ownership race exits its loop with the task
  // still READY; a drain pass by a fresh identity completes it.
  let v = verifyBatch(ledgerPath);
  if (v.conclusion !== 'DONE_VERIFIED') {
    const drain = await spawnWorker('mp-w2-drain');
    assert.equal(drain.code, 0, drain.err);
    v = verifyBatch(ledgerPath);
  }
  assert.equal(v.conclusion, 'DONE_VERIFIED');
  assert.equal(v.requirements_verified, 2);
  const ledger = loadBatchLedger(ledgerPath);
  assert.ok(ledger.tasks.every((x) => x.attempt_count === 1), 'each task executed exactly once');
  const markers = fs.readdirSync(path.join(dir, 'claims'));
  assert.equal(markers.length, 2, 'exactly one execution marker per task');
  const byCompletion = [...ledger.tasks].sort((a, b) => String(a.completed_at).localeCompare(String(b.completed_at)));
  const lastTask = byCompletion[byCompletion.length - 1];
  const finalContent = fs.readFileSync(path.join(dir, 'out/shared.txt'), 'utf8');
  assert.ok(finalContent.startsWith(lastTask.task_id), `final content '${finalContent.trim()}' belongs to last completer ${lastTask.task_id}`);
});
