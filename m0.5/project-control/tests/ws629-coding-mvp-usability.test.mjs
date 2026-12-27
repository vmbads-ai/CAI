// WS629 (CAI-WORK-629-CODING-MVP-USABILITY): new-user surface checks on a
// fresh, independent fixture (calculator), driven through the real CLIs:
// happy path step-by-step, plus error recovery where every failure must be
// fail-closed with a coded, human-readable message (never `FAIL ERROR: null`)
// and the fixture origin must stay byte-identical throughout.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const LOOP_CLI = path.join(ROOT, 'm0.5/project-control/local-coding-loop.mjs');
const PROMO_CLI = path.join(ROOT, 'm0.5/project-control/local-coding-promotion.mjs');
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
const WRONG_DIFF = GOOD_DIFF.replace('a + b', 'a * b');

function runNode(args, cwd) {
  return spawnSync(process.execPath, args, { cwd, encoding: 'utf8', timeout: 300000 });
}
function makeFixture(t) {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'ws629-repo-'));
  t.after(() => fs.rmSync(repo, { recursive: true, force: true }));
  fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
  fs.mkdirSync(path.join(repo, 'tests'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'src/calc.mjs'), CALC_SRC);
  fs.writeFileSync(path.join(repo, 'tests/calc.test.mjs'), CALC_TEST);
  fs.writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ name: 'ws629-calc-fixture', type: 'module', private: true }) + '\n');
  const env = { ...process.env, HOME: repo };
  const git = (args) => spawnSync('git', args, { cwd: repo, encoding: 'utf8', timeout: 60000, env });
  assert.equal(git(['init', '-q', '-b', 'main']).status, 0);
  git(['config', 'user.email', 'ws629@test.local']);
  git(['config', 'user.name', 'ws629-test']);
  assert.equal(git(['add', '-A']).status, 0);
  assert.equal(git(['commit', '-qm', 'fixture baseline']).status, 0);
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'ws629-ws-'));
  t.after(() => fs.rmSync(ws, { recursive: true, force: true }));
  const requestPath = path.join(ws, 'request.json');
  fs.writeFileSync(requestPath, JSON.stringify({
    id: 'CALC-FIX-1', title: 'Fix add() subtraction bug',
    description: 'add(a,b) must return a+b.',
    files: ['src/calc.mjs'], testCommand: 'node --test tests/calc.test.mjs',
  }, null, 2));
  const diffPath = path.join(ws, 'proposal.diff');
  fs.writeFileSync(diffPath, GOOD_DIFF);
  return {
    repo, ws, requestPath, diffPath,
    head: git(['rev-parse', 'HEAD']).stdout.trim(),
    srcHash: shaFile(path.join(repo, 'src/calc.mjs')),
    git,
  };
}
function assertFixtureIntact(fx) {
  assert.equal(fx.git(['rev-parse', 'main']).stdout.trim(), fx.head, 'fixture main must not move');
  assert.equal(shaFile(path.join(fx.repo, 'src/calc.mjs')), fx.srcHash, 'fixture origin file must be byte-identical');
}
function loopCli(fx, extra = []) {
  return runNode([LOOP_CLI, '--root', fx.repo, '--request', fx.requestPath, '--workspace', fx.ws, ...extra], fx.repo);
}
function packageViaCli(fx) {
  const r = runNode([PROMO_CLI, 'package', '--root', fx.repo, '--workspace', fx.ws], fx.repo);
  assert.equal(r.status, 0, r.stderr || r.stdout);
  return JSON.parse(fs.readFileSync(path.join(fx.ws, 'review-package.json'), 'utf8'));
}
function approvalViaFixture(fx, mutate = {}) {
  const pkg = JSON.parse(fs.readFileSync(path.join(fx.ws, 'review-package.json'), 'utf8'));
  const doc = {
    schema: 'cai-coding-approval-v1', task_id: pkg.taskId, package_hash: pkg.evidenceHash,
    source_commit: pkg.sourceCommit, approved_by: 'owner (fixture)',
    expires_at: new Date(Date.now() + 3600_000).toISOString(), ...mutate,
  };
  const p = path.join(fx.ws, 'approval.json');
  fs.writeFileSync(p, `${JSON.stringify(doc, null, 2)}\n`);
  return p;
}
function promoteCli(fx, approvalPath) {
  return runNode([PROMO_CLI, 'promote', '--root', fx.repo, '--workspace', fx.ws, '--approval', approvalPath, '--json'], fx.repo);
}

