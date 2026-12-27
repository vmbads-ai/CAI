// WS634 (CAI-WORK-634-SANDBOXED-TEST-COMPLETION): the npm test kind now
// executes inside the approved bwrap sandbox (node + npm-cli.js, sh/git
// read-only file binds added by the coding loop, network disabled, source
// read-only) instead of failing closed as unsupported — with NO host
// fallback. The canonical full test:mvp suite writes fixtures under its
// root and spawns nested tooling, so inside the read-only sandbox it fails
// honestly (documented limitation); a minimal fixture script passes.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { runAllowlistedTests, runCodingLoop } from '../local-coding-loop.mjs';
import { promote } from '../local-coding-promotion.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

const CALC_SRC_BUGGY = 'export function add(a, b) { return a - b; }\n';
const CALC_SRC_FIXED = 'export function add(a, b) { return a + b; }\n';
const CALC_TEST = [
  "import test from 'node:test';",
  "import assert from 'node:assert/strict';",
  "import { add } from '../src/calc.mjs';",
  "test('add sums its arguments', () => { assert.equal(add(2, 3), 5); });",
  '',
].join('\n');

function makeFixture(t, { withNpmScript = true } = {}) {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'ws634-repo-'));
  t.after(() => fs.rmSync(repo, { recursive: true, force: true }));
  fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
  fs.mkdirSync(path.join(repo, 'tests'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'src/calc.mjs'), CALC_SRC_FIXED);
  fs.writeFileSync(path.join(repo, 'tests/calc.test.mjs'), CALC_TEST);
  const pkg = { name: 'ws634-fixture', type: 'module', private: true };
  if (withNpmScript) pkg.scripts = { 'test:mvp': 'node --test tests/calc.test.mjs' };
  fs.writeFileSync(path.join(repo, 'package.json'), JSON.stringify(pkg) + '\n');
  const env = { ...process.env, HOME: repo };
  const git = (args) => spawnSync('git', args, { cwd: repo, encoding: 'utf8', timeout: 60000, env });
  assert.equal(git(['init', '-q', '-b', 'main']).status, 0);
  git(['config', 'user.email', 'ws634@test.local']);
  git(['config', 'user.name', 'ws634-test']);
  assert.equal(git(['add', '-A']).status, 0);
  assert.equal(git(['commit', '-qm', 'fixture baseline']).status, 0);
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'ws634-ws-'));
  t.after(() => fs.rmSync(ws, { recursive: true, force: true }));
  return { repo, ws, head: git(['rev-parse', 'HEAD']).stdout.trim(), git };
}

test('WS634 npm kind executes inside bwrap (node + npm-cli.js, sh/git binds) and passes', (t) => {
  const fx = makeFixture(t);
  const r = runAllowlistedTests({ sourceDir: fx.repo, command: 'npm run test:mvp', timeoutMs: 120000 });
  assert.equal(r.sandboxUsed, true);
  assert.equal(r.ok, true, r.output.slice(0, 600));
  assert.equal(r.status, 0);
  assert.match(r.output, /pass 1/);
  assert.match(r.output, /fail 0/);
});

test('WS634 coding loop with npm testCommand runs tests sandboxed end-to-end', (t) => {
  const fx = makeFixture(t);
  // Reintroduce the bug in origin; the loop applies the fix only in its copy.
  fs.writeFileSync(path.join(fx.repo, 'src/calc.mjs'), CALC_SRC_BUGGY);
  fx.git(['add', '-A']);
  assert.equal(fx.git(['commit', '-qm', 'reintroduce bug']).status, 0);
  const diff = [
    'diff --git a/src/calc.mjs b/src/calc.mjs',
    '--- a/src/calc.mjs',
    '+++ b/src/calc.mjs',
    '@@ -1 +1 @@',
    '-export function add(a, b) { return a - b; }',
    '+export function add(a, b) { return a + b; }',
    '',
  ].join('\n');
  const res = runCodingLoop({
    root: fx.repo,
    request: {
      id: 'CALC-FIX-1', title: 'Fix add()', description: 'add must sum',
      files: ['src/calc.mjs'], testCommand: 'npm run test:mvp',
    },
    diffText: diff, workspace: fx.ws, apply: true, runTests: true,
  });
  assert.equal(res.ok, true, JSON.stringify(res.report?.stages));
  assert.equal(res.report.tests.sandboxUsed, true);
  assert.equal(res.report.tests.exitCode, 0);
  assert.equal(fs.readFileSync(path.join(fx.repo, 'src/calc.mjs'), 'utf8'), CALC_SRC_BUGGY, 'origin must stay buggy/untouched');
});

