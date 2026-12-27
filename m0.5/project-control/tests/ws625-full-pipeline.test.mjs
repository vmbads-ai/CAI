// WS625 (CAI-WORK-625-FULL-CODING-PIPELINE-ACCEPTANCE): end-to-end fixture
// run of the whole existing pipeline — coding-loop (WS623) -> review
// package -> Owner approval document -> isolated promotion (WS624) ->
// re-test -> PR-ready report — driven through the real CLIs as subprocesses.
// Tamper/replay/expiry/source-drift cases must DENY; the fixture origin
// (its main branch and files) never moves. No production approval is
// involved: `approved_by` is an unauthenticated data field by design here
// (see the WS625 report security audit) — consistency, not identity proof.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { evidenceHashOf } from '../local-coding-promotion.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const LOOP_CLI = path.join(ROOT, 'm0.5/project-control/local-coding-loop.mjs');
const PROMO_CLI = path.join(ROOT, 'm0.5/project-control/local-coding-promotion.mjs');
const shaFile = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');

const GREET_SRC = "export function greet() { return 'hello'; }\n";
const GREET_TEST = [
  "import test from 'node:test';",
  "import assert from 'node:assert/strict';",
  "import { greet } from '../src/greet.mjs';",
  "test('greet returns the agreed greeting', () => { assert.equal(greet(), 'hello world'); });",
  '',
].join('\n');
const GOOD_DIFF = [
  'diff --git a/src/greet.mjs b/src/greet.mjs',
  '--- a/src/greet.mjs',
  '+++ b/src/greet.mjs',
  '@@ -1 +1 @@',
  "-export function greet() { return 'hello'; }",
  "+export function greet() { return 'hello world'; }",
  '',
].join('\n');

function gitOf(dir) {
  const env = { ...process.env, HOME: dir };
  return (args) => spawnSync('git', args, { cwd: dir, encoding: 'utf8', timeout: 60000, env });
}
function runNode(args, cwd) {
  return spawnSync(process.execPath, args, { cwd, encoding: 'utf8', timeout: 300000 });
}
// Build fixture repo + loop workspace (applied copy + report + diff) via CLI.
function pipelineFixture(t, { badDiff = false } = {}) {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'ws625-repo-'));
  t.after(() => fs.rmSync(repo, { recursive: true, force: true }));
  fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
  fs.mkdirSync(path.join(repo, 'tests'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'src/greet.mjs'), GREET_SRC);
  fs.writeFileSync(path.join(repo, 'tests/greet.test.mjs'), GREET_TEST);
  fs.writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ name: 'ws625-fixture', type: 'module', private: true }) + '\n');
  const git = gitOf(repo);
  assert.equal(git(['init', '-q', '-b', 'main']).status, 0);
  git(['config', 'user.email', 'ws625@test.local']);
  git(['config', 'user.name', 'ws625-test']);
  assert.equal(git(['add', '-A']).status, 0);
  assert.equal(git(['commit', '-qm', 'fixture baseline']).status, 0);
  const head = git(['rev-parse', 'HEAD']).stdout.trim();

  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'ws625-ws-'));
  t.after(() => fs.rmSync(ws, { recursive: true, force: true }));
  const reqPath = path.join(ws, 'request.json');
  fs.writeFileSync(reqPath, JSON.stringify({
    id: 'WS625-E2E-1', title: 'Change greeting',
    description: 'Update greet() to the agreed greeting.',
    files: ['src/greet.mjs'], testCommand: 'node --test tests/greet.test.mjs',
  }, null, 2));
  const diffText = badDiff ? GOOD_DIFF.replace('hello world', 'goodbye') : GOOD_DIFF;
  const diffPath = path.join(ws, 'proposal.diff');
  fs.writeFileSync(diffPath, diffText);
  const loopRun = runNode([LOOP_CLI, '--root', repo, '--request', reqPath, '--workspace', ws, '--diff', diffPath, '--apply', '--run-tests'], repo);
  return { repo, ws, head, loopRun, git };
}
function packageViaCli(fx) {
  const r = runNode([PROMO_CLI, 'package', '--root', fx.repo, '--workspace', fx.ws], fx.repo);
  assert.equal(r.status, 0, r.stderr || r.stdout);
  const pkg = JSON.parse(fs.readFileSync(path.join(fx.ws, 'review-package.json'), 'utf8'));
  assert.equal(pkg.evidenceHash, evidenceHashOf(pkg), 'package evidence hash must verify');
  assert.equal(pkg.sourceCommit, fx.head);
  return pkg;
}
function approvalFile(fx, mutate = {}) {
  const pkg = JSON.parse(fs.readFileSync(path.join(fx.ws, 'review-package.json'), 'utf8'));
  const doc = {
    schema: 'cai-coding-approval-v1', task_id: pkg.taskId, package_hash: pkg.evidenceHash,
    source_commit: pkg.sourceCommit, approved_by: 'owner-fixture',
    expires_at: new Date(Date.now() + 3600_000).toISOString(), ...mutate,
  };
  const p = path.join(fx.ws, 'owner-approval.json');
  fs.writeFileSync(p, `${JSON.stringify(doc, null, 2)}\n`);
  return p;
}
function promoteViaCli(fx, approvalPath) {
  return runNode([PROMO_CLI, 'promote', '--root', fx.repo, '--workspace', fx.ws, '--approval', approvalPath, '--json'], fx.repo);
}
function denyReasonFromStdout(r) {
  try {
    const j = JSON.parse(r.stdout);
    return [...(j.stages ?? [])].reverse().find((s) => !s.ok)?.reason ?? null;
  } catch { return `unparseable:${String(r.stdout).slice(0, 80)}`; }
}
function assertOriginIntact(fx) {
  assert.equal(fx.git(['rev-parse', 'main']).stdout.trim(), fx.head, 'fixture origin main must never move');
  assert.equal(fs.readFileSync(path.join(fx.repo, 'src/greet.mjs'), 'utf8'), GREET_SRC, 'origin file content must be untouched');
}

