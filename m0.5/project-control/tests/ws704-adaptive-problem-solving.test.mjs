// CAI-WORK-704 (Adaptive Problem Solving & Evidence-Based Strategy
// Optimization): proves HARD-task detection, evidence-only root-cause
// classification, materially-different strategy generation under hard
// budgets, sandbox-isolated experiments, selection that unverified
// positives can never win, learning through the adaptive-experience
// guards, winner execution through the EXISTING Batch Engine, and
// safe STOP when nothing verifies. All in isolated temp workspaces;
// no inference, no production store, source ledgers never mutated.
import { canonicalProtectedPresent, CANONICAL_SKIP_REASON } from './helpers/ws608-protected-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseWorkOrder, decomposeRequirements } from '../batch-workorder.mjs';
import { createBatchLedger, loadBatchLedger, openBatchBoard, verifyBatch } from '../batch-ledger.mjs';
import { runBatch, batchEventsPath } from '../batch-engine.mjs';
import { resumeBatch } from '../batch-continuity.mjs';
import { evaluateExperience } from '../adaptive-experience.mjs';
import {
  DIFFICULTY_RULES, ROOT_CAUSE_RULES, detectDifficulty, classifyRootCause,
  generateStrategies, runExperiments, selectBestStrategy, learnFromExperiment,
  buildSolutionWorkOrder, solveHardTask, solveBatch, makeSandboxShellRunner, executeDeterministicRepair,
} from '../adaptive-problem-solving.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const PC = path.join(ROOT, 'm0.5/project-control');
const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function tmpDir(t) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'ws704-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
}
function planBatch(dir, text, batchId = 'T704') {
  const { requirements, warnings } = parseWorkOrder(text);
  const { tasks } = decomposeRequirements(requirements, { batchId });
  const ledgerPath = path.join(dir, 'ledger.json');
  createBatchLedger(ledgerPath, { batchId, requirements, tasks });
  return { ledgerPath, requirements, tasks, warnings };
}
function artifactExecutor(root) {
  return async (task) => {
    const rel = `${task.task_id}.out`;
    const abs = path.join(root, rel);
    fs.writeFileSync(abs, `done:${task.task_id}\n`);
    return { ok: true, evidence: [{ path: rel, sha256: sha(abs) }], outputs: [rel], note: 'fake-ok' };
  };
}
function mutate(ledgerPath, fn) {
  const board = openBatchBoard(ledgerPath);
  board.withLock(() => { const l = board.load(); fn(l); board.save(l); });
}
function eventsOf(ledgerPath) {
  return fs.readFileSync(batchEventsPath(ledgerPath), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
}
const FLAKY_CMD = 'mkdir -p out && test -f out/ready.flag && printf \"flaky-ok\\n\" > out/flaky.txt || (touch out/ready.flag && exit 1)';
const HEALTHY = '- a `cmd: true`\n- b depends on R1 `cmd: true`\n- c `cmd: true`\n';

test('WS704 rules are documented: difficulty + root-cause precedence locked', () => {
  for (const k of ['failed_terminal', 'unknown_unproven', 'blocked_terminal', 'retry_heavy', 'invalid_shape_repeat', 'recovery_repeat', 'long_duration', 'done_without_evidence'])
    assert.ok(DIFFICULTY_RULES[k], `missing difficulty rule ${k}`);
  assert.match(ROOT_CAUSE_RULES.precedence, /MISSING_EVIDENCE > INVALID_RESULT_CONTRACT/);
});

test('WS704 difficulty: healthy batch has no HARD tasks; failed/unknown/blocked flagged with signals', async (t) => {
  const dir = tmpDir(t);
  const { ledgerPath } = planBatch(dir, HEALTHY);
  await runBatch({ ledgerPath, executor: artifactExecutor(dir), concurrency: 2, evidenceRoot: dir });
  let r = detectDifficulty(loadBatchLedger(ledgerPath), { events: eventsOf(ledgerPath), evidenceRoot: dir });
  assert.equal(r.hard.length, 0, 'clean DONE_VERIFIED tasks must never be flagged');

  const dir2 = tmpDir(t);
  const p2 = planBatch(dir2, '- ok `cmd: true`\n- bad `cmd: true`\n- ghost `cmd: true`\n- stuck `cmd: true`\n', 'D7');
  const exec = async (task) => {
    if (task.task_id.endsWith('T02')) return { ok: false, reason: 'BOOM' };
    if (task.task_id.endsWith('T04')) return { ok: false, blocked: true, reason: 'EXTERNAL_WAIT' };
    return artifactExecutor(dir2)(task);
  };
  await runBatch({ ledgerPath: p2.ledgerPath, executor: exec, concurrency: 2, maxAttempts: 2, backoffMs: () => 10, evidenceRoot: dir2 });
  mutate(p2.ledgerPath, (l) => {
    const g = l.tasks.find((x) => x.task_id.endsWith('T03'));
    g.state = 'UNKNOWN'; g.checkpoint = null; g.attempt_count = 1;
    const ok = l.tasks.find((x) => x.task_id.endsWith('T01'));
    ok.evidence = []; // DF-3 violation on an otherwise DONE task
  });
  r = detectDifficulty(loadBatchLedger(p2.ledgerPath), { events: eventsOf(p2.ledgerPath), evidenceRoot: dir2 });
  const byId = Object.fromEntries(r.hard.map((h) => [h.task.task_id, h.signals]));
  assert.ok(byId['D7-T02'].includes('failed_terminal'), JSON.stringify(byId));
  assert.ok(byId['D7-T03'].includes('unknown_unproven'), JSON.stringify(byId));
  assert.ok(byId['D7-T04'].includes('blocked_terminal'), JSON.stringify(byId));
  assert.ok(byId['D7-T01'].includes('done_without_evidence'), JSON.stringify(byId));
});

test('WS704 root cause: each failure signature maps to its documented cause with evidence', async (t) => {
  const dir = tmpDir(t);
  const { ledgerPath } = planBatch(dir, '- a `cmd: true`\n- b `cmd: true`\n- c depends on R1 `cmd: true`\n', 'RC7');
  mutate(ledgerPath, (l) => {
    const [a, b, c] = l.tasks;
    a.state = 'DONE_VERIFIED'; a.evidence = []; a.final_result = { conclusion: 'DONE' }; a.attempt_count = 1;
    b.state = 'FAILED'; b.attempt_count = 3;
    c.state = 'FAILED'; c.attempt_count = 2; c.dependencies = ['RC7-T01', 'RC7-MISSING'];
  });
  const ledger = loadBatchLedger(ledgerPath);
  const [a, b, c] = ledger.tasks;
  assert.equal(classifyRootCause(a, { ledger }).primary, 'MISSING_EVIDENCE');
  assert.equal(classifyRootCause(b, { ledger }).primary, 'EXECUTOR_FAILURE');
  const rc = classifyRootCause(c, { ledger });
  assert.equal(rc.primary, 'DEPENDENCY_BLOCKED');
  assert.ok(rc.causes.some((x) => x.cause === 'DEPENDENCY_BLOCKED' && x.evidence.unmet_dependencies.length));
  // invalid-shape signature beats executor failure by precedence
  const shaped = { ...b, task_id: 'RC7-T02' };
  const pipe = evaluatePipelineShim([{ ts: '2026-01-01T00:00:00Z', event: 'TASK_INVALID_SHAPE', task_id: 'RC7-T02' }]);
  assert.equal(classifyRootCause(shaped, { ledger, pipeline: pipe }).primary, 'INVALID_RESULT_CONTRACT');
  // unregistered model attribution -> MODEL_OR_CAPABILITY
  const alien = { ...b, model_ref: 'mystery/model-x' };
  assert.equal(classifyRootCause(alien, { ledger, registryIds: new Set(['prov/known']) }).primary, 'MODEL_OR_CAPABILITY');
});
function evaluatePipelineShim(events) {
  // local minimal pipeline shape (per_task counters) for classifier tests
  return { per_task: { 'RC7-T02': { invalid_shape: 1 } }, events };
}

test('WS704 strategies: materially different kinds, budget-capped, unsafe excluded with reasons', () => {
  const task = { task_id: 'X1', task_class: 'CODING', required_capabilities: ['read', 'write', 'test'], state: 'FAILED', attempt_count: 3, command: 'true' };
  const g = generateStrategies(task, 'EXECUTOR_FAILURE', { maxStrategies: 2 });
  assert.equal(g.strategies.length, 2);
  assert.notEqual(g.strategies[0].kind, g.strategies[1].kind);
  assert.ok(g.excluded.some((e) => e.kind === 'model-backed' && e.reason === 'NO_REGISTRY_SUPPLIED'));
  // owner waiver listed but never auto-executable
  const dep = generateStrategies(task, 'DEPENDENCY_BLOCKED', {});
  const waiver = dep.strategies.find((s) => s.kind === 'owner-waiver');
  assert.equal(waiver.auto_executable, false);
  // paid-only registry: model strategy excluded, never assumed safe
  const paidModels = [{ ref: 'prov/paid', provider: 'prov', model_id: 'paid', cost_status: 'PAID', status: 'AVAILABLE', context_limit: 128000, tool_calling: true, verified_capabilities: ['read', 'write', 'test'] }];
  const gm = generateStrategies(task, 'EXECUTOR_FAILURE', { models: paidModels });
  assert.ok(!gm.strategies.some((s) => s.kind === 'model-backed'));
  assert.ok(gm.excluded.some((e) => e.kind === 'model-backed' && /COST_NOT_VERIFIED_FREE/.test(e.reason)), JSON.stringify(gm.excluded));
  // eligible free model: selected, ref recorded
  const freeModels = [{ ref: 'prov/free', provider: 'prov', model_id: 'free', cost_status: 'FREE_TIER_VERIFIED', status: 'AVAILABLE', context_limit: 128000, tool_calling: true, verified_capabilities: ['read', 'write', 'test'] }];
  const gf = generateStrategies(task, 'EXECUTOR_FAILURE', { models: freeModels });
  const mb = gf.strategies.find((s) => s.kind === 'model-backed');
  assert.ok(mb && mb.model_ref === 'prov/free', JSON.stringify(gf));
});

test('WS704 experiments: sandbox isolation, DF-3 re-verification, budget + safety skips', async (t) => {
  const dir = tmpDir(t);
  const sandbox = path.join(dir, 'sandbox');
  const task = { task_id: 'E1', state: 'FAILED', attempt_count: 3, command: FLAKY_CMD, required_capabilities: [] };
  const strategies = [
    { kind: 'precheck-fix', name: 'precheck', auto_executable: true, side_effect_risk: 'low', needs_model: false, command: null },
    { kind: 'blind-retry', name: 'blind', auto_executable: true, side_effect_risk: 'low', needs_model: false, command: null },
    { kind: 'owner-waiver', name: 'waiver', auto_executable: false, side_effect_risk: 'high', needsModel: false },
    { kind: 'overflow', name: 'never runs', auto_executable: true, side_effect_risk: 'low', needs_model: false, command: null },
  ];
  const base = makeSandboxShellRunner();
  const runner = async (tk, s, sd) => (s.kind === 'blind-retry' ? base(tk, { ...s, kind: 'split-task' }, sd) : base(tk, s, sd));
  const res = await runExperiments({ root: sandbox, task, strategies, runner, maxExperiments: 2 });
  assert.equal(res.results.length, 2);
  const byKind = Object.fromEntries(res.results.map((r) => [r.kind, r]));
  assert.equal(byKind['precheck-fix'].ok, true);
  assert.equal(byKind['precheck-fix'].quality, 'VERIFIED');
  assert.equal(byKind['blind-retry'].ok, false);
  assert.ok(res.skipped.some((s) => s.reason === 'NOT_AUTO_EXECUTABLE'));
  assert.ok(res.skipped.some((s) => s.reason === 'EXPERIMENT_BUDGET_EXHAUSTED'));
  // sandbox confinement: evidence artifacts live inside their sandbox dir
  for (const r of res.results) for (const e of r.evidence) assert.ok(path.resolve(r.sandbox, e.path).startsWith(path.resolve(r.sandbox) + path.sep));
  // nothing leaked into the parent root besides exp-* dirs
  const names = fs.readdirSync(sandbox);
  assert.ok(names.every((n) => n.startsWith('exp-')), names.join(','));
});

test('WS704 selection: unverified positives can never win; empty verified set stops safely', () => {
  const results = [
    { kind: 'cheater', ok: true, quality: 'REPORTED', duration_ms: 1, evidence: [] },
    { kind: 'honest', ok: true, quality: 'VERIFIED', duration_ms: 50, evidence: [{ path: 'a', sha256: 'a'.repeat(64) }] },
    { kind: 'broken', ok: false, quality: 'UNVERIFIED', duration_ms: 5, reason: 'EXIT_1', evidence: [] },
  ];
  const sel = selectBestStrategy(results, {});
  assert.equal(sel.decision, 'SELECTED');
  assert.equal(sel.winner, 'honest');
  assert.ok(sel.rejected.some((r) => r.strategy === 'cheater' && r.reason === 'UNVERIFIED_POSITIVE_CANNOT_WIN'));
  const none = selectBestStrategy(results.filter((r) => r.kind !== 'honest'), {});
  assert.equal(none.decision, 'NO_SAFE_SOLUTION');
  assert.equal(none.winner, null);
});

test('WS704 learning rejects unverified positives (REPORTED never counts verified)', async (t) => {
  const dir = tmpDir(t);
  const task = { task_id: 'L1', attempt_count: 2, required_capabilities: [], model_ref: null };
  // ok:true but artifact hash invalid (not re-verified in sandbox here) -> evaluateExperience REPORTED
  const fakeOk = { kind: 'x', ok: true, quality: 'REPORTED', evidence: [{ path: 'x.log', sha256: '0'.repeat(64) }], model_ref: null };
  const l1 = learnFromExperiment([], { task, strategyKind: 'precheck-fix', result: fakeOk });
  assert.equal(l1.ok, true);
  assert.equal(l1.record.quality, 'REPORTED');
  assert.equal(evaluateExperience(l1.record).verified, false);
  // genuine verified experiment learns as VERIFIED
  const evPath = path.join(dir, 'real.log'); fs.writeFileSync(evPath, 'real\n');
  const realOk = { kind: 'precheck-fix', ok: true, quality: 'VERIFIED', evidence: [{ path: 'real.log', sha256: sha(evPath) }], model_ref: null };
  const l2 = learnFromExperiment(l1.entries, { task, strategyKind: 'precheck-fix', result: realOk });
  assert.equal(l2.record.quality, 'VERIFIED');
  // three verified runs of the same strategy -> policy proposal appears (minRuns=3), still NOT_GRANTED
  let entries = l2.entries;
  for (let i = 0; i < 2; i++) entries = learnFromExperiment(entries, { task, strategyKind: 'precheck-fix', result: realOk }).entries;
  const { updatePolicy } = await import('../adaptive-experience.mjs');
  const pol = updatePolicy(entries, {}, {});
  assert.equal(pol.authorization.decision, 'NOT_GRANTED');
});

test('WS704 end-to-end (API): failed flaky task -> classify -> strategies -> experiment -> winner -> Batch Engine DONE_VERIFIED', async (t) => {
  const dir = tmpDir(t);
  const wo = `- warmup \`cmd: mkdir -p out && printf \"ready\\n\" > out/ready.txt\`\n- flaky depends on R1 \`cmd: ${FLAKY_CMD.replace(/`/g, '')}\`\n`;
  const { ledgerPath } = planBatch(dir, wo);
  const r1 = await runBatch({ ledgerPath, executor: (task) => task.task_id.endsWith('T02') ? (async () => ({ ok: false, reason: 'TRANSIENT' }))() : artifactExecutor(dir)(task), concurrency: 2, maxAttempts: 1, evidenceRoot: dir });
  assert.equal(r1.stats.failed, 1);
  const beforeBytes = fs.readFileSync(ledgerPath);
  const report = await solveBatch({
    ledgerPath, sandboxRoot: path.join(dir, 'sandbox'),
    runner: makeSandboxShellRunner(),
    executeWinners: true, solutionCwd: path.join(dir, 'solution'),
  });
  assert.equal(report.conclusion, 'SOLVED', JSON.stringify(report.solutions?.[0]?.selection));
  const sol = report.solutions[0];
  assert.equal(sol.root_cause, 'EXECUTOR_FAILURE');
  assert.equal(sol.selection.winner, 'precheck-fix');
  assert.equal(sol.execution.conclusion, 'DONE_VERIFIED');
  assert.deepEqual(fs.readFileSync(ledgerPath), beforeBytes, 'source ledger must stay read-only');
  assert.ok(report.learning.entries_after >= 2);
});

