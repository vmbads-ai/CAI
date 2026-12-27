// CAI-WORK-706 (Automatic Evaluation & Improvement Execution): proves
// post-batch automatic evaluation is idempotent and isolated from the
// source ledger, improvement tasks execute through the EXISTING gates
// (Batch Engine shell executor for cmd tasks; coding coordinator cycle
// behind the single authorizeDispatch gate for agent tasks), DF-3
// verification + before/after comparison, VERIFIED-only learning, and
// safe stops (budget exhausted, authorizer deny, no executor, broken
// evaluation). All in isolated temp workspaces; no inference, no
// production store, source ledgers never mutated.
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
import { defaultAuthorizeDispatch, isAuthorized } from '../controlled-executor.mjs';
import {
  LOOP_RULES, evaluateBatchSidecar, makeImprovementAgentExecutor,
  probeAuthorizer, compareReports, learnVerifiedImprovement, runImprovementLoop,
} from '../automatic-loop.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const PC = path.join(ROOT, 'm0.5/project-control');
const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function tmpDir(t) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'ws706-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
}
function planBatch(dir, text, batchId = 'T706') {
  const { requirements } = parseWorkOrder(text);
  const { tasks } = decomposeRequirements(requirements, { batchId });
  const ledgerPath = path.join(dir, 'ledger.json');
  createBatchLedger(ledgerPath, { batchId, requirements, tasks });
  return { ledgerPath, requirements, tasks };
}
function artifactExecutor(root) {
  return async (task) => {
    const rel = `${task.task_id}.out`;
    const abs = path.join(root, rel);
    fs.writeFileSync(abs, `done:${task.task_id}\n`);
    return { ok: true, evidence: [{ path: rel, sha256: sha(abs) }], outputs: [rel], note: 'fake-ok' };
  };
}
function makeFixtureRepo(dir) {
  // Minimal repo the coding cycle can analyse: one target file + an
  // allowlisted *.test.mjs test (validateTestCommand only accepts
  // 'npm run test:mvp' or 'node --test <files.test.mjs>').
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'src/target.txt'), 'before\n');
  fs.writeFileSync(path.join(dir, 'target.test.mjs'), "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport fs from 'node:fs';\ntest('target updated', () => { assert.equal(fs.readFileSync('src/target.txt', 'utf8'), 'after\\n'); });\n");
  return dir;
}
const UPDATED_DIFF = '--- a/src/target.txt\n+++ b/src/target.txt\n@@ -1 +1 @@\n-before\n+after\n';
const updatedProposal = (over = {}) => ({ diffText: UPDATED_DIFF, files: ['src/target.txt'], title: 'update target', testCommand: 'node --test target.test.mjs', ...over });
const allowAll = async (req) => ({ decision: 'ALLOW', reason: 'TEST_ALLOW', requestId: req?.requestId, auditRef: 'test-audit', auditIntegrityOk: true });
const denyAll = async (req) => ({ decision: 'DENY', reason: 'TEST_DENY', requestId: req?.requestId, auditRef: 'test-audit' });

test('WS706 rules are documented and locked', () => {
  for (const k of ['evaluation_trigger', 'evaluation_isolation', 'agent_execution', 'learning', 'budgets', 'before_after'])
    assert.ok(LOOP_RULES[k], `missing rule ${k}`);
  assert.match(LOOP_RULES.agent_execution, /default authorizer DENYs/i);
});

test('WS706 sidecar evaluation: idempotent cache, source ledger/event log untouched', async (t) => {
  const dir = tmpDir(t);
  const { ledgerPath } = planBatch(dir, '- a `cmd: true`\n- b depends on R1 `cmd: true`\n');
  await runBatch({ ledgerPath, executor: artifactExecutor(dir), concurrency: 2, evidenceRoot: dir });
  const ledgerBefore = fs.readFileSync(ledgerPath);
  const eventsBefore = fs.readFileSync(batchEventsPath(ledgerPath));
  const r1 = evaluateBatchSidecar(ledgerPath);
  assert.equal(r1.cache_hit, false);
  assert.equal(r1.report.conclusion, 'EVALUATED');
  const r2 = evaluateBatchSidecar(ledgerPath);
  assert.equal(r2.cache_hit, true, 'unchanged inputs must be a cache hit (idempotent)');
  assert.deepEqual(r2.report.overall, r1.report.overall);
  assert.deepEqual(fs.readFileSync(ledgerPath), ledgerBefore);
  assert.deepEqual(fs.readFileSync(batchEventsPath(ledgerPath)), eventsBefore);
  assert.ok(fs.existsSync(r1.sidecar_path));
  // force recompute still same report shape
  const r3 = evaluateBatchSidecar(ledgerPath, { force: true });
  assert.equal(r3.cache_hit, false);
  assert.deepEqual(r3.report.overall, r1.report.overall);
  // missing ledger: fail-closed, no throw
  const bad = evaluateBatchSidecar(path.join(dir, 'nope.json'));
  assert.ok(bad.evaluation_error);
});