test('WS625 full pipeline E2E: loop -> package -> approval -> promotion -> retest -> PR-ready report', (t) => {
  const fx = pipelineFixture(t);
  assert.equal(fx.loopRun.status, 0, fx.loopRun.stderr || fx.loopRun.stdout);
  const loopReport = JSON.parse(fs.readFileSync(path.join(fx.ws, 'report.json'), 'utf8'));
  assert.equal(loopReport.ok, true);
  assert.equal(loopReport.tests.exitCode, 0);

  const pkg = packageViaCli(fx);
  assert.equal(pkg.taskId, 'WS625-E2E-1');
  assert.equal(pkg.testReport.exitCode, 0);
  assert.equal(pkg.authorization.granted, false);

  const approvalPath = approvalFile(fx);
  const r = promoteViaCli(fx, approvalPath);
  assert.equal(r.status, 0, r.stderr || r.stdout);
  const promo = JSON.parse(r.stdout);
  assert.equal(promo.schema, 'cai-coding-promotion-report-v1');
  assert.equal(promo.ok, true);
  assert.equal(promo.authorization.granted, false, 'promotion is not a production authorization');
  assert.equal(promo.promotion.committed, true);
  assert.equal(promo.promotion.originHeadUnchanged, true);
  assert.equal(promo.promotion.tests.counts.fail, 0);

  const reportOnDisk = JSON.parse(fs.readFileSync(path.join(fx.ws, 'promotion-report.json'), 'utf8'));
  assert.equal(reportOnDisk.promotion.promotionCommit, promo.promotion.promotionCommit);
  assert.match(fs.readFileSync(path.join(fx.ws, 'promotion-worktree/src/greet.mjs'), 'utf8'), /hello world/);
  const branches = fx.git(['branch', '--list', 'coding-promotion/*']).stdout;
  assert.ok(branches.includes('coding-promotion/ws625-e2e-1'), branches);
  assert.equal(fx.git(['rev-parse', 'coding-promotion/ws625-e2e-1']).stdout.trim(), promo.promotion.promotionCommit);
  assertOriginIntact(fx);
});

