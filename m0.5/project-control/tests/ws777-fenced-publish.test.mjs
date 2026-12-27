// CAI-WORK-777 — fenced staging, verified publish & stale-worker protection.
// Proves: staged shell outputs publish only after a fence heartbeat under
// the live lease; a stale worker (lease expired + reassigned) cannot
// publish into the shared workspace; undeclared outputs are quarantined;
// checkpoint replay republishes without re-executing.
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
import { runBatch, makeStagedShellExecutor, makeShellExecutor } from '../batch-engine.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const sha256 = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function tmp(t, prefix = 'ws777-publish-') {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
}
function makeLedger(dir, batchId, reqs) {
  const { tasks } = decomposeRequirements(reqs, { batchId });
  const ledgerPath = path.join(dir, `${batchId}-ledger.json`);
  createBatchLedger(ledgerPath, { batchId, requirements: reqs, tasks });
  return { ledgerPath, tasks };
}
function req(id, text, files, dependsOn = []) {
  return { id, text, depends_on: dependsOn, command: null, file_ownership: files, acceptance: null };
}
function stagedResultFor(dir, taskId, token, content, rel = `out/${taskId}.txt`) {
  const stageName = `${taskId}-${token}`;
  const workAbs = path.join(dir, '.staging', stageName, 'work');
  fs.mkdirSync(workAbs, { recursive: true });
  const abs = path.join(workAbs, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, content);
  return {
    ok: true,
    evidence: [{ path: `.staging/${stageName}/work/${rel}`, sha256: sha256(abs) }],
    outputs: [rel],
    staged: [{ stagingPath: `.staging/${stageName}/work/${rel}`, finalPath: rel }],
    stagingDir: `.staging/${stageName}`,
  };
}

test('WS777-P1 staged shell publish: dependent tasks publish in order, staging cleaned', async (t) => {
  const dir = tmp(t);
  const reqs = [
    { ...req('R1', 'first', ['out/shared.txt']), command: 'mkdir -p out && printf "first\\n" > out/shared.txt' },
    { ...req('R2', 'second overwrites shared', ['out/shared.txt'], ['R1']), command: 'mkdir -p out && printf "second\\n" > out/shared.txt' },
  ];
  const { ledgerPath } = makeLedger(dir, 'WS777-P1', reqs);
  const executor = makeStagedShellExecutor({ cwd: dir, stagingRoot: path.join(dir, '.staging') });
  const run = await runBatch({ ledgerPath, executor, concurrency: 2, maxAttempts: 1, owner: 'ws777-p1', leaseMs: 60000 });
  assert.equal(run.verification.conclusion, 'DONE_VERIFIED');
  assert.equal(fs.readFileSync(path.join(dir, 'out/shared.txt'), 'utf8'), 'second\n');
  const ledger = loadBatchLedger(ledgerPath);
  assert.ok(ledger.tasks.every((x) => x.evidence.some((e) => e.path === 'out/shared.txt')), 'evidence rewritten to final paths');
  assert.equal(fs.existsSync(path.join(dir, '.staging')), false, 'staging cleaned after publish+complete');
  const events = fs.readFileSync(ledgerPath + '.events.jsonl', 'utf8');
  assert.match(events, /TASK_PUBLISHED/);
});

test('WS777-P2 undeclared outputs are quarantined, never published', async (t) => {
  const dir = tmp(t);
  const reqs = [
    { ...req('R1', 'declared only', ['out/declared.txt']), command: 'mkdir -p out && printf "ok\\n" > out/declared.txt && printf "sneaky\\n" > out/secret.txt' },
  ];
  const { ledgerPath } = makeLedger(dir, 'WS777-P2', reqs);
  const executor = makeStagedShellExecutor({ cwd: dir, stagingRoot: path.join(dir, '.staging') });
  const run = await runBatch({ ledgerPath, executor, concurrency: 1, maxAttempts: 1, owner: 'ws777-p2', leaseMs: 60000 });
  assert.equal(run.verification.conclusion, 'DONE_VERIFIED');
  assert.equal(fs.readFileSync(path.join(dir, 'out/declared.txt'), 'utf8'), 'ok\n');
  assert.equal(fs.existsSync(path.join(dir, 'out/secret.txt')), false, 'undeclared output must not reach the workspace');
});