test('WS629 new-user happy path by README commands: loop -> package -> approval -> promote -> retest', (t) => {
  const fx = makeFixture(t);
  // Step 1 (README): coding loop with apply+tests into the isolated copy.
  const loop = loopCli(fx, ['--diff', fx.diffPath, '--apply', '--run-tests']);
  assert.equal(loop.status, 0, loop.stderr || loop.stdout);
  assert.match(loop.stdout, /LOCAL_CODING_LOOP: APPLIED/);
  assert.match(loop.stdout, /PASS run-tests/);
  const loopReport = JSON.parse(fs.readFileSync(path.join(fx.ws, 'report.json'), 'utf8'));
  assert.equal(loopReport.ok, true);
  assert.equal(loopReport.tests.exitCode, 0);
  // Step 2 (README): freeze the review package.
  const pkg = packageViaCli(fx);
  assert.equal(pkg.taskId, 'CALC-FIX-1');
  assert.equal(pkg.sourceCommit, fx.head);
  // Step 3 (README): Owner approval as a separate document.
  const approvalPath = approvalViaFixture(fx);
  // Step 4 (README): promotion into an isolated worktree branch.
  const promoRun = promoteCli(fx, approvalPath);
  assert.equal(promoRun.status, 0, promoRun.stderr || promoRun.stdout);
  const promo = JSON.parse(promoRun.stdout);
  assert.equal(promo.ok, true);
  assert.equal(promo.promotion.committed, true);
  assert.equal(promo.promotion.originHeadUnchanged, true);
  assert.equal(promo.promotion.tests.counts.fail, 0);
  assert.match(fs.readFileSync(path.join(fx.ws, 'promotion-worktree/src/calc.mjs'), 'utf8'), /a \+ b/);
  assert.ok(fx.git(['branch', '--list', 'coding-promotion/calc-fix-1']).stdout.includes('coding-promotion/calc-fix-1'));
  assertFixtureIntact(fx);
});

test('WS629 CLI help exits 0 and describes both commands', () => {
  for (const [cli, needle] of [[LOOP_CLI, /--apply/], [PROMO_CLI, /promote/]]) {
    const r = runNode([cli, '--help'], ROOT);
    assert.equal(r.status, 0, r.stderr || r.stdout);
    assert.match(r.stdout, /Usage/);
    assert.match(r.stdout, needle);
  }
});

test('WS629 error surface: invalid request is coded and readable (never FAIL ERROR null)', (t) => {
  const fx = makeFixture(t);
  const badReq = path.join(fx.ws, 'bad-request.json');
  fs.writeFileSync(badReq, JSON.stringify({
    title: 'x', description: 'y', files: ['src/calc.mjs'],
    testCommand: 'npm run test:mvp', authorization: { decision: 'ALLOW' },
  }));
  const r = runNode([LOOP_CLI, '--root', fx.repo, '--request', badReq, '--workspace', fx.ws], fx.repo);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /FAIL REQUEST_INVALID/);
  assert.match(r.stdout, /forbidden field present: authorization/);
  assert.doesNotMatch(r.stdout, /ERROR: null/);
  assertFixtureIntact(fx);
});

test('WS629 error surface: malformed diff and missing target are coded', (t) => {
  const fx = makeFixture(t);
  const badDiff = path.join(fx.ws, 'bad.diff');
  fs.writeFileSync(badDiff, 'this is not a diff\n');
  const r1 = runNode([LOOP_CLI, '--root', fx.repo, '--request', fx.requestPath, '--workspace', fx.ws, '--diff', badDiff], fx.repo);
  assert.equal(r1.status, 1);
  assert.match(r1.stdout, /FAIL DIFF_INVALID/);
  assert.doesNotMatch(r1.stdout, /ERROR: null/);

  const missingReq = path.join(fx.ws, 'missing-request.json');
  fs.writeFileSync(missingReq, JSON.stringify({
    title: 'x', description: 'y', files: ['src/nope.mjs'], testCommand: 'npm run test:mvp',
  }));
  const r2 = runNode([LOOP_CLI, '--root', fx.repo, '--request', missingReq, '--workspace', fx.ws], fx.repo);
  assert.equal(r2.status, 1);
  assert.match(r2.stdout, /FAIL TARGET_FILE_NOT_FOUND/);
  assertFixtureIntact(fx);
});

test('WS629 error surface: failing test in the copy is reported with counts, origin intact', (t) => {
  const fx = makeFixture(t);
  const wrong = path.join(fx.ws, 'wrong.diff');
  fs.writeFileSync(wrong, WRONG_DIFF);
  const r = runNode([LOOP_CLI, '--root', fx.repo, '--request', fx.requestPath, '--workspace', fx.ws, '--diff', wrong, '--apply', '--run-tests'], fx.repo);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /FAIL TESTS_FAILED/);
  assert.match(r.stdout, /"fail":1/);
  assertFixtureIntact(fx);
});

test('WS629 error surface: missing approval and replay are coded DENY', (t) => {
  const fx = makeFixture(t);
  assert.equal(loopCli(fx, ['--diff', fx.diffPath, '--apply', '--run-tests']).status, 0);
  packageViaCli(fx);
  const missing = promoteCli(fx, path.join(fx.ws, 'no-such-approval.json'));
  assert.equal(missing.status, 1);
  assert.equal(JSON.parse(missing.stdout).stages.at(-1).reason, 'APPROVAL_NOT_FOUND');

  const approvalPath = approvalViaFixture(fx);
  assert.equal(promoteCli(fx, approvalPath).status, 0);
  const replay = promoteCli(fx, approvalPath);
  assert.equal(replay.status, 1);
  assert.equal(JSON.parse(replay.stdout).stages.at(-1).reason, 'APPROVAL_REPLAYED');
  assertFixtureIntact(fx);
});

test('WS629 usage errors exit 2 with guidance', () => {
  const r1 = runNode([LOOP_CLI], ROOT);
  assert.equal(r1.status, 2);
  assert.match(r1.stdout, /Usage/);
  const r2 = runNode([PROMO_CLI, 'promote'], ROOT);
  assert.equal(r2.status, 2);
  assert.match(r2.stdout, /Usage/);
});