test('WS704 safe stop: no strategy verifies -> NO_SAFE_SOLUTION, nothing executed', async (t) => {
  const dir = tmpDir(t);
  const { ledgerPath } = planBatch(dir, `- hopeless \`cmd: exit 3\`\n`);
  await runBatch({ ledgerPath, executor: async () => ({ ok: false, reason: 'BOOM' }), concurrency: 1, maxAttempts: 1, evidenceRoot: dir });
  const report = await solveBatch({
    ledgerPath, sandboxRoot: path.join(dir, 'sandbox'),
    runner: makeSandboxShellRunner(), executeWinners: true, solutionCwd: path.join(dir, 'sol'),
  });
  assert.equal(report.conclusion, 'STOPPED_NO_SAFE_SOLUTION');
  assert.equal(report.solutions[0].selection.decision, 'NO_SAFE_SOLUTION');
  assert.equal(report.solutions[0].execution, null);
  assert.equal(fs.existsSync(path.join(dir, 'sol')), false, 'no solution batch may be created when stopping');
});

test('WS704 recovery compat: crash-resumed batch still solves; UNKNOWN proof path respected', async (t) => {
  const dir = tmpDir(t);
  const { ledgerPath } = planBatch(dir, `- a \`cmd: ${FLAKY_CMD}\`\n- b depends on R1 \`cmd: true\`\n`);
  const board = openBatchBoard(ledgerPath);
  board.claim('T704-T01', { owner: 'dead', machine: 'MACBOX', leaseMs: 1 });
  await sleep(30);
  const failingExecutor = async (task) => (task.task_id.endsWith('T01') ? { ok: false, reason: 'STILL_TRANSIENT' } : artifactExecutor(dir)(task));
  const resumed = await resumeBatch({ ledgerPath, executor: failingExecutor, concurrency: 1, maxAttempts: 1, evidenceRoot: dir });
  assert.equal(resumed.run.verification.conclusion, 'PARTIAL_COMPLETE', 'flaky task must FAIL its single attempt after crash-resume (maxAttempts=1)');
  const report = await solveBatch({
    ledgerPath, sandboxRoot: path.join(dir, 'sandbox'), runner: makeSandboxShellRunner(),
    executeWinners: true, solutionCwd: path.join(dir, 'solution'),
  });
  assert.equal(report.conclusion, 'SOLVED');
  assert.equal(report.solutions[0].execution.conclusion, 'DONE_VERIFIED');
});

