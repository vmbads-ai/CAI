// WS623 (CAI-WORK-623-FIRST-CODING-ASSISTANT-LOOP): the offline coding
// loop validates a request, analyses declared files, validates a proposed
// diff, applies it ONLY inside an isolated copy, runs an allowlisted test
// command there, and never writes the origin repository. Authorization
// stays NOT_GRANTED throughout (no dispatch is granted by this loop).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  runCodingLoop,
  validateCodingRequest,
  validateTestCommand,
  parseUnifiedDiff,
} from '../local-coding-loop.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const CLI = path.join(ROOT, 'm0.5/project-control/local-coding-loop.mjs');
const shaFile = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');

const GREET_SRC = "export function greet() { return 'hello'; }\n";
const GREET_TEST = [
  "import test from 'node:test';",
  "import assert from 'node:assert/strict';",
  "import { greet } from '../src/greet.mjs';",
  "test('greet returns the agreed greeting', () => { assert.equal(greet(), 'hello world'); });",
  '',
].join('\n');
const DIFF = [
  'diff --git a/src/greet.mjs b/src/greet.mjs',
  '--- a/src/greet.mjs',
  '+++ b/src/greet.mjs',
  '@@ -1 +1 @@',
  "-export function greet() { return 'hello'; }",
  "+export function greet() { return 'hello world'; }",
  '',
].join('\n');

function makeFixtureRepo(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws623-fixture-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'tests'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'src/greet.mjs'), GREET_SRC);
  fs.writeFileSync(path.join(dir, 'tests/greet.test.mjs'), GREET_TEST);
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'ws623-fixture', type: 'module', private: true }) + '\n');
  const env = { ...process.env, HOME: dir };
  const git = (args) => spawnSync('git', args, { cwd: dir, encoding: 'utf8', timeout: 60000, env });
  assert.equal(git(['init', '-q']).status, 0);
  git(['config', 'user.email', 'ws623@test.local']);
  git(['config', 'user.name', 'ws623-test']);
  assert.equal(git(['add', '-A']).status, 0);
  assert.equal(git(['commit', '-qm', 'fixture baseline']).status, 0);
  return dir;
}
function writeRequest(dir, over = {}) {
  const req = {
    id: 'WS623-DEMO-1',
    title: 'Change greeting to hello world',
    description: 'Update greet() return value to the agreed greeting.',
    files: ['src/greet.mjs'],
    testCommand: 'node --test tests/greet.test.mjs',
    ...over,
  };
  const p = path.join(dir, 'request.json');
  fs.writeFileSync(p, JSON.stringify(req, null, 2));
  return { p, req };
}
function runCli(args) {
  return spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', timeout: 300000 });
}

test('WS623 validators reject self-grant, traversal, shell meta and undeclared diffs', () => {
  const bad = validateCodingRequest({
    title: 'x', description: 'y', files: ['src/greet.mjs'],
    testCommand: 'node --test tests/greet.test.mjs', authorization: { decision: 'ALLOW' },
  });
  assert.equal(bad.ok, false);
  assert.ok(bad.errors.some((e) => e.includes('forbidden field')));
  assert.equal(validateCodingRequest({ title: 'x', description: 'y', files: ['../escape.mjs'], testCommand: 'npm run test:mvp' }).ok, false);
  assert.equal(validateCodingRequest({ title: 'x', description: 'y', files: ['m0.5/project-control/TASK-LEDGER.json'], testCommand: 'npm run test:mvp' }).ok, false);
  assert.equal(validateTestCommand('rm -rf /').ok, false);
  assert.equal(validateTestCommand('node --test tests/greet.test.mjs; echo pwned').ok, false);
  assert.equal(validateTestCommand('node --test ../outside.test.mjs').ok, false);
  assert.equal(validateTestCommand('npm run test:mvp').ok, true);
  assert.equal(validateTestCommand('node --test tests/greet.test.mjs').ok, true);
  assert.equal(parseUnifiedDiff(DIFF).ok, true);
  const undeclared = parseUnifiedDiff(DIFF.replaceAll('src/greet.mjs', 'src/other.mjs'));
  assert.equal(undeclared.ok, true, 'parser alone only checks shape');
  assert.equal(undeclared.files[0].path, 'src/other.mjs');
  const create = parseUnifiedDiff('diff --git a/new.mjs b/new.mjs\n--- /dev/null\n+++ b/new.mjs\n@@ -0,0 +1 @@\n+x\n');
  assert.equal(create.ok, false);
});

