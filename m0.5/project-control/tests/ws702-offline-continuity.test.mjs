// WS702 (CAI-WORK-702 offline continuity, crash recovery & auto-resume):
// proves (with REAL process kills, torn writes and fake connectivity)
// that a batch survives power/process/network loss without losing state,
// re-verifies checkpoints BEFORE retrying (no duplicate side effects),
// waits out offline periods for HOSTED work while LOCAL work flows, and
// resumes automatically — all without touching protected files, the live
// plugin, or a production store. No network, no inference.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseWorkOrder, decomposeRequirements } from '../batch-workorder.mjs';
import { createBatchLedger, loadBatchLedger, openBatchBoard } from '../batch-ledger.mjs';
import { runBatch, makeShellExecutor, batchEventsPath } from '../batch-engine.mjs';
import { resumeBatch, classifyInterrupted, waitForNetwork, isNetworkBoundTask } from '../batch-continuity.mjs';
import { canonicalProtectedPresent, CANONICAL_SKIP_REASON } from './helpers/ws608-protected-fixture.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const PC = path.join(ROOT, 'm0.5/project-control');
const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function tmpDir(t) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'ws702-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
}

function planBatch(dir, text, batchId = 'T702') {
  const { requirements, warnings } = parseWorkOrder(text);
  const { tasks } = decomposeRequirements(requirements, { batchId });
  const ledgerPath = path.join(dir, 'ledger.json');
  createBatchLedger(ledgerPath, { batchId, requirements, tasks });
  return { ledgerPath, requirements, tasks, warnings };
}

function artifactExecutor(root, counter = { calls: 0 }) {
  return async (task) => {
    counter.calls += 1;
    counter[task.task_id] = (counter[task.task_id] || 0) + 1;
    const rel = `${task.task_id}.out`;
    const abs = path.join(root, rel);
    fs.writeFileSync(abs, `done:${task.task_id}\n`);
    return { ok: true, evidence: [{ path: rel, sha256: sha(abs) }], outputs: [rel], note: 'fake-ok' };
  };
}

