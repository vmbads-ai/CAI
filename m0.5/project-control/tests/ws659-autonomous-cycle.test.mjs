// WS659 (CAI-WORK-659-AUTONOMOUS-CODING-E2E): stub-runner verification
// of the autonomous cycle composition (classify -> decompose ->
// snapshot select -> code in isolated copy -> coordinator verify ->
// one repair -> checkpoint/report). No inference is run here; the real
// model runs are recorded separately in benchmark evidence.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { runAutonomousCodingCycle, decomposeTask } from '../autonomous-coding.mjs';
import { buildVerifiedSnapshot } from '../model-snapshot-pipeline.mjs';
import { fingerprintSharedEntry } from '../shared-model-core.mjs';

const shaFile = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const GOOD_DIFF = [
  'diff --git a/src/calc.mjs b/src/calc.mjs',
  '--- a/src/calc.mjs',
  '+++ b/src/calc.mjs',
  '@@ -1 +1 @@',
  '-export function add(a, b) { return a - b; }',
  '+export function add(a, b) { return a + b; }',
  '',
].join('\n');

function makeFixture(t) {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'ws659-repo-'));
  t.after(() => fs.rmSync(repo, { recursive: true, force: true }));
  fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
  fs.mkdirSync(path.join(repo, 'tests'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'src/calc.mjs'), 'export function add(a, b) { return a - b; }\n');
  fs.writeFileSync(path.join(repo, 'tests/calc.test.mjs'), [
    "import test from 'node:test';",
    "import assert from 'node:assert/strict';",
    "import { add } from '../src/calc.mjs';",
    "test('add sums', () => { assert.equal(add(2,3),5); });",
    '',
  ].join('\n'));
  fs.writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ name: 'ws659-fixture', type: 'module', private: true }) + '\n');
  const env = { ...process.env, HOME: repo };
  const git = (args) => spawnSync('git', args, { cwd: repo, encoding: 'utf8', timeout: 60000, env });
  assert.equal(git(['init', '-q', '-b', 'main']).status, 0);
  git(['config', 'user.email', 'ws659@test.local']);
  git(['config', 'user.name', 'ws659-test']);
  assert.equal(git(['add', '-A']).status, 0);
  assert.equal(git(['commit', '-qm', 'base']).status, 0);
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'ws659-ws-'));
  t.after(() => fs.rmSync(ws, { recursive: true, force: true }));
  // Fixture snapshot with one coding-capable pinned entry.
  const evDir = path.join(ws, 'evidence');
  fs.mkdirSync(evDir, { recursive: true });
  const ev = (name) => { const p = path.join(evDir, name); fs.writeFileSync(p, `${name} evidence\n`); return { path: `evidence/${name}`, sha256: shaFile(p) }; };
  const cap = (n, e) => ({ name: n, verified: true, evidence: e });
  const entry = {
    provider: 'prov', model_id: 'coder-a', model_version: '1.0.0', status: 'AVAILABLE', cost: 'FREE',
    context_limit: 128000,
    capabilities: [cap('read', ev('read.txt')), cap('write', ev('write.txt')), cap('test', ev('test.txt')), cap('report', ev('report.txt'))],
  };
  const pins = [{
    ref: 'prov/coder-a', provider: entry.provider, model_id: entry.model_id,
    model_version: entry.model_version, fingerprint: fingerprintSharedEntry(entry), cost_source: 'fixture:ws659',
  }];
  const built = buildVerifiedSnapshot({ registryEntries: [entry], pins, evidenceRoot: ws, createdAt: '2026-12-12T00:00:00.000Z' });
  assert.equal(built.ok, true, JSON.stringify(built));
  return { repo, ws, head: git(['rev-parse', 'HEAD']).stdout.trim(), srcHash: shaFile(path.join(repo, 'src/calc.mjs')), git, snapshot: built.envelope, consumeOpts: { registryEntries: [entry], pins, evidenceRoot: ws } };
}

const TASK = {
  id: 'WS659-1', title: 'Fix the failing add() bug',
  description: 'add(a,b) in src/calc.mjs returns a-b instead of a+b; tests fail.',
  files: ['src/calc.mjs'], testCommand: 'node --test tests/calc.test.mjs',
  acceptance: 'add(2,3) === 5',
};
const ALLOW = async () => ({ decision: 'ALLOW', reason: 'WS659_FIXTURE_STUB' });

test('WS659 decompose: oversize estimates split per-file, never silent-truncate', () => {
  const small = decomposeTask({ files: ['a.mjs'], estimateTokens: 3000, servingContext: 8192 });
  assert.equal(small.split, false);
  const big = decomposeTask({ files: ['a.mjs', 'b.mjs', 'c.mjs'], estimateTokens: 30000, servingContext: 8192 });
  assert.equal(big.split, true);
  assert.equal(big.subtasks.length, 3);
  assert.ok(big.subtasks.every((s) => s.files.length === 1));
});

test('WS659 stub cycle: model edit in isolated copy -> coordinator verify DONE_VERIFIED, origin untouched, checkpoint preserved', async (t) => {
  const fx = makeFixture(t);
  const checkpoint = { step: 'ws659-stub' };
  let calls = 0;
  const report = await runAutonomousCodingCycle({
    root: fx.repo, workspace: fx.ws, task: TASK,
    snapshot: fx.snapshot, snapshotConsumeOpts: fx.consumeOpts,
    modelRunner: async ({ workdir }) => {
      calls += 1;
      fs.writeFileSync(path.join(workdir, 'src/calc.mjs'), 'export function add(a, b) { return a + b; }\n');
      return { exitCode: 0 };
    },
    authorizeDispatch: ALLOW,
    policyDispatch: { servingContext: 16384, hasCleanPassForTask: true },
    servingContext: 16384, checkpoint,
  });
  assert.equal(report.ok, true, JSON.stringify(report.stages));
  assert.equal(report.status, 'DONE_VERIFIED');
  assert.equal(report.selected_model, 'prov/coder-a');
  assert.equal(calls, 1);
  assert.deepEqual(report.checkpoint, checkpoint);
  assert.ok(fs.existsSync(path.join(fx.ws, 'autonomous-report.json')));
  assert.equal(fx.git(['rev-parse', 'main']).stdout.trim(), fx.head);
  assert.equal(shaFile(path.join(fx.repo, 'src/calc.mjs')), fx.srcHash);
  assert.equal(fx.git(['status', '--porcelain']).stdout.trim(), '');
});

test('WS659 stub cycle: wrong first edit triggers exactly one repair, then verifies', async (t) => {
  const fx = makeFixture(t);
  let calls = 0;
  const report = await runAutonomousCodingCycle({
    root: fx.repo, workspace: fx.ws, task: TASK,
    snapshot: fx.snapshot, snapshotConsumeOpts: fx.consumeOpts,
    modelRunner: async ({ workdir, repairContext }) => {
      calls += 1;
      const expr = repairContext ? 'a + b' : 'a * b';
      fs.writeFileSync(path.join(workdir, 'src/calc.mjs'), `export function add(a, b) { return ${expr}; }\n`);
      return { exitCode: 0 };
    },
    authorizeDispatch: ALLOW,
    policyDispatch: { servingContext: 16384, hasCleanPassForTask: true },
    servingContext: 16384,
  });
  assert.equal(report.ok, true, JSON.stringify(report.stages));
  assert.equal(report.repairs, 1);
  assert.equal(calls, 2);
  assert.equal(report.attempts, 2);
});