test('WS777-P3 stale worker publish is DENIED_FENCED after reassignment (multi-process)', { timeout: 120000 }, async (t) => {
  const dir = tmp(t, 'ws777-stale-');
  const reqs = [req('R1', 'contested file', ['out/shared.txt'])];
  const { ledgerPath, tasks } = makeLedger(dir, 'WS777-P3', reqs);
  const taskId = tasks[0].task_id;
  // Stale worker: separate OS process. It writes ONLY to its staging dir,
  // blocks synchronously past its 300ms lease, then tries to settle.
  const staleWorkerSrc = `
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
const { runBatch } = await import(${JSON.stringify('file://' + path.join(ROOT, 'm0.5/project-control/batch-engine.mjs'))});
const [ledgerPath, ledgerDir] = process.argv.slice(2);
const sha256 = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const executor = async (task, { lease }) => {
  const stageName = task.task_id + '-' + (lease?.fencingToken ?? 0);
  const workAbs = path.join(ledgerDir, '.staging', stageName, 'work');
  fs.mkdirSync(workAbs, { recursive: true });
  const abs = path.join(workAbs, 'out/shared.txt');
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, 'STALE\\n');
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2500);
  return {
    ok: true,
    evidence: [{ path: '.staging/' + stageName + '/work/out/shared.txt', sha256: sha256(abs) }],
    outputs: ['out/shared.txt'],
    staged: [{ stagingPath: '.staging/' + stageName + '/work/out/shared.txt', finalPath: 'out/shared.txt' }],
    stagingDir: '.staging/' + stageName,
  };
};
const run = await runBatch({ ledgerPath, executor, concurrency: 1, maxAttempts: 3, leaseMs: 300, owner: 'stale-w', machine: 'MACBOX' });
console.log(JSON.stringify({ owner: 'stale-w', conclusion: run.verification.conclusion }));
`;
  const stalePath = path.join(dir, 'stale-worker.mjs');
  fs.writeFileSync(stalePath, staleWorkerSrc);
  const stale = spawn(process.execPath, [stalePath, ledgerPath, dir], { stdio: ['ignore', 'pipe', 'pipe'] });
  let staleOut = '', staleErr = '';
  stale.stdout.on('data', (d) => { staleOut += d; });
  stale.stderr.on('data', (d) => { staleErr += d; });
  const staleDone = new Promise((resolve) => stale.on('close', (code) => resolve(code)));
  // Wait until the stale worker holds the claim, let its lease expire, recover.
  let claimed = false;
  for (let i = 0; i < 40 && !claimed; i += 1) {
    await sleep(100);
    claimed = loadBatchLedger(ledgerPath).tasks.some((x) => x.task_id === taskId && ['CLAIMED', 'RUNNING', 'VERIFYING'].includes(x.state));
  }
  assert.equal(claimed, true, 'stale worker must hold the claim first');
  await sleep(1200); // lease (300ms) long expired while the worker is blocked
  const rec = reconcileBatch(ledgerPath, { recover: true });
  assert.deepEqual(rec.recovered, [taskId]);
  // Fresh worker publishes its own staged content legitimately.
  const fresh = await runBatch({
    ledgerPath, concurrency: 1, maxAttempts: 3, owner: 'fresh-w', machine: 'MACBOX',
    executor: async (task, { lease }) => stagedResultFor(dir, task.task_id, lease?.fencingToken ?? 0, 'FRESH\n', 'out/shared.txt'),
  });
  assert.equal(fresh.verification.conclusion, 'DONE_VERIFIED');
  assert.equal(fs.readFileSync(path.join(dir, 'out/shared.txt'), 'utf8'), 'FRESH\n');
  // Now release the stale worker: its settle must be fenced off.
  const staleCode = await staleDone;
  assert.equal(staleCode, 0, staleErr);
  assert.equal(fs.readFileSync(path.join(dir, 'out/shared.txt'), 'utf8'), 'FRESH\n', 'stale publish must not clobber the workspace');
  const events = fs.readFileSync(ledgerPath + '.events.jsonl', 'utf8');
  assert.match(events, /TASK_PUBLISH_DENIED_FENCED/);
  const ledger = loadBatchLedger(ledgerPath);
  const done = ledger.tasks.find((x) => x.task_id === taskId);
  assert.equal(done.state, 'DONE_VERIFIED');
  assert.equal(fs.existsSync(path.join(dir, '.staging')), false, 'both staging dirs cleaned (denied + published)');
});

