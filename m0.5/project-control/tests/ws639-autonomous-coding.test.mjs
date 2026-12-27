// WS639 (CAI-WORK-639-AUTONOMOUS-CODING-MVP): complete autonomous coding
// cycle on an isolated fixture, composed ONLY from existing modules:
//   WS637 proposal -> WS638 submit (coordinator DENY, executor 0 calls)
//   -> fixture-only authorizer ALLOW (test stub, scoped to this task)
//   -> WS632 coding executor applies a WRONG patch in isolation, sandboxed
//      tests FAIL and are detected -> ONE bounded repair patch (same files,
//      same testCommand) -> retest passes -> DF-3 evidence -> DONE_VERIFIED
//   -> completion report.
// The patch contents are authored by the fixture (simulated proposer);
// execution, sandboxing, gating, failure detection and verification are
// the real existing machinery. No production ALLOW exists anywhere here.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { buildCognitiveProposal, submitCognitiveProposal } from '../local-cognitive-core.mjs';
import { createCodingExecutor, parseUnifiedDiff } from '../local-coding-loop.mjs';
import { runCoordinatorCycle } from '../coordinator.mjs';
import { TaskBoard } from '../task-board.mjs';

const shaFile = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');

const CALC_SRC = 'export function add(a, b) { return a - b; }\n';
const CALC_TEST = [
  "import test from 'node:test';",
  "import assert from 'node:assert/strict';",
  "import { add } from '../src/calc.mjs';",
  "test('add sums its arguments', () => { assert.equal(add(2, 3), 5); });",
  '',
].join('\n');
function diffWith(expr) {
  return [
    'diff --git a/src/calc.mjs b/src/calc.mjs',
    '--- a/src/calc.mjs',
    '+++ b/src/calc.mjs',
    '@@ -1 +1 @@',
    '-export function add(a, b) { return a - b; }',
    `+export function add(a, b) { return ${expr}; }`,
    '',
  ].join('\n');
}
const WRONG_DIFF = diffWith('a * b');   // attempt 1: tests must FAIL
const WRONG_DIFF_2 = diffWith('a * b + 1'); // repair attempt that still fails
const GOOD_DIFF = diffWith('a + b');    // bounded repair: tests must PASS
const GOAL = {
  id: 'CALC-FIX-1', title: 'Fix add() subtraction bug',
  description: 'add(a,b) must return a+b.',
  files: ['src/calc.mjs'], testCommand: 'node --test tests/calc.test.mjs',
  acceptance: 'add(2,3) === 5 with evidence recorded',
};
const TASK_ID = 'CALC-FIX-1';
const MAX_REPAIRS = 1;

function makeFixture(t) {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'ws639-repo-'));
  t.after(() => fs.rmSync(repo, { recursive: true, force: true }));
  fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
  fs.mkdirSync(path.join(repo, 'tests'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'src/calc.mjs'), CALC_SRC);
  fs.writeFileSync(path.join(repo, 'tests/calc.test.mjs'), CALC_TEST);
  fs.writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ name: 'ws639-calc-fixture', type: 'module', private: true }) + '\n');
  const env = { ...process.env, HOME: repo };
  const git = (args) => spawnSync('git', args, { cwd: repo, encoding: 'utf8', timeout: 60000, env });
  assert.equal(git(['init', '-q', '-b', 'main']).status, 0);
  git(['config', 'user.email', 'ws639@test.local']);
  git(['config', 'user.name', 'ws639-test']);
  assert.equal(git(['add', '-A']).status, 0);
  assert.equal(git(['commit', '-qm', 'fixture baseline']).status, 0);
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'ws639-ws-'));
  t.after(() => fs.rmSync(ws, { recursive: true, force: true }));
  const ledgerPath = path.join(ws, 'TASK-LEDGER.json');
  new TaskBoard(ledgerPath).save({
    schema: 'cai-task-board-v2', version: '2.0.0', updatedAt: new Date().toISOString(), tasks: [],
  });
  return { repo, ws, ledgerPath, head: git(['rev-parse', 'HEAD']).stdout.trim(), srcHash: shaFile(path.join(repo, 'src/calc.mjs')), git };
}
function assertOriginIntact(fx) {
  assert.equal(fx.git(['rev-parse', 'main']).stdout.trim(), fx.head);
  assert.equal(shaFile(path.join(fx.repo, 'src/calc.mjs')), fx.srcHash);
  assert.equal(fx.git(['status', '--porcelain']).stdout.trim(), '');
}

