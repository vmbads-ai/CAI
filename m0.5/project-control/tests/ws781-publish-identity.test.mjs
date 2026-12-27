// CAI-WORK-781 — cross-task publication ownership.
// WS780 generation was per-task: task A's generation record does not move
// when task B publishes the same target, so a hash-only or same-task
// rollback could restore A's backups over B's accepted publication
// (worst case: identical bytes, hash check passes). WS781 adds the
// ledger-wide publication registry keyed by target path: rollback is
// authorized per-file by the CURRENT registry generation, whatever task
// published last.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { decomposeRequirements } from '../batch-workorder.mjs';
import { createBatchLedger, openBatchBoard, loadBatchLedger, reconcileBatch } from '../batch-ledger.mjs';
import { publishIfFenced, rollbackIfUnchanged } from '../batch-engine.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const sha256 = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function tmp(t, prefix = 'ws781-x-') {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
}
function setup(dir, batchId, reqs) {
  const { tasks } = decomposeRequirements(reqs, { batchId });
  const ledgerPath = path.join(dir, `${batchId}-ledger.json`);
  createBatchLedger(ledgerPath, { batchId, requirements: reqs, tasks });
  return { ledgerPath, board: openBatchBoard(ledgerPath), tasks };
}
function stageOne(dir, taskId, token, rel, content) {
  const stageName = `${taskId}-${token}`;
  const abs = path.join(dir, '.staging', stageName, 'work', rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, content);
  return { stagingPath: `.staging/${stageName}/work/${rel}`, finalPath: rel };
}
function publishVia(board, dir, taskId, owner, lease, entries) {
  const staged = entries.map(([rel, content]) => stageOne(dir, taskId, lease.fencingToken, rel, content));
  return publishIfFenced(board, { taskId, owner, lease, staged, root: dir, backupDir: `.staging/backups/${taskId}-${lease.fencingToken}` });
}
function expireLease(board, taskId) {
  board.withLock(() => {
    const ledger = board.load();
    const t = ledger.tasks.find((x) => x.task_id === taskId);
    t.lease_expires_at = new Date(Date.now() - 1000).toISOString();
    board.save(ledger);
  });
}
function completeTask(board, dir, taskId, lease, owner, rel) {
  const abs = path.join(dir, rel);
  return board.complete(taskId, { owner, leaseId: lease.leaseId, fencingToken: lease.fencingToken, evidence: [{ path: rel, sha256: sha256(abs) }], outputs: [rel] });
}
const twoTasks = (file) => ([
  { id: 'R1', text: 'task A', depends_on: [], command: null, file_ownership: [file], acceptance: null },
  { id: 'R2', text: 'task B same file', depends_on: [], command: null, file_ownership: [file], acceptance: null },
]);

test('WS781-X1 identical content cross-task: stale rollback cannot restore over newer publication', (t) => {
  const dir = tmp(t);
  const { ledgerPath, board, tasks } = setup(dir, 'WS781-X1', twoTasks('out/gated.txt'));
  const [aId, bId] = tasks.map((x) => x.task_id);
  fs.mkdirSync(path.join(dir, 'out'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'out/gated.txt'), 'PREV\n');
  const ca = board.claim(aId, { owner: 'a-w', machine: 'MACBOX', leaseMs: 60000 });
  assert.equal(ca.ok, true);
  const ga = publishVia(board, dir, aId, 'a-w', ca.lease, [['out/gated.txt', 'SAME\n']]);
  assert.equal(ga.ok, true);
  // A loses ownership; B publishes byte-identical content and completes.
  expireLease(board, aId);
  assert.deepEqual(reconcileBatch(ledgerPath, { recover: true }).recovered, [aId]);
  const cb = board.claim(bId, { owner: 'b-w', machine: 'MACBOX', leaseMs: 60000 });
  assert.equal(cb.ok, true);
  const gb = publishVia(board, dir, bId, 'b-w', cb.lease, [['out/gated.txt', 'SAME\n']]);
  assert.equal(gb.ok, true);
  assert.notEqual(gb.generation, ga.generation);
  assert.equal(completeTask(board, dir, bId, cb.lease, 'b-w', 'out/gated.txt').ok, true);
  // Stale rollback for A's generation: registry now points at B.
  const rb = rollbackIfUnchanged(board, { taskId: aId, backups: ga.backups, root: dir, generation: ga.generation });
  assert.deepEqual(rb.rolledBack, [], 'A rollback must not restore PREV over B publication');
  assert.equal(rb.skipped[0].reason, 'GENERATION_SUPERSEDED');
  assert.equal(fs.readFileSync(path.join(dir, 'out/gated.txt'), 'utf8'), 'SAME\n');
  const reg = loadBatchLedger(ledgerPath).publications['out/gated.txt'];
  assert.equal(reg.generation, gb.generation);
  assert.equal(reg.taskId, bId);
});