test('WS704 CLI solve: summary + exit codes + --out artifact; source ledger untouched', (t) => {
  const dir = tmpDir(t);
  const woPath = path.join(dir, 'wo.md');
  fs.writeFileSync(woPath, `- flaky \`cmd: ${FLAKY_CMD}\`\n`);
  const ledgerPath = path.join(dir, 'ledger.json');
  const plan = spawnSync(process.execPath, [path.join(PC, 'batch-run.mjs'), 'plan', woPath, ledgerPath, '--batch-id', 'CLI7'], { encoding: 'utf8' });
  assert.equal(plan.status, 0, plan.stderr);
  const run = spawnSync(process.execPath, [path.join(PC, 'batch-run.mjs'), 'run', ledgerPath, '--cwd', dir, '--max-attempts', '1'], { encoding: 'utf8' });
  assert.equal(run.status, 1);
  const before = fs.readFileSync(ledgerPath);
  const outFile = path.join(dir, 'solve.json');
  const cli = spawnSync(process.execPath, [path.join(PC, 'batch-run.mjs'), 'solve', ledgerPath, '--cwd', dir, '--execute-winners', '--out', outFile], { encoding: 'utf8' });
  assert.equal(cli.status, 0, cli.stderr);
  const summary = JSON.parse(cli.stdout);
  assert.equal(summary.conclusion, 'SOLVED');
  assert.equal(summary.solutions[0].winner, 'precheck-fix');
  assert.equal(summary.solutions[0].execution.conclusion, 'DONE_VERIFIED');
  assert.equal(JSON.parse(fs.readFileSync(outFile, 'utf8')).conclusion, 'SOLVED');
  assert.deepEqual(fs.readFileSync(ledgerPath), before);
  // hopeless batch: clean stop, exit 1
  const dir2 = tmpDir(t);
  const wo2 = path.join(dir2, 'wo.md'); fs.writeFileSync(wo2, '- x `cmd: exit 3`\n');
  const l2 = path.join(dir2, 'ledger.json');
  spawnSync(process.execPath, [path.join(PC, 'batch-run.mjs'), 'plan', wo2, l2, '--batch-id', 'H7'], { encoding: 'utf8' });
  spawnSync(process.execPath, [path.join(PC, 'batch-run.mjs'), 'run', l2, '--cwd', dir2, '--max-attempts', '1'], { encoding: 'utf8' });
  const cli2 = spawnSync(process.execPath, [path.join(PC, 'batch-run.mjs'), 'solve', l2, '--cwd', dir2], { encoding: 'utf8' });
  assert.equal(cli2.status, 1);
  assert.equal(JSON.parse(cli2.stdout).conclusion, 'STOPPED_NO_SAFE_SOLUTION');
});