// Fixture-only authorizer: ALLOW is granted by the TEST STUB, scoped to
// the single fixture task. It records every request so the test can prove
// the gate saw only this task. Production default remains DENY.
function makeFixtureAuthorizer(calls) {
  return async (req) => {
    calls.push({ taskId: req.taskId ?? null, actionId: req.actionId ?? null });
    return req.taskId === TASK_ID
      ? { decision: 'ALLOW', reason: 'WS639_FIXTURE_ONLY_STUB' }
      : { decision: 'DENY', reason: 'FIXTURE_SCOPE' };
  };
}

// The WS639 fixture harness: REQUEST -> ... -> COMPLETION REPORT.
// `initialDiff`/`repairDiff` are fixture-authored (simulated proposer);
// every gating/execution/verification step is real existing machinery.
async function runFixtureAutonomousCycle(fx, { initialDiff, repairDiff }) {
  const stages = [];
  const authCalls = [];
  let executorCalls = 0;
  const stage = (name, ok, detail = null) => stages.push({ stage: name, ok, detail });

  // REQUEST -> ANALYSE -> PLAN (WS637)
  const proposal = buildCognitiveProposal({ root: fx.repo, ledgerPath: fx.ledgerPath, goal: GOAL });
  assert.equal(proposal.ok, true, JSON.stringify(proposal));
  stage('request', true, { task_id: proposal.codingRequest.id });
  stage('analyse', true, { files: proposal.codingRequest.files, expected_hashes: proposal.codingRequest.expected_hashes });
  stage('plan', true, { items: proposal.plan.items.map((i) => i.id) });

  // SUBMIT -> COORDINATOR with default DENY (WS638)
  const submitted = await submitCognitiveProposal({ proposal, root: fx.repo, workspacePath: fx.ws });
  assert.equal(submitted.ok, true, JSON.stringify(submitted));
  assert.equal(submitted.executorCallCount, 0);
  stage('submit', true, { task_id: submitted.taskId, ledger: submitted.submission.ledger_path });
  stage('coordinator-deny-default', true, { decision: 'DENY', executorCalls: submitted.executorCallCount });
  assert.equal(fs.existsSync(path.join(fx.ws, 'coding-executor')), false, 'no executor workspace may exist before fixture ALLOW');

  const request = {
    id: proposal.codingRequest.id, title: proposal.codingRequest.title,
    description: proposal.codingRequest.description, acceptance: proposal.codingRequest.acceptance,
    files: [...proposal.codingRequest.files], testCommand: proposal.codingRequest.testCommand,
  };
  const runAttempt = async (label, diffText) => {
    const codingExecutor = createCodingExecutor({ root: fx.repo, request, diffText, workspace: fx.ws, runTests: true });
    const executor = async (task, lease, ctx) => { executorCalls += 1; return codingExecutor(task, lease, ctx); };
    const cycle = await runCoordinatorCycle({
      ledgerPath: fx.ledgerPath, machine: 'MACBOX', owner: 'macbox-coordinator', ctx: {}, maxTasks: 1,
      executor, authorizeDispatch: makeFixtureAuthorizer(authCalls), evidenceRoot: fx.ws,
    });
    const row = new TaskBoard(fx.ledgerPath).load().tasks.find((x) => x.task_id === TASK_ID);
    return { label, cycle, row, result: cycle.results?.[0] ?? null };
  };

  // COORDINATOR -> FIXTURE-ONLY AUTHORIZATION -> CODING EXECUTOR ->
  // APPLY ISOLATED PATCH -> RUN TESTS -> DETECT FAILURE
  const attempt1 = await runAttempt('initial', initialDiff);
  stage('fixture-authorization', authCalls.length >= 1 && authCalls.every((c) => c.taskId === TASK_ID), { calls: authCalls });
  stage('apply-isolated-patch+run-tests', attempt1.result?.action === 'RELEASED', {
    action: attempt1.result?.action ?? null, reason: attempt1.result?.reason ?? null, executorCalls,
  });
  const failedAsExpected = attempt1.result?.action === 'RELEASED' && attempt1.result?.reason === 'CODING_TESTS_FAILED';
  stage('detect-failure', failedAsExpected, { reason: attempt1.result?.reason ?? null, state: attempt1.row?.state ?? null });

  const attempts = [{ label: 'initial', action: attempt1.result?.action ?? null, reason: attempt1.result?.reason ?? null }];
  let repairsUsed = 0;
  let finalAttempt = attempt1;
  if (failedAsExpected && repairsUsed < MAX_REPAIRS) {
    // REPAIR WITHIN BOUNDS: repair diff may touch only declared files,
    // under the unchanged request/testCommand, at most MAX_REPAIRS times.
    const parsedRepair = parseUnifiedDiff(repairDiff);
    assert.equal(parsedRepair.ok, true, JSON.stringify(parsedRepair.errors));
    const declared = new Set(request.files);
    assert.ok(parsedRepair.files.every((f) => declared.has(f.path)), 'repair diff escapes declared files');
    repairsUsed += 1;
    stage('repair-within-bounds', true, {
      repairsUsed, maxRepairs: MAX_REPAIRS,
      files: parsedRepair.files.map((f) => f.path), testCommandUnchanged: true,
    });
    // RETEST (same task, still READY after detected failure)
    finalAttempt = await runAttempt('repair', repairDiff);
    attempts.push({ label: 'repair', action: finalAttempt.result?.action ?? null, reason: finalAttempt.result?.reason ?? null });
    stage('retest', finalAttempt.result?.action === 'DONE', {
      action: finalAttempt.result?.action ?? null, reason: finalAttempt.result?.reason ?? null, executorCalls,
    });
  }

  const row = new TaskBoard(fx.ledgerPath).load().tasks.find((x) => x.task_id === TASK_ID);
  const verified = row?.state === 'DONE_VERIFIED'
    && (row.evidence ?? []).length >= 1
    && (row.evidence ?? []).every((ev) => shaFile(ev.path) === ev.sha256);
  stage('verify', verified, { state: row?.state ?? null, evidence: (row?.evidence ?? []).map((e) => e.sha256) });

  const completed = verified;
  const report = {
    schema: 'cai-autonomous-coding-report-v1',
    ok: completed,
    status: completed ? 'DONE_VERIFIED' : 'FAILED',
    taskId: TASK_ID,
    stages,
    attempts,
    bounds: { maxRepairs: MAX_REPAIRS, repairsUsed, declaredFiles: request.files, testCommand: request.testCommand },
    executorCalls,
    authorization: {
      productionDecision: 'NOT_GRANTED',
      fixtureStub: 'ALLOW scoped to TASK only in this test (WS639_FIXTURE_ONLY_STUB)',
      authCalls,
    },
    task: row ? { task_id: row.task_id, state: row.state, evidence: row.evidence ?? [], history: (row.history ?? []).map((h) => h.event) } : null,
    origin: { headBefore: fx.head, filesUnchanged: shaFile(path.join(fx.repo, 'src/calc.mjs')) === fx.srcHash },
  };
  const reportPath = path.join(fx.ws, 'autonomous-coding-report.json');
  fs.writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`);
  stage('completion-report', true, { path: reportPath, sha256: shaFile(reportPath) });
  return { report, reportPath, row };
}

test('WS639 autonomous coding MVP: DENY -> fixture ALLOW -> fail -> bounded repair -> retest -> DONE_VERIFIED', async (t) => {
  const fx = makeFixture(t);
  const { report, reportPath, row } = await runFixtureAutonomousCycle(fx, { initialDiff: WRONG_DIFF, repairDiff: GOOD_DIFF });
  assert.equal(report.ok, true, JSON.stringify(report.stages));
  assert.equal(report.status, 'DONE_VERIFIED');
  assert.deepEqual(report.attempts.map((a) => a.action), ['RELEASED', 'DONE']);
  assert.equal(report.bounds.repairsUsed, 1);
  assert.equal(report.executorCalls, 2, 'exactly initial + one repair execution');
  assert.equal(row.state, 'DONE_VERIFIED');
  const events = (row.history ?? []).map((h) => h.event);
  assert.ok(events.includes('DISPATCH_DENIED_AUTH'), 'default DENY gate must appear in history');
  assert.ok(events.includes('STARTED'));
  assert.equal(events[events.length - 1], 'DONE_VERIFIED');
  for (const ev of row.evidence ?? []) assert.equal(shaFile(ev.path), ev.sha256, 'DF-3 evidence recomputes');
  const applied = (row.evidence ?? []).map((e) => path.join(path.dirname(e.path), 'applied/src/calc.mjs')).find((p) => fs.existsSync(p));
  assert.ok(applied && /a \+ b/.test(fs.readFileSync(applied, 'utf8')), 'repair patch applied in isolated copy');
  assert.equal(shaFile(reportPath), shaFile(reportPath));
  assertOriginIntact(fx);
});

test('WS639 bounds exhausted: a still-failing repair stops without DONE and without a third attempt', async (t) => {
  const fx = makeFixture(t);
  const { report, row } = await runFixtureAutonomousCycle(fx, { initialDiff: WRONG_DIFF, repairDiff: WRONG_DIFF_2 });
  assert.equal(report.ok, false);
  assert.equal(report.status, 'FAILED');
  assert.equal(report.bounds.repairsUsed, 1);
  assert.equal(report.executorCalls, 2, 'no third attempt beyond the repair bound');
  assert.equal(row.state, 'READY', 'failed task is released READY, never falsely DONE');
  assert.deepEqual(row.evidence, []);
  assertOriginIntact(fx);
});