test('WS781-X2 different content cross-task: stale rollback skipped, B content intact', (t) => {
  const dir = tmp(t);
  const { ledgerPath, board, tasks } = setup(dir, 'WS781-X2', twoTasks('out/gated.txt'));
  const [aId, bId] = tasks.map((x) => x.task_id);
  fs.mkdirSync(path.join(dir, 'out'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'out/gated.txt'), 'PREV\n');
  const ca = board.claim(aId, { owner: 'a-w', machine: 'MACBOX', leaseMs: 60000 });
  const ga = publishVia(board, dir, aId, 'a-w', ca.lease, [['out/gated.txt', 'A-CONTENT\n']]);
  assert.equal(ga.ok, true);
  expireLease(board, aId);
  reconcileBatch(ledgerPath, { recover: true });
  const cb = board.claim(bId, { owner: 'b-w', machine: 'MACBOX', leaseMs: 60000 });
  assert.equal(cb.ok, true);
  const gb = publishVia(board, dir, bId, 'b-w', cb.lease, [['out/gated.txt', 'B-CONTENT\n']]);
  assert.equal(gb.ok, true);
  assert.equal(completeTask(board, dir, bId, cb.lease, 'b-w', 'out/gated.txt').ok, true);
  const rb = rollbackIfUnchanged(board, { taskId: aId, backups: ga.backups, root: dir, generation: ga.generation });
  assert.deepEqual(rb.rolledBack, []);
  assert.equal(rb.skipped[0].reason, 'GENERATION_SUPERSEDED');
  assert.equal(fs.readFileSync(path.join(dir, 'out/gated.txt'), 'utf8'), 'B-CONTENT\n');
});

test('WS781-X3 external atomic rename: hash guard still protects when generation intact', (t) => {
  const dir = tmp(t);
  const { board, tasks } = setup(dir, 'WS781-X3', twoTasks('out/gated.txt'));
  const [aId] = tasks.map((x) => x.task_id);
  const ca = board.claim(aId, { owner: 'a-w', machine: 'MACBOX', leaseMs: 60000 });
  assert.equal(ca.ok, true);
  const ga = publishVia(board, dir, aId, 'a-w', ca.lease, [['out/gated.txt', 'OURS\n']]);
  assert.equal(ga.ok, true);
  const tmpFile = path.join(dir, 'out/.incoming');
  fs.mkdirSync(path.dirname(tmpFile), { recursive: true });
  fs.writeFileSync(tmpFile, 'EXTERNAL\n');
  fs.renameSync(tmpFile, path.join(dir, 'out/gated.txt'));
  const rb = rollbackIfUnchanged(board, { taskId: aId, backups: ga.backups, root: dir, generation: ga.generation });
  assert.deepEqual(rb.rolledBack, []);
  assert.equal(rb.skipped[0].reason, 'CHANGED_BY_OTHER');
  assert.equal(fs.readFileSync(path.join(dir, 'out/gated.txt'), 'utf8'), 'EXTERNAL\n');
});

test('WS781-X4 multi-file partial supersede: rollback restores only non-superseded targets', (t) => {
  const dir = tmp(t);
  const reqs = [
    { id: 'R1', text: 'A two files', depends_on: [], command: null, file_ownership: ['out/f1.txt', 'out/f2.txt'], acceptance: null },
    { id: 'R2', text: 'B one file', depends_on: [], command: null, file_ownership: ['out/f1.txt'], acceptance: null },
  ];
  const { ledgerPath, board, tasks } = setup(dir, 'WS781-X4', reqs);
  const [aId, bId] = tasks.map((x) => x.task_id);
  fs.mkdirSync(path.join(dir, 'out'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'out/f1.txt'), 'PREV1\n');
  fs.writeFileSync(path.join(dir, 'out/f2.txt'), 'PREV2\n');
  const ca = board.claim(aId, { owner: 'a-w', machine: 'MACBOX', leaseMs: 60000 });
  assert.equal(ca.ok, true);
  const ga = publishVia(board, dir, aId, 'a-w', ca.lease, [['out/f1.txt', 'A1\n'], ['out/f2.txt', 'A2\n']]);
  assert.equal(ga.ok, true);
  expireLease(board, aId);
  reconcileBatch(ledgerPath, { recover: true });
  const cb = board.claim(bId, { owner: 'b-w', machine: 'MACBOX', leaseMs: 60000 });
  assert.equal(cb.ok, true);
  const gb = publishVia(board, dir, bId, 'b-w', cb.lease, [['out/f1.txt', 'B1\n']]);
  assert.equal(gb.ok, true);
  assert.equal(completeTask(board, dir, bId, cb.lease, 'b-w', 'out/f1.txt').ok, true);
  const rb = rollbackIfUnchanged(board, { taskId: aId, backups: ga.backups, root: dir, generation: ga.generation });
  assert.deepEqual(rb.rolledBack, ['out/f2.txt'], 'only the non-superseded target is restored');
  assert.equal(rb.skipped.length, 1);
  assert.equal(rb.skipped[0].path, 'out/f1.txt');
  assert.equal(rb.skipped[0].reason, 'GENERATION_SUPERSEDED');
  assert.equal(fs.readFileSync(path.join(dir, 'out/f1.txt'), 'utf8'), 'B1\n');
  assert.equal(fs.readFileSync(path.join(dir, 'out/f2.txt'), 'utf8'), 'PREV2\n');
});

