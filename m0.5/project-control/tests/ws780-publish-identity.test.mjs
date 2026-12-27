// CAI-WORK-780 — rollback ownership correctness & crash consistency.
// WS779 rollback decided by content hash alone: a superseded attempt
// whose published bytes happen to equal the newer owner's bytes would
// pass the hash check and restore stale backups over the rightful
// publication. WS780 adds publication generation identity
// (taskId:fencingToken, persisted on the task at publish time inside the
// board lock): rollback only ever touches files whose current
// generation is still the caller's.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { decomposeRequirements } from '../batch-workorder.mjs';
import { createBatchLedger, openBatchBoard, loadBatchLedger, reconcileBatch, verifyBatch } from '../batch-ledger.mjs';
import { runBatch, publishIfFenced, rollbackIfUnchanged } from '../batch-engine.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const sha256 = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const sleepMs = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function tmp(t, prefix = 'ws780-identity-') {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
}
function setup(dir, batchId) {
  const reqs = [{ id: 'R1', text: 'identity probe', depends_on: [], command: null, file_ownership: ['out/gated.txt'], acceptance: null }];
  const { tasks } = decomposeRequirements(reqs, { batchId });
  const ledgerPath = path.join(dir, `${batchId}-ledger.json`);
  createBatchLedger(ledgerPath, { batchId, requirements: reqs, tasks });
  return { ledgerPath, board: openBatchBoard(ledgerPath), taskId: tasks[0].task_id };
}
function stage(dir, taskId, token, content) {
  const stageName = `${taskId}-${token}`;
  const abs = path.join(dir, '.staging', stageName, 'work', 'out/gated.txt');
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, content);
  return { stagingPath: `.staging/${stageName}/work/out/gated.txt`, finalPath: 'out/gated.txt' };
}
function expireLease(board, taskId) {
  board.withLock(() => {
    const ledger = board.load();
    const t = ledger.tasks.find((x) => x.task_id === taskId);
    t.lease_expires_at = new Date(Date.now() - 1000).toISOString();
    board.save(ledger);
  });
}
function publishVia(board, dir, taskId, owner, lease, content) {
  const staged = [stage(dir, taskId, lease.fencingToken, content)];
  return publishIfFenced(board, { taskId, owner, lease, staged, root: dir, backupDir: `.staging/backups/${taskId}-${lease.fencingToken}` });
}

test('WS780-U1 identical content from newer owner is NOT rolled back (generation guard)', (t) => {
  const dir = tmp(t);
  const { ledgerPath, board, taskId } = setup(dir, 'WS780-U1');
  fs.mkdirSync(path.join(dir, 'out'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'out/gated.txt'), 'PREV\n');
  const c1 = board.claim(taskId, { owner: 'gen1-w', machine: 'MACBOX', leaseMs: 60000 });
  assert.equal(c1.ok, true);
  const g1 = publishVia(board, dir, taskId, 'gen1-w', c1.lease, 'SAME\n');
  assert.equal(g1.ok, true);
  assert.equal(g1.generation, `${taskId}:${c1.lease.fencingToken}`);
  // Supersede: expire, recover, new owner publishes IDENTICAL bytes.
  expireLease(board, taskId);
  assert.deepEqual(reconcileBatch(ledgerPath, { recover: true }).recovered, [taskId]);
  const c2 = board.claim(taskId, { owner: 'gen2-w', machine: 'MACBOX', leaseMs: 60000 });
  assert.equal(c2.ok, true);
  const g2 = publishVia(board, dir, taskId, 'gen2-w', c2.lease, 'SAME\n');
  assert.equal(g2.ok, true);
  assert.notEqual(g2.generation, g1.generation);
  // Stale rollback for gen1: hash WOULD match (identical content), generation must protect.
  const rb = rollbackIfUnchanged(board, { taskId, backups: g1.backups, root: dir, generation: g1.generation });
  assert.deepEqual(rb.rolledBack, []);
  assert.ok(rb.skipped.every((s) => s.reason === 'GENERATION_SUPERSEDED'), JSON.stringify(rb.skipped));
  assert.equal(fs.readFileSync(path.join(dir, 'out/gated.txt'), 'utf8'), 'SAME\n', 'hash-only rollback would have wrongly restored PREV here');
  // Current generation rollback still works by hash+gen.
  const rb2 = rollbackIfUnchanged(board, { taskId, backups: g2.backups, root: dir, generation: g2.generation });
  assert.deepEqual(rb2.rolledBack, ['out/gated.txt']);
  assert.equal(fs.readFileSync(path.join(dir, 'out/gated.txt'), 'utf8'), 'SAME\n', 'prev of gen2 was SAME content, restored content identical');
});

