// WS638 (CAI-WORK-638-COGNITIVE-TASKBOARD-INTEGRATION): a WS637 proposal
// must submit into an isolated TaskBoard via the existing local-task-submit,
// read back exactly, and be DENIED by one coordinator cycle with the default
// authorizer -- executor never called, no intent audit, origin untouched.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  buildCognitiveProposal, submitCognitiveProposal,
  runCognitiveTaskBoardIntegration, verifyCognitiveProposal,
} from '../local-cognitive-core.mjs';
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
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'ws638-repo-'));
  t.after(() => fs.rmSync(repo, { recursive: true, force: true }));
  fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
  fs.mkdirSync(path.join(repo, 'tests'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'src/calc.mjs'), CALC_SRC);
  fs.writeFileSync(path.join(repo, 'tests/calc.test.mjs'), CALC_TEST);
  fs.writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ name: 'ws638-calc-fixture', type: 'module', private: true }) + '\n');
  const env = { ...process.env, HOME: repo };
  const git = (args) => spawnSync('git', args, { cwd: repo, encoding: 'utf8', timeout: 60000, env });
  assert.equal(git(['init', '-q', '-b', 'main']).status, 0);
  git(['config', 'user.email', 'ws638@test.local']);
  git(['config', 'user.name', 'ws638-test']);
  assert.equal(git(['add', '-A']).status, 0);
  assert.equal(git(['commit', '-qm', 'fixture baseline']).status, 0);
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'ws638-ws-'));
  t.after(() => fs.rmSync(ws, { recursive: true, force: true }));
  // Valid but EMPTY isolated board: the submitted coding task is the only
  // eligible row the single coordinator cycle can pick.
  const ledgerPath = path.join(ws, 'TASK-LEDGER.json');
  new TaskBoard(ledgerPath).save({
    schema: 'cai-task-board-v2', version: '2.0.0', updatedAt: new Date().toISOString(), tasks: [],
  });
  const goal = {
    id: 'CALC-FIX-1', title: 'Fix add() subtraction bug',
    description: 'add(a,b) must return a+b.',
    files: ['src/calc.mjs'], testCommand: 'node --test tests/calc.test.mjs',
    acceptance: 'add(2,3) === 5 with evidence recorded',
  };
  return { repo, ws, head: git(['rev-parse', 'HEAD']).stdout.trim(), ledgerPath, goal, git, srcHash: shaFile(path.join(repo, 'src/calc.mjs')) };
}
function assertOriginIntact(fx) {
  assert.equal(fx.git(['rev-parse', 'main']).stdout.trim(), fx.head);
  assert.equal(shaFile(path.join(fx.repo, 'src/calc.mjs')), fx.srcHash);
  assert.equal(fx.git(['status', '--porcelain']).stdout.trim(), '');
}

test('WS638 end-to-end: proposal submits to isolated board and coordinator DENYs without executing', async (t) => {
  const fx = makeFixture(t);
  const result = await runCognitiveTaskBoardIntegration({ root: fx.repo, workspacePath: fx.ws, ledgerPath: fx.ledgerPath, goal: fx.goal });
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.status, 'SUBMITTED_DENIED');
  assert.equal(result.taskId, 'CALC-FIX-1');
  assert.equal(result.executorCallCount, 0);
  assert.equal(result.authorization.granted, false);
  assert.equal(result.authorization.decision, 'NOT_GRANTED');
  assert.equal(result.authorization.coordinatorDecision, 'DENY');
  assert.equal(result.intentAuditDirCreated, false);
  assert.equal(fs.existsSync(path.join(fx.ws, 'intent-audit')), false, 'no coding intent audit may be created under DENY');

  const row = new TaskBoard(fx.ledgerPath).load().tasks.find((x) => x.task_id === 'CALC-FIX-1');
  assert.ok(row, 'submitted task must be readable back from the board');
  assert.equal(row.state, 'READY', 'DENY releases the claim back to READY');
  assert.deepEqual(row.files, ['src/calc.mjs']);
  assert.equal(row.expected_hashes['src/calc.mjs'], fx.srcHash);
  assert.equal(Object.prototype.hasOwnProperty.call(row, 'testCommand'), false, 'testCommand must not be stored on the board');
  assert.equal(Object.prototype.hasOwnProperty.call(row, 'diff'), false, 'diff must not be stored on the board');
  assert.deepEqual(row.evidence, []);
  const events = (row.history ?? []).map((h) => h.event);
  assert.ok(events.includes('SUBMITTED'));
  assert.ok(events.includes('DISPATCH_DENIED_AUTH'), `history must prove the DENY gate ran: ${events}`);
  assert.ok(events.includes('RELEASED'));
  assertOriginIntact(fx);
});