function events(ledgerPath) {
  return fs.readFileSync(batchEventsPath(ledgerPath), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
}

test('WS702 parse: network directive flows to task.requires_network', () => {
  const { requirements } = parseWorkOrder([
    '- local step `cmd: true`',
    '- hosted step network: hosted `cmd: true`',
    '- any step network: any `cmd: true`',
  ].join('\n'));
  assert.equal(requirements[1].network, 'HOSTED');
  const { tasks } = decomposeRequirements(requirements, { batchId: 'N7' });
  assert.equal(isNetworkBoundTask(tasks[0]), false);
  assert.equal(isNetworkBoundTask(tasks[1]), true);
  assert.equal(tasks[1].requires_network, true);
  assert.equal(isNetworkBoundTask(tasks[2]), false);
});

test('WS702 offline gate: LOCAL flows, HOSTED waits without burning attempts, then completes when online', async (t) => {
  const dir = tmpDir(t);
  const { ledgerPath } = planBatch(dir, [
    '- local `cmd: true`',
    '- hosted network: hosted `cmd: true`',
    '- join depends on R1, R2 `cmd: true`',
  ].join('\n'));
  const counter = { calls: 0 };
  const t0 = Date.now();
  let probes = 0;
  const probe = async () => { probes += 1; return Date.now() - t0 > 1200; };
  const r = await resumeBatch({
    ledgerPath, executor: artifactExecutor(dir, counter), probe,
    concurrency: 2, maxAttempts: 3, backoffMs: () => 20, evidenceRoot: dir,
  });
  assert.equal(r.network.online_at_start, false);
  assert.equal(r.run.verification.conclusion, 'DONE_VERIFIED', JSON.stringify(r.run.verification.gaps));
  assert.ok(r.run.stats.networkWait >= 1, 'hosted task must be held while offline');
  assert.ok(events(ledgerPath).some((e) => e.event === 'NETWORK_WAIT' && e.task_id === 'T702-T02'));
  const tasks = loadBatchLedger(ledgerPath).tasks;
  const hosted = tasks.find((x) => x.task_id === 'T702-T02');
  assert.equal(hosted.attempt_count, 1, 'waiting for network must not burn attempts');
  assert.equal(counter['T702-T02'], 1);
  assert.ok(probes >= 2);
});

test('WS702 verify-before-retry: valid checkpoint replays WITHOUT re-executing the side effect', async (t) => {
  const dir = tmpDir(t);
  const { ledgerPath } = planBatch(dir, '- side effect `cmd: true`\n');
  // Simulate: attempt 1 produced the artifact + checkpoint, then the
  // process died before complete() could be recorded (state UNKNOWN).
  const board = openBatchBoard(ledgerPath);
  const rel = 'T702-T01.out';
  fs.writeFileSync(path.join(dir, rel), 'already-done\n');
  board.withLock(() => {
    const ledger = board.load();
    const task = ledger.tasks[0];
    task.state = 'UNKNOWN';
    task.attempt_count = 1;
    task.checkpoint = { evidence: [{ path: rel, sha256: sha(path.join(dir, rel)) }], outputs: [rel], at: new Date().toISOString() };
    task.history.push({ at: new Date().toISOString(), event: 'CRASH_AFTER_EFFECT' });
    board.save(ledger);
  });
  const counter = { calls: 0 };
  const r = await resumeBatch({
    ledgerPath, executor: artifactExecutor(dir, counter),
    concurrency: 1, evidenceRoot: dir,
  });
  assert.equal(counter.calls, 0, 'executor must NOT run again when the checkpoint verifies');
  assert.equal(r.run.stats.idempotentReplay, 1);
  assert.equal(r.run.verification.conclusion, 'DONE_VERIFIED');
  assert.ok(events(ledgerPath).some((e) => e.event === 'IDEMPOTENT_REPLAY'));
  const task = loadBatchLedger(ledgerPath).tasks[0];
  assert.equal(task.state, 'DONE_VERIFIED');
  assert.equal(task.checkpoint, null);
});

test('WS702 invalid checkpoint is discarded and the task actually re-executes', async (t) => {
  const dir = tmpDir(t);
  const { ledgerPath } = planBatch(dir, '- side effect `cmd: true`\n');
  const board = openBatchBoard(ledgerPath);
  fs.writeFileSync(path.join(dir, 'T702-T01.out'), 'tampered\n');
  board.withLock(() => {
    const ledger = board.load();
    const task = ledger.tasks[0];
    task.state = 'UNKNOWN';
    task.attempt_count = 1;
    task.checkpoint = { evidence: [{ path: 'T702-T01.out', sha256: '0'.repeat(64) }], outputs: [], at: new Date().toISOString() };
    board.save(ledger);
  });
  const counter = { calls: 0 };
  const r = await resumeBatch({
    ledgerPath, executor: artifactExecutor(dir, counter),
    concurrency: 1, evidenceRoot: dir,
  });
  assert.equal(counter.calls, 1, 'unverifiable checkpoint must fall back to real execution');
  assert.equal(r.run.stats.idempotentReplay, 0);
  assert.ok(events(ledgerPath).some((e) => e.event === 'CHECKPOINT_INVALID_DISCARDED'));
  assert.equal(r.run.verification.conclusion, 'DONE_VERIFIED');
});

test('WS702 UNKNOWN without proof is requeued explicitly (never silent, never blind-DONE)', async (t) => {
  const dir = tmpDir(t);
  const { ledgerPath } = planBatch(dir, '- mystery `cmd: true`\n');
  const board = openBatchBoard(ledgerPath);
  board.withLock(() => {
    const ledger = board.load();
    ledger.tasks[0].state = 'UNKNOWN';
    ledger.tasks[0].attempt_count = 1;
    board.save(ledger);
  });
  const r = await resumeBatch({
    ledgerPath, executor: artifactExecutor(dir, { calls: 0 }),
    concurrency: 1, evidenceRoot: dir,
  });
  assert.deepEqual(r.requeued_unknown, ['T702-T01']);
  assert.equal(r.classification_before.unknown_without_proof.length, 1);
  const task = loadBatchLedger(ledgerPath).tasks[0];
  assert.ok(task.history.some((h) => h.event === 'RESUME_REQUEUE_UNKNOWN'));
  assert.equal(r.run.verification.conclusion, 'DONE_VERIFIED');
});

test('WS702 live-claimed task is never stolen by resume (owner still alive)', async (t) => {
  const dir = tmpDir(t);
  const { ledgerPath } = planBatch(dir, '- owned `cmd: true`\n');
  const board = openBatchBoard(ledgerPath);
  const claim = board.claim('T702-T01', { owner: 'other-worker', machine: 'MACBOX', leaseMs: 60000 });
  assert.equal(claim.ok, true);
  const r = await resumeBatch({
    ledgerPath, executor: artifactExecutor(dir, { calls: 0 }),
    concurrency: 1, evidenceRoot: dir,
  });
  assert.equal(r.classification_before.claimed_live.length, 1);
  assert.deepEqual(r.recovered_stale, []);
  assert.equal(r.run.verification.conclusion, 'PARTIAL_COMPLETE');
  assert.equal(loadBatchLedger(ledgerPath).tasks[0].state, 'CLAIMED', 'live lease must survive resume untouched');
});

test('WS702 torn write: garbage .tmp sibling is ignored, ledger still loads and resumes', async (t) => {
  const dir = tmpDir(t);
  const { ledgerPath } = planBatch(dir, '- step `cmd: true`\n');
  fs.writeFileSync(`${ledgerPath}.tmp.999999`, '{"tasks":[{"task_id":"TORN"'); // power loss mid-write
  const loaded = loadBatchLedger(ledgerPath);
  assert.equal(loaded.tasks.length, 1);
  const r = await resumeBatch({
    ledgerPath, executor: artifactExecutor(dir, { calls: 0 }),
    concurrency: 1, evidenceRoot: dir,
  });
  assert.equal(r.run.verification.conclusion, 'DONE_VERIFIED');
});

test('WS702 waitForNetwork: exponential backoff, bounded probes, abort honored', async () => {
  let calls = 0;
  const probe = async () => { calls += 1; return calls >= 4; };
  const w = await waitForNetwork({ probe, initialMs: 5, maxMs: 20 });
  assert.equal(w.online, true);
  assert.equal(calls, 4);
  const ac = new AbortController();
  setTimeout(() => ac.abort(), 15);
  const w2 = await waitForNetwork({ probe: async () => false, signal: ac.signal, initialMs: 5, maxMs: 10 });
  assert.equal(w2.online, false);
  assert.equal(w2.aborted, true);
  const w3 = await waitForNetwork({ probe: async () => false, initialMs: 5, maxMs: 10, maxWaitMs: 25 });
  assert.equal(w3.online, false);
  assert.ok(w3.waitedMs >= 25);
});

test('WS702 real process crash (SIGKILL): new process resumes and finishes, effect happens once after resume', async (t) => {
  const dir = tmpDir(t);
  const { ledgerPath } = planBatch(dir, '- slow `cmd: true`\n- join after R1 `cmd: true`\n');
  const childScript = path.join(dir, 'child.mjs');
  fs.writeFileSync(childScript, `
import { runBatch } from ${JSON.stringify(path.join(PC, 'batch-engine.mjs'))};
import { writeFileSync } from 'node:fs';
await runBatch({
  ledgerPath: ${JSON.stringify(ledgerPath)},
  executor: async (task) => {
    writeFileSync(${JSON.stringify(path.join(dir, 'claimed.txt'))}, task.task_id);
    await new Promise((r) => setTimeout(r, 60000));
    return { ok: true, evidence: [], outputs: [] };
  },
  concurrency: 1, leaseMs: 1200, evidenceRoot: ${JSON.stringify(dir)},
});
`);
  const child = spawn(process.execPath, [childScript], { stdio: 'ignore' });
  t.after(() => { try { child.kill('SIGKILL'); } catch {} });
  // Wait until the child actually claimed the task.
  const claimedFile = path.join(dir, 'claimed.txt');
  for (let i = 0; i < 100 && !fs.existsSync(claimedFile); i++) await sleep(50);
  assert.ok(fs.existsSync(claimedFile), 'child must claim before we kill it');
  child.kill('SIGKILL');
  await new Promise((resolve) => child.once('exit', resolve));
  // Heartbeat dies with the child; wait out the 1.2s lease.
  await sleep(1600);
  const counter = { calls: 0 };
  const r = await resumeBatch({
    ledgerPath, executor: artifactExecutor(dir, counter),
    concurrency: 1, leaseMs: 5000, evidenceRoot: dir,
  });
  assert.deepEqual(r.recovered_stale, ['T702-T01']);
  assert.equal(r.run.verification.conclusion, 'DONE_VERIFIED', JSON.stringify(r.run.verification.gaps));
  const tasks = loadBatchLedger(ledgerPath).tasks;
  assert.equal(tasks[0].attempt_count, 2, 'crashed claim + resumed claim');
  assert.equal(counter['T702-T01'], 1, 'effect executed exactly once, in the resumed process');
  assert.ok(events(ledgerPath).some((e) => e.event === 'TASK_CLAIMED' && e.attempt === 2));
});

test('WS702 shell end-to-end resume via CLI-shaped flow + idle resume is frugal', async (t) => {
  const dir = tmpDir(t);
  const { ledgerPath } = planBatch(dir, [
    '- make `cmd: mkdir -p out && printf "x\\n" > out/x.txt`',
    '- join after R1 `cmd: cat out/x.txt > out/y.txt`',
  ].join('\n'));
  const r1 = await runBatch({
    ledgerPath, executor: makeShellExecutor({ cwd: dir }),
    concurrency: 2, evidenceRoot: dir,
  });
  assert.equal(r1.verification.conclusion, 'DONE_VERIFIED');
  // Idle: resuming a finished batch claims nothing and returns promptly.
  const t0 = Date.now();
  const counter = { calls: 0 };
  const r2 = await resumeBatch({
    ledgerPath, executor: artifactExecutor(dir, counter), evidenceRoot: dir,
  });
  assert.equal(counter.calls, 0);
  assert.equal(r2.run.stats.claimed, 0);
  assert.ok(Date.now() - t0 < 2000, 'idle resume must be near-instant, no busy polling');
  assert.equal(r2.run.verification.conclusion, 'DONE_VERIFIED');
});

test('WS702 classifyInterrupted is read-only and complete', async (t) => {
  const dir = tmpDir(t);
  const { ledgerPath } = planBatch(dir, '- a `cmd: true`\n- b `cmd: true`\n- c `cmd: true`\n');
  const board = openBatchBoard(ledgerPath);
  board.claim('T702-T01', { owner: 'w', machine: 'MACBOX', leaseMs: 60000 });
  board.withLock(() => {
    const ledger = board.load();
    ledger.tasks.find((x) => x.task_id === 'T702-T02').lease_id = 'x';
    ledger.tasks.find((x) => x.task_id === 'T702-T02').state = 'CLAIMED';
    ledger.tasks.find((x) => x.task_id === 'T702-T02').lease_expires_at = new Date(Date.now() - 1000).toISOString();
    ledger.tasks.find((x) => x.task_id === 'T702-T03').state = 'UNKNOWN';
    board.save(ledger);
  });
  const before = fs.readFileSync(ledgerPath, 'utf8');
  const c = classifyInterrupted(board.load(), { evidenceRoot: dir });
  assert.equal(fs.readFileSync(ledgerPath, 'utf8'), before, 'classification must not mutate the ledger');
  assert.equal(c.claimed_live.length, 1);
  assert.equal(c.claimed_live[0].task_id, 'T702-T01');
  assert.equal(c.stale_leases.length, 1);
  assert.equal(c.stale_leases[0].task_id, 'T702-T02');
  assert.equal(c.unknown_without_proof.length, 1);
});

test('WS702 wiring + governance: CLI resume, tier manifest, protected invariants', (t) => {
  if (!canonicalProtectedPresent()) { t.skip(CANONICAL_SKIP_REASON); return; }
  const cli = fs.readFileSync(path.join(PC, 'batch-run.mjs'), 'utf8');
  assert.match(cli, /cmd === 'resume'/);
  assert.match(cli, /resumeBatch/);
  assert.match(cli, /probeConnectivityDefault/);
  const engine = fs.readFileSync(path.join(PC, 'batch-engine.mjs'), 'utf8');
  assert.match(engine, /IDEMPOTENT_REPLAY/);
  assert.match(engine, /NETWORK_WAIT/);
  const cont = fs.readFileSync(path.join(PC, 'batch-continuity.mjs'), 'utf8');
  assert.match(cont, /waitForNetwork/);
  assert.match(cont, /classifyInterrupted/);
  const handoff = fs.readFileSync(path.join(PC, 'local-handoff-check.mjs'), 'utf8');
  assert.ok(handoff.includes("'m0.5/project-control/batch-continuity.mjs'"), 'continuity module must be in HANDOFF_TIERS.mvp');
  assert.equal(sha(path.join(PC, 'TASK-LEDGER.json')), '3a2264198d514d9bf57efe03a8dde7a0390f738a9c7721bf75655c4e5b120391');
  assert.equal(sha(path.join(PC, '../approval-broker/src/lock.js')), 'c73c8b95c82f4cf963a952aa947dbd61fa73d607a02837f21ddb304b94da38c0');
  assert.equal(sha(path.join(PC, '../approval-broker/src/wal.js')), '4430dcde7be592b867ca89b27dce707754582172e8f52069c4af45c031091007');
  const live = path.join(os.homedir(), '.config/opencode/plugins/model-fallback/index.js');
  const chain = path.join(os.homedir(), '.config/opencode/plugins/model-fallback/fallback-chain.json');
  if (fs.existsSync(live)) assert.equal(sha(live), 'b297b1a5c7b5abca9b0dce5e5cd1f3c6fb19ad402956408f6cebe89ce1da3e02');
  if (fs.existsSync(chain)) assert.equal(sha(chain), '5f903747fdad4de1d30b902e2a85313a6d5be7d2813bc3a6c1e09a784d3bef43');
  assert.equal(fs.existsSync(path.join(os.homedir(), '.local/share/cai/experience')), false, 'no production store may be created');
});
