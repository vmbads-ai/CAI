// WS632 (CAI-WORK-632-CORE-INTEGRATION-AUTONOMY): the coding loop (WS623)
// running THROUGH the existing core coordination path — isolated TaskBoard
// submit -> coordinator claim -> single authorizeDispatch gate (default
// DENY) -> coding executor (isolated apply+test) -> DF-3 evidence ->
// DONE_VERIFIED — plus the autonomous worker cycle and supervisor recovery
// on the same isolated ledger. No new engine; production authorization
// stays DENY (ALLOW exists only as an explicit test stub, as in WS589).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { runCodingCoordinatorCycle, createCodingExecutor } from '../local-coding-loop.mjs';
import { runCoordinatorCycle, runMacboxAutonomousCycle } from '../coordinator.mjs';
import { TaskBoard } from '../task-board.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const LOOP_CLI = path.join(ROOT, 'm0.5/project-control/local-coding-loop.mjs');
const SUPERVISOR = path.join(ROOT, 'm0.5/project-control/cai-supervisor.mjs');
const shaFile = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');

const CALC_SRC = 'export function add(a, b) { return a - b; }\n';
const CALC_TEST = [
  "import test from 'node:test';",
  "import assert from 'node:assert/strict';",
  "import { add } from '../src/calc.mjs';",
  "test('add sums its arguments', () => { assert.equal(add(2, 3), 5); });",
  '',
].join('\n');
const GOOD_DIFF = [
  'diff --git a/src/calc.mjs b/src/calc.mjs',
  '--- a/src/calc.mjs',
  '+++ b/src/calc.mjs',
  '@@ -1 +1 @@',
  '-export function add(a, b) { return a - b; }',
  '+export function add(a, b) { return a + b; }',
  '',
].join('\n');
const REQUEST = {
  id: 'CALC-FIX-1', title: 'Fix add() subtraction bug',
  description: 'add(a,b) must return a+b.',
  files: ['src/calc.mjs'], testCommand: 'node --test tests/calc.test.mjs',
};
const STUB_ALLOW = async () => ({ decision: 'ALLOW', reason: 'WS632_TEST_STUB' });

function makeFixture(t) {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'ws632-repo-'));
  t.after(() => fs.rmSync(repo, { recursive: true, force: true }));
  fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
  fs.mkdirSync(path.join(repo, 'tests'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'src/calc.mjs'), CALC_SRC);
  fs.writeFileSync(path.join(repo, 'tests/calc.test.mjs'), CALC_TEST);
  fs.writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ name: 'ws632-calc-fixture', type: 'module', private: true }) + '\n');
  const env = { ...process.env, HOME: repo };
  const git = (args) => spawnSync('git', args, { cwd: repo, encoding: 'utf8', timeout: 60000, env });
  assert.equal(git(['init', '-q', '-b', 'main']).status, 0);
  git(['config', 'user.email', 'ws632@test.local']);
  git(['config', 'user.name', 'ws632-test']);
  assert.equal(git(['add', '-A']).status, 0);
  assert.equal(git(['commit', '-qm', 'fixture baseline']).status, 0);
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'ws632-ws-'));
  t.after(() => fs.rmSync(ws, { recursive: true, force: true }));
  return { repo, ws, head: git(['rev-parse', 'HEAD']).stdout.trim(), srcHash: shaFile(path.join(repo, 'src/calc.mjs')), git };
}
function assertOriginIntact(fx) {
  assert.equal(fx.git(['rev-parse', 'main']).stdout.trim(), fx.head);
  assert.equal(shaFile(path.join(fx.repo, 'src/calc.mjs')), fx.srcHash);
}

test('WS632 coordinator default DENY: claim then release, coding executor never runs', async (t) => {
  const fx = makeFixture(t);
  const res = await runCodingCoordinatorCycle({ root: fx.repo, request: REQUEST, diffText: GOOD_DIFF, workspace: fx.ws, runTests: true });
  assert.equal(res.ok, true, JSON.stringify(res.report?.stages));
  assert.equal(res.report.outcome, 'DENIED');
  assert.equal(res.report.cycle.results[0].action, 'DENY');
  assert.equal(res.report.task.state, 'READY');
  assert.deepEqual(res.report.task.history, ['SUBMITTED', 'CLAIMED', 'DISPATCH_DENIED_AUTH', 'RELEASED']);
  assert.equal(fs.existsSync(path.join(fx.ws, 'coding-executor/applied')), false, 'executor must not run under DENY');
  assert.ok(fs.existsSync(path.join(fx.ws, 'coordinator-report.json')));
  assertOriginIntact(fx);
});