test('WS704 work order encodes winner command + learning follow-up; missing ledger BLOCKED', () => {
  const task = { task_id: 'W1', command: 'make thing' };
  const wo = buildSolutionWorkOrder({
    task, rootCause: 'EXECUTOR_FAILURE',
    winner: { kind: 'precheck-fix', name: 'Preflight' },
    strategy: { kind: 'precheck-fix', name: 'Preflight', command: 'warmup && make thing', model_ref: null },
  });
  assert.match(wo.markdown, /Apply winning strategy precheck-fix/);
  assert.match(wo.markdown, /`cmd: warmup && make thing`/);
  assert.match(wo.markdown, /Record strategy outcome/);
  assert.equal(wo.tasks.length, 2);
  return solveBatch({ ledgerPath: '/nonexistent/ws704.json', sandboxRoot: '/tmp/ws704-nope', runner: makeSandboxShellRunner() })
    .then((r) => assert.equal(r.conclusion, 'BLOCKED'));
});

test('WS704 wiring + governance: tier manifest, CLI, protected invariants', (t) => {
  if (!canonicalProtectedPresent()) { t.skip(CANONICAL_SKIP_REASON); return; }
  const cli = fs.readFileSync(path.join(PC, 'batch-run.mjs'), 'utf8');
  assert.match(cli, /cmd === 'solve'/);
  assert.match(cli, /solveBatch/);
  const mod = fs.readFileSync(path.join(PC, 'adaptive-problem-solving.mjs'), 'utf8');
  assert.match(mod, /detectDifficulty/);
  assert.match(mod, /classifyRootCause/);
  assert.match(mod, /runExperiments/);
  assert.match(mod, /selectBestStrategy/);
  assert.match(mod, /NO_SAFE_SOLUTION/);
  const handoff = fs.readFileSync(path.join(PC, 'local-handoff-check.mjs'), 'utf8');
  assert.ok(handoff.includes("'m0.5/project-control/adaptive-problem-solving.mjs'"), 'module must be in HANDOFF_TIERS.mvp');
  assert.equal(sha(path.join(PC, 'TASK-LEDGER.json')), '3a2264198d514d9bf57efe03a8dde7a0390f738a9c7721bf75655c4e5b120391');
  assert.equal(sha(path.join(PC, '../approval-broker/src/lock.js')), 'c73c8b95c82f4cf963a952aa947dbd61fa73d607a02837f21ddb304b94da38c0');
  assert.equal(sha(path.join(PC, '../approval-broker/src/wal.js')), '4430dcde7be592b867ca89b27dce707754582172e8f52069c4af45c031091007');
  const live = path.join(os.homedir(), '.config/opencode/plugins/model-fallback/index.js');
  const chain = path.join(os.homedir(), '.config/opencode/plugins/model-fallback/fallback-chain.json');
  if (fs.existsSync(live)) assert.equal(sha(live), 'b297b1a5c7b5abca9b0dce5e5cd1f3c6fb19ad402956408f6cebe89ce1da3e02');
  if (fs.existsSync(chain)) assert.equal(sha(chain), '5f903747fdad4de1d30b902e2a85313a6d5be7d2813bc3a6c1e09a784d3bef43');
  assert.equal(fs.existsSync(path.join(os.homedir(), '.local/share/cai/experience')), false, 'no production store may be created');
});

