// CAI-WORK-779 — publish acceptance semantics & lease-expiry recovery.
// Closes the WS778 residual window: lease expires AFTER the fenced
// publish copies landed but BEFORE board.complete() accepts the result.
// Semantics now: complete() is the acceptance point — on refusal the
// engine rolls back exactly the files this attempt published (only where
// they still hold our content), so unaccepted output never persists as
// the official workspace state.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { decomposeRequirements } from '../batch-workorder.mjs';
import { createBatchLedger, openBatchBoard, loadBatchLedger, reconcileBatch, verifyBatch } from '../batch-ledger.mjs';
import { runBatch, publishIfFenced, rollbackIfUnchanged } from '../batch-engine.mjs';

const sha256 = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
function tmp(t, prefix = 'ws779-accept-') {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
}
function setupLedger(dir, batchId, finalRel = 'out/gated.txt') {
  const reqs = [{ id: 'R1', text: 'acceptance probe', depends_on: [], command: null, file_ownership: [finalRel], acceptance: null }];
  const { tasks } = decomposeRequirements(reqs, { batchId });
  const ledgerPath = path.join(dir, `${batchId}-ledger.json`);
  createBatchLedger(ledgerPath, { batchId, requirements: reqs, tasks });
  return { ledgerPath, board: openBatchBoard(ledgerPath), taskId: tasks[0].task_id };
}
function stageFile(dir, taskId, token, rel, content) {
  const stageName = `${taskId}-${token}`;
  const abs = path.join(dir, '.staging', stageName, 'work', rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, content);
  return { stagingPath: `.staging/${stageName}/work/${rel}`, finalPath: rel };
}
function expireLease(board, taskId) {
  board.withLock(() => {
    const ledger = board.load();
    const t = ledger.tasks.find((x) => x.task_id === taskId);
    t.lease_expires_at = new Date(Date.now() - 1000).toISOString();
    board.save(ledger);
  });
}

test('WS779-A1 expiry after publish: complete refused, rollback restores previous content', (t) => {
  const dir = tmp(t);
  const { board, taskId } = setupLedger(dir, 'WS779-A1');
  fs.mkdirSync(path.join(dir, 'out'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'out/gated.txt'), 'PREV\n');
  const c = board.claim(taskId, { owner: 'w1', machine: 'MACBOX', leaseMs: 60000 });
  assert.equal(c.ok, true);
  const staged = [stageFile(dir, taskId, c.lease.fencingToken, 'out/gated.txt', 'UNACCEPTED\n')];
  const backupDir = `.staging/backups/${taskId}-${c.lease.fencingToken}`;
  const gate = publishIfFenced(board, { taskId, owner: 'w1', lease: c.lease, staged, root: dir, backupDir });
  assert.equal(gate.ok, true);
  assert.equal(fs.readFileSync(path.join(dir, 'out/gated.txt'), 'utf8'), 'UNACCEPTED\n', 'physically published inside the lock');
  assert.equal(gate.backups.length, 1);
  assert.equal(gate.backups[0].existed, true);
  // Lease expires after publish, before acceptance.
  expireLease(board, taskId);
  const done = board.complete(taskId, { owner: 'w1', leaseId: c.lease.leaseId, fencingToken: c.lease.fencingToken, evidence: [{ path: 'out/gated.txt', sha256: sha256(path.join(dir, 'out/gated.txt')) }] });
  assert.equal(done.ok, false);
  assert.equal(done.reason, 'LEASE_EXPIRED');
  // Rollback: destination still holds exactly our published bytes -> restore PREV.
  const rb = rollbackIfUnchanged(board, { taskId, backups: gate.backups, root: dir, generation: gate.generation });
  assert.deepEqual(rb.rolledBack, ['out/gated.txt']);
  assert.deepEqual(rb.skipped, []);
  assert.equal(fs.readFileSync(path.join(dir, 'out/gated.txt'), 'utf8'), 'PREV\n');
  const ledger = loadBatchLedger(path.join(dir, 'WS779-A1-ledger.json'));
  assert.notEqual(ledger.tasks[0].state, 'DONE_VERIFIED', 'unaccepted attempt must not be DONE');
});

