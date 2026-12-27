// WS637 (CAI-WORK-637-COGNITIVE-SHADOW-PLANNING): Cognitive Core MVP is a
// thin observe->plan->propose layer over self-planner/continuous-autonomy.
// It must produce a validated coding proposal (or a coded BLOCKED) without
// submitting, dispatching, or executing anything.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { buildCognitiveProposal, observeIsolatedState } from '../local-cognitive-core.mjs';
import { TaskBoard } from '../task-board.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const CLI = path.join(ROOT, 'm0.5/project-control/local-cognitive-core.mjs');
const shaFile = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');

const CALC_SRC = 'export function add(a, b) { return a - b; }\n';
const CALC_TEST = [
  "import test from 'node:test';",
  "import assert from 'node:assert/strict';",
  "import { add } from '../src/calc.mjs';",
  "test('add sums its arguments', () => { assert.equal(add(2, 3), 5); });",
  '',
].join('\n');

function makeFixture(t) {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'ws637-repo-'));
  t.after(() => fs.rmSync(repo, { recursive: true, force: true }));
  fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
  fs.mkdirSync(path.join(repo, 'tests'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'src/calc.mjs'), CALC_SRC);
  fs.writeFileSync(path.join(repo, 'tests/calc.test.mjs'), CALC_TEST);
  fs.writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ name: 'ws637-calc-fixture', type: 'module', private: true }) + '\n');
  const env = { ...process.env, HOME: repo };
  const git = (args) => spawnSync('git', args, { cwd: repo, encoding: 'utf8', timeout: 60000, env });
  assert.equal(git(['init', '-q', '-b', 'main']).status, 0);
  git(['config', 'user.email', 'ws637@test.local']);
  git(['config', 'user.name', 'ws637-test']);
  assert.equal(git(['add', '-A']).status, 0);
  assert.equal(git(['commit', '-qm', 'fixture baseline']).status, 0);
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'ws637-ws-'));
  t.after(() => fs.rmSync(ws, { recursive: true, force: true }));
  // Isolated ledger with one existing READY task (not the coding task).
  const ledgerPath = path.join(ws, 'TASK-LEDGER.json');
  const board = new TaskBoard(ledgerPath);
  const now = new Date().toISOString();
  board.save({
    schema: 'cai-task-board-v2', version: '2.0.0', updatedAt: now,
    tasks: [{
      task_id: 'EXISTING-1', title: 'existing ready task', description: 'pre-existing work',
      work_package: 'LOCAL-MVP', priority: 'P2', kind: 'general', task_class: 'LIGHT',
      estimated_duration_min: 5, estimated_duration_max: 30, actual_duration: null,
      dependencies: [], assigned_to: 'AUTO', owner: null, required_capabilities: [],
      required_tools: [], required_model_capabilities: [],
      resource_requirements: { ram_mb: 0, cpu_cores: 0, disk_mb: 0 },
      acceptance_criteria: 'existing task acceptance', risk_level: 'LOW',
      lease_id: null, lease_expires_at: null, heartbeat_at: null, attempt_count: 0,
      checkpoint: null, outputs: [], evidence: [], tests: [],
      created_at: now, updated_at: now, completed_at: null,
      state: 'READY', legacy_state: 'READY', history: [{ at: now, event: 'SUBMITTED', actor: 'ws637-fixture' }],
    }],
  });
  const goal = {
    id: 'CALC-FIX-1', title: 'Fix add() subtraction bug',
    description: 'add(a,b) must return a+b.',
    files: ['src/calc.mjs'], testCommand: 'node --test tests/calc.test.mjs',
    acceptance: 'add(2,3) === 5 with evidence recorded',
  };
  return { repo, ws, head: git(['rev-parse', 'HEAD']).stdout.trim(), ledgerPath, goal, git, srcHash: shaFile(path.join(repo, 'src/calc.mjs')) };
}
function assertFixtureIntact(fx) {
  assert.equal(fx.git(['rev-parse', 'main']).stdout.trim(), fx.head);
  assert.equal(shaFile(path.join(fx.repo, 'src/calc.mjs')), fx.srcHash);
}

test('WS637 shadow proposal: observe+plan yields a validated coding proposal without submitting', (t) => {
  const fx = makeFixture(t);
  const ledgerBefore = shaFile(fx.ledgerPath);
  const p = buildCognitiveProposal({ root: fx.repo, ledgerPath: fx.ledgerPath, goal: fx.goal });
  assert.equal(p.ok, true, JSON.stringify(p));
  assert.equal(p.status, 'PROPOSED');
  assert.equal(p.codingRequest.id, 'CALC-FIX-1');
  assert.deepEqual(p.codingRequest.files, ['src/calc.mjs']);
  assert.equal(p.codingRequest.expected_hashes['src/calc.mjs'], shaFile(path.join(fx.repo, 'src/calc.mjs')));
  assert.equal(p.authorization.granted, false);
  assert.equal(p.authorization.submitted, false);
  assert.equal(p.authorization.executed, false);
  assert.equal(shaFile(fx.ledgerPath), ledgerBefore, 'shadow planning must not write the ledger');
  assert.equal(new TaskBoard(fx.ledgerPath).load().tasks.length, 1, 'no task may be submitted by planning');
  assertFixtureIntact(fx);
});