test('WS806 solution contract: apply inherits source ownership; record step declares its exact artifact log', () => {
  const wo = buildSolutionWorkOrder({
    task: { task_id: 'W9', command: 'make thing', file_ownership: ['out/fix.txt'] },
    rootCause: 'EXECUTOR_FAILURE',
    winner: { kind: 'precheck-fix', name: 'Preflight' },
    strategy: { kind: 'precheck-fix', name: 'Preflight', command: 'warmup && make thing', model_ref: null },
  });
  assert.deepEqual(wo.tasks[0].file_ownership, ['out/fix.txt']);
  assert.deepEqual(wo.tasks[1].file_ownership, [`artifacts/${wo.tasks[1].task_id}.log`]);
  assert.ok(wo.tasks.every((tk) => !tk.command || tk.file_ownership.length > 0), 'solution batch must be contract-complete when source declares ownership');
  const bare = buildSolutionWorkOrder({
    task: { task_id: 'W10', command: 'make thing' },
    rootCause: 'EXECUTOR_FAILURE',
    winner: { kind: 'precheck-fix', name: 'Preflight' },
    strategy: { kind: 'precheck-fix', name: 'Preflight', command: 'warmup && make thing', model_ref: null },
  });
  assert.deepEqual(bare.tasks[0].file_ownership, [], 'no source ownership -> nothing guessed');
});