test('WS781-X5 concurrent rollback vs publish (multi-process): lock serializes, stale rollback sees new generation', { timeout: 180000 }, async (t) => {
  const dir = tmp(t, 'ws781-mp-');
  const { ledgerPath, board, tasks } = setup(dir, 'WS781-X5', twoTasks('out/gated.txt'));
  const [aId, bId] = tasks.map((x) => x.task_id);
  fs.mkdirSync(path.join(dir, 'out'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'out/gated.txt'), 'PREV\n');
  const ca = board.claim(aId, { owner: 'gen1-w', machine: 'MACBOX', leaseMs: 120000 });
  assert.equal(ca.ok, true);
  const g1 = publishVia(board, dir, aId, 'gen1-w', ca.lease, [['out/gated.txt', 'GEN1\n']]);
  assert.equal(g1.ok, true);
  fs.writeFileSync(path.join(dir, 'g1-backups.json'), JSON.stringify(g1.backups));
  expireLease(board, aId);
  assert.deepEqual(reconcileBatch(ledgerPath, { recover: true }).recovered, [aId]);
  // B publishes a large file via publishIfFenced in its own process.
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
  const pub = spawn(process.execPath, [pubPath, ledgerPath, dir, bId], { stdio: ['ignore', 'pipe', 'pipe'] });
  let pubOut = '', pubErr = '';
  pub.stdout.on('data', (d) => { pubOut += d; });
  pub.stderr.on('data', (d) => { pubErr += d; });
  const pubDone = new Promise((resolve) => pub.on('close', (code) => resolve(code)));
  for (let i = 0; i < 100 && !fs.existsSync(path.join(dir, 'pub-starting.txt')); i += 1) await sleep(50);
  assert.ok(fs.existsSync(path.join(dir, 'pub-starting.txt')), pubErr);
  // WS799 deterministic synchronization (pattern proven in WS780-U5):
  // the marker file is written just BEFORE the publisher enters its
  // lock section, so seeing it never proved lock ownership — under load
  // this process's rollback could win the lock first and legitimately
  // restore gen1 bytes before the gen2 intent existed. Instead, wait
  // until the registry OBSERVABLY carries a new generation: that intent
  // is written inside the lock section before copies begin, so once
  // visible the publisher provably holds the lock and the rollback
  // below must serialize after it and see the new generation.
  for (let i = 0; i < 1200; i += 1) {
    const gen = loadBatchLedger(ledgerPath).publications?.['out/gated.txt']?.generation;
    if (gen && gen !== g1.generation) break;
    await sleep(25);
  }
  const genNow = loadBatchLedger(ledgerPath).publications?.['out/gated.txt']?.generation;
  assert.ok(genNow && genNow !== g1.generation, `gen2 intent must be observable in the registry (genNow=${genNow})`);
  // Stale rollback for gen1 runs in this process while gen2 publish holds the lock.
  const t0 = Date.now();
  const rb = rollbackIfUnchanged(board, { taskId: aId, backups: g1.backups, root: dir, generation: g1.generation });
  const blockedMs = Date.now() - t0;
  assert.equal(await pubDone, 0, pubErr);
  assert.match(pubOut, /"ok":true/);
  assert.deepEqual(rb.rolledBack, [], 'stale rollback must not restore over gen2 publication');
  assert.ok(rb.skipped.every((s) => s.reason === 'GENERATION_SUPERSEDED'), JSON.stringify(rb.skipped));
  assert.ok(blockedMs >= 50, `rollback should have waited for the board lock (blocked ${blockedMs}ms)`);
  assert.equal(fs.statSync(path.join(dir, 'out/gated.txt')).size, 256 * 1024 * 1024, 'gen2 publication intact');
  assert.equal(fs.existsSync(path.join(dir, 'pub-done.txt')), true);
});
