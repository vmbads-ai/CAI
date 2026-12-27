// WS633 (CAI-WORK-633-AUTONOMOUS-CODING-HARDENING): hardening evidence for
// the integrated coding pipeline — composition through the existing
// model-adapter/guarded runtime (intent audit), sandboxed allowlisted
// tests (bwrap, fail-closed), attempt-scoped executor workspaces for safe
// retries, and bounded error/recovery behaviour. Fixtures only; the
// production authorizer stays DENY (ALLOW here is an explicit test stub).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createCodingExecutor, runCodingCoordinatorCycle, runAllowlistedTests } from '../local-coding-loop.mjs';
import { runSandboxedCommand, APPROVED_WRITABLE_DIR } from '../sandbox-profile.mjs';
import { TaskBoard } from '../task-board.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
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
const STUB_ALLOW = async () => ({ decision: 'ALLOW', reason: 'WS633_TEST_STUB' });

function makeFixture(t) {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'ws633-repo-'));
  t.after(() => fs.rmSync(repo, { recursive: true, force: true }));
  fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
  fs.mkdirSync(path.join(repo, 'tests'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'src/calc.mjs'), CALC_SRC);
  fs.writeFileSync(path.join(repo, 'tests/calc.test.mjs'), CALC_TEST);
  fs.writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ name: 'ws633-calc-fixture', type: 'module', private: true }) + '\n');
  const env = { ...process.env, HOME: repo };
  const git = (args) => spawnSync('git', args, { cwd: repo, encoding: 'utf8', timeout: 60000, env });
  assert.equal(git(['init', '-q', '-b', 'main']).status, 0);
  git(['config', 'user.email', 'ws633@test.local']);
  git(['config', 'user.name', 'ws633-test']);
  assert.equal(git(['add', '-A']).status, 0);
  assert.equal(git(['commit', '-qm', 'fixture baseline']).status, 0);
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'ws633-ws-'));
  t.after(() => fs.rmSync(ws, { recursive: true, force: true }));
  return { repo, ws, head: git(['rev-parse', 'HEAD']).stdout.trim(), srcHash: shaFile(path.join(repo, 'src/calc.mjs')), git };
}
function assertOriginIntact(fx) {
  assert.equal(fx.git(['rev-parse', 'main']).stdout.trim(), fx.head);
  assert.equal(shaFile(path.join(fx.repo, 'src/calc.mjs')), fx.srcHash);
}

test('WS633 coordinator path composes model adapter + intent audit (ALLOW stub -> DONE)', async (t) => {
  const fx = makeFixture(t);
  const res = await runCodingCoordinatorCycle({
    root: fx.repo, request: REQUEST, diffText: GOOD_DIFF, workspace: fx.ws,
    runTests: true, authorizeDispatch: STUB_ALLOW,
  });
  assert.equal(res.ok, true, JSON.stringify(res.report?.stages));
  assert.equal(res.report.outcome, 'DONE_VERIFIED');
  // Guarded runtime wrote durable INTENT + RESULT audit records.
  const auditPath = path.join(fx.ws, 'intent-audit/dispatch-intent-audit.jsonl');
  assert.ok(fs.existsSync(auditPath), 'intent audit log must exist');
  const kinds = fs.readFileSync(auditPath, 'utf8').trim().split('\n').map((l) => JSON.parse(l).kind);
  assert.deepEqual(kinds, ['INTENT', 'RESULT']);
  // Evidence is inside the workspace and recomputes (DF-3 at coordinator).
  for (const ev of res.report.task.evidence) {
    assert.ok(ev.path.startsWith(fx.ws), `evidence must stay in workspace: ${ev.path}`);
    assert.equal(shaFile(ev.path), ev.sha256);
  }
  assertOriginIntact(fx);
});

test('WS633 sandboxed tests: node kind runs under bwrap; npm kind fails closed', (t) => {
  const fx = makeFixture(t);
  const okRun = runAllowlistedTests({ sourceDir: fx.repo, command: 'node --test tests/calc.test.mjs', timeoutMs: 60000 });
  // The fixture calc is still buggy (a-b): sandbox must EXECUTE and report
  // the real test failure (fail 1), proving code ran inside bwrap.
  assert.equal(okRun.sandboxUsed, true);
  assert.equal(okRun.status, 1);
  assert.match(okRun.output, /fail 1/);

  // WS634: npm kind now executes inside the sandbox via node + npm-cli.js.
  // This fixture has no test:mvp script, so npm itself fails closed with a
  // missing-script error — crucially sandboxUsed=true (no host fallback).
  const npmRun = runAllowlistedTests({ sourceDir: fx.repo, command: 'npm run test:mvp', timeoutMs: 60000 });
  assert.equal(npmRun.ok, false);
  assert.equal(npmRun.sandboxUsed, true);
  assert.match(npmRun.output, /Missing script|test:mvp/);
  assertOriginIntact(fx);
});

test('WS633 sandbox bind order: sourceDir under /tmp stays visible to the sandboxed node', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws633-sandbox-src-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(APPROVED_WRITABLE_DIR, { recursive: true });
  const r = runSandboxedCommand({
    sourceDir: dir, writableDir: APPROVED_WRITABLE_DIR,
    command: '/usr/bin/node', commandArgs: ['-e', "console.log('SANDBOX_TMP_OK')"],
    timeoutMs: 30000,
  });
  assert.equal(r.ok, true, r.stderr || JSON.stringify(r));
  assert.match(r.stdout, /SANDBOX_TMP_OK/);
});

test('WS633 executor retry is attempt-scoped and does not collide with the prior attempt', async (t) => {
  const fx = makeFixture(t);
  const executor = createCodingExecutor({ root: fx.repo, request: REQUEST, diffText: GOOD_DIFF, workspace: fx.ws, runTests: true });
  const task = { task_id: 'CALC-FIX-1' };
  const first = await executor(task, null, { requestId: 'req-attempt-1', task });
  assert.equal(first.ok, true, JSON.stringify(first));
  const second = await executor(task, null, { requestId: 'req-attempt-2', task });
  assert.equal(second.ok, true, JSON.stringify(second));
  const dirOf = (p) => path.dirname(p);
  const d1 = dirOf(first.evidence[0].path);
  const d2 = dirOf(second.evidence[0].path);
  assert.notEqual(d1, d2, 'attempts must use distinct executor workspaces');
  assert.match(fs.readFileSync(path.join(d1, 'applied/src/calc.mjs'), 'utf8'), /a \+ b/);
  assert.match(fs.readFileSync(path.join(d2, 'applied/src/calc.mjs'), 'utf8'), /a \+ b/);
  assertOriginIntact(fx);
});

test('WS633 coordinator DENY still short-circuits before any executor/audit side effect', async (t) => {
  const fx = makeFixture(t);
  const res = await runCodingCoordinatorCycle({ root: fx.repo, request: REQUEST, diffText: GOOD_DIFF, workspace: fx.ws, runTests: true });
  assert.equal(res.report.outcome, 'DENIED');
  assert.equal(fs.existsSync(path.join(fx.ws, 'intent-audit/dispatch-intent-audit.jsonl')), false, 'DENY must not write intent audit (executor never invoked)');
  const row = new TaskBoard(path.join(fx.ws, 'TASK-LEDGER.json')).load().tasks[0];
  assert.equal(row.state, 'READY');
  assertOriginIntact(fx);
});