// WORK908 deterministic repair: caller-supplied exact patch, gated by task
// ownership/model-dispatch/validation, published only after sandbox proof.
function seedWordcountFixture(dir) {
  fs.writeFileSync(path.join(dir, 'hello.txt'), 'hello world\nfoo bar baz\n');
  fs.writeFileSync(path.join(dir, 'wordcount.mjs'), `import {readFileSync} from 'node:fs';\nconst text=readFileSync(process.argv[2],'utf8');\nconst words=text.trim()?text.split(' ').length:0;\nconst lines=text.split('\\n').filter(Boolean).length;\nconsole.log(\`words=\${words} lines=\${lines}\`);\n`);
  fs.writeFileSync(path.join(dir, 'wc.test.mjs'), `import {test} from 'node:test';\nimport assert from 'node:assert/strict';\nimport {execFileSync} from 'node:child_process';\ntest('wordcount hello',()=>{ const o=execFileSync('node',['wordcount.mjs','hello.txt'],{encoding:'utf8'}); assert.equal(o.trim(),'words=5 lines=2'); });\n`);
  const goal = '- build inputs: wordcount.mjs, hello.txt files: out/count.txt `cmd: mkdir -p out && node wordcount.mjs hello.txt > out/count.txt`\n'
    + '- test depends on R1 inputs: wordcount.mjs, hello.txt, wc.test.mjs files: wordcount.mjs `cmd: node --test wc.test.mjs`\n';
  const { ledgerPath } = planBatch(dir, goal, 'R908');
  mutate(ledgerPath, (l) => {
    const [t1, t2] = l.tasks;
    t1.state = 'DONE_VERIFIED'; t1.evidence = [{ path: 'out/count.txt', sha256: 'a'.repeat(64) }];
    t2.state = 'FAILED'; t2.attempt_count = 1;
  });
  return { ledgerPath, ledger: loadBatchLedger(ledgerPath) };
}

