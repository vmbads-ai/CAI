// WS657 (CAI-WORK-657-RESOURCE-POLICY-DISPATCH): the Owner-approved
// Resource Policy wired into the real coding dispatch path. Gate
// failures submit nothing; passing gates run the existing coordinator
// cycle with the policy deadline as backstop; user cancellation is
// terminal (RELEASED, checkpoint intact, never UNKNOWN/no-failover).
// All executors are fixtures/stubs -- no inference is run.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { runCodingCoordinatorCycle } from '../local-coding-loop.mjs';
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
  id: 'WS657-1', title: 'Fix add() subtraction bug',
  description: 'add(a,b) must return a+b.',
  files: ['src/calc.mjs'], testCommand: 'node --test tests/calc.test.mjs',
};
const STUB_ALLOW = async () => ({ decision: 'ALLOW', reason: 'WS657_TEST_STUB' });

function makeFixture(t) {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'ws657-repo-'));
  t.after(() => fs.rmSync(repo, { recursive: true, force: true }));
  fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
  fs.mkdirSync(path.join(repo, 'tests'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'src/calc.mjs'), CALC_SRC);
  fs.writeFileSync(path.join(repo, 'tests/calc.test.mjs'), CALC_TEST);
  fs.writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ name: 'ws657-fixture', type: 'module', private: true }) + '\n');
  const env = { ...process.env, HOME: repo };
  const git = (args) => spawnSync('git', args, { cwd: repo, encoding: 'utf8', timeout: 60000, env });
  assert.equal(git(['init', '-q', '-b', 'main']).status, 0);
  git(['config', 'user.email', 'ws657@test.local']);
  git(['config', 'user.name', 'ws657-test']);
  assert.equal(git(['add', '-A']).status, 0);
  assert.equal(git(['commit', '-qm', 'fixture baseline']).status, 0);
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'ws657-ws-'));
  t.after(() => fs.rmSync(ws, { recursive: true, force: true }));
  return { repo, ws, head: git(['rev-parse', 'HEAD']).stdout.trim(), srcHash: shaFile(path.join(repo, 'src/calc.mjs')), git };
}
function assertOriginIntact(fx) {
  assert.equal(fx.git(['rev-parse', 'main']).stdout.trim(), fx.head);
  assert.equal(shaFile(path.join(fx.repo, 'src/calc.mjs')), fx.srcHash);
  assert.equal(fx.git(['status', '--porcelain']).stdout.trim(), '');
}

test('WS657 policy gate: insufficient evidence/context submits nothing and runs nothing', async (t) => {
  const fx = makeFixture(t);
  // No clean-pass evidence for CODING corrections on this assignment.
  const noEvidence = await runCodingCoordinatorCycle({
    root: fx.repo, request: REQUEST, diffText: GOOD_DIFF, workspace: fx.ws,
    runTests: true, authorizeDispatch: STUB_ALLOW,
    policyDispatch: { servingContext: 16384, hasCleanPassForTask: false },
  });
  assert.equal(noEvidence.ok, false);
  assert.equal(noEvidence.stages.at(-1).stage, 'policy-gate');
  assert.equal(noEvidence.stages.at(-1).reason, 'INSUFFICIENT_EVIDENCE');
  assert.equal(fs.existsSync(path.join(fx.ws, 'TASK-LEDGER.json')), false, 'gate failure must not submit');

  // Serving context below Tier B floor for CODING.
  const mismatch = await runCodingCoordinatorCycle({
    root: fx.repo, request: REQUEST, diffText: GOOD_DIFF, workspace: fx.ws,
    runTests: true, authorizeDispatch: STUB_ALLOW,
    policyDispatch: { servingContext: 8192, hasCleanPassForTask: true },
  });
  assert.equal(mismatch.ok, false);
  assert.equal(mismatch.stages.at(-1).reason, 'CONTEXT_MISMATCH');
  assertOriginIntact(fx);
});

test('WS657 policy gate pass: existing coding cycle completes with policy deadline recorded', async (t) => {
  const fx = makeFixture(t);
  const res = await runCodingCoordinatorCycle({
    root: fx.repo, request: REQUEST, diffText: GOOD_DIFF, workspace: fx.ws,
    runTests: true, authorizeDispatch: STUB_ALLOW,
    policyDispatch: { servingContext: 16384, hasCleanPassForTask: true },
  });
  assert.equal(res.ok, true, JSON.stringify(res.report?.stages));
  assert.equal(res.report.outcome, 'DONE_VERIFIED');
  const gate = res.report.stages.find((s) => s.stage === 'policy-gate');
  assert.ok(gate, 'policy-gate stage must be recorded');
  assert.equal(gate.detail.tier, 'B');
  // CODING exception deadline is 600s, capped by the caller timeoutMs default (300s) in this path.
  assert.equal(gate.detail.timeout_ms, 600000);
  assert.equal(gate.detail.effective_timeout_ms, 300000);
  assert.equal(gate.detail.exec_timeout_ms, 330000);
  assert.equal(gate.detail.accounting.scaffold, 3700);
  assert.equal(gate.detail.accounting.output_reserve, 1024);
  assertOriginIntact(fx);
});

test('WS657 coordinator: user cancellation releases to READY with checkpoint intact, never UNKNOWN', async (t) => {
  const fx = makeFixture(t);
  const ledgerPath = path.join(fx.ws, 'TASK-LEDGER.json');
  const now = new Date().toISOString();
  const checkpoint = { phase: 'mid-repair', step: 2 };
  new TaskBoard(ledgerPath).save({
    schema: 'cai-task-board-v2', version: '2.0.0', updatedAt: now,
    tasks: [{
      task_id: 'WS657-CANCEL', title: 'cancellable fixture', description: 'cancel path',
      work_package: 'LOCAL-MVP', priority: 'P2', kind: 'coding', task_class: 'LIGHT',
      estimated_duration_min: 5, estimated_duration_max: 30, actual_duration: null,
      dependencies: [], assigned_to: 'AUTO', owner: null, required_capabilities: [],
      required_tools: [], required_model_capabilities: [],
      resource_requirements: { ram_mb: 0, cpu_cores: 0, disk_mb: 0 },
      acceptance_criteria: 'fixture acceptance', risk_level: 'LOW',
      lease_id: null, lease_expires_at: null, heartbeat_at: null, attempt_count: 0,
      checkpoint, outputs: [], evidence: [], tests: [],
      created_at: now, updated_at: now, completed_at: null,
      state: 'READY', legacy_state: 'READY', history: [{ at: now, event: 'SUBMITTED', actor: 'ws657-fixture' }],
    }],
  });
  const cycle = await runCoordinatorCycle({
    ledgerPath, machine: 'MACBOX', owner: 'ws657-coordinator', ctx: {}, maxTasks: 1,
    executor: async () => { throw Object.assign(new Error('user cancelled'), { code: 'USER_CANCEL' }); },
    authorizeDispatch: STUB_ALLOW,
    evidenceRoot: fx.ws,
  });
  assert.equal(cycle.results[0].action, 'RELEASED');
  assert.equal(cycle.results[0].reason, 'USER_CANCELLED');
  const row = new TaskBoard(ledgerPath).load().tasks.find((x) => x.task_id === 'WS657-CANCEL');
  assert.equal(row.state, 'READY');
  assert.deepEqual(row.checkpoint, checkpoint);
  assert.ok(!(row.history || []).some((h) => h.event === 'UNKNOWN'), 'cancellation must not be recorded as model UNKNOWN');
  assertOriginIntact(fx);
});
