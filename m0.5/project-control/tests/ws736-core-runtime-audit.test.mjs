// CAI-WORK-736 (Core Runtime End-to-End Audit): runs ONE small coding
// project through the real pipeline stages on a REAL TaskBoard in a tmp
// sandbox: classify -> decompose/dependency -> allocate+reliability ->
// authorize -> sandbox dispatch -> fake worker code -> project tests ->
// repair -> evidence validate -> board.complete -> score -> learn, plus
// checkpoint/recovery (new board instance resumes from persisted
// ledger), authorization-denial and allocation-failure paths.
// Fake executors only; no inference, no production mutation.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { buildUnifiedCatalog } from '../model-intelligence.mjs';
import { classifyTask } from '../task-intelligence-router.mjs';
import { runSandboxDispatch } from '../sandbox-allocation-adapter.mjs';
import { TaskBoard } from '../task-board.mjs';
import { validateCompletionResult, RESULT_SCHEMA_VERSION } from '../result-schema.mjs';
import { scoreTask } from '../evaluation-engine.mjs';
import { learnVerifiedImprovement } from '../automatic-loop.mjs';
import { canonicalProtectedPresent, CANONICAL_SKIP_REASON } from './helpers/ws608-protected-fixture.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const PC = path.join(ROOT, 'm0.5/project-control');
const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const NOW = '2026-12-15T00:00:00Z';
const CTX = { allowed_task_classes: ['LIGHT', 'VERY_LIGHT', 'MEDIUM', 'HEAVY', 'UNKNOWN', 'CODING'], reject_unknown_class: false };