test('WS908 deterministic repair: owned file patched only after sandbox validation; backup + redacted report', async (t) => {
  const dir = tmpDir(t);
  const { ledger } = seedWordcountFixture(dir);
  const buggy = fs.readFileSync(path.join(dir, 'wordcount.mjs'), 'utf8');
  const find = "text.split(' ').length";
  const replace = 'text.trim().split(/\\s+/).length';
  const report = await executeDeterministicRepair({
    root: dir, ledger, allowedCommandPrefixes: ['node', 'mkdir', 'cat', 'test'],
    operations: [{ id: 'fix-ws', requirement_ref: 'R2', root_cause: 'EXECUTOR_FAILURE', file: 'wordcount.mjs', find, replace, validation_command: 'node --test wc.test.mjs' }],
  });
  assert.equal(report.ok, true, JSON.stringify(report));
  assert.equal(report.decision, 'REPAIRED');
  assert.equal(report.authorization.decision, 'NOT_GRANTED');
  const patched = fs.readFileSync(path.join(dir, 'wordcount.mjs'), 'utf8');
  assert.ok(patched.includes(replace));
  assert.equal(sha(path.join(dir, report.operations[0].backup_path)), report.operations[0].backup_sha256);
  assert.equal(report.operations[0].backup_sha256, crypto.createHash('sha256').update(buggy).digest('hex'));
  assert.equal(report.operations[0].before_sha256, report.operations[0].backup_sha256);
  const reportText = fs.readFileSync(path.join(dir, report.report_path), 'utf8');
  assert.ok(reportText.length > 0);
  assert.equal(reportText.includes(find), false, 'report must not store raw find string');
  assert.equal(reportText.includes(replace), false, 'report must not store raw replace string');
});

