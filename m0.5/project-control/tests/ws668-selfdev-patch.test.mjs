// WS668 (CAI-WORK-668-SELF-DEVELOPMENT-PATCH): patch-based
// self-development pipeline -- discovery, bounded excerpts, scoped
// patch validation (fail-closed), apply to isolated copy, coordinator
// verify per patch, checkpoint after each patch. Executors here are
// deterministic stubs (no inference); the real-model limitation is
// recorded in the WS668 report, not hidden by this suite.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { runPatchSelfDevelopment, discoverFiles, excerptAroundFile } from '../autonomous-coding.mjs';

const shaFile = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const ALLOW = async () => ({ decision: 'ALLOW', reason: 'WS668_FIXTURE_STUB' });
const GOOD_DIFF = [
  'diff --git a/src/calc.mjs b/src/calc.mjs',
  '--- a/src/calc.mjs',
  '+++ b/src/calc.mjs',
  '@@ -1 +1 @@',
  '-export function add(a, b) { return a - b; }',
  '+export function add(a, b) { return a + b; }',
  '',
].join('\n');
const EVIL_DIFF = [
  'diff --git a/src/other.mjs b/src/other.mjs',
  '--- a/src/other.mjs',
  '+++ b/src/other.mjs',
  '@@ -1 +1 @@',
  '-export const x = 1;',
  '+export const x = 2;',
  '',
].join('\n');

function makeFixture(t) {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'ws668-repo-'));
  t.after(() => fs.rmSync(repo, { recursive: true, force: true }));
  fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
  fs.mkdirSync(path.join(repo, 'tests'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'src/calc.mjs'), 'export function add(a, b) { return a - b; }\n');
  fs.writeFileSync(path.join(repo, 'src/other.mjs'), 'export const x = 1;\n');
  fs.writeFileSync(path.join(repo, 'tests/calc.test.mjs'), [
    "import test from 'node:test';", "import assert from 'node:assert/strict';",
    "import { add } from '../src/calc.mjs';", "test('add', () => assert.equal(add(2,3),5));", '',
  ].join('\n'));
  fs.writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ name: 'ws668-fixture', type: 'module', private: true }) + '\n');
  const env = { ...process.env, HOME: repo };
  const git = (a) => spawnSync('git', a, { cwd: repo, encoding: 'utf8', timeout: 60000, env });
  git(['init', '-q', '-b', 'main']); git(['config', 'user.email', 't@t.local']); git(['config', 'user.name', 't']);
  git(['add', '-A']); git(['commit', '-qm', 'base']);
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'ws668-ws-'));
  t.after(() => fs.rmSync(ws, { recursive: true, force: true }));
  return { repo, ws, head: git(['rev-parse', 'HEAD']).stdout.trim(), srcHash: shaFile(path.join(repo, 'src/calc.mjs')), git };
}
const TASK = {
  id: 'WS668-1', title: 'Fix add()', description: 'add returns a-b; make it return a+b and verify with tests/calc.test.mjs.',
  testCommand: 'node --test tests/calc.test.mjs', acceptance: 'add(2,3)===5',
};

test('WS668 discovery + bounded excerpt: finds the module, excerpt is local and flagged when truncated', (t) => {
  const fx = makeFixture(t);
  const found = discoverFiles({ workdir: fx.repo, keywords: ['function add'] });
  assert.ok(found.includes('src/calc.mjs'));
  const ex = excerptAroundFile(fx.repo, 'src/calc.mjs', { needles: ['function add'], before: 2, after: 3 });
  assert.match(ex.text, /function add/);
  assert.equal(ex.truncated, false);
});

test('WS668 happy path: diffText patch validated, applied to isolated copy, coordinator DONE_VERIFIED', async (t) => {
  const fx = makeFixture(t);
  const report = await runPatchSelfDevelopment({
    root: fx.repo, workspace: fx.ws, task: TASK,
    patchPlan: [{ id: 'fix-add', files: ['src/calc.mjs'], acceptance: 'add returns a+b', needles: ['function add'] }],
    patchRunner: async () => ({ diffText: GOOD_DIFF }),
    authorizeDispatch: ALLOW,
    checkpoint: { phase: 'ws668-test' },
  });
  assert.equal(report.ok, true, JSON.stringify(report.stages));
  assert.equal(report.status, 'DONE_VERIFIED');
  assert.equal(report.checkpoints.length, 1);
  assert.equal(report.checkpoints[0].verified, true);
  assert.ok(fs.existsSync(path.join(fx.ws, 'patch-checkpoints.json')));
  assert.equal(fx.git(['rev-parse', 'main']).stdout.trim(), fx.head);
  assert.equal(shaFile(path.join(fx.repo, 'src/calc.mjs')), fx.srcHash);
  assert.equal(fx.git(['status', '--porcelain']).stdout.trim(), '');
});

test('WS668 scope violation: patch touching a non-scoped file is rejected fail-closed, checkpoint recorded unverified', async (t) => {
  const fx = makeFixture(t);
  const report = await runPatchSelfDevelopment({
    root: fx.repo, workspace: fx.ws, task: TASK,
    patchPlan: [{ id: 'fix-add', files: ['src/calc.mjs'], acceptance: 'add returns a+b', needles: ['function add'] }],
    patchRunner: async () => ({ diffText: EVIL_DIFF }),
    authorizeDispatch: ALLOW,
  });
  assert.equal(report.ok, false);
  assert.equal(report.checkpoints[0].verified, false);
  assert.match(report.checkpoints[0].error || '', /PATCH_SCOPE_VIOLATION/);
  assert.equal(shaFile(path.join(fx.repo, 'src/calc.mjs')), fx.srcHash);
});

test('WS668 no-diff runner keeps checkpoint and fails honestly (no fake DONE)', async (t) => {
  const fx = makeFixture(t);
  const checkpoint = { phase: 'ws668-nodiff' };
  const report = await runPatchSelfDevelopment({
    root: fx.repo, workspace: fx.ws, task: TASK,
    patchPlan: [{ id: 'fix-add', files: ['src/calc.mjs'], acceptance: 'add returns a+b', needles: ['function add'] }],
    patchRunner: async () => ({ diffText: '' }),
    authorizeDispatch: ALLOW,
    checkpoint,
  });
  assert.equal(report.ok, false);
  assert.equal(report.checkpoints[0].verified, false);
  assert.deepEqual(report.checkpoints[0].checkpoint, checkpoint);
});