test('WS638 hash drift between propose and submit is BLOCKED before any submission', async (t) => {
  const fx = makeFixture(t);
  const proposal = buildCognitiveProposal({ root: fx.repo, ledgerPath: fx.ledgerPath, goal: fx.goal });
  assert.equal(proposal.ok, true);
  fs.writeFileSync(path.join(fx.repo, 'src/calc.mjs'), 'export function add(a, b) { return a + b; } // drifted\n');
  const verified = verifyCognitiveProposal(proposal, fx.repo);
  assert.equal(verified.ok, false);
  assert.equal(verified.reason, 'EXPECTED_HASH_DRIFT');
  const result = await submitCognitiveProposal({ proposal, root: fx.repo, workspacePath: fx.ws });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'EXPECTED_HASH_DRIFT');
  assert.equal(new TaskBoard(fx.ledgerPath).load().tasks.length, 0, 'drifted proposal must not be submitted');
});

test('WS638 BLOCKED proposal and bad schema are refused without submission', async (t) => {
  const fx = makeFixture(t);
  const blocked = buildCognitiveProposal({
    root: fx.repo, ledgerPath: fx.ledgerPath,
    goal: { ...fx.goal, id: 'OWN-1', title: 'Rotate owner sudoers key' },
  });
  assert.equal(blocked.ok, false);
  const r1 = await submitCognitiveProposal({ proposal: blocked, root: fx.repo, workspacePath: fx.ws });
  assert.equal(r1.ok, false);
  assert.equal(r1.reason, blocked.reason);
  const r2 = await submitCognitiveProposal({ proposal: { ...buildCognitiveProposal({ root: fx.repo, ledgerPath: fx.ledgerPath, goal: fx.goal }), schema: 'bogus' }, root: fx.repo, workspacePath: fx.ws });
  assert.equal(r2.ok, false);
  assert.equal(r2.reason, 'PROPOSAL_SCHEMA_INVALID');
  assert.equal(new TaskBoard(fx.ledgerPath).load().tasks.length, 0);
});

test('WS638 duplicate submission fails closed (no second coordinator run, single row kept)', async (t) => {
  const fx = makeFixture(t);
  const first = await runCognitiveTaskBoardIntegration({ root: fx.repo, workspacePath: fx.ws, ledgerPath: fx.ledgerPath, goal: fx.goal });
  assert.equal(first.ok, true, JSON.stringify(first));
  const second = await submitCognitiveProposal({
    proposal: buildCognitiveProposal({ root: fx.repo, ledgerPath: fx.ledgerPath, goal: { ...fx.goal, id: 'CALC-FIX-1' } }),
    root: fx.repo, workspacePath: fx.ws,
  }).catch((e) => ({ ok: false, reason: String(e.message || e) }));
  // Re-proposing same goal id may still succeed at plan level; submission
  // itself must refuse the duplicate task_id.
  assert.equal(second.ok, false, JSON.stringify(second));
  assert.match(second.reason, /DUPLICATE|SUBMIT|BLOCKED/);
  const rows = new TaskBoard(fx.ledgerPath).load().tasks.filter((x) => x.task_id === 'CALC-FIX-1');
  assert.equal(rows.length, 1);
  assertOriginIntact(fx);
});

test('WS638 workspace/ledger mismatch is BLOCKED (observe and submit must share one isolated board)', async (t) => {
  const fx = makeFixture(t);
  const other = fs.mkdtempSync(path.join(os.tmpdir(), 'ws638-other-'));
  t.after(() => fs.rmSync(other, { recursive: true, force: true }));
  const result = await runCognitiveTaskBoardIntegration({ root: fx.repo, workspacePath: other, ledgerPath: fx.ledgerPath, goal: fx.goal });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'WORKSPACE_LEDGER_MISMATCH');
});

test('WS638 CLI --submit exits 0 with SUBMITTED_DENIED JSON; missing --workspace exits 2', (t) => {
  const fx = makeFixture(t);
  const goalPath = path.join(fx.ws, 'goal.json');
  fs.writeFileSync(goalPath, JSON.stringify(fx.goal, null, 2));
  const ok = spawnSync(process.execPath, [CLI, '--root', fx.repo, '--goal', goalPath, '--ledger', fx.ledgerPath, '--submit', '--workspace', fx.ws, '--json'], { cwd: fx.repo, encoding: 'utf8', timeout: 120000 });
  assert.equal(ok.status, 0, ok.stderr || ok.stdout);
  const out = JSON.parse(ok.stdout);
  assert.equal(out.status, 'SUBMITTED_DENIED');
  assert.equal(out.executorCallCount, 0);
  assert.equal(out.authorization.coordinatorDecision, 'DENY');
  const usage = spawnSync(process.execPath, [CLI, '--root', fx.repo, '--goal', goalPath, '--ledger', fx.ledgerPath, '--submit'], { cwd: fx.repo, encoding: 'utf8', timeout: 60000 });
  assert.equal(usage.status, 2);
  assertOriginIntact(fx);
});