test('WS780-U2 different newer content: generation guard skips stale rollback', (t) => {
  const dir = tmp(t);
  const { ledgerPath, board, taskId } = setup(dir, 'WS780-U2');
  fs.mkdirSync(path.join(dir, 'out'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'out/gated.txt'), 'PREV\n');
  const c1 = board.claim(taskId, { owner: 'gen1-w', machine: 'MACBOX', leaseMs: 60000 });
  const g1 = publishVia(board, dir, taskId, 'gen1-w', c1.lease, 'gen1-content\n');
  assert.equal(g1.ok, true);
  expireLease(board, taskId);
  reconcileBatch(ledgerPath, { recover: true });
  const c2 = board.claim(taskId, { owner: 'gen2-w', machine: 'MACBOX', leaseMs: 60000 });
  assert.equal(c2.ok, true);
  const g2 = publishVia(board, dir, taskId, 'gen2-w', c2.lease, 'gen2-content\n');
  assert.equal(g2.ok, true);
  const rb = rollbackIfUnchanged(board, { taskId, backups: g1.backups, root: dir, generation: g1.generation });
  assert.deepEqual(rb.rolledBack, []);
  assert.equal(fs.readFileSync(path.join(dir, 'out/gated.txt'), 'utf8'), 'gen2-content\n');
});

test('WS780-U3 external atomic rename over destination: hash guard skips, generation intact', (t) => {
  const dir = tmp(t);
  const { board, taskId } = setup(dir, 'WS780-U3');
  const c1 = board.claim(taskId, { owner: 'w1', machine: 'MACBOX', leaseMs: 60000 });
  assert.equal(c1.ok, true);
  const g1 = publishVia(board, dir, taskId, 'w1', c1.lease, 'OURS\n');
  assert.equal(g1.ok, true);
  // External actor atomically replaces the destination (temp + rename).
  const tmpFile = path.join(dir, 'out/.incoming');
  fs.writeFileSync(tmpFile, 'EXTERNAL\n');
  fs.renameSync(tmpFile, path.join(dir, 'out/gated.txt'));
  const rb = rollbackIfUnchanged(board, { taskId, backups: g1.backups, root: dir, generation: g1.generation });
  assert.deepEqual(rb.rolledBack, [], 'hash changed externally -> no restore');
  assert.equal(rb.skipped[0].reason, 'CHANGED_BY_OTHER');
  assert.equal(fs.readFileSync(path.join(dir, 'out/gated.txt'), 'utf8'), 'EXTERNAL\n');
});

test('WS780-U4 repeated rollback is idempotent', (t) => {
  const dir = tmp(t);
  const { board, taskId } = setup(dir, 'WS780-U4');
  fs.mkdirSync(path.join(dir, 'out'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'out/gated.txt'), 'PREV\n');
  const c1 = board.claim(taskId, { owner: 'w1', machine: 'MACBOX', leaseMs: 60000 });
  const g1 = publishVia(board, dir, taskId, 'w1', c1.lease, 'NEW\n');
  assert.equal(g1.ok, true);
  const rb1 = rollbackIfUnchanged(board, { taskId, backups: g1.backups, root: dir, generation: g1.generation });
  assert.deepEqual(rb1.rolledBack, ['out/gated.txt']);
  assert.equal(fs.readFileSync(path.join(dir, 'out/gated.txt'), 'utf8'), 'PREV\n');
  const rb2 = rollbackIfUnchanged(board, { taskId, backups: g1.backups, root: dir, generation: g1.generation });
  assert.deepEqual(rb2.rolledBack, [], 'second rollback must be a no-op');
  assert.equal(fs.readFileSync(path.join(dir, 'out/gated.txt'), 'utf8'), 'PREV\n');
});