test('WS777-P4 checkpoint replay republishes staged output without re-executing', async (t) => {
  const dir = tmp(t);
  const reqs = [req('R1', 'replay me', ['out/replay.txt'])];
  const { ledgerPath, tasks } = makeLedger(dir, 'WS777-P4', reqs);
  const taskId = tasks[0].task_id;
  const staged = stagedResultFor(dir, taskId, 0, 'from-checkpoint\n', 'out/replay.txt');
  const board = openBatchBoard(ledgerPath);
  board.withLock(() => {
    const ledger = board.load();
    const task = ledger.tasks.find((x) => x.task_id === taskId);
    task.checkpoint = {
      evidence: [{ path: 'out/replay.txt', sha256: sha256(path.join(dir, staged.staged[0].stagingPath)) }],
      stagedEvidence: staged.evidence,
      staged: staged.staged,
      stagingDir: staged.stagingDir,
      outputs: ['out/replay.txt'],
      at: new Date().toISOString(),
    };
    board.save(ledger);
  });
  let executions = 0;
  const executor = async () => { executions += 1; return { ok: false, reason: 'MUST_NOT_EXECUTE' }; };
  const run = await runBatch({ ledgerPath, executor, concurrency: 1, maxAttempts: 1, owner: 'ws777-p4', leaseMs: 60000 });
  assert.equal(executions, 0, 'replay must not re-execute the side effect');
  assert.equal(run.verification.conclusion, 'DONE_VERIFIED');
  assert.equal(fs.readFileSync(path.join(dir, 'out/replay.txt'), 'utf8'), 'from-checkpoint\n');
  assert.equal(fs.existsSync(path.join(dir, staged.stagingDir)), false, 'staging cleaned after replay publish');
});

test('WS777-P5 legacy direct shell executor path is unchanged', async (t) => {
  const dir = tmp(t);
  const reqs = [
    { ...req('R1', 'legacy direct', ['out/legacy.txt']), command: 'mkdir -p out && printf "legacy\\n" > out/legacy.txt' },
  ];
  const { ledgerPath } = makeLedger(dir, 'WS777-P5', reqs);
  const run = await runBatch({ ledgerPath, executor: makeShellExecutor({ cwd: dir }), concurrency: 1, maxAttempts: 1, owner: 'ws777-p5', leaseMs: 60000 });
  assert.equal(run.verification.conclusion, 'DONE_VERIFIED');
  assert.equal(fs.readFileSync(path.join(dir, 'out/legacy.txt'), 'utf8'), 'legacy\n');
});

test('WS788-B1 staged executor materializes declared inputs; missing input fails closed', async (t) => {
  const dir = tmp(t);
  fs.mkdirSync(path.join(dir, 'in'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'in/data.txt'), 'INPUT-DATA\n');
  const reqs = [{ id: 'R1', text: 'transform input', depends_on: [], command: 'mkdir -p out && cat in/data.txt > out/result.txt', file_ownership: ['out/result.txt'], acceptance: null }];
  const { ledgerPath } = makeLedger(dir, 'WS788B1', reqs);
  const executor = makeStagedShellExecutor({ cwd: dir, inputPaths: ['in/data.txt'] });
  const run = await runBatch({ ledgerPath, executor, concurrency: 1, maxAttempts: 1, evidenceRoot: dir });
  assert.equal(run.verification.conclusion, 'DONE_VERIFIED');
  assert.equal(fs.readFileSync(path.join(dir, 'out/result.txt'), 'utf8'), 'INPUT-DATA\n');
  // Control: a declared-but-missing input fails closed instead of running empty.
  const dir2 = tmp(t);
  const l2 = makeLedger(dir2, 'WS788B1X', reqs);
  const ex2 = makeStagedShellExecutor({ cwd: dir2, inputPaths: ['in/missing.txt'] });
  const run2 = await runBatch({ ledgerPath: l2.ledgerPath, executor: ex2, concurrency: 1, maxAttempts: 1, evidenceRoot: dir2 });
  assert.notEqual(run2.verification.conclusion, 'DONE_VERIFIED');
  assert.equal(fs.existsSync(path.join(dir2, 'out/result.txt')), false);
});
