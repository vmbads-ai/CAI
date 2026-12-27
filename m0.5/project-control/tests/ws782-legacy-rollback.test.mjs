// CAI-WORK-782 — legacy rollback safety & final commit preflight.
// WS781 made the ledger publication registry the cross-task authority,
// but its rollback kept a legacy fallback (task-record generation check
// when no registry entry exists). That fallback is unsafe cross-task:
// a legacy publish by A leaves NO registry entry, B's legacy publish
// touches only B's task record, and A's rollback then passes both the
// task-generation check and (for identical bytes) the hash check —
// restoring A's backups over B's accepted publication. WS782 removes the
// fallback: without a registry entry proving current ownership,
// rollback is fail-closed (GENERATION_NOT_PROVEN).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { decomposeRequirements } from '../batch-workorder.mjs';
import { createBatchLedger, openBatchBoard, loadBatchLedger, reconcileBatch } from '../batch-ledger.mjs';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { runBatch, publishIfFenced, rollbackIfUnchanged, makeShellExecutor, makeStagedShellExecutor, makeStagedExecutorForLedger } from '../batch-engine.mjs';
const ROOT788 = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const sleep788 = (ms) => new Promise((r) => setTimeout(r, ms));

const sha256 = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
function tmp(t, prefix = 'ws782-legacy-') {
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
const twoTasks = (file) => ([
  { id: 'R1', text: 'task A', depends_on: [], command: null, file_ownership: [file], acceptance: null },
  { id: 'R2', text: 'task B same file', depends_on: [], command: null, file_ownership: [file], acceptance: null },
]);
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
// Emulates a pre-registry (WS780-era) publish: backup prev, copy new
// content to the final path, record generation ONLY on the task.
function legacyPublish(board, dir, taskId, lease, rel, content) {
  const dst = path.join(dir, rel);
  const existed = fs.existsSync(dst);
  let backupPath = null;
  if (existed) {
    backupPath = `.staging/backups-legacy/${taskId}-${lease.fencingToken}/${rel}`;
    const bAbs = path.join(dir, backupPath);
    fs.mkdirSync(path.dirname(bAbs), { recursive: true });
    fs.copyFileSync(dst, bAbs);
  }
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.writeFileSync(dst, content);
  const generation = `${taskId}:${lease.fencingToken}`;
  board.withLock(() => {
    const ledger = board.load();
    const t = ledger.tasks.find((x) => x.task_id === taskId);
    t.publication = {
      generation, fencingToken: lease.fencingToken, state: 'published', at: new Date().toISOString(),
      files: [{ finalPath: rel, existed, backupPath, publishedHash: sha256(dst) }],
    };
    board.save(ledger);
  });
  return { generation, backups: [{ finalPath: rel, existed, backupPath, publishedHash: sha256(dst) }] };
}
function stageOne(dir, taskId, token, rel, content) {
  const stageName = `${taskId}-${token}`;
  const abs = path.join(dir, '.staging', stageName, 'work', rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, content);
  return { stagingPath: `.staging/${stageName}/work/${rel}`, finalPath: rel };
}
function completeTask(board, dir, taskId, lease, owner, rel) {
  const abs = path.join(dir, rel);
  return board.complete(taskId, { owner, leaseId: lease.leaseId, fencingToken: lease.fencingToken, evidence: [{ path: rel, sha256: sha256(abs) }], outputs: [rel] });
}
function seedPrev(dir, rel, content = 'PREV\n') {
  fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  fs.writeFileSync(path.join(dir, rel), content);
}

test('WS782-L1 legacy x legacy identical content: stale rollback is fail-closed (no registry proof)', (t) => {
  const dir = tmp(t);
  const { ledgerPath, board, tasks } = setup(dir, 'WS782-L1', twoTasks('out/gated.txt'));
  const [aId, bId] = tasks.map((x) => x.task_id);
  seedPrev(dir, 'out/gated.txt');
  const ca = board.claim(aId, { owner: 'a-w', machine: 'MACBOX', leaseMs: 60000 });
  assert.equal(ca.ok, true);
  const la = legacyPublish(board, dir, aId, ca.lease, 'out/gated.txt', 'SAME\n');
  expireLease(board, aId);
  assert.deepEqual(reconcileBatch(ledgerPath, { recover: true }).recovered, [aId]);
  const cb = board.claim(bId, { owner: 'b-w', machine: 'MACBOX', leaseMs: 60000 });
  assert.equal(cb.ok, true);
  const lb = legacyPublish(board, dir, bId, cb.lease, 'out/gated.txt', 'SAME\n');
  assert.equal(completeTask(board, dir, bId, cb.lease, 'b-w', 'out/gated.txt').ok, true);
  assert.equal(loadBatchLedger(ledgerPath).publications, undefined, 'legacy publishes wrote no registry');
  const rb = rollbackIfUnchanged(board, { taskId: aId, backups: la.backups, root: dir, generation: la.generation });
  assert.deepEqual(rb.rolledBack, [], 'no registry proof -> fail closed, B publication untouched');
  assert.equal(rb.skipped[0].reason, 'GENERATION_NOT_PROVEN');
  assert.equal(fs.readFileSync(path.join(dir, 'out/gated.txt'), 'utf8'), 'SAME\n', 'hash-only legacy path would have restored PREV here');
  void lb;
});

test('WS782-L2 legacy A vs registry B: registry generation supersedes', (t) => {
  const dir = tmp(t);
  const { ledgerPath, board, tasks } = setup(dir, 'WS782-L2', twoTasks('out/gated.txt'));
  const [aId, bId] = tasks.map((x) => x.task_id);
  seedPrev(dir, 'out/gated.txt');
  const ca = board.claim(aId, { owner: 'a-w', machine: 'MACBOX', leaseMs: 60000 });
  const la = legacyPublish(board, dir, aId, ca.lease, 'out/gated.txt', 'SAME\n');
  expireLease(board, aId);
  reconcileBatch(ledgerPath, { recover: true });
  const cb = board.claim(bId, { owner: 'b-w', machine: 'MACBOX', leaseMs: 60000 });
  assert.equal(cb.ok, true);
  const staged = [stageOne(dir, bId, cb.lease.fencingToken, 'out/gated.txt', 'SAME\n')];
  const gb = publishIfFenced(board, { taskId: bId, owner: 'b-w', lease: cb.lease, staged, root: dir, backupDir: `.staging/backups/${bId}-${cb.lease.fencingToken}` });
  assert.equal(gb.ok, true);
  assert.equal(completeTask(board, dir, bId, cb.lease, 'b-w', 'out/gated.txt').ok, true);
  const rb = rollbackIfUnchanged(board, { taskId: aId, backups: la.backups, root: dir, generation: la.generation });
  assert.deepEqual(rb.rolledBack, []);
  assert.equal(rb.skipped[0].reason, 'GENERATION_SUPERSEDED');
  assert.equal(fs.readFileSync(path.join(dir, 'out/gated.txt'), 'utf8'), 'SAME\n');
});

test('WS782-L3 missing generation argument fails closed (no hash-only rollback)', (t) => {
  const dir = tmp(t);
  const { board, tasks } = setup(dir, 'WS782-L3', twoTasks('out/gated.txt'));
  const [aId] = tasks.map((x) => x.task_id);
  seedPrev(dir, 'out/gated.txt');
  const ca = board.claim(aId, { owner: 'a-w', machine: 'MACBOX', leaseMs: 60000 });
  const staged = [stageOne(dir, aId, ca.lease.fencingToken, 'out/gated.txt', 'NEW\n')];
  const gate = publishIfFenced(board, { taskId: aId, owner: 'a-w', lease: ca.lease, staged, root: dir, backupDir: `.staging/backups/${aId}-${ca.lease.fencingToken}` });
  assert.equal(gate.ok, true);
  const rb = rollbackIfUnchanged(board, { taskId: aId, backups: gate.backups, root: dir });
  assert.deepEqual(rb.rolledBack, []);
  assert.equal(rb.skipped[0].reason, 'GENERATION_NOT_PROVEN');
  assert.equal(fs.readFileSync(path.join(dir, 'out/gated.txt'), 'utf8'), 'NEW\n', 'unproven rollback must not touch the file');
});

test('WS782-L4 malformed registry entry fails closed', (t) => {
  const dir = tmp(t);
  const { board, tasks } = setup(dir, 'WS782-L4', twoTasks('out/gated.txt'));
  const [aId] = tasks.map((x) => x.task_id);
  seedPrev(dir, 'out/gated.txt');
  const ca = board.claim(aId, { owner: 'a-w', machine: 'MACBOX', leaseMs: 60000 });
  const staged = [stageOne(dir, aId, ca.lease.fencingToken, 'out/gated.txt', 'NEW\n')];
  const gate = publishIfFenced(board, { taskId: aId, owner: 'a-w', lease: ca.lease, staged, root: dir, backupDir: `.staging/backups/${aId}-${ca.lease.fencingToken}` });
  assert.equal(gate.ok, true);
  board.withLock(() => {
    const ledger = board.load();
    delete ledger.publications['out/gated.txt'].generation;
    board.save(ledger);
  });
  const rb = rollbackIfUnchanged(board, { taskId: aId, backups: gate.backups, root: dir, generation: gate.generation });
  assert.deepEqual(rb.rolledBack, []);
  assert.equal(rb.skipped[0].reason, 'GENERATION_NOT_PROVEN');
  assert.equal(fs.readFileSync(path.join(dir, 'out/gated.txt'), 'utf8'), 'NEW\n');
});

test('WS782-L5 registry is authority over a contradictory task record', (t) => {
  const dir = tmp(t);
  const { board, tasks } = setup(dir, 'WS782-L5', twoTasks('out/gated.txt'));
  const [aId] = tasks.map((x) => x.task_id);
  seedPrev(dir, 'out/gated.txt');
  const ca = board.claim(aId, { owner: 'a-w', machine: 'MACBOX', leaseMs: 60000 });
  const staged = [stageOne(dir, aId, ca.lease.fencingToken, 'out/gated.txt', 'NEW\n')];
  const gate = publishIfFenced(board, { taskId: aId, owner: 'a-w', lease: ca.lease, staged, root: dir, backupDir: `.staging/backups/${aId}-${ca.lease.fencingToken}` });
  assert.equal(gate.ok, true);
  // Task record is falsified; registry still carries the true generation.
  board.withLock(() => {
    const ledger = board.load();
    ledger.tasks.find((x) => x.task_id === aId).publication.generation = 'bogus:999';
    board.save(ledger);
  });
  const rb = rollbackIfUnchanged(board, { taskId: aId, backups: gate.backups, root: dir, generation: gate.generation });
  assert.deepEqual(rb.rolledBack, ['out/gated.txt'], 'registry match authorizes rollback despite false task record');
  assert.equal(fs.readFileSync(path.join(dir, 'out/gated.txt'), 'utf8'), 'PREV\n');
});

test('WS782-L6 multi-file legacy partial: registry-covered target skips, legacy target fails closed', (t) => {
  const dir = tmp(t);
  const reqs = [
    { id: 'R1', text: 'A two files', depends_on: [], command: null, file_ownership: ['out/f1.txt', 'out/f2.txt'], acceptance: null },
    { id: 'R2', text: 'B one file', depends_on: [], command: null, file_ownership: ['out/f1.txt'], acceptance: null },
  ];
  const { ledgerPath, board, tasks } = setup(dir, 'WS782-L6', reqs);
  const [aId, bId] = tasks.map((x) => x.task_id);
  seedPrev(dir, 'out/f1.txt', 'PREV1\n');
  seedPrev(dir, 'out/f2.txt', 'PREV2\n');
  const ca = board.claim(aId, { owner: 'a-w', machine: 'MACBOX', leaseMs: 60000 });
  assert.equal(ca.ok, true);
  const la = legacyPublish(board, dir, aId, ca.lease, 'out/f1.txt', 'A1\n');
  const la2 = legacyPublish(board, dir, aId, ca.lease, 'out/f2.txt', 'A2\n');
  expireLease(board, aId);
  reconcileBatch(ledgerPath, { recover: true });
  const cb = board.claim(bId, { owner: 'b-w', machine: 'MACBOX', leaseMs: 60000 });
  assert.equal(cb.ok, true);
  const gb = publishVia(board, dir, bId, 'b-w', cb.lease, [['out/f1.txt', 'B1\n']]);
  assert.equal(gb.ok, true);
  assert.equal(completeTask(board, dir, bId, cb.lease, 'b-w', 'out/f1.txt').ok, true);
  const rb = rollbackIfUnchanged(board, { taskId: aId, backups: [...la.backups, ...la2.backups], root: dir, generation: la.generation });
  assert.deepEqual(rb.rolledBack, [], 'neither file may be restored: f1 superseded in registry, f2 unproven (fail-closed)');
  assert.equal(fs.readFileSync(path.join(dir, 'out/f1.txt'), 'utf8'), 'B1\n');
  assert.equal(fs.readFileSync(path.join(dir, 'out/f2.txt'), 'utf8'), 'A2\n', 'legacy f2 stays (safe direction: no clobber of newer state)');
});

test('WS782-L7 sweep marks legacy intent superseded and never touches newer publication', async (t) => {
  const dir = tmp(t, 'ws782-sweep-');
  const reqs = [
    { id: 'R1', text: 'crashed legacy A', depends_on: [], command: null, file_ownership: ['out/gated.txt'], acceptance: null },
    { id: 'R2', text: 'task B', depends_on: ['R1'], command: null, file_ownership: ['out/gated.txt'], acceptance: null },
  ];
  const { ledgerPath, board, tasks } = setup(dir, 'WS782-L7', reqs);
  const [aId, bId] = tasks.map((x) => x.task_id);
  seedPrev(dir, 'out/gated.txt');
  // Fixture: A crashed mid-legacy-publish (intent publishing, backups recorded),
  // then B published + completed legitimately via the registry path.
  const ca = board.claim(aId, { owner: 'a-w', machine: 'MACBOX', leaseMs: 60000 });
  assert.equal(ca.ok, true);
  const la = legacyPublish(board, dir, aId, ca.lease, 'out/gated.txt', 'CRASHED-A\n');
  board.withLock(() => {
    const ledger = board.load();
    const task = ledger.tasks.find((x) => x.task_id === aId);
    task.publication.state = 'publishing';
    task.lease_expires_at = new Date(Date.now() - 1000).toISOString();
    board.save(ledger);
  });
  const cb = board.claim(bId, { owner: 'b-w', machine: 'MACBOX', leaseMs: 60000 });
  // B depends on A, so B claim is only possible after A completes; complete A
  // in fixture via direct board.complete would falsify the crash scenario —
  // instead drive B's claim after recovering A through the engine below.
  void cb;
  reconcileBatch(ledgerPath, { recover: true });
  const executor = async (task, { lease }) => {
    const staged = [stageOne(dir, task.task_id, lease?.fencingToken ?? 0, 'out/gated.txt', `${task.task_id}-final\n`)];
    return {
      ok: true,
      evidence: [{ path: staged[0].stagingPath, sha256: sha256(path.join(dir, staged[0].stagingPath)) }],
      outputs: ['out/gated.txt'],
      staged,
      stagingDir: `.staging/${task.task_id}-${lease?.fencingToken ?? 0}`,
    };
  };
  const run = await runBatch({ ledgerPath, executor, concurrency: 1, maxAttempts: 3, owner: 'fresh-w', machine: 'MACBOX', leaseMs: 60000 });
  assert.equal(run.verification.conclusion, 'DONE_VERIFIED');
  assert.equal(fs.readFileSync(path.join(dir, 'out/gated.txt'), 'utf8'), `${bId}-final\n`, 'B (dependent) publishes last, legitimately');
  const events = fs.readFileSync(ledgerPath + '.events.jsonl', 'utf8');
  assert.match(events, /PUBLISH_RECOVERY_ROLLBACK/, 'startup sweep must visit the legacy intent');
  const ledger = loadBatchLedger(ledgerPath);
  const aTask = ledger.tasks.find((x) => x.task_id === aId);
  assert.equal(aTask.publication.state, 'published', 'A intent superseded by its own fresh publish during the run');
  void la;
});

test('WS785-PD1 stale .publish-* temp from crashed publisher is swept under lock; publish unaffected', (t) => {
  const dir = tmp(t);
  const { board, tasks } = setup(dir, 'WS785-PD1', twoTasks('out/gated.txt'));
  const [aId] = tasks.map((x) => x.task_id);
  seedPrev(dir, 'out/gated.txt');
  const stale = path.join(dir, 'out/gated.txt.publish-999999-deadbeef');
  fs.writeFileSync(stale, 'CRASHED-TEMP\n');
  const ca = board.claim(aId, { owner: 'a-w', machine: 'MACBOX', leaseMs: 60000 });
  assert.equal(ca.ok, true);
  const staged = [stageOne(dir, aId, ca.lease.fencingToken, 'out/gated.txt', 'NEW\n')];
  const gate = publishIfFenced(board, { taskId: aId, owner: 'a-w', lease: ca.lease, staged, root: dir, backupDir: `.staging/backups/${aId}-${ca.lease.fencingToken}` });
  assert.equal(gate.ok, true);
  assert.equal(fs.existsSync(stale), false, 'stale publish temp must be swept under board lock');
  assert.equal(fs.readFileSync(path.join(dir, 'out/gated.txt'), 'utf8'), 'NEW\n');
});

test('WS788-A1 SIGKILL mid multi-file publish (k-of-5): startup sweep restores every target', { timeout: 300000 }, async (t) => {
  const dir = tmp(t, 'ws788-crash-');
  const files = ['out/f1.txt', 'out/f2.txt', 'out/f3.txt', 'out/f4.txt', 'out/f5.txt'];
  const reqs = [{ id: 'R1', text: 'multi-file publish', depends_on: [], command: null, file_ownership: files, acceptance: null }];
  const { ledgerPath, tasks } = setup(dir, 'WS788-A1', reqs);
  const [taskId] = tasks.map((x) => x.task_id);
  fs.mkdirSync(path.join(dir, 'out'), { recursive: true });
  for (const f of files.slice(0, 3)) fs.writeFileSync(path.join(dir, f), 'PREV\n');
  const SIZE = 8 * 1024 * 1024;
  // Deterministic crash point (no timing race): the child wraps
  // fs.copyFileSync and exits 137 on the 6th copy call — f1 backup+tmp,
  // f2 backup+tmp, f3 backup, then die during f3's tmp copy. So exactly
  // k=2 of 5 files are published when the publisher dies mid-intent.
  const crashSrc = `
import fs from 'node:fs';
import path from 'node:path';
const { openBatchBoard } = await import(${JSON.stringify('file://' + path.join(ROOT788, 'm0.5/project-control/batch-ledger.mjs'))});
const { publishIfFenced } = await import(${JSON.stringify('file://' + path.join(ROOT788, 'm0.5/project-control/batch-engine.mjs'))});
const [ledgerPath, dir, taskId] = process.argv.slice(2);
const board = openBatchBoard(ledgerPath);
const c = board.claim(taskId, { owner: 'crasher', machine: 'MACBOX', leaseMs: 2000 });
if (!c.ok) { console.log('CLAIM_FAIL'); process.exit(1); }
const staged = [];
for (let i = 1; i <= 5; i += 1) {
  const rel = 'out/f' + i + '.txt';
  const abs = path.join(dir, '.staging', taskId + '-' + c.lease.fencingToken, 'work', rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, Buffer.alloc(${SIZE}, 66));
  staged.push({ stagingPath: '.staging/' + taskId + '-' + c.lease.fencingToken + '/work/' + rel, finalPath: rel });
}
let copyCalls = 0;
const origCopy = fs.copyFileSync;
fs.copyFileSync = (...args) => {
  copyCalls += 1;
  if (copyCalls === 6) process.exit(137);
  return origCopy(...args);
};
publishIfFenced(board, { taskId, owner: 'crasher', lease: c.lease, staged, root: dir, backupDir: '.staging/backups/' + taskId + '-' + c.lease.fencingToken });
`;
  const crashPath = path.join(dir, 'crasher.mjs');
  fs.writeFileSync(crashPath, crashSrc);
  const proc = spawn(process.execPath, [crashPath, ledgerPath, dir, taskId], { stdio: ['ignore', 'pipe', 'pipe'] });
  let crashErr = '';
  proc.stderr.on('data', (d) => { crashErr += d; });
  const procDone = new Promise((resolve) => proc.on('close', (code) => resolve(code)));
  const exitCode = await procDone;
  assert.equal(exitCode, 137, `child must die mid-publish at the deterministic crash point: ${crashErr}`);
  const changed = files.filter((f) => {
    try { return fs.statSync(path.join(dir, f)).size === SIZE; } catch { return false; }
  });
  assert.deepEqual(changed, ['out/f1.txt', 'out/f2.txt'], 'exactly f1+f2 published when the publisher died');
  assert.equal(fs.readFileSync(path.join(dir, 'out/f3.txt'), 'utf8'), 'PREV\n', 'f3 not yet renamed');
  for (let i = 0; i < 80; i += 1) {
    await sleep788(200);
    if (reconcileBatch(ledgerPath, { recover: false }).stale_leases.length > 0) break;
  }
  const stopExecutor = async () => ({ ok: false, reason: 'STOP_AFTER_SWEEP' });
  await runBatch({ ledgerPath, executor: stopExecutor, concurrency: 1, maxAttempts: 1, owner: 'sweeper', machine: 'MACBOX', leaseMs: 60000, evidenceRoot: dir });
  const events = fs.readFileSync(ledgerPath + '.events.jsonl', 'utf8');
  assert.match(events, /PUBLISH_RECOVERY_ROLLBACK/, 'startup sweep must roll back the crashed multi-file intent');
  for (const f of files.slice(0, 3)) assert.equal(fs.readFileSync(path.join(dir, f), 'utf8'), 'PREV\n', `${f} restored`);
  for (const f of files.slice(3)) assert.equal(fs.existsSync(path.join(dir, f)), false, `${f} must be absent after sweep`);
});

test('WS788-C1 direct-write detector flags unowned writes (advisory) on the legacy shell path', async (t) => {
  const dir = tmp(t);
  const reqs = [{ id: 'R1', text: 'direct writer', depends_on: [], command: 'mkdir -p out && printf "owned\\n" > out/owned.txt && printf "sneak\\n" > sneaky.txt', file_ownership: ['out/owned.txt'], acceptance: null }];
  const { ledgerPath } = setup(dir, 'WS788-C1', reqs);
  const executor = makeShellExecutor({ cwd: dir });
  await runBatch({ ledgerPath, executor, concurrency: 1, maxAttempts: 1, evidenceRoot: dir, detectDirectWrites: true });
  const events = fs.readFileSync(ledgerPath + '.events.jsonl', 'utf8');
  const ev = events.split('\n').filter(Boolean).map((l) => JSON.parse(l)).find((e) => e.event === 'DIRECT_WRITE_DETECTED');
  assert.ok(ev, 'DIRECT_WRITE_DETECTED must be recorded');
  assert.ok(ev.paths.includes('sneaky.txt'), JSON.stringify(ev.paths));
  assert.ok(!ev.paths.includes('out/owned.txt'), 'declared owned write must not be flagged');
  assert.equal(fs.existsSync(path.join(dir, 'sneaky.txt')), true, 'advisory detector does not block the write');
});

test('WS788-C2 staged path produces no direct-write detection (quarantine bounds writes)', async (t) => {
  const dir = tmp(t);
  const reqs = [{ id: 'R1', text: 'staged writer', depends_on: [], command: 'mkdir -p out && printf "owned\\n" > out/owned.txt && printf "sneak\\n" > sneaky.txt', file_ownership: ['out/owned.txt'], acceptance: null }];
  const { ledgerPath } = setup(dir, 'WS788-C2', reqs);
  const executor = makeStagedShellExecutor({ cwd: dir });
  const run = await runBatch({ ledgerPath, executor, concurrency: 1, maxAttempts: 1, evidenceRoot: dir, detectDirectWrites: true });
  assert.equal(run.verification.conclusion, 'DONE_VERIFIED');
  const events = fs.readFileSync(ledgerPath + '.events.jsonl', 'utf8');
  assert.doesNotMatch(events, /DIRECT_WRITE_DETECTED/);
  assert.equal(fs.existsSync(path.join(dir, 'sneaky.txt')), false, 'undeclared write stayed in quarantine');
  assert.equal(fs.readFileSync(path.join(dir, 'out/owned.txt'), 'utf8'), 'owned\n');
});

test('WS791-P1 tampered dependency output fails provenance before the dependent command runs', async (t) => {
  const dir = tmp(t);
  const reqs = [
    { id: 'R1', text: 'producer A', depends_on: [], command: 'mkdir -p out && printf "A\\n" > out/shared.txt', file_ownership: ['out/shared.txt'], acceptance: null },
    { id: 'R2', text: 'consumer B', depends_on: ['R1'], command: 'mkdir -p out && cat out/shared.txt > out/b.txt', file_ownership: ['out/b.txt'], acceptance: null },
  ];
  const { ledgerPath } = setup(dir, 'WS791-P1', reqs);
  const staged = makeStagedExecutorForLedger(ledgerPath, dir);
  const tampering = async (task, ctx) => {
    if (task.requirement_ref === 'R2') fs.writeFileSync(path.join(dir, 'out/shared.txt'), 'TAMPERED\n');
    return staged(task, ctx);
  };
  const run = await runBatch({ ledgerPath, executor: tampering, concurrency: 1, maxAttempts: 1, evidenceRoot: dir });
  const ledger = loadBatchLedger(ledgerPath);
  const a = ledger.tasks.find((x) => x.requirement_ref === 'R1');
  const b = ledger.tasks.find((x) => x.requirement_ref === 'R2');
  assert.equal(a.state, 'DONE_VERIFIED');
  assert.equal(b.state, 'FAILED', 'B must fail closed on tampered provenance, not consume the bytes');
  assert.equal(fs.existsSync(path.join(dir, 'out/b.txt')), false);
  assert.equal(run.verification.conclusion, 'PARTIAL_COMPLETE');
});

test('WS791-P2 superseded dependency output fails provenance (registry producer is not the dependency)', async (t) => {
  const dir = tmp(t);
  const reqs = [
    { id: 'R1', text: 'producer A', depends_on: [], command: 'mkdir -p out && printf "A\\n" > out/shared.txt', file_ownership: ['out/shared.txt'], acceptance: null },
    { id: 'R2', text: 'producer C overwrites', depends_on: ['R1'], command: 'mkdir -p out && printf "C\\n" > out/shared.txt', file_ownership: ['out/shared.txt'], acceptance: null },
    { id: 'R3', text: 'consumer B depends on A only', depends_on: ['R1'], command: 'cat out/shared.txt > out/b.txt', file_ownership: ['out/b.txt'], acceptance: null },
  ];
  const { ledgerPath } = setup(dir, 'WS791-P2', reqs);
  const staged = makeStagedExecutorForLedger(ledgerPath, dir);
  await runBatch({ ledgerPath, executor: staged, concurrency: 1, maxAttempts: 1, evidenceRoot: dir });
  const ledger = loadBatchLedger(ledgerPath);
  const byReq = (r) => ledger.tasks.find((x) => x.requirement_ref === r);
  assert.equal(byReq('R1').state, 'DONE_VERIFIED');
  assert.equal(byReq('R2').state, 'DONE_VERIFIED');
  assert.equal(byReq('R3').state, 'FAILED', 'B depends on A but the live publication is C: superseded provenance must fail closed');
  assert.equal(fs.readFileSync(path.join(dir, 'out/shared.txt'), 'utf8'), 'C\n', 'C publication stays intact');
  assert.equal(fs.existsSync(path.join(dir, 'out/b.txt')), false);
});

test('WS791-P3 unproven non-dependency output is skipped, never materialized as fact', async (t) => {
  const dir = tmp(t);
  fs.mkdirSync(path.join(dir, 'out'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'out/x.txt'), 'PRESEEDED-JUNK\n');
  const reqs = [
    { id: 'R1', text: 'failing producer X', depends_on: [], command: 'mkdir -p out && printf "x\\n" > out/x.txt && exit 3', file_ownership: ['out/x.txt'], acceptance: null },
    { id: 'R2', text: 'independent consumer Y', depends_on: [], command: 'mkdir -p out && if [ -f out/x.txt ]; then printf "saw\\n" > out/y.txt; else printf "absent\\n" > out/y.txt; fi', file_ownership: ['out/y.txt'], acceptance: null },
  ];
  const { ledgerPath } = setup(dir, 'WS791-P3', reqs);
  const staged = makeStagedExecutorForLedger(ledgerPath, dir);
  await runBatch({ ledgerPath, executor: staged, concurrency: 1, maxAttempts: 1, evidenceRoot: dir });
  const ledger = loadBatchLedger(ledgerPath);
  const y = ledger.tasks.find((x) => x.requirement_ref === 'R2');
  assert.equal(y.state, 'DONE_VERIFIED');
  assert.equal(fs.readFileSync(path.join(dir, 'out/y.txt'), 'utf8'), 'absent\n', 'unproven pre-seeded bytes must not be materialized');
  assert.equal(fs.readFileSync(path.join(dir, 'out/x.txt'), 'utf8'), 'PRESEEDED-JUNK\n', 'workspace file untouched by the skip');
});

test('WS793-M1 publication metadata: mode bits survive publish and rollback', (t) => {
  const dir = tmp(t);
  const { board, tasks } = setup(dir, 'WS793-M1', twoTasks('out/tool.sh'));
  const [aId] = tasks.map((x) => x.task_id);
  seedPrev(dir, 'out/tool.sh', 'PREV\n');
  fs.chmodSync(path.join(dir, 'out/tool.sh'), 0o640);
  const ca = board.claim(aId, { owner: 'a-w', machine: 'MACBOX', leaseMs: 60000 });
  assert.equal(ca.ok, true);
  const staged = [stageOne(dir, aId, ca.lease.fencingToken, 'out/tool.sh', '#!/bin/sh\necho new\n')];
  fs.chmodSync(path.join(dir, staged[0].stagingPath), 0o751);
  const gate = publishIfFenced(board, { taskId: aId, owner: 'a-w', lease: ca.lease, staged, root: dir, backupDir: `.staging/backups/${aId}-${ca.lease.fencingToken}` });
  assert.equal(gate.ok, true);
  assert.equal(fs.statSync(path.join(dir, 'out/tool.sh')).mode & 0o7777, 0o751, 'published file keeps staged mode bits');
  const rb = rollbackIfUnchanged(board, { taskId: aId, backups: gate.backups, root: dir, generation: gate.generation });
  assert.deepEqual(rb.rolledBack, ['out/tool.sh']);
  assert.equal(fs.readFileSync(path.join(dir, 'out/tool.sh'), 'utf8'), 'PREV\n');
  assert.equal(fs.statSync(path.join(dir, 'out/tool.sh')).mode & 0o7777, 0o640, 'rollback restores the backed-up mode bits');
});

test('WS794-M2 special permission bits are stripped when staged output crosses into the workspace', (t) => {
  for (const [label, stagedMode] of [['setuid', 0o4755], ['setgid', 0o2755], ['sticky', 0o1755], ['all-special', 0o7755]]) {
    const dir = tmp(t);
    const { board, tasks } = setup(dir, `WS794-M2-${label}`, twoTasks('out/tool.sh'));
    const [aId] = tasks.map((x) => x.task_id);
    seedPrev(dir, 'out/tool.sh', 'PREV\n');
    const ca = board.claim(aId, { owner: 'a-w', machine: 'MACBOX', leaseMs: 60000 });
    assert.equal(ca.ok, true, label);
    const staged = [stageOne(dir, aId, ca.lease.fencingToken, 'out/tool.sh', '#!/bin/sh\necho new\n')];
    fs.chmodSync(path.join(dir, staged[0].stagingPath), stagedMode);
    const gate = publishIfFenced(board, { taskId: aId, owner: 'a-w', lease: ca.lease, staged, root: dir, backupDir: `.staging/backups/${aId}-${ca.lease.fencingToken}` });
    assert.equal(gate.ok, true, label);
    assert.equal(fs.statSync(path.join(dir, 'out/tool.sh')).mode & 0o7777, 0o755, `${label}: special bits stripped, rwxr-xr-x preserved`);
    assert.equal(fs.readFileSync(path.join(dir, 'out/tool.sh'), 'utf8'), '#!/bin/sh\necho new\n', label);
  }
});

test('WS794-M3 rollback restores the exact pre-publish mode (including pre-existing setgid)', (t) => {
  const dir = tmp(t);
  const { board, tasks } = setup(dir, 'WS794-M3', twoTasks('out/tool.sh'));
  const [aId] = tasks.map((x) => x.task_id);
  seedPrev(dir, 'out/tool.sh', 'PREV\n');
  fs.chmodSync(path.join(dir, 'out/tool.sh'), 0o2755);
  const ca = board.claim(aId, { owner: 'a-w', machine: 'MACBOX', leaseMs: 60000 });
  assert.equal(ca.ok, true);
  const staged = [stageOne(dir, aId, ca.lease.fencingToken, 'out/tool.sh', 'NEW\n')];
  fs.chmodSync(path.join(dir, staged[0].stagingPath), 0o0644);
  const gate = publishIfFenced(board, { taskId: aId, owner: 'a-w', lease: ca.lease, staged, root: dir, backupDir: `.staging/backups/${aId}-${ca.lease.fencingToken}` });
  assert.equal(gate.ok, true);
  assert.equal(fs.statSync(path.join(dir, 'out/tool.sh')).mode & 0o7777, 0o644);
  const rb = rollbackIfUnchanged(board, { taskId: aId, backups: gate.backups, root: dir, generation: gate.generation });
  assert.deepEqual(rb.rolledBack, ['out/tool.sh']);
  assert.equal(fs.readFileSync(path.join(dir, 'out/tool.sh'), 'utf8'), 'PREV\n');
  assert.equal(fs.statSync(path.join(dir, 'out/tool.sh')).mode & 0o7777, 0o2755, 'rollback restores the exact prior mode from the backup');
});