test('WS634 promotion retest also runs sandboxed (npm kind)', async (t) => {
  const fx = makeFixture(t);
  fs.writeFileSync(path.join(fx.repo, 'src/calc.mjs'), CALC_SRC_BUGGY);
  fx.git(['add', '-A']);
  assert.equal(fx.git(['commit', '-qm', 'reintroduce bug']).status, 0);
  const head = fx.git(['rev-parse', 'HEAD']).stdout.trim();
  const diff = [
    'diff --git a/src/calc.mjs b/src/calc.mjs',
    '--- a/src/calc.mjs',
    '+++ b/src/calc.mjs',
    '@@ -1 +1 @@',
    '-export function add(a, b) { return a - b; }',
    '+export function add(a, b) { return a + b; }',
    '',
  ].join('\n');
  const loop = runCodingLoop({
    root: fx.repo,
    request: {
      id: 'CALC-FIX-1', title: 'Fix add()', description: 'add must sum',
      files: ['src/calc.mjs'], testCommand: 'npm run test:mvp',
    },
    diffText: diff, workspace: fx.ws, apply: true, runTests: true,
  });
  assert.equal(loop.ok, true, JSON.stringify(loop.report?.stages));
  fs.writeFileSync(path.join(fx.ws, 'report.json'), `${JSON.stringify(loop.report, null, 2)}\n`);
  fs.writeFileSync(path.join(fx.ws, 'proposal.diff'), diff);
  const { buildReviewPackage } = await import('../local-coding-promotion.mjs');
  const built = buildReviewPackage({ root: fx.repo, workspace: fx.ws });
  assert.equal(built.ok, true, JSON.stringify(built));
  fs.writeFileSync(path.join(fx.ws, 'review-package.json'), `${JSON.stringify(built.package, null, 2)}\n`);
  const approvalPath = path.join(fx.ws, 'approval.json');
  fs.writeFileSync(approvalPath, `${JSON.stringify({
    schema: 'cai-coding-approval-v1', task_id: built.package.taskId,
    package_hash: built.package.evidenceHash, source_commit: head,
    approved_by: 'owner (fixture)', expires_at: new Date(Date.now() + 3600_000).toISOString(),
  }, null, 2)}\n`);
  const res = promote({ root: fx.repo, workspace: fx.ws, approvalPath });
  assert.equal(res.ok, true, JSON.stringify(res.stages));
  assert.equal(res.promotion.tests.sandboxUsed, true);
  assert.equal(res.promotion.tests.exitCode, 0);
  assert.equal(fx.git(['rev-parse', 'main']).stdout.trim(), head, 'fixture main must not move');
});

test('WS634 missing npm script fails closed inside sandbox (no host fallback)', (t) => {
  const fx = makeFixture(t, { withNpmScript: false });
  const r = runAllowlistedTests({ sourceDir: fx.repo, command: 'npm run test:mvp', timeoutMs: 60000 });
  assert.equal(r.ok, false);
  assert.equal(r.sandboxUsed, true);
  assert.notEqual(r.status, 0);
});

test('WS634 canonical repo root is refused as too broad only at filesystem root (policy unchanged)', (t) => {
  // The approved profile still refuses overly broad source dirs; the
  // sandbox completion did not widen it.
  const fx = makeFixture(t);
  const tooBroad = runAllowlistedTests({ sourceDir: '/', command: 'node --test tests/calc.test.mjs', timeoutMs: 10000 });
  assert.equal(tooBroad.ok, false);
  assert.match(`${tooBroad.reason} ${tooBroad.output}`, /SOURCE_DIR_TOO_BROAD|SANDBOX/);
});