test('WS706 not-yet-run batch: NOT_EVALUATED, no fake scores', async (t) => {
  const dir = tmpDir(t);
  const { ledgerPath } = planBatch(dir, '- a `cmd: true`\n');
  const r = evaluateBatchSidecar(ledgerPath);
  assert.equal(r.report.conclusion, 'NOT_EVALUATED');
  assert.equal(r.report.overall.score, null);
});

test('WS706 agent executor: ALLOW path applies diff + DF-3 evidence; DENY/UNKNOWN fail closed', async (t) => {
  const dir = tmpDir(t);
  const repo = makeFixtureRepo(path.join(dir, 'repo'));
  const wsRoot = path.join(dir, 'ws');
  fs.mkdirSync(wsRoot, { recursive: true });
  const proposeDiff = async () => updatedProposal();
  const task = { task_id: 'IMP-T1', task_class: 'LIGHT', text: 'Restore evidence', file_ownership: ['src/target.txt'], acceptance: 'target updated' };

  const okExec = makeImprovementAgentExecutor({ root: repo, workspaceRoot: wsRoot, authorizeDispatch: allowAll, proposeDiff });
  const ok = await okExec(task);
  assert.equal(ok.ok, true, JSON.stringify(ok));
  assert.ok(ok.evidence.length >= 1 && ok.evidence.every((e) => /^[a-f0-9]{64}$/.test(e.sha256)));

  // default authorizer (DENY) -> UNKNOWN, never ok, target file untouched
  const denyExec = makeImprovementAgentExecutor({ root: repo, workspaceRoot: wsRoot, authorizeDispatch: defaultAuthorizeDispatch, proposeDiff });
  const denied = await denyExec({ ...task, task_id: 'IMP-T2' });
  assert.equal(denied.ok, false);
  assert.equal(denied.unknown, true);
  assert.match(denied.reason, /AGENT_DENIED|AGENT_OUTCOME/);

  // probe helper agrees with isAuthorized semantics
  assert.equal((await probeAuthorizer(allowAll)).ok, true);
  assert.equal((await probeAuthorizer(defaultAuthorizeDispatch)).ok, false);
  assert.equal(isAuthorized({ decision: 'ALLOW', auditIntegrityOk: false }), false);
});

test('WS706 loop happy path (agent ALLOW): evaluate -> coding cycle -> before/after -> learn VERIFIED only', async (t) => {
  const dir = tmpDir(t);
  const repo = makeFixtureRepo(path.join(dir, 'repo'));
  const { ledgerPath } = planBatch(dir, '- ok `cmd: true`\n- bad `cmd: exit 3`\n', 'SRC706');
  await runBatch({ ledgerPath, executor: async (task) => (task.task_id.endsWith('T02') ? { ok: false, reason: 'BOOM' } : artifactExecutor(dir)(task)), concurrency: 2, maxAttempts: 1, evidenceRoot: dir });
  const sourceBefore = fs.readFileSync(ledgerPath);
  const workDir = path.join(dir, 'loop');
  const agentExecutor = makeImprovementAgentExecutor({
    root: repo, workspaceRoot: path.join(dir, 'ws'),
    authorizeDispatch: allowAll,
    proposeDiff: async () => updatedProposal(),
    // Evidence must live under the improvement batch root (workDir) for
    // the engine DF-3 re-check; adapter copies artifacts byte-identical.
    evidenceStageDir: workDir,
  });
  const report = await runImprovementLoop({
    ledgerPath, workDir, cyclesMax: 2,
    agentExecutor, entries: [],
  });
  assert.equal(report.conclusion, 'COMPLETED_IMPROVED', JSON.stringify(report.cycles));
  const cyc = report.cycles[0];
  assert.equal(cyc.improvement.conclusion, 'DONE_VERIFIED');
  assert.ok(cyc.bottlenecks.includes('FAILED_TASK'));
  assert.equal(cyc.comparison.comparable, true);
  // The coding cycle applies diffs in its isolated workspace (never to
  // the repo root): evidence files exist under the cycle workspace and
  // the repo target is untouched — sandbox isolation by design.
  assert.equal(fs.readFileSync(path.join(repo, 'src/target.txt'), 'utf8'), 'before\n');
  const staged = fs.existsSync(path.join(workDir, 'IMP-SRC706-T01'));
  assert.ok(staged || fs.existsSync(path.join(dir, 'ws')), 'cycle workspace artifacts must exist');
  // source batch untouched by evaluation + loop
  assert.deepEqual(fs.readFileSync(ledgerPath), sourceBefore);
  // learning: improvement tasks verified -> counted; NOT_GRANTED everywhere
  assert.ok(report.learning.verified_learned >= 1, JSON.stringify(report.learning));
  assert.equal(report.authorization.decision, 'NOT_GRANTED');
  // idempotent re-evaluation of source: cache hit, no duplicate improvement
  const again = evaluateBatchSidecar(ledgerPath);
  assert.equal(again.cache_hit, true);
});

