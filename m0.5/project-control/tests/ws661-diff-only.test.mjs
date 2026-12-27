// WS661 (CAI-WORK-661-SELF-DEVELOPMENT): diff-only contract helpers --
// extract a unified diff from model output, apply it fail-closed via
// git apply --check, and run the full cycle with a diff-only stub
// runner. No inference is run in this suite.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { extractDiffText, applyDiffToWorkdir, runAutonomousCodingCycle } from '../autonomous-coding.mjs';
import { buildVerifiedSnapshot } from '../model-snapshot-pipeline.mjs';
import { fingerprintSharedEntry } from '../shared-model-core.mjs';
import crypto from 'node:crypto';

const shaFile = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const GOOD_DIFF = [
  'diff --git a/src/calc.mjs b/src/calc.mjs',
  '--- a/src/calc.mjs',
  '+++ b/src/calc.mjs',
  '@@ -1 +1 @@',
  '-export function add(a, b) { return a - b; }',
  '+export function add(a, b) { return a + b; }',
  '',
].join('\n');

function gitRepo(t, files) {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'ws661-repo-'));
  t.after(() => fs.rmSync(repo, { recursive: true, force: true }));
  for (const [rel, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
    fs.writeFileSync(path.join(repo, rel), content);
  }
  fs.writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ name: 'ws661-fixture', type: 'module', private: true }) + '\n');
  const env = { ...process.env, HOME: repo };
  const git = (args) => spawnSync('git', args, { cwd: repo, encoding: 'utf8', timeout: 60000, env });
  assert.equal(git(['init', '-q', '-b', 'main']).status, 0);
  git(['config', 'user.email', 'ws661@test.local']);
  git(['config', 'user.name', 'ws661-test']);
  assert.equal(git(['add', '-A']).status, 0);
  assert.equal(git(['commit', '-qm', 'base']).status, 0);
  return { repo, git, env };
}

test('WS661 extractDiffText + applyDiffToWorkdir: valid diff applies, stale context fails closed', (t) => {
  const fx = gitRepo(t, { 'src/calc.mjs': 'export function add(a, b) { return a - b; }\n' });
  assert.equal(extractDiffText('prose\n```diff\n' + GOOD_DIFF + '```\nmore prose').includes('a + b'), true);
  assert.equal(extractDiffText('no diff here'), '');
  const ok = applyDiffToWorkdir(fx.repo, GOOD_DIFF);
  assert.equal(ok.ok, true, JSON.stringify(ok));
  assert.match(fs.readFileSync(path.join(fx.repo, 'src/calc.mjs'), 'utf8'), /a \+ b/);
  const bad = applyDiffToWorkdir(fx.repo, GOOD_DIFF.replace('a - b', 'a - c'));
  assert.equal(bad.ok, false);
  assert.equal(bad.reason, 'PATCH_CHECK_FAILED');
  assert.equal(applyDiffToWorkdir(fx.repo, '').ok, false);
});

test('WS661 cycle with diff-only stub runner: diff applied by controller, verify DONE, origin untouched', async (t) => {
  const fx = gitRepo(t, {
    'src/calc.mjs': 'export function add(a, b) { return a - b; }\n',
    'tests/calc.test.mjs': [
      "import test from 'node:test';",
      "import assert from 'node:assert/strict';",
      "import { add } from '../src/calc.mjs';",
      "test('add sums', () => { assert.equal(add(2,3),5); });",
      '',
    ].join('\n'),
  });
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'ws661-ws-'));
  t.after(() => fs.rmSync(ws, { recursive: true, force: true }));
  const evDir = path.join(ws, 'evidence');
  fs.mkdirSync(evDir, { recursive: true });
  const ev = (name) => { const p = path.join(evDir, name); fs.writeFileSync(p, `${name} evidence\n`); return { path: `evidence/${name}`, sha256: shaFile(p) }; };
  const cap = (n, e) => ({ name: n, verified: true, evidence: e });
  const entry = {
    provider: 'prov', model_id: 'coder-a', model_version: '1.0.0', status: 'AVAILABLE', cost: 'FREE', context_limit: 128000,
    capabilities: [cap('read', ev('read.txt')), cap('write', ev('write.txt')), cap('test', ev('test.txt')), cap('report', ev('report.txt'))],
  };
  const pins = [{ ref: 'prov/coder-a', provider: entry.provider, model_id: entry.model_id, model_version: entry.model_version, fingerprint: fingerprintSharedEntry(entry), cost_source: 'fixture:ws661' }];
  const built = buildVerifiedSnapshot({ registryEntries: [entry], pins, evidenceRoot: ws, createdAt: '2026-12-12T00:00:00.000Z' });
  assert.equal(built.ok, true);
  let calls = 0;
  const report = await runAutonomousCodingCycle({
    root: fx.repo, workspace: ws,
    task: {
      id: 'WS661-1', title: 'Fix the failing add() bug', description: 'add returns a-b instead of a+b; tests fail',
      files: ['src/calc.mjs'], testCommand: 'node --test tests/calc.test.mjs', acceptance: 'add(2,3) === 5',
      excerpt: 'export function add(a, b) { return a - b; }',
    },
    snapshot: built.envelope,
    snapshotConsumeOpts: { registryEntries: [entry], pins, evidenceRoot: ws },
    // Diff-only stub: behaves like the real diff-only runner contract
    // (returns diff text, controller applies it via git apply).
    modelRunner: async ({ workdir }) => {
      calls += 1;
      const applied = applyDiffToWorkdir(workdir, GOOD_DIFF);
      return { exitCode: applied.ok ? 0 : 1, applied: applied.ok, applyError: applied.ok ? null : applied.reason };
    },
    authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'WS661_FIXTURE_STUB' }),
    policyDispatch: { servingContext: 16384, hasCleanPassForTask: true },
    servingContext: 16384,
    checkpoint: { step: 'ws661' },
  });
  assert.equal(report.ok, true, JSON.stringify(report.stages));
  assert.equal(report.status, 'DONE_VERIFIED');
  assert.equal(calls, 1);
  assert.equal(report.code_runner?.applied ?? report.stages.find((s) => s.stage === 'code')?.ok, true);
  assert.equal(fx.git(['status', '--porcelain']).stdout.trim(), '', 'origin must stay untouched');
});