test('WS632 coordinator with explicit test authorizer: coding executor completes via DF-3 evidence', async (t) => {
  const fx = makeFixture(t);
  const res = await runCodingCoordinatorCycle({
    root: fx.repo, request: REQUEST, diffText: GOOD_DIFF, workspace: fx.ws,
    runTests: true, authorizeDispatch: STUB_ALLOW,
  });
  assert.equal(res.ok, true, JSON.stringify(res.report?.stages));
  assert.equal(res.report.outcome, 'DONE_VERIFIED');
  assert.equal(res.report.task.state, 'DONE_VERIFIED');
  assert.deepEqual(res.report.task.history, ['SUBMITTED', 'CLAIMED', 'STARTED', 'DONE_VERIFIED']);
  assert.ok(res.report.task.evidence.length >= 1);
  for (const ev of res.report.task.evidence) {
    assert.equal(shaFile(ev.path), ev.sha256, 'DF-3 evidence hash must recompute from disk');
  }
  const execDir = path.dirname(res.report.task.evidence[0].path);
  assert.match(fs.readFileSync(path.join(execDir, 'applied/src/calc.mjs'), 'utf8'), /a \+ b/);
  assertOriginIntact(fx);

  // Completed task is not eligible again (no re-execution on a second cycle).
  const ledgerPath = path.join(fx.ws, 'TASK-LEDGER.json');
  const again = await runCoordinatorCycle({
    ledgerPath, machine: 'MACBOX', owner: 'macbox-coordinator', ctx: {}, maxTasks: 1,
    evidenceRoot: fx.ws,
    executor: async () => { throw new Error('must not re-execute a completed task'); },
    authorizeDispatch: async () => { throw new Error('must not authorize a completed task'); },
  });
  assert.equal(again.count, 0);
});

test('WS632 autonomous worker cycle reuses the same coding executor (DENY default, ALLOW via stub)', async (t) => {
  const fx = makeFixture(t);
  // First pass through the coordinator leaves the task READY (DENY).
  const denied = await runCodingCoordinatorCycle({ root: fx.repo, request: REQUEST, diffText: GOOD_DIFF, workspace: fx.ws, runTests: true });
  assert.equal(denied.report.outcome, 'DENIED');
  const ledgerPath = path.join(fx.ws, 'TASK-LEDGER.json');

  const executor = createCodingExecutor({ root: fx.repo, request: REQUEST, diffText: GOOD_DIFF, workspace: fx.ws, runTests: true });
  const auto = await runMacboxAutonomousCycle({
    ledgerPath, workerId: 'macbox-worker-local', capabilityReport: {},
    executor, authorizeDispatch: STUB_ALLOW, evidenceRoot: fx.ws,
  });
  assert.equal(auto.results[0].action, 'DONE', JSON.stringify(auto.results));
  const row = new TaskBoard(ledgerPath).load().tasks.find((x) => x.task_id === 'CALC-FIX-1');
  assert.equal(row.state, 'DONE_VERIFIED');
  assertOriginIntact(fx);
});

test('WS632 recovery: expired lease reconciles to UNKNOWN and supervisor recover dry-run stays DISABLED', async (t) => {
  const fx = makeFixture(t);
  const denied = await runCodingCoordinatorCycle({ root: fx.repo, request: REQUEST, diffText: GOOD_DIFF, workspace: fx.ws, runTests: true });
  assert.equal(denied.report.outcome, 'DENIED');
  const ledgerPath = path.join(fx.ws, 'TASK-LEDGER.json');

  const board = new TaskBoard(ledgerPath);
  const claim = board.claim('CALC-FIX-1', { owner: 'recovery-probe', machine: 'MACBOX', ctx: {}, leaseMs: 1 });
  assert.equal(claim.ok, true);
  const rec = board.reconcileExpiredLeases({ now: Date.now() + 60000, actor: 'ws632-test' });
  assert.equal(rec.changes.length, 1);
  const after = board.load().tasks.find((x) => x.task_id === 'CALC-FIX-1');
  assert.equal(after.state, 'UNKNOWN');
  assert.equal(after.owner, null);

  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws632-supstate-'));
  t.after(() => fs.rmSync(stateDir, { recursive: true, force: true }));
  const r = spawnSync(process.execPath, [SUPERVISOR, 'recover', '--dry-run', '--ledger', ledgerPath, '--state-dir', stateDir], { cwd: fx.repo, encoding: 'utf8', timeout: 60000 });
  assert.equal(r.status, 0, r.stderr || r.stdout);
  const j = JSON.parse(r.stdout);
  assert.equal(j.ok, true);
  assert.equal(j.owner_session_restore, 'DISABLED');
  assert.ok(j.decisions.some((d) => d.decision === 'QUARANTINE'));
});

test('WS632 CLI --coordinator with default authorizer exits 0 as safe DENY and writes the coordinator report', (t) => {
  const fx = makeFixture(t);
  const reqPath = path.join(fx.ws, 'request.json');
  fs.writeFileSync(reqPath, JSON.stringify(REQUEST, null, 2));
  const diffPath = path.join(fx.ws, 'proposal.diff');
  fs.writeFileSync(diffPath, GOOD_DIFF);
  const r = spawnSync(process.execPath, [LOOP_CLI, '--root', fx.repo, '--request', reqPath, '--workspace', fx.ws, '--diff', diffPath, '--coordinator', '--run-tests'], { cwd: fx.repo, encoding: 'utf8', timeout: 300000 });
  assert.equal(r.status, 0, r.stderr || r.stdout);
  assert.match(r.stdout, /COORDINATOR DENIED/);
  const report = JSON.parse(fs.readFileSync(path.join(fx.ws, 'coordinator-report.json'), 'utf8'));
  assert.equal(report.outcome, 'DENIED');
  assert.equal(report.task.state, 'READY');
  assert.equal(fs.existsSync(path.join(fx.ws, 'coding-executor/applied')), false);
  assertOriginIntact(fx);
});