test('WS623 full loop: analyse, plan, validate diff, apply isolated, run allowlisted test', (t) => {
  const fixture = makeFixtureRepo(t);
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'ws623-ws-'));
  t.after(() => fs.rmSync(ws, { recursive: true, force: true }));
  const { p: reqPath } = writeRequest(fixture);
  const diffPath = path.join(fixture, 'proposal.diff');
  fs.writeFileSync(diffPath, DIFF);
  const originHash = shaFile(path.join(fixture, 'src/greet.mjs'));

  const r = runCli([
    '--root', fixture, '--request', reqPath, '--workspace', ws,
    '--diff', diffPath, '--apply', '--run-tests', '--json',
  ]);
  assert.equal(r.status, 0, r.stderr || r.stdout);
  const report = JSON.parse(fs.readFileSync(path.join(ws, 'report.json'), 'utf8'));
  assert.equal(report.schema, 'cai-coding-loop-report-v1');
  assert.equal(report.ok, true);
  assert.equal(report.authorization.granted, false);
  assert.equal(report.applied.applied, true);
  assert.equal(report.originUntouched, true);
  const copied = fs.readFileSync(path.join(ws, 'applied/src/greet.mjs'), 'utf8');
  assert.match(copied, /hello world/);
  assert.equal(shaFile(path.join(fixture, 'src/greet.mjs')), originHash, 'origin fixture must be untouched');
  assert.equal(report.tests.exitCode, 0);
  assert.equal(report.tests.counts.fail, 0);
  assert.ok(report.tests.counts.pass >= 1);
  assert.ok(fs.existsSync(path.join(ws, 'plan.json')));
  assert.ok(fs.existsSync(report.tests.outputPath));
});

test('WS623 dry-run (default) validates without applying or creating the copy', (t) => {
  const fixture = makeFixtureRepo(t);
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'ws623-ws-dry-'));
  t.after(() => fs.rmSync(ws, { recursive: true, force: true }));
  const { p: reqPath } = writeRequest(fixture);
  const diffPath = path.join(fixture, 'proposal.diff');
  fs.writeFileSync(diffPath, DIFF);
  const r = runCli(['--root', fixture, '--request', reqPath, '--workspace', ws, '--diff', diffPath]);
  assert.equal(r.status, 0, r.stderr || r.stdout);
  assert.match(r.stdout, /DRY-RUN OK/);
  assert.equal(fs.existsSync(path.join(ws, 'applied')), false, 'dry-run must not create the applied copy');
  assert.ok(fs.existsSync(path.join(ws, 'plan.json')));
});

test('WS623 loop refuses undeclared diff file, missing target, and in-repo workspace', (t) => {
  const fixture = makeFixtureRepo(t);
  const ws = path.join(os.tmpdir(), `ws623-ws-reject-${process.pid}`);
  t.after(() => fs.rmSync(ws, { recursive: true, force: true }));
  const { req } = writeRequest(fixture);
  const undeclaredDiff = DIFF.replaceAll('src/greet.mjs', 'src/other.mjs');
  const r1 = runCodingLoop({ root: fixture, request: req, diffText: undeclaredDiff, workspace: ws, apply: true });
  assert.equal(r1.ok, false);
  assert.equal(r1.stages.at(-1).reason, 'DIFF_UNDECLARED_FILE');

  const missing = runCodingLoop({
    root: fixture, workspace: ws,
    request: { title: 'x', description: 'y', files: ['src/nope.mjs'], testCommand: 'npm run test:mvp' },
  });
  assert.equal(missing.ok, false);
  assert.equal(missing.stages.at(-1).reason, 'TARGET_FILE_NOT_FOUND');

  const inside = runCodingLoop({
    root: fixture, workspace: path.join(fixture, 'inside'), request: req,
  });
  assert.equal(inside.ok, false);
  assert.equal(inside.stages.at(-1).reason, 'WORKSPACE_INSIDE_REPO');
});