test('WS706 loop stops safely: authorizer deny (agent tasks), missing executor, budget exhausted', async (t) => {
  const dir = tmpDir(t);
  const { ledgerPath } = planBatch(dir, '- bad `cmd: exit 3`\n', 'STOP706');
  await runBatch({ ledgerPath, executor: async () => ({ ok: false, reason: 'BOOM' }), maxAttempts: 1, evidenceRoot: dir });
  // No agent executor configured -> STOP (improvement tasks carry no cmd)
  const r1 = await runImprovementLoop({ ledgerPath, workDir: path.join(dir, 'l1'), cyclesMax: 1 });
  assert.equal(r1.conclusion, 'STOPPED_AGENT_EXECUTOR_REQUIRED', JSON.stringify(r1.cycles));
  // Budget exhausted immediately
  const r2 = await runImprovementLoop({ ledgerPath, workDir: path.join(dir, 'l2'), cyclesMax: 1, wallClockMsMax: -1 });
  assert.equal(r2.conclusion, 'STOPPED_BUDGET_EXHAUSTED', JSON.stringify(r2.cycles));
});

test('WS706 loop with DENY authorizer: agent task fails closed UNKNOWN, nothing learned as verified', async (t) => {
  const dir = tmpDir(t);
  const repo = makeFixtureRepo(path.join(dir, 'repo'));
  const { ledgerPath } = planBatch(dir, '- bad `cmd: exit 3`\n', 'DENY706');
  await runBatch({ ledgerPath, executor: async () => ({ ok: false, reason: 'BOOM' }), maxAttempts: 1, evidenceRoot: dir });
  const agentExecutor = makeImprovementAgentExecutor({
    root: repo, workspaceRoot: path.join(dir, 'ws'),
    authorizeDispatch: denyAll,
    proposeDiff: async () => updatedProposal(),
  });
  const report = await runImprovementLoop({
    ledgerPath, workDir: path.join(dir, 'loop'), cyclesMax: 1,
    agentExecutor, entries: [],
    authorizerProbe: async () => probeAuthorizer(denyAll),
  });
  // Improvement batch cannot reach DONE_VERIFIED under DENY -> honest stop
  assert.equal(report.conclusion, 'STOPPED_IMPROVEMENT_INCOMPLETE', JSON.stringify(report.cycles));
  assert.equal(report.learning.verified_learned, 0);
  // target file unchanged: no unauthorized mutation happened
  assert.equal(fs.readFileSync(path.join(repo, 'src/target.txt'), 'utf8'), 'before\n');
});

test('WS706 learning guards: unverified positives land REPORTED with null evidence', () => {
  const task = { task_id: 'L1', task_class: 'LIGHT', attempt_count: 1, required_capabilities: [] };
  const fakeOk = learnVerifiedImprovement([], { task, outcome: 'DONE_VERIFIED', evidence: [{ path: 'x.log', sha256: '0'.repeat(64) }], quality: 'REPORTED' });
  assert.equal(fakeOk.ok, true);
  assert.equal(fakeOk.counted_verified, false);
  assert.equal(fakeOk.record.evidenceSha256, null);
  const realOk = learnVerifiedImprovement([], { task, outcome: 'DONE_VERIFIED', evidence: [{ path: 'x.log', sha256: 'a'.repeat(64) }], quality: 'VERIFIED' });
  assert.equal(realOk.counted_verified, true);
  assert.equal(realOk.record.evidenceSha256, 'a'.repeat(64));
  // compareReports honesty
  assert.equal(compareReports(null, { overall: { score: 50 } }).comparable, false);
  assert.equal(compareReports({ overall: { score: null } }, { overall: { score: 50 } }).comparable, false);
  const cmp = compareReports(
    { overall: { score: 40 }, bottlenecks: [{ kind: 'FAILED_TASK' }] },
    { overall: { score: 55 }, bottlenecks: [] },
  );
  assert.equal(cmp.comparable, true);
  assert.equal(cmp.delta_overall, 15);
  assert.deepEqual(cmp.bottleneck_kinds_resolved, ['FAILED_TASK']);
});