test('WS637 observe is fail-closed: missing or corrupt isolated ledger is BLOCKED, never empty-board', (t) => {
  const fx = makeFixture(t);
  const missing = buildCognitiveProposal({ root: fx.repo, ledgerPath: path.join(fx.ws, 'absent.json'), goal: fx.goal });
  assert.equal(missing.ok, false);
  assert.equal(missing.reason, 'OBSERVE_LEDGER_UNREADABLE');
  const corrupt = path.join(fx.ws, 'corrupt.json');
  fs.writeFileSync(corrupt, '{not json');
  const bad = buildCognitiveProposal({ root: fx.repo, ledgerPath: corrupt, goal: fx.goal });
  assert.equal(bad.ok, false);
  assert.equal(bad.reason, 'OBSERVE_LEDGER_UNREADABLE');
  const invalid = path.join(fx.ws, 'invalid.json');
  fs.writeFileSync(invalid, JSON.stringify({ schema: 'cai-task-board-v2', version: '2.0.0', tasks: [{ task_id: 'X' }] }));
  const inv = buildCognitiveProposal({ root: fx.repo, ledgerPath: invalid, goal: fx.goal });
  assert.equal(inv.ok, false);
  assert.equal(inv.reason, 'OBSERVE_LEDGER_INVALID');
});

test('WS637 blocker classification: owner-blocked goal is BLOCKED, not proposed', (t) => {
  const fx = makeFixture(t);
  const p = buildCognitiveProposal({
    root: fx.repo, ledgerPath: fx.ledgerPath,
    goal: { ...fx.goal, id: 'OWN-1', title: 'Rotate owner sudoers key' },
  });
  assert.equal(p.ok, false);
  assert.match(p.reason, /^BLOCKER_/);
});

test('WS637 missing coding fields fail validation (files/testCommand are not invented)', (t) => {
  const fx = makeFixture(t);
  const p = buildCognitiveProposal({
    root: fx.repo, ledgerPath: fx.ledgerPath,
    goal: { id: 'NOFIELDS-1', title: 'Something vague', description: 'No declared files here.' },
  });
  assert.equal(p.ok, false);
  assert.equal(p.reason, 'CODING_REQUEST_INVALID');
  assert.ok(Array.isArray(p.detail) && p.detail.length >= 1);
});

test('WS637 secret-like goal text is redacted in the proposal output', (t) => {
  const fx = makeFixture(t);
  const secretToken = 'sk-' + 'a'.repeat(24);
  const p = buildCognitiveProposal({
    root: fx.repo, ledgerPath: fx.ledgerPath,
    goal: { ...fx.goal, description: `use ${secretToken} for the fix` },
  });
  assert.equal(p.ok, true, JSON.stringify(p));
  assert.doesNotMatch(JSON.stringify(p), new RegExp(secretToken));
  assert.match(JSON.stringify(p), /REDACTED/);
});

test('WS637 CLI: happy path exits 0 with PROPOSED JSON; usage errors exit 2', (t) => {
  const fx = makeFixture(t);
  const goalPath = path.join(fx.ws, 'goal.json');
  fs.writeFileSync(goalPath, JSON.stringify(fx.goal, null, 2));
  const ok = spawnSync(process.execPath, [CLI, '--root', fx.repo, '--goal', goalPath, '--ledger', fx.ledgerPath, '--json'], { cwd: fx.repo, encoding: 'utf8', timeout: 120000 });
  assert.equal(ok.status, 0, ok.stderr || ok.stdout);
  const out = JSON.parse(ok.stdout);
  assert.equal(out.status, 'PROPOSED');
  assert.equal(out.authorization.submitted, false);

  const usage = spawnSync(process.execPath, [CLI], { cwd: fx.repo, encoding: 'utf8', timeout: 60000 });
  assert.equal(usage.status, 2);
  assert.match(usage.stdout, /Usage/);
  assertFixtureIntact(fx);
});

test('WS637 observeIsolatedState distinguishes absent optional inputs from unreadable supplied ones', (t) => {
  const fx = makeFixture(t);
  const base = observeIsolatedState({ ledgerPath: fx.ledgerPath });
  assert.equal(base.ok, true);
  const badProgress = observeIsolatedState({ ledgerPath: fx.ledgerPath, progressPath: path.join(fx.ws, 'missing-progress.json') });
  assert.equal(badProgress.ok, false);
  assert.equal(badProgress.reason, 'OBSERVE_PROGRESS_UNREADABLE');
});
