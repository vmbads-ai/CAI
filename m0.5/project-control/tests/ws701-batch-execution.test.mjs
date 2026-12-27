// WS701 (CAI-WORK-701 batch mode foundation): end-to-end proof that the
// batch system can receive a work order, account for every requirement,
// decompose + schedule in parallel waves, retry with persisted backoff,
// recover from interruption, detect lost/orphaned work, and verify —
// without ever touching the protected TASK-LEDGER, live plugin, or any
// production store. Executors here are fakes writing REAL evidence files
// (DF-3 checksums are genuinely recomputed); the shell executor is also
// exercised for real in a temp workspace.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { parseWorkOrder, decomposeRequirements } from '../batch-workorder.mjs';
import { createBatchLedger, validateBatchLedger, reconcileBatch, verifyBatch, openBatchBoard, loadBatchLedger } from '../batch-ledger.mjs';
import { runBatch, makeShellExecutor, batchEventsPath } from '../batch-engine.mjs';
import { canonicalProtectedPresent, CANONICAL_SKIP_REASON } from './helpers/ws608-protected-fixture.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const PC = path.join(ROOT, 'm0.5/project-control');
const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function tmpDir(t) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'ws701-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
}

function planBatch(dir, text, batchId = 'T701') {
  const { requirements, warnings } = parseWorkOrder(text);
  const { tasks } = decomposeRequirements(requirements, { batchId });
  const ledgerPath = path.join(dir, 'ledger.json');
  createBatchLedger(ledgerPath, { batchId, requirements, tasks });
  return { ledgerPath, requirements, tasks, warnings };
}

// Fake executor that writes a real artifact and returns its true checksum.
function artifactExecutor(root, behavior = {}) {
  return async (task, ctx) => {
    if (behavior.track) {
      behavior.track.active += 1;
      behavior.track.max = Math.max(behavior.track.max, behavior.track.active);
      behavior.track.order.push(`start:${task.task_id}`);
    }
    try {
      if (behavior.delayMs) await sleep(behavior.delayMs);
      if (behavior.attempts) behavior.attempts[task.task_id] = (behavior.attempts[task.task_id] || 0) + 1;
      const attempt = behavior.attempts ? behavior.attempts[task.task_id] : 1;
      if (behavior.failTimes && attempt <= behavior.failTimes) return { ok: false, reason: `FLAKY_${attempt}` };
      if (behavior.alwaysFail) return { ok: false, reason: 'ALWAYS_FAIL' };
      if (behavior.badShape) return { ok: true, evidence: [{ path: 'missing.txt', sha256: '0'.repeat(64) }], outputs: [] };
      const rel = `${task.task_id}.out`;
      const abs = path.join(root, rel);
      fs.writeFileSync(abs, `done:${task.task_id}\n`);
      if (behavior.track) behavior.track.order.push(`done:${task.task_id}`);
      return { ok: true, evidence: [{ path: rel, sha256: sha(abs) }], outputs: [rel], note: 'fake-ok' };
    } finally {
      if (behavior.track) behavior.track.active -= 1;
    }
  };
}

test('WS701 parse: sections, explicit ids, directives, nothing silently dropped', () => {
  const text = [
    '# Batch',
    'Some intro prose that is not a requirement.',
    '## Prepare',
    '- [ ] Create dirs `cmd: mkdir -p out` files: out/',
    'R7: Alpha step worker: MACBOX acceptance: alpha file exists',
    '3. Beta step depends on R7, R1',
    '## Build',
    '- Gamma step after R2 `cmd: make gamma`',
    '- [x] Already-done checkbox line',
  ].join('\n');
  const { requirements, warnings } = parseWorkOrder(text);
  assert.equal(requirements.length, 5);
  assert.deepEqual(requirements.map((r) => r.id), ['R1', 'R7', 'R3', 'R9', 'R10']);
  assert.equal(requirements[0].section, 'Prepare');
  assert.equal(requirements[0].command, 'mkdir -p out');
  assert.deepEqual(requirements[0].file_ownership, ['out/']);
  assert.equal(requirements[1].worker, 'MACBOX');
  assert.equal(requirements[1].acceptance, 'alpha file exists');
  assert.deepEqual(requirements[2].depends_on, ['R7', 'R1']);
  assert.deepEqual(requirements[3].depends_on, ['R2']);
  assert.ok(warnings.some((w) => w.kind === 'UNCLASSIFIED_LINE'), 'prose must be surfaced, not dropped');
  assert.ok(warnings.some((w) => w.kind === 'DANGLING_DEPENDENCY'), 'R2 does not exist here -> flagged');
});