test('WS780-U5 concurrent rollback vs publish: board lock serializes, stale rollback sees new generation', { timeout: 180000 }, async (t) => {
  const dir = tmp(t, 'ws780-mp-');
  const { ledgerPath, board, taskId } = setup(dir, 'WS780-U5');
  fs.mkdirSync(path.join(dir, 'out'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'out/gated.txt'), 'PREV\n');
  // Generation 1 publishes small content.
  const c1 = board.claim(taskId, { owner: 'gen1-w', machine: 'MACBOX', leaseMs: 120000 });
  assert.equal(c1.ok, true);
  const g1 = publishVia(board, dir, taskId, 'gen1-w', c1.lease, 'GEN1\n');
  assert.equal(g1.ok, true);
  fs.writeFileSync(path.join(dir, 'g1-backups.json'), JSON.stringify(g1.backups));
  // Expire + recover + claim by gen2 publisher (slow large copy under lock).
  expireLease(board, taskId);
  assert.deepEqual(reconcileBatch(ledgerPath, { recover: true }).recovered, [taskId]);
  const pubSrc = `
import fs from 'node:fs';
import path from 'node:path';
const { openBatchBoard } = await import(${JSON.stringify('file://' + path.join(ROOT, 'm0.5/project-control/batch-ledger.mjs'))});
const { publishIfFenced } = await import(${JSON.stringify('file://' + path.join(ROOT, 'm0.5/project-control/batch-engine.mjs'))});
const [ledgerPath, dir, taskId] = process.argv.slice(2);
const board = openBatchBoard(ledgerPath);
const c = board.claim(taskId, { owner: 'gen2-w', machine: 'MACBOX', leaseMs: 120000 });
if (!c.ok) { console.log('PUBCLAIM_FAIL', JSON.stringify(c)); process.exit(1); }
const stageAbs = path.join(dir, '.staging', taskId + '-' + c.lease.fencingToken, 'work', 'out', 'gated.txt');
fs.mkdirSync(path.dirname(stageAbs), { recursive: true });
fs.writeFileSync(stageAbs, Buffer.alloc(256 * 1024 * 1024, 66));
fs.writeFileSync(path.join(dir, 'pub-starting.txt'), 'start\\n');
const gate = publishIfFenced(board, { taskId, owner: 'gen2-w', lease: c.lease, staged: [{ stagingPath: '.staging/' + taskId + '-' + c.lease.fencingToken + '/work/out/gated.txt', finalPath: 'out/gated.txt' }], root: dir, backupDir: '.staging/backups/' + taskId + '-' + c.lease.fencingToken });
fs.writeFileSync(path.join(dir, 'pub-done.txt'), JSON.stringify({ gate }) + '\\n');
console.log('PUBLISHER', JSON.stringify({ gate }));
`;
  const pubPath = path.join(dir, 'publisher.mjs');
  fs.writeFileSync(pubPath, pubSrc);
  const pub = spawn(process.execPath, [pubPath, ledgerPath, dir, taskId], { stdio: ['ignore', 'pipe', 'pipe'] });
  let pubOut = '', pubErr = '';
  pub.stdout.on('data', (d) => { pubOut += d; });
  pub.stderr.on('data', (d) => { pubErr += d; });
  const pubDone = new Promise((resolve) => pub.on('close', (code) => resolve(code)));
  for (let i = 0; i < 100 && !fs.existsSync(path.join(dir, 'pub-starting.txt')); i += 1) await sleep(50);
  assert.ok(fs.existsSync(path.join(dir, 'pub-starting.txt')), pubErr);
  // WS793 deterministic synchronization (replaces the sleep-and-hope race
  // that flaked under full-suite load): wait until the ledger registry
  // OBSERVABLY carries the gen2 intent. That intent is written inside
  // the publish lock section before any copy begins, so once visible
  // the publisher provably holds the lock and the rollback below must
  // serialize after the gen2 section and see the new generation.
  for (let i = 0; i < 1200; i += 1) {
    const gen = loadBatchLedger(ledgerPath).publications?.['out/gated.txt']?.generation;
    if (gen && gen !== g1.generation) break;
    await sleep(25);
  }
  const genNow = loadBatchLedger(ledgerPath).publications?.['out/gated.txt']?.generation;
  assert.ok(genNow && genNow !== g1.generation, `gen2 intent must be observable in the registry (genNow=${genNow})`);
  // Stale rollback attempt (gen1) from this process while gen2 publish holds the lock.
  const rb = rollbackIfUnchanged(board, { taskId, backups: g1.backups, root: dir, generation: g1.generation });
  const pubCode = await pubDone;
  assert.equal(pubCode, 0, pubErr);
  assert.match(pubOut, /"ok":true/);
  assert.deepEqual(rb.rolledBack, [], 'stale rollback must not restore over gen2 publication');
  assert.ok(rb.skipped.every((s) => s.reason === 'GENERATION_SUPERSEDED'), JSON.stringify(rb.skipped));
  assert.equal(fs.statSync(path.join(dir, 'out/gated.txt')).size, 256 * 1024 * 1024, 'gen2 publication intact');
});