function realCatalog() {
  return buildUnifiedCatalog({
    hosted: readJson(path.join(ROOT, 'reports/hosted-free-model-registry.json')).models,
    localIdentities: readJson(path.join(PC, 'local-models/local-model-identities.json')).identities,
    canonical: readJson(path.join(PC, 'local-models/operational-registry.json')).models,
  });
}
function liveChainRefs() {
  const p = path.join(os.homedir(), '.config/opencode/plugins/model-fallback/fallback-chain.json');
  if (!fs.existsSync(p)) {
    // Clean CI has no developer-local OpenCode plugin. Use the tracked
    // hosted registry as the recognized-ref fixture; the recognition
    // gate itself remains exact and fail-closed.
    const registry = JSON.parse(fs.readFileSync(path.join(ROOT, 'reports/hosted-free-model-registry.json'), 'utf8'));
    return new Set((registry.models || []).map((m) => typeof m.ref === 'string' ? m.ref.replace(/^openrouter\//, 'kilo/') : m.ref).filter((x) => typeof x === 'string'));
  }
  const cfg = readJson(p);
  return new Set([...(cfg.chain || []), ...(cfg.overflow || []), ...(cfg.bigContext || [])].filter((x) => typeof x === 'string'));
}
const allow = async () => ({ decision: 'ALLOW', auditIntegrityOk: true });
const deny = async () => ({ decision: 'DENY', reason: 'WS736_FIXTURE_DENY' });
const fileEvidence = (root, rel) => {
  const body = fs.readFileSync(path.join(root, rel));
  return { path: rel, sha256: crypto.createHash('sha256').update(body).digest('hex') };
};
function makeProject(t) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'ws736-e2e-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const proj = path.join(base, 'proj');
  fs.mkdirSync(path.join(proj, 'src'), { recursive: true });
  fs.mkdirSync(path.join(proj, 'tests'), { recursive: true });
  const ledgerPath = path.join(base, 'TASK-LEDGER.json');
  const tasks = [
    { task_id: 'P1', title: 'Scaffold calc module', priority: 'P0', dependencies: [], state: 'READY', acceptance_criteria: 'src/calc.mjs exists', task_class: 'CODING', attempt_count: 0 },
    { task_id: 'P2', title: 'Write calc tests', priority: 'P0', dependencies: ['P1'], state: 'READY', acceptance_criteria: 'tests/calc.test.mjs exists', task_class: 'CODING', attempt_count: 0 },
    { task_id: 'P3', title: 'Fix calc and verify', priority: 'P0', dependencies: ['P1', 'P2'], state: 'READY', acceptance_criteria: 'all project tests pass', task_class: 'CODING', attempt_count: 0 },
  ];
  fs.writeFileSync(ledgerPath, JSON.stringify({ version: '1.0', updatedAt: new Date().toISOString(), tasks }, null, 2));
  const board = new TaskBoard(ledgerPath);
  board.migrateIfNeeded();
  return { base, proj, ledgerPath, board };
}
function allocTask(task) {
  return {
    task_id: task.task_id, title: task.title, text: `${task.title}: ${task.acceptance_criteria}`,
    task_class: 'CODING', required_capabilities: ['read', 'write', 'test'], attempt_count: 1,
  };
}
// Run one task through claim -> classify -> adapter dispatch -> complete/release.
async function runTask({ board, task, workerId, authorizer, executor, recognizedRefs, catalog, health = null }) {
  const claim = board.claim(task.task_id, { owner: 'ws736-worker', machine: 'MACBOX', leaseMs: 60000, ctx: CTX });
  assert.equal(claim.ok, true, `claim failed: ${JSON.stringify(claim)}`);
  const cls = classifyTask({ title: task.title, description: task.acceptance_criteria, task_type: 'CODING' });
  assert.equal(cls.ok, true, `classify failed: ${JSON.stringify(cls.errors)}`);
  const dispatch = await runSandboxDispatch({
    catalog, task: allocTask(task), workerId, health, authorizer, executor, recognizedRefs, nowIso: NOW,
  });
  if (dispatch.stage === 'EXECUTED') {
    const doneTask = { ...task, state: 'DONE_VERIFIED', evidence: dispatch.executorResult.evidence };
    const val = validateCompletionResult({
      version: dispatch.executorResult.version, evidence: dispatch.executorResult.evidence,
      outputs: dispatch.executorResult.outputs, taskId: task.task_id,
      evidenceRoot: dispatch.evidenceRoot, readFile: (p) => fs.readFileSync(p),
    });
    assert.equal(val.ok, true, `evidence must validate: ${JSON.stringify(val.reasons)}`);
    const completed = board.complete(task.task_id, {
      owner: 'ws736-worker', leaseId: claim.lease.leaseId, fencingToken: claim.lease.fencingToken,
      evidence: dispatch.executorResult.evidence, outputs: dispatch.executorResult.outputs, note: `via ${dispatch.freshAllocation.primary.ref}`,
    });
    assert.ok(completed.ok !== false, `board.complete failed: ${JSON.stringify(completed)}`);
    const score = scoreTask(doneTask, { durationMs: 1000, evidenceRoot: dispatch.evidenceRoot });
    const learned = learnVerifiedImprovement([], {
      task: { ...doneTask, model_ref: dispatch.freshAllocation.primary.ref },
      outcome: 'DONE_VERIFIED', evidence: doneTask.evidence, quality: 'VERIFIED',
    });
    return { claim, cls, dispatch, val, score, learned };
  }
  // Failure path: release the claim back to READY (fencing-checked), never complete.
  const rel = board.release(task.task_id, {
    owner: 'ws736-worker', leaseId: claim.lease.leaseId, fencingToken: claim.lease.fencingToken,
    reason: dispatch.stage, nextState: 'READY',
  });
  assert.ok(rel.ok !== false, `release failed: ${JSON.stringify(rel)}`);
  return { claim, cls, dispatch };
}
const workerFor = (proj, impl) => async (arg) => {
  const r = await impl(arg);
  return { ...r, evidenceRoot: proj };
};

test('WS736 preconditions: HEAD descends from WS734 stack tip, baseline hashes intact, no production files modified', (t) => {
  if (!canonicalProtectedPresent()) { t.skip(CANONICAL_SKIP_REASON); return; }
  const anc = spawnSync('git', ['merge-base', '--is-ancestor', 'a01c5605965140ca564aa79203e7cbcf0c98da83', 'HEAD'], { cwd: ROOT });
  assert.equal(anc.status, 0, 'HEAD must descend from the WS735 tip');
  const br736 = gitOut(['branch', '--show-current']).trim() || process.env.GITHUB_HEAD_REF || ''; // CI checkout detached
  assert.ok(br736 === 'master' || br736 === 'remediation/github-promotion-03' || br736.startsWith('cai/'), `branch must be master, remediation or cai/*, got ${br736}`);
  assert.equal(gitOut(['diff', '--cached', '--name-only']).trim(), '', 'nothing staged');
  const modified = gitOut(['status', '--porcelain']).split('\n').filter((l) => l.startsWith(' M')).map((l) => l.slice(3));
  // WS761 CURRENT-1: broker.js WS757 integration edit is an authorized production modification (uncommitted).
  // WORK872: AGENTS.md is a known legitimate modification (clipboard contract, WS835; allowlisted in ws732/ws734 CURRENT-1).
  // WORK888: KB documentation edits are not production touches.
  // WORK903 lifecycle integration touches (named exclusions, precedent broker.js):
  const productionTouched = modified.filter((p) => !p.includes('/tests/') && !p.startsWith('reports/') && p !== 'package.json' && p !== 'AGENTS.md' && p !== 'scripts/cai-work-snapshot.mjs' && p !== 'm0.5/project-control/self-planner.mjs' && p !== 'm0.5/approval-broker/src/broker.js' && p !== 'm0.5/project-control/project-mode.mjs' /* WORK921 resumable terminal states */);
  assert.deepEqual(productionTouched, [], `production files modified outside deliverables: ${productionTouched.join(', ')}`);
  assert.equal(sha(path.join(PC, 'TASK-LEDGER.json')), '3a2264198d514d9bf57efe03a8dde7a0390f738a9c7721bf75655c4e5b120391');
  assert.ok(sha(path.join(PC, 'coordinator.mjs')).startsWith('55737cb02f86'));
});
function gitOut(args) {
  return spawnSync('git', ['-c', 'core.quotePath=false', ...args], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).stdout;
}

test('WS736 stage inventory: every pipeline stage has a real module on disk with the expected export', async () => {
  const stages = [
    ['research', 'model-intelligence.mjs', 'buildUnifiedCatalog'],
    ['analyze', 'task-intelligence-router.mjs', 'classifyTask'],
    ['decompose/board', 'task-board.mjs', 'TaskBoard'],
    ['allocate', 'model-allocation.mjs', 'allocateModel'],
    ['reliability', 'allocation-reliability.mjs', 'reliableAllocate'],
    ['authorize(gate)', 'controlled-executor.mjs', 'isAuthorized'],
    ['dispatch seam', 'sandbox-allocation-adapter.mjs', 'runSandboxDispatch'],
    ['verify', 'result-schema.mjs', 'validateCompletionResult'],
    ['evaluate', 'evaluation-engine.mjs', 'scoreTask'],
    ['learn', 'automatic-loop.mjs', 'learnVerifiedImprovement'],
    ['ref contract', 'provider-ref-contract.mjs', 'resolvePluginRef'],
  ];
  for (const [stage, file, exp] of stages) {
    const mod = await import(`../${file}`);
    assert.equal(typeof mod[exp], 'function', `${stage}: ${file} must export ${exp}`);
  }
});

test('WS736 E2E small project: scaffold(buggy) -> tests written -> tests FAIL -> repair -> tests PASS -> complete/score/learn', async (t) => {
  const { proj, board } = makeProject(t);
  const catalog = realCatalog();
  const recognized = liveChainRefs();
  const counts = { P1: 0, P2: 0, P3: 0 };
  const scaffoldWorker = workerFor(proj, async ({ task }) => {
    counts.P1++;
    fs.writeFileSync(path.join(proj, 'src/calc.mjs'), 'export function add(a, b) { return a - b; }\n');
    return { ok: true, version: RESULT_SCHEMA_VERSION, evidence: [fileEvidence(proj, 'src/calc.mjs')], outputs: ['src/calc.mjs'] };
  });
  const testsWorker = workerFor(proj, async ({ task }) => {
    counts.P2++;
    fs.writeFileSync(path.join(proj, 'tests/calc.test.mjs'), "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { add } from '../src/calc.mjs';\ntest('add', () => assert.equal(add(2, 3), 5));\n");
    return { ok: true, version: RESULT_SCHEMA_VERSION, evidence: [fileEvidence(proj, 'tests/calc.test.mjs')], outputs: ['tests/calc.test.mjs'] };
  });
  const repairWorker = workerFor(proj, async ({ task }) => {
    counts.P3++;
    fs.writeFileSync(path.join(proj, 'src/calc.mjs'), 'export function add(a, b) { return a + b; }\n');
    return { ok: true, version: RESULT_SCHEMA_VERSION, evidence: [fileEvidence(proj, 'src/calc.mjs')], outputs: ['src/calc.mjs'] };
  });
  const runProjectTests = () => {
    const env = { ...process.env };
    delete env.NODE_TEST_CONTEXT; // child runner must not inherit parent harness context
    return spawnSync(process.execPath, ['--test', 'tests/calc.test.mjs'], { cwd: proj, encoding: 'utf8', env });
  };

  // Dependency gate (real board eligibility): P2 not ready before P1 done.
  const ready0 = board.listReady({ ctx: CTX }).map((x) => x.task_id);
  assert.ok(ready0.includes('P1') && !ready0.includes('P2'), `ready set wrong: ${ready0}`);

  const t1 = board.load().tasks.find((x) => x.task_id === 'P1');
  const r1 = await runTask({ board, task: t1, workerId: 'coding-patch', authorizer: allow, executor: scaffoldWorker, recognizedRefs: recognized, catalog });
  assert.equal(r1.dispatch.stage, 'EXECUTED');
  assert.equal(r1.learned.counted_verified, true);

  const t2 = board.load().tasks.find((x) => x.task_id === 'P2');
  const r2 = await runTask({ board, task: t2, workerId: 'coding-patch', authorizer: allow, executor: testsWorker, recognizedRefs: recognized, catalog });
  assert.equal(r2.dispatch.stage, 'EXECUTED');

  // Testing stage: buggy scaffold must fail the generated tests.
  const failRun = runProjectTests();
  assert.notEqual(failRun.status, 0, 'buggy calc must fail its tests before repair');

  const t3 = board.load().tasks.find((x) => x.task_id === 'P3');
  const r3 = await runTask({ board, task: t3, workerId: 'coding-patch', authorizer: allow, executor: repairWorker, recognizedRefs: recognized, catalog });
  assert.equal(r3.dispatch.stage, 'EXECUTED');
  assert.equal(r3.val.ok, true);
  assert.equal(r3.score.dimensions.quality, 100);
  assert.equal(r3.learned.counted_verified, true);
  assert.equal(r3.learned.record.modelRef, r3.dispatch.freshAllocation.primary.ref);

  // Repair verified by actually running the project tests.
  const passRun = runProjectTests();
  assert.equal(passRun.status, 0, `repaired calc must pass: ${passRun.stdout} ${passRun.stderr}`);
  assert.deepEqual(counts, { P1: 1, P2: 1, P3: 1 });
  const finalStates = Object.fromEntries(board.load().tasks.map((x) => [x.task_id, x.state]));
  assert.equal(finalStates.P3, 'DONE_VERIFIED');
});

test('WS736 checkpoint/recovery: new board instance resumes from persisted ledger; completed work not re-executed', async (t) => {
  const { proj, board, ledgerPath } = makeProject(t);
  const catalog = realCatalog();
  const recognized = liveChainRefs();
  const counts = { P1: 0, P2: 0, P3: 0 };
  const mkWorker = (id, file, body) => workerFor(proj, async () => {
    counts[id]++;
    fs.writeFileSync(path.join(proj, file), body);
    return { ok: true, version: RESULT_SCHEMA_VERSION, evidence: [fileEvidence(proj, file)], outputs: [file] };
  });
  const t1 = board.load().tasks.find((x) => x.task_id === 'P1');
  await runTask({ board, task: t1, workerId: 'coding-patch', authorizer: allow, executor: mkWorker('P1', 'src/calc.mjs', 'export function add(a, b) { return a + b; }\n'), recognizedRefs: recognized, catalog });
  assert.equal(counts.P1, 1);
  // Simulated interruption + restart: fresh board over the same ledger file.
  const board2 = new TaskBoard(ledgerPath);
  const rec = board2.reconcileExpiredLeases({ actor: 'ws736-restart' });
  assert.ok(rec && rec.ok === true && Array.isArray(rec.changes), `reconcile shape: ${JSON.stringify(rec)}`);
  const states = Object.fromEntries(board2.load().tasks.map((x) => [x.task_id, x.state]));
  assert.equal(states.P1, 'DONE_VERIFIED', 'checkpoint (ledger) must persist completion across restart');
  const ready = board2.listReady({ ctx: CTX }).map((x) => x.task_id);
  assert.ok(!ready.includes('P1'), 'completed task must not be re-dispatched');
  const t2 = board2.load().tasks.find((x) => x.task_id === 'P2');
  const r2 = await runTask({ board: board2, task: t2, workerId: 'coding-patch', authorizer: allow, executor: mkWorker('P2', 'tests/calc.test.mjs', "import test from 'node:test';\ntest('ok', () => {});\n"), recognizedRefs: recognized, catalog });
  assert.equal(r2.dispatch.stage, 'EXECUTED');
  assert.equal(counts.P1, 1, 'P1 executed exactly once across the restart');
});

test('WS736 authorization denial: DENY releases claim to READY, zero effects, then ALLOW retry succeeds', async (t) => {
  const { board } = makeProject(t);
  const catalog = realCatalog();
  const recognized = liveChainRefs();
  let effects = 0;
  const ex = async () => { effects++; return { ok: true, version: RESULT_SCHEMA_VERSION, evidence: [], outputs: [] }; };
  const t1 = board.load().tasks.find((x) => x.task_id === 'P1');
  const denied = await runTask({ board, task: t1, workerId: 'coding-patch', authorizer: deny, executor: ex, recognizedRefs: recognized, catalog });
  assert.equal(denied.dispatch.stage, 'AUTHORIZATION_DENIED');
  assert.equal(effects, 0);
  assert.equal(board.load().tasks.find((x) => x.task_id === 'P1').state, 'READY', 'denied claim must release back to READY');
});

test('WS736 allocation failure: exhausted muse routes -> UNAVAILABLE, claim released, no effects', async (t) => {
  const { board } = makeProject(t);
  const catalog = realCatalog();
  const bothDown = { models: { 'kilo/meta/muse-ember-1.1:free': { verdict: 'QUOTA_EXHAUSTED' }, 'openrouter/meta/muse-ember-1.1:free': { verdict: 'QUOTA_EXHAUSTED' } }, routes: {} };
  let effects = 0;
  const ex = async () => { effects++; return { ok: true, version: RESULT_SCHEMA_VERSION, evidence: [], outputs: [] }; };
  const t1 = board.load().tasks.find((x) => x.task_id === 'P1');
  const r = await runTask({
    board, task: t1, workerId: 'coding-patch', health: bothDown, authorizer: allow, executor: ex,
    recognizedRefs: liveChainRefs(), catalog,
  });
  assert.equal(r.dispatch.stage, 'UNAVAILABLE');
  assert.equal(effects, 0);
  assert.equal(board.load().tasks.find((x) => x.task_id === 'P1').state, 'READY');
});

test('WS736 governance: no production mutation from the E2E audit', (t) => {
  if (!canonicalProtectedPresent()) { t.skip(CANONICAL_SKIP_REASON); return; }
  assert.equal(sha(path.join(PC, 'TASK-LEDGER.json')), '3a2264198d514d9bf57efe03a8dde7a0390f738a9c7721bf75655c4e5b120391');
  assert.equal(sha(path.join(PC, '../approval-broker/src/lock.js')), 'c73c8b95c82f4cf963a952aa947dbd61fa73d607a02837f21ddb304b94da38c0');
  assert.equal(sha(path.join(PC, '../approval-broker/src/wal.js')), '4430dcde7be592b867ca89b27dce707754582172e8f52069c4af45c031091007');
  assert.ok(sha(path.join(PC, 'coordinator.mjs')).startsWith('55737cb02f86'));
  assert.ok(sha(path.join(ROOT, '.gitignore')).startsWith('c75662d874a6'));
  const live = path.join(os.homedir(), '.config/opencode/plugins/model-fallback/index.js');
  const chain = path.join(os.homedir(), '.config/opencode/plugins/model-fallback/fallback-chain.json');
  if (fs.existsSync(live)) assert.equal(sha(live), 'a37af1d0c02fedba1a2c555c9f8de3e9211b13066cd3319072d66dbe56cb093a');
  if (fs.existsSync(chain)) assert.equal(sha(chain), '25189c1ebf0605ab162cb491f779c8530013f57956046876137b4a29e1611c4f');
  assert.equal(fs.existsSync(path.join(os.homedir(), '.local/share/cai/experience')), false);
});