test('WS701 decompose: one stable task per requirement, deps remapped to task ids', () => {
  const { requirements } = parseWorkOrder([
    '- first `cmd: true`',
    '- second depends on R1 acceptance: second runs',
    '- third',
  ].join('\n'));
  const { tasks, warnings } = decomposeRequirements(requirements, { batchId: 'B7' });
  assert.equal(tasks.length, 3);
  assert.deepEqual(tasks.map((t) => t.task_id), ['B7-T01', 'B7-T02', 'B7-T03']);
  assert.deepEqual(tasks.map((t) => t.requirement_ref), ['R1', 'R2', 'R3']);
  assert.deepEqual(tasks[1].dependencies, ['B7-T01']);
  assert.equal(tasks[1].acceptance_criteria, 'second runs');
  assert.match(tasks[2].acceptance_criteria, /R3/);
  assert.equal(tasks[0].command, 'true');
  assert.deepEqual(warnings, []);
  for (const t of tasks) {
    assert.equal(t.assigned_worker, 'AUTO');
    assert.ok(Array.isArray(t.file_ownership));
    assert.equal(t.attempt_count, 0);
    assert.equal(t.state, 'READY');
  }
});

test('WS701 ledger validation: coverage + done-requires-evidence invariants are enforced', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws701-val-'));
  try {
    const { ledgerPath } = planBatch(dir, '- one\n- two depends on R1\n');
    const good = loadBatchLedger(ledgerPath);
    assert.equal(validateBatchLedger(good).ok, true);
    // Remove one task -> its requirement becomes uncovered.
    const broken = JSON.parse(JSON.stringify(good));
    broken.tasks = broken.tasks.filter((t) => t.task_id !== 'T701-T02');
    const v1 = validateBatchLedger(broken);
    assert.ok(v1.errors.some((e) => e.includes('uncovered_requirement:R2')), v1.errors.join(';'));
    // DONE without evidence is rejected.
    const lying = JSON.parse(JSON.stringify(good));
    lying.tasks[0].state = 'DONE_VERIFIED';
    lying.tasks[0].final_result = { conclusion: 'DONE' };
    const v2 = validateBatchLedger(lying);
    assert.ok(v2.errors.some((e) => e.includes('done_without_evidence:T701-T01')), v2.errors.join(';'));
    // Missing master-fields rejected.
    const sparse = JSON.parse(JSON.stringify(good));
    delete sparse.tasks[0].acceptance_criteria;
    assert.ok(validateBatchLedger(sparse).errors.some((e) => e.includes('missing acceptance_criteria')));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('WS701 run: DAG waves execute in parallel within the concurrency bound, deps respected', async (t) => {
  const dir = tmpDir(t);
  const { ledgerPath } = planBatch(dir, [
    '- a `cmd: true`',
    '- b `cmd: true`',
    '- c `cmd: true`',
    '- d depends on R1, R2, R3 `cmd: true`',
  ].join('\n'));
  const track = { active: 0, max: 0, order: [] };
  const t0 = Date.now();
  const result = await runBatch({
    ledgerPath, executor: artifactExecutor(dir, { track, delayMs: 90 }),
    concurrency: 2, maxAttempts: 3, backoffMs: () => 5, evidenceRoot: dir,
  });
  assert.equal(result.verification.conclusion, 'DONE_VERIFIED', JSON.stringify(result.verification.gaps));
  assert.equal(track.max, 2, 'independent tasks must actually overlap, capped at concurrency');
  const startD = track.order.indexOf('start:T701-T04');
  for (const dep of ['T701-T01', 'T701-T02', 'T701-T03']) {
    assert.ok(track.order.indexOf(`done:${dep}`) < startD, `${dep} must finish before dependent starts`);
  }
  // WS793 deterministic overlap witness (the old wall-clock bound
  // `elapsed < 90*4` flaked under full-suite parallel load): with 90ms
  // executor delays at concurrency 2, the second independent task must
  // START before the first one finishes — observable order state inside
  // the track log, independent of machine scheduling delays. Combined
  // with max===2 above this proves true parallelism, not serialization.
  const idxStart2 = track.order.indexOf('start:T701-T02');
  const idxDone1 = track.order.indexOf('done:T701-T01');
  assert.ok(idxStart2 > -1 && idxDone1 > -1 && idxStart2 < idxDone1, 'second task must start before the first finishes (true overlap)');
  void t0;
  const after = loadBatchLedger(ledgerPath);
  for (const task of after.tasks) {
    assert.equal(task.state, 'DONE_VERIFIED');
    assert.ok(task.final_result?.conclusion === 'DONE');
    assert.equal(task.evidence.length, 1);
  }
});

test('WS701 retry: flaky executor succeeds within budget; backoff persisted and attempts counted', async (t) => {
  const dir = tmpDir(t);
  const { ledgerPath } = planBatch(dir, '- flaky `cmd: true`\n');
  const attempts = {};
  const result = await runBatch({
    ledgerPath, executor: artifactExecutor(dir, { attempts, failTimes: 2 }),
    concurrency: 1, maxAttempts: 3, backoffMs: () => 15, evidenceRoot: dir,
  });
  assert.equal(result.verification.conclusion, 'DONE_VERIFIED');
  assert.equal(attempts['T701-T01'], 3);
  const task = loadBatchLedger(ledgerPath).tasks[0];
  assert.equal(task.attempt_count, 3);
  const events = fs.readFileSync(batchEventsPath(ledgerPath), 'utf8');
  assert.equal((events.match(/TASK_RETRY_SCHEDULED/g) || []).length, 2);
  assert.equal(result.stats.retried, 2);
});

test('WS701 exhaustion: permanent failure terminates FAILED and verify names the gap (no fake DONE)', async (t) => {
  const dir = tmpDir(t);
  const { ledgerPath } = planBatch(dir, '- doomed `cmd: false`\n- innocent dependent depends on R1\n');
  const result = await runBatch({
    ledgerPath, executor: artifactExecutor(dir, { alwaysFail: true }),
    concurrency: 1, maxAttempts: 2, backoffMs: () => 5, evidenceRoot: dir,
  });
  assert.equal(result.verification.conclusion, 'PARTIAL_COMPLETE');
  assert.ok(result.verification.gaps.some((g) => g.includes('requirement_not_verified:R1')));
  const tasks = loadBatchLedger(ledgerPath).tasks;
  assert.equal(tasks.find((x) => x.task_id === 'T701-T01').state, 'FAILED');
  assert.equal(tasks.find((x) => x.task_id === 'T701-T02').state, 'READY', 'dependent must never run past a failed dep');
});

test('WS701 invalid shape: forged evidence checksum cannot complete a task; budget still terminates', async (t) => {
  const dir = tmpDir(t);
  const { ledgerPath } = planBatch(dir, '- forge `cmd: true`\n');
  const result = await runBatch({
    ledgerPath, executor: artifactExecutor(dir, { badShape: true }),
    concurrency: 1, maxAttempts: 2, backoffMs: () => 5, evidenceRoot: dir,
  });
  assert.ok(result.stats.invalidShape >= 2);
  assert.equal(result.verification.conclusion, 'PARTIAL_COMPLETE');
  assert.equal(loadBatchLedger(ledgerPath).tasks[0].state, 'FAILED');
});

test('WS701 recovery: stale lease from an interrupted run is reclaimed and finished, attempts preserved', async (t) => {
  const dir = tmpDir(t);
  const { ledgerPath } = planBatch(dir, '- step one `cmd: true`\n- step two depends on R1 `cmd: true`\n');
  const board = openBatchBoard(ledgerPath);
  const claim = board.claim('T701-T01', { owner: 'batch-engine', machine: 'MACBOX', leaseMs: 1000 });
  assert.equal(claim.ok, true);
  // Simulate a crash: lease expires in the past, task left CLAIMED.
  const raw = JSON.parse(fs.readFileSync(ledgerPath, 'utf8'));
  raw.tasks.find((x) => x.task_id === 'T701-T01').lease_expires_at = new Date(Date.now() - 5000).toISOString();
  fs.writeFileSync(ledgerPath, JSON.stringify(raw, null, 2));
  const rec = reconcileBatch(ledgerPath, { recover: true });
  assert.deepEqual(rec.recovered, ['T701-T01']);
  assert.equal(rec.ok, true);
  assert.equal(loadBatchLedger(ledgerPath).tasks[0].attempt_count, 1, 'recovery must not grant a free retry');
  const result = await runBatch({
    ledgerPath, executor: artifactExecutor(dir, {}),
    concurrency: 2, maxAttempts: 3, backoffMs: () => 5, evidenceRoot: dir,
  });
  assert.equal(result.verification.conclusion, 'DONE_VERIFIED');
  assert.equal(loadBatchLedger(ledgerPath).tasks[0].attempt_count, 2);
});

test('WS701 zero-omission: externally deleted task is detected as LOST, never silently complete', async (t) => {
  const dir = tmpDir(t);
  const { ledgerPath } = planBatch(dir, '- keep `cmd: true`\n- vanish depends on R1 `cmd: true`\n');
  const done = await runBatch({
    ledgerPath, executor: artifactExecutor(dir, {}),
    concurrency: 2, maxAttempts: 2, backoffMs: () => 5, evidenceRoot: dir,
  });
  assert.equal(done.verification.conclusion, 'DONE_VERIFIED');
  const raw = JSON.parse(fs.readFileSync(ledgerPath, 'utf8'));
  raw.tasks = raw.tasks.filter((x) => x.task_id !== 'T701-T02');
  fs.writeFileSync(ledgerPath, JSON.stringify(raw, null, 2));
  const rec = reconcileBatch(ledgerPath, {});
  assert.deepEqual(rec.lost_tasks, ['T701-T02']);
  assert.ok(rec.orphaned_requirements.includes('R2'));
  const v = verifyBatch(ledgerPath);
  assert.equal(v.conclusion, 'PARTIAL_COMPLETE');
  assert.ok(v.gaps.some((g) => g === 'lost_task:T701-T02'));
});

test('WS701 shell executor end-to-end: real commands, real artifacts, dep chain', async (t) => {
  const dir = tmpDir(t);
  const { ledgerPath } = planBatch(dir, [
    '- make alpha `cmd: mkdir -p out && printf "alpha\\n" > out/a.txt`',
    '- make beta after R1 `cmd: printf "beta\\n" > out/b.txt`',
    '- join depends on R1, R2 `cmd: cat out/a.txt out/b.txt > out/c.txt && cat out/c.txt`',
  ].join('\n'));
  const result = await runBatch({
    ledgerPath, executor: makeShellExecutor({ cwd: dir }),
    concurrency: 2, maxAttempts: 2, backoffMs: () => 10, evidenceRoot: dir,
  });
  assert.equal(result.verification.conclusion, 'DONE_VERIFIED', JSON.stringify(result.verification.gaps));
  assert.equal(fs.readFileSync(path.join(dir, 'out/c.txt'), 'utf8'), 'alpha\nbeta\n');
  // A task without a command fails closed as UNKNOWN, never as a pass.
  const dir2 = tmpDir(t);
  const p2 = planBatch(dir2, '- no command here\n', 'T702');
  const r2 = await runBatch({
    ledgerPath: p2.ledgerPath, executor: makeShellExecutor({ cwd: dir2 }),
    concurrency: 1, evidenceRoot: dir2,
  });
  assert.equal(loadBatchLedger(p2.ledgerPath).tasks[0].state, 'UNKNOWN');
  assert.equal(r2.verification.conclusion, 'PARTIAL_COMPLETE');
});

test('WS701 timeout: slow executor is cut off fail-closed as UNKNOWN (EXEC_TIMEOUT)', async (t) => {
  const dir = tmpDir(t);
  const { ledgerPath } = planBatch(dir, '- slow `cmd: true`\n');
  const slow = async (task) => {
    await sleep(600);
    const rel = `${task.task_id}.out`;
    fs.writeFileSync(path.join(dir, rel), 'late\n');
    return { ok: true, evidence: [{ path: rel, sha256: sha(path.join(dir, rel)) }], outputs: [] };
  };
  const result = await runBatch({
    ledgerPath, executor: slow, concurrency: 1, execTimeoutMs: 60, evidenceRoot: dir,
  });
  assert.equal(loadBatchLedger(ledgerPath).tasks[0].state, 'UNKNOWN');
  assert.equal(result.stats.unknown, 1);
  assert.equal(result.verification.conclusion, 'PARTIAL_COMPLETE');
});

test('WS701 wiring + governance: CLI surface, tier manifest, live invariants', (t) => {
  if (!canonicalProtectedPresent()) { t.skip(CANONICAL_SKIP_REASON); return; }
  const cli = fs.readFileSync(path.join(PC, 'batch-run.mjs'), 'utf8');
  for (const sub of ['plan', 'run', 'recover', 'status', 'verify', 'report']) {
    assert.ok(cli.includes(`'${sub}'`), `CLI must expose ${sub}`);
  }
  const engine = fs.readFileSync(path.join(PC, 'batch-engine.mjs'), 'utf8');
  assert.match(engine, /validateCompletionResult/);
  assert.match(engine, /reconcileBatch\(ledgerPath, \{ recover: true \}/);
  const handoff = fs.readFileSync(path.join(PC, 'local-handoff-check.mjs'), 'utf8');
  for (const f of ['batch-workorder.mjs', 'batch-ledger.mjs', 'batch-engine.mjs', 'batch-run.mjs']) {
    assert.ok(handoff.includes(`'m0.5/project-control/${f}'`), `${f} must be in HANDOFF_TIERS.mvp`);
  }
  // Protected canonical files and live plugin untouched by the batch system.
  assert.equal(sha(path.join(PC, 'TASK-LEDGER.json')), '3a2264198d514d9bf57efe03a8dde7a0390f738a9c7721bf75655c4e5b120391');
  const live = path.join(os.homedir(), '.config/opencode/plugins/model-fallback/index.js');
  const chain = path.join(os.homedir(), '.config/opencode/plugins/model-fallback/fallback-chain.json');
  if (fs.existsSync(live)) assert.equal(sha(live), 'b297b1a5c7b5abca9b0dce5e5cd1f3c6fb19ad402956408f6cebe89ce1da3e02');
  if (fs.existsSync(chain)) assert.equal(sha(chain), '5f903747fdad4de1d30b902e2a85313a6d5be7d2813bc3a6c1e09a784d3bef43');
  assert.equal(fs.existsSync(path.join(os.homedir(), '.local/share/cai/experience')), false, 'no production store may be created');
});

test('WS786-D1 concurrency clamp: caller requests above 4 workers are clamped to the 4-worker ceiling', async (t) => {
  const dir = tmpDir(t);
  const steps = Array.from({ length: 8 }, (_, i) => `- [ ] task${i + 1}`).join('\n');
  const { ledgerPath } = planBatch(dir, `## Steps\n${steps}\n`, 'T786D');
  const track = { active: 0, max: 0, order: [] };
  const executor = artifactExecutor(dir, { delayMs: 30, track });
  const result = await runBatch({ ledgerPath, executor, concurrency: 99, evidenceRoot: dir });
  assert.ok(track.max <= 4, `worker ceiling violated: observed ${track.max} concurrent`);
  assert.ok(track.max >= 2, 'clamp must not serialize the batch');
  const events = fs.readFileSync(batchEventsPath(ledgerPath), 'utf8');
  const start = events.split('\n').filter(Boolean).map((l) => JSON.parse(l)).find((e) => e.event === 'BATCH_RUN_START');
  assert.equal(start.concurrency, 4, 'BATCH_RUN_START must record the clamped concurrency');
  assert.equal(result.verification.conclusion, 'DONE_VERIFIED');
});

test('WS790-D2 runBatch default policy: no injected executor + contract-complete -> STAGED_DEFAULT', async (t) => {
  const dir = tmpDir(t);
  fs.mkdirSync(path.join(dir, 'in'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'in/data.txt'), 'DEFAULT-STAGED\n');
  const text = '## Steps\n- [ ] transform inputs: in/data.txt files: out/result.txt `cmd: mkdir -p out && cat in/data.txt > out/result.txt`\n';
  const { ledgerPath } = planBatch(dir, text, 'T790D');
  const run = await runBatch({ ledgerPath, concurrency: 1, maxAttempts: 1, evidenceRoot: dir });
  assert.equal(run.verification.conclusion, 'DONE_VERIFIED');
  assert.equal(fs.readFileSync(path.join(dir, 'out/result.txt'), 'utf8'), 'DEFAULT-STAGED\n');
  const events = fs.readFileSync(batchEventsPath(ledgerPath), 'utf8');
  assert.match(events, /"policy":"STAGED_DEFAULT"/);
});

test('WS792-D3 runBatch default policy: contract-incomplete tasks fall back to LEGACY_DIRECT_DEFAULT', async (t) => {
  const dir = tmpDir(t);
  const text = '## Steps\n- [ ] direct write `cmd: mkdir -p out && printf "direct\\n" > out/direct.txt`\n';
  const { ledgerPath } = planBatch(dir, text, 'T792D');
  const run = await runBatch({ ledgerPath, concurrency: 1, maxAttempts: 1, evidenceRoot: dir });
  assert.equal(fs.readFileSync(path.join(dir, 'out/direct.txt'), 'utf8'), 'direct\n');
  const events = fs.readFileSync(batchEventsPath(ledgerPath), 'utf8');
  assert.match(events, /"policy":"LEGACY_DIRECT_DEFAULT"/);
  assert.equal(run.verification.conclusion, 'DONE_VERIFIED');
});