test('WS908 deterministic repair gates: unowned file and model-backed ops blocked without writes', async (t) => {
  const dir = tmpDir(t);
  const { ledger } = seedWordcountFixture(dir);
  fs.writeFileSync(path.join(dir, 'other.txt'), 'secret-ish\n');
  const before = fs.readFileSync(path.join(dir, 'other.txt'), 'utf8');
  const unowned = await executeDeterministicRepair({
    root: dir, ledger, allowedCommandPrefixes: ['node'],
    operations: [{ requirement_ref: 'R2', file: 'other.txt', find: 'secret', replace: 'x', validation_command: 'node --test wc.test.mjs' }],
  });
  assert.equal(unowned.ok, false);
  assert.ok(unowned.reasons.some((r) => r.includes('OWNERSHIP_NOT_DECLARED')), JSON.stringify(unowned.reasons));
  assert.equal(fs.readFileSync(path.join(dir, 'other.txt'), 'utf8'), before);

  const modelBacked = await executeDeterministicRepair({
    root: dir, ledger, allowedCommandPrefixes: ['node'],
    operations: [{ requirement_ref: 'R2', needs_model: true, file: 'wordcount.mjs', find: "text.split(' ').length", replace: 'x', validation_command: 'node --test wc.test.mjs' }],
  });
  assert.equal(modelBacked.ok, false);
  assert.ok(modelBacked.reasons.some((r) => r.includes('MODEL_DISPATCH_NOT_GRANTED')), JSON.stringify(modelBacked.reasons));
});

test('WS908 deterministic repair: validation failure publishes nothing', async (t) => {
  const dir = tmpDir(t);
  const { ledger } = seedWordcountFixture(dir);
  const before = fs.readFileSync(path.join(dir, 'wordcount.mjs'), 'utf8');
  const report = await executeDeterministicRepair({
    root: dir, ledger, allowedCommandPrefixes: ['node'],
    operations: [{ requirement_ref: 'R2', file: 'wordcount.mjs', find: "text.split(' ').length", replace: "text.split(' ').length", validation_command: 'node --test wc.test.mjs' }],
  });
  assert.equal(report.ok, false, JSON.stringify(report));
  assert.equal(report.decision, 'BLOCKED');
  assert.ok(report.reasons.some((r) => r.includes('VALIDATION_FAILED')), JSON.stringify(report.reasons));
  assert.equal(fs.readFileSync(path.join(dir, 'wordcount.mjs'), 'utf8'), before);
});