test('WS625 DENY: diff tampered after packaging', (t) => {
  const fx = pipelineFixture(t);
  packageViaCli(fx);
  const approvalPath = approvalFile(fx);
  fs.writeFileSync(path.join(fx.ws, 'proposal.diff'), GOOD_DIFF.replace('hello world', 'goodbye'));
  const r = promoteViaCli(fx, approvalPath);
  assert.equal(r.status, 1);
  assert.equal(denyReasonFromStdout(r), 'DIFF_HASH_MISMATCH');
  assert.equal(fs.existsSync(path.join(fx.ws, 'promotion-worktree')), false);
  assertOriginIntact(fx);
});

test('WS625 DENY: package tampered after packaging', (t) => {
  const fx = pipelineFixture(t);
  packageViaCli(fx);
  const approvalPath = approvalFile(fx);
  const pkgPath = path.join(fx.ws, 'review-package.json');
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  pkg.files[0].path = 'src/other.mjs';
  fs.writeFileSync(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`);
  const r = promoteViaCli(fx, approvalPath);
  assert.equal(r.status, 1);
  assert.equal(denyReasonFromStdout(r), 'PACKAGE_TAMPERED');
  assertOriginIntact(fx);
});

test('WS625 DENY: wrong package hash, expired approval, replayed approval', (t) => {
  const fx1 = pipelineFixture(t);
  packageViaCli(fx1);
  const wrongHash = promoteViaCli(fx1, approvalFile(fx1, { package_hash: '0'.repeat(64) }));
  assert.equal(wrongHash.status, 1);
  assert.equal(denyReasonFromStdout(wrongHash), 'APPROVAL_HASH_MISMATCH');

  const fx2 = pipelineFixture(t);
  packageViaCli(fx2);
  const expired = promoteViaCli(fx2, approvalFile(fx2, { expires_at: new Date(Date.now() - 1000).toISOString() }));
  assert.equal(expired.status, 1);
  assert.equal(denyReasonFromStdout(expired), 'APPROVAL_EXPIRED');

  const fx3 = pipelineFixture(t);
  packageViaCli(fx3);
  const approvalPath = approvalFile(fx3);
  assert.equal(promoteViaCli(fx3, approvalPath).status, 0);
  const replay = promoteViaCli(fx3, approvalPath);
  assert.equal(replay.status, 1);
  assert.equal(denyReasonFromStdout(replay), 'APPROVAL_REPLAYED');
  assertOriginIntact(fx3);
});

test('WS625 DENY: source commit moved after packaging', (t) => {
  const fx = pipelineFixture(t);
  packageViaCli(fx);
  const approvalPath = approvalFile(fx);
  fs.appendFileSync(path.join(fx.repo, 'src/greet.mjs'), '// drift\n');
  fx.git(['add', '-A']);
  assert.equal(fx.git(['commit', '-qm', 'drift']).status, 0);
  const r = promoteViaCli(fx, approvalPath);
  assert.equal(r.status, 1);
  assert.equal(denyReasonFromStdout(r), 'SOURCE_COMMIT_CHANGED');
  assert.equal(fx.git(['rev-parse', 'main']).stdout.trim() !== fx.head, true, 'main moved only by the fixture drift commit itself');
});

test('WS625 DENY: failing loop tests cannot be packaged (no promotion path)', (t) => {
  const fx = pipelineFixture(t, { badDiff: true });
  assert.notEqual(fx.loopRun.status, 0, 'loop with a still-red test must fail');
  const r = runNode([PROMO_CLI, 'package', '--root', fx.repo, '--workspace', fx.ws], fx.repo);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /REPORT_NOT_PROMOTABLE/);
});

test('WS625 DENY: pre-existing promotion worktree path blocks promotion', (t) => {
  const fx = pipelineFixture(t);
  packageViaCli(fx);
  const approvalPath = approvalFile(fx);
  fs.mkdirSync(path.join(fx.ws, 'promotion-worktree'), { recursive: true });
  const r = promoteViaCli(fx, approvalPath);
  assert.equal(r.status, 1);
  assert.equal(denyReasonFromStdout(r), 'WORKTREE_ERROR');
  assertOriginIntact(fx);
});