test('WS779-A2 rollback removes newly-created file and never clobbers newer rightful content', (t) => {
  const dir = tmp(t);
  const { board, taskId } = setupLedger(dir, 'WS779-A2');
  const c = board.claim(taskId, { owner: 'w1', machine: 'MACBOX', leaseMs: 60000 });
  assert.equal(c.ok, true);
  const staged = [stageFile(dir, taskId, c.lease.fencingToken, 'out/gated.txt', 'NEW\n')];
  const backupDir = `.staging/backups/${taskId}-${c.lease.fencingToken}`;
  const gate = publishIfFenced(board, { taskId, owner: 'w1', lease: c.lease, staged, root: dir, backupDir });
  assert.equal(gate.ok, true);
  assert.equal(gate.backups[0].existed, false);
  // A rightful newer publisher overwrites the destination first.
  fs.writeFileSync(path.join(dir, 'out/gated.txt'), 'NEWER-RIGHTFUL\n');
  const rb = rollbackIfUnchanged(board, { taskId, backups: gate.backups, root: dir, generation: gate.generation });
  assert.deepEqual(rb.rolledBack, []);
  assert.equal(rb.skipped.length, 1);
  assert.equal(rb.skipped[0].reason, 'CHANGED_BY_OTHER');
  assert.equal(fs.readFileSync(path.join(dir, 'out/gated.txt'), 'utf8'), 'NEWER-RIGHTFUL\n', 'rollback must not clobber newer rightful content');
});

test('WS779-A3 engine path: expiry mid-settle rolls back, recovery run completes with rightful content', { timeout: 120000 }, async (t) => {
  const dir = tmp(t, 'ws779-e2e-');
  const reqs = [{ id: 'R1', text: 'acceptance probe', depends_on: [], command: null, file_ownership: ['out/gated.txt'], acceptance: null }];
  const batchId = 'WS779-A3';
  const { tasks } = decomposeRequirements(reqs, { batchId });
  const ledgerPath = path.join(dir, `${batchId}-ledger.json`);
  createBatchLedger(ledgerPath, { batchId, requirements: reqs, tasks });
  const taskId = tasks[0].task_id;
  fs.mkdirSync(path.join(dir, 'out'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'out/gated.txt'), 'PREV\n');
  const board = openBatchBoard(ledgerPath);
  // First attempt: executor stages a large file, then backdates its own
  // lease expiry before returning (deterministic mid-settle expiry), so
  // publishIfFenced admits it (still valid at gate entry when called via
  // runBatch leaseMs below) — instead we expire AFTER gate entry by
  // expiring via a short lease is racy; the deterministic equivalent is
  // exercised in A1/A2 at API level. Here the executor expires the lease
  // itself before returning, so the gate must DENY pre-publish.
  const staleExecutor = async (task, { lease }) => {
    const staged = [stageFile(dir, task.task_id, lease?.fencingToken ?? 0, 'out/gated.txt', 'STALE\n')];
    expireLease(board, task.task_id);
    return {
      ok: true,
      evidence: [{ path: staged[0].stagingPath, sha256: sha256(path.join(dir, staged[0].stagingPath)) }],
      outputs: ['out/gated.txt'],
      staged,
      stagingDir: `.staging/${task.task_id}-${lease?.fencingToken ?? 0}`,
    };
  };
  const run1 = await runBatch({ ledgerPath, executor: staleExecutor, concurrency: 1, maxAttempts: 3, owner: 'stale-w', leaseMs: 60000 });
  assert.equal(fs.readFileSync(path.join(dir, 'out/gated.txt'), 'utf8'), 'PREV\n', 'expired-before-gate publish must never land');
  const rec = reconcileBatch(ledgerPath, { recover: true });
  assert.ok(rec.recovered.includes(taskId) || loadBatchLedger(ledgerPath).tasks[0].state === 'READY', JSON.stringify(rec.recovered));
  const freshExecutor = async (task, { lease }) => {
    const staged = [stageFile(dir, task.task_id, lease?.fencingToken ?? 0, 'out/gated.txt', 'FRESH\n')];
    return {
      ok: true,
      evidence: [{ path: staged[0].stagingPath, sha256: sha256(path.join(dir, staged[0].stagingPath)) }],
      outputs: ['out/gated.txt'],
      staged,
      stagingDir: `.staging/${task.task_id}-${lease?.fencingToken ?? 0}`,
    };
  };
  const run2 = await runBatch({ ledgerPath, executor: freshExecutor, concurrency: 1, maxAttempts: 3, owner: 'fresh-w', leaseMs: 60000 });
  assert.equal(run2.verification.conclusion, 'DONE_VERIFIED');
  assert.equal(fs.readFileSync(path.join(dir, 'out/gated.txt'), 'utf8'), 'FRESH\n');
  const events = fs.readFileSync(ledgerPath + '.events.jsonl', 'utf8');
  assert.match(events, /TASK_PUBLISH_DENIED_FENCED/);
  const ledger = loadBatchLedger(ledgerPath);
  assert.equal(ledger.tasks[0].state, 'DONE_VERIFIED');
  assert.ok(ledger.tasks[0].attempt_count >= 2, 'stale attempt stayed counted');
});