test('WS780-U6 crash mid-publish: startup sweep rolls back intent, fresh run completes', { timeout: 180000 }, async (t) => {
  const dir = tmp(t, 'ws780-crash-');
  const { ledgerPath, taskId } = setup(dir, 'WS780-U6');
  fs.mkdirSync(path.join(dir, 'out'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'out/gated.txt'), 'PREV\n');
  const crashSrc = `
import fs from 'node:fs';
import path from 'node:path';
const { openBatchBoard } = await import(${JSON.stringify('file://' + path.join(ROOT, 'm0.5/project-control/batch-ledger.mjs'))});
const { publishIfFenced } = await import(${JSON.stringify('file://' + path.join(ROOT, 'm0.5/project-control/batch-engine.mjs'))});
const [ledgerPath, dir, taskId] = process.argv.slice(2);
const board = openBatchBoard(ledgerPath);
const c = board.claim(taskId, { owner: 'crasher', machine: 'MACBOX', leaseMs: 2000 });
if (!c.ok) { console.log('CLAIM_FAIL'); process.exit(1); }
const stageAbs = path.join(dir, '.staging', taskId + '-' + c.lease.fencingToken, 'work', 'out', 'gated.txt');
fs.mkdirSync(path.dirname(stageAbs), { recursive: true });
fs.writeFileSync(stageAbs, Buffer.alloc(512 * 1024 * 1024, 67));
fs.writeFileSync(path.join(dir, 'crash-armed.txt'), 'armed\\n');
publishIfFenced(board, { taskId, owner: 'crasher', lease: c.lease, staged: [{ stagingPath: '.staging/' + taskId + '-' + c.lease.fencingToken + '/work/out/gated.txt', finalPath: 'out/gated.txt' }], root: dir, backupDir: '.staging/backups/' + taskId + '-' + c.lease.fencingToken });
`;
  const crashPath = path.join(dir, 'crasher.mjs');
  fs.writeFileSync(crashPath, crashSrc);
  const proc = spawn(process.execPath, [crashPath, ledgerPath, dir, taskId], { stdio: ['ignore', 'pipe', 'pipe'] });
  let crashErr = '';
  proc.stderr.on('data', (d) => { crashErr += d; });
  const procDone = new Promise((resolve) => proc.on('close', (code) => resolve(code)));
  for (let i = 0; i < 200 && !fs.existsSync(path.join(dir, 'crash-armed.txt')); i += 1) await sleep(50);
  assert.ok(fs.existsSync(path.join(dir, 'crash-armed.txt')), crashErr);
  await sleep(250); // publisher is inside the locked copy by now
  proc.kill('SIGKILL');
  assert.notEqual(await procDone, 0);
  const mid = loadBatchLedger(ledgerPath);
  const pubMid = mid.tasks.find((x) => x.task_id === taskId)?.publication;
  // Wait out the 2s lease so startup recovery can reclaim the task.
  for (let i = 0; i < 60; i += 1) {
    await sleep(200);
    if (reconcileBatch(ledgerPath, { recover: false }).stale_leases.length > 0) break;
  }
  const freshExecutor = async (task, { lease }) => {
    const staged = [stageFileForFresh(dir, task.task_id, lease?.fencingToken ?? 0)];
    return {
      ok: true,
      evidence: [{ path: staged[0].stagingPath, sha256: sha256(path.join(dir, staged[0].stagingPath)) }],
      outputs: ['out/gated.txt'],
      staged,
      stagingDir: `.staging/${task.task_id}-${lease?.fencingToken ?? 0}`,
    };
  };
  function stageFileForFresh(dir2, taskId2, token) {
    const stageName = `${taskId2}-${token}`;
    const abs = path.join(dir2, '.staging', stageName, 'work', 'out/gated.txt');
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, 'FRESH\n');
    return { stagingPath: `.staging/${stageName}/work/out/gated.txt`, finalPath: 'out/gated.txt' };
  }
  const run = await runBatch({ ledgerPath, executor: freshExecutor, concurrency: 1, maxAttempts: 3, owner: 'fresh-w', machine: 'MACBOX', leaseMs: 60000 });
  assert.equal(run.verification.conclusion, 'DONE_VERIFIED');
  assert.equal(fs.readFileSync(path.join(dir, 'out/gated.txt'), 'utf8'), 'FRESH\n');
  const events = fs.readFileSync(ledgerPath + '.events.jsonl', 'utf8');
  if (pubMid?.state === 'publishing') {
    assert.match(events, /PUBLISH_RECOVERY_ROLLBACK/, 'crashed mid-publish intent must be rolled back by the startup sweep');
  }
});