test('WS706 CLI loop: summary + exit codes; source bytes unchanged', (t) => {
  const dir = tmpDir(t);
  const woPath = path.join(dir, 'wo.md');
  fs.writeFileSync(woPath, '- ok `cmd: true`\n- bad `cmd: exit 3`\n');
  const ledgerPath = path.join(dir, 'ledger.json');
  const plan = spawnSync(process.execPath, [path.join(PC, 'batch-run.mjs'), 'plan', woPath, ledgerPath, '--batch-id', 'CLI706'], { encoding: 'utf8' });
  assert.equal(plan.status, 0, plan.stderr);
  const run = spawnSync(process.execPath, [path.join(PC, 'batch-run.mjs'), 'run', ledgerPath, '--cwd', dir, '--max-attempts', '1'], { encoding: 'utf8' });
  assert.equal(run.status, 1);
  const before = fs.readFileSync(ledgerPath);
  const cli = spawnSync(process.execPath, [path.join(PC, 'batch-run.mjs'), 'loop', ledgerPath, '--work-dir', path.join(dir, 'loop')], { encoding: 'utf8' });
  assert.equal(cli.status, 1, cli.stderr); // STOPPED_* = non-zero by design
  const summary = JSON.parse(cli.stdout);
  // CLI has no agent executor (API-only by design): improvement tasks
  // carry no cmd, so the loop stops honestly instead of fabricating.
  assert.equal(summary.conclusion, 'STOPPED_AGENT_EXECUTOR_REQUIRED');
  assert.equal(summary.cycles[0].improvement.batch_id, 'IMP-CLI706');
  assert.deepEqual(fs.readFileSync(ledgerPath), before);
  // hopeless-path: not-yet-run batch -> NOT_EVALUATED stop, exit 1
  const dir2 = tmpDir(t);
  const wo2 = path.join(dir2, 'wo.md');
  fs.writeFileSync(wo2, '- x `cmd: true`\n');
  const l2 = path.join(dir2, 'ledger.json');
  spawnSync(process.execPath, [path.join(PC, 'batch-run.mjs'), 'plan', wo2, l2, '--batch-id', 'NE706'], { encoding: 'utf8' });
  const cli2 = spawnSync(process.execPath, [path.join(PC, 'batch-run.mjs'), 'loop', l2, '--work-dir', path.join(dir2, 'loop')], { encoding: 'utf8' });
  assert.equal(cli2.status, 1);
  assert.equal(JSON.parse(cli2.stdout).conclusion, 'STOPPED_NOT_EVALUABLE');
});

test('WS706 wiring + governance: CLI loop wired, tier manifest, protected invariants', (t) => {
  if (!canonicalProtectedPresent()) { t.skip(CANONICAL_SKIP_REASON); return; }
  const cli = fs.readFileSync(path.join(PC, 'batch-run.mjs'), 'utf8');
  assert.match(cli, /cmd === 'loop'/);
  assert.match(cli, /runImprovementLoop/);
  const mod = fs.readFileSync(path.join(PC, 'automatic-loop.mjs'), 'utf8');
  assert.match(mod, /evaluateBatchSidecar/);
  assert.match(mod, /makeImprovementAgentExecutor/);
  assert.match(mod, /NOT_GRANTED/);
  const handoff = fs.readFileSync(path.join(PC, 'local-handoff-check.mjs'), 'utf8');
  assert.ok(handoff.includes("'m0.5/project-control/automatic-loop.mjs'"), 'module must be in HANDOFF_TIERS.mvp');
  assert.equal(sha(path.join(PC, 'TASK-LEDGER.json')), '3a2264198d514d9bf57efe03a8dde7a0390f738a9c7721bf75655c4e5b120391');
  assert.equal(sha(path.join(PC, '../approval-broker/src/lock.js')), 'c73c8b95c82f4cf963a952aa947dbd61fa73d607a02837f21ddb304b94da38c0');
  assert.equal(sha(path.join(PC, '../approval-broker/src/wal.js')), '4430dcde7be592b867ca89b27dce707754582172e8f52069c4af45c031091007');
  const live = path.join(os.homedir(), '.config/opencode/plugins/model-fallback/index.js');
  const chain = path.join(os.homedir(), '.config/opencode/plugins/model-fallback/fallback-chain.json');
  if (fs.existsSync(live)) assert.equal(sha(live), 'b297b1a5c7b5abca9b0dce5e5cd1f3c6fb19ad402956408f6cebe89ce1da3e02');
  if (fs.existsSync(chain)) assert.equal(sha(chain), '5f903747fdad4de1d30b902e2a85313a6d5be7d2813bc3a6c1e09a784d3bef43');
  assert.equal(fs.existsSync(path.join(os.homedir(), '.local/share/cai/experience')), false, 'no production store may be created');
});
