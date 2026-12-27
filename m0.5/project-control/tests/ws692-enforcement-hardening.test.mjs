// WS692 (CAI-WORK-692 enforcement hardening): --no-policy gating,
// supervisor library fail-closed default, policy-override integrity,
// measured-context enforcement (not caller estimates), and executor
// injection through the production composition. No real inference:
// every model path is denied before spawn or stubbed.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { evaluateLocalLastResort } from '../local-resource-policy.mjs';
import { runCodingCoordinatorCycle } from '../local-coding-loop.mjs';
import { runBacklogLoop } from '../cai-supervisor.mjs';
import { runCaiRunner } from '../cai-runner.mjs';
import { fingerprintSharedEntry } from '../shared-model-core.mjs';
import { makeEvidence as ws44Evidence } from './helpers/ws44-evidence.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../..');
const shaFile = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const MEM = 13000;

test('WS692 measured context wins over caller estimate; invalid measurement fails closed', () => {
  const smallLie = evaluateLocalLastResort({ taskType: 'READ', estimateTokens: 100, measuredContentTokens: 10000, measuredProvenance: 'dispatch-site', modelId: 'qwen2.5-coder-3b', memAvailableMiB: MEM });
  assert.equal(smallLie.ok, false);
  assert.equal(smallLie.code, 'LOCAL_TASK_TOO_LARGE');
  assert.equal(smallLie.accounting.measured_content_estimate, 10000);
  assert.equal(smallLie.accounting.effective_estimate, 12500);

  for (const bad of [-1, 0, 1.5, '9000', NaN]) {
    const r = evaluateLocalLastResort({ taskType: 'READ', estimateTokens: 100, measuredContentTokens: bad, measuredProvenance: 'dispatch-site', modelId: 'qwen2.5-coder-3b', memAvailableMiB: MEM });
    assert.equal(r.ok, false, String(bad));
    assert.equal(r.code, 'LOCAL_CONTEXT_UNMEASURED', String(bad));
  }
  const honest = evaluateLocalLastResort({ taskType: 'READ', estimateTokens: 99999, measuredContentTokens: 100, measuredProvenance: 'dispatch-site', modelId: 'qwen2.5-coder-3b', memAvailableMiB: MEM });
  assert.equal(honest.ok, false, 'over-claim estimate still bounded by effective max(est, measured)');
  assert.equal(honest.accounting.effective_estimate, Math.ceil(99999 * 1.25));
});

// Loop fixture (ws657 shape).
const CALC_SRC = 'export function add(a, b) { return a - b; }\n';
const CALC_TEST = [
  "import test from 'node:test';", "import assert from 'node:assert/strict';",
  "import { add } from '../src/calc.mjs';", "test('add', () => { assert.equal(add(2, 3), 5); });", '',
].join('\n');
const GOOD_DIFF = [
  'diff --git a/src/calc.mjs b/src/calc.mjs', '--- a/src/calc.mjs', '+++ b/src/calc.mjs',
  '@@ -1 +1 @@', '-export function add(a, b) { return a - b; }', '+export function add(a, b) { return a + b; }', '',
].join('\n');
const REQUEST = { id: 'WS692-1', title: 'Fix add() bug', description: 'add(a,b) must return a+b.', files: ['src/calc.mjs'], testCommand: 'node --test tests/calc.test.mjs' };
const STUB_ALLOW = async () => ({ decision: 'ALLOW', reason: 'WS692_TEST_STUB' });

function makeRepo(t, { bigFile = false } = {}) {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'ws692-repo-'));
  t.after(() => fs.rmSync(repo, { recursive: true, force: true }));
  fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
  fs.mkdirSync(path.join(repo, 'tests'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'src/calc.mjs'), bigFile ? CALC_SRC + '// padding padding padding padding padding padding\n'.repeat(2500) : CALC_SRC);
  fs.writeFileSync(path.join(repo, 'tests/calc.test.mjs'), CALC_TEST);
  fs.writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ name: 'ws692-fixture', type: 'module', private: true }) + '\n');
  const env = { ...process.env, HOME: repo };
  const git = (a) => spawnSync('git', a, { cwd: repo, encoding: 'utf8', timeout: 60000, env });
  git(['init', '-q', '-b', 'main']); git(['config', 'user.email', 't@t.local']); git(['config', 'user.name', 't']);
  git(['add', '-A']); git(['commit', '-qm', 'base']);
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'ws692-ws-'));
  t.after(() => fs.rmSync(ws, { recursive: true, force: true }));
  return { repo, ws };
}
const stagesOf = (r) => r.report?.stages ?? r.stages;

test('WS692 loop: huge declared file makes measured context exceed local cap despite tiny diff', async (t) => {
  const { repo, ws } = makeRepo(t, { bigFile: true });
  const r = await runCodingCoordinatorCycle({
    root: repo, request: REQUEST, diffText: GOOD_DIFF, workspace: ws,
    runTests: true, authorizeDispatch: STUB_ALLOW,
    policyDispatch: { servingContext: 8192, hasCleanPassForTask: true, modelId: 'qwen2.5-coder-3b', memAvailableMiB: 13000 },
  });
  assert.equal(r.ok, false, JSON.stringify(stagesOf(r)));
  assert.equal(stagesOf(r).at(-1).stage, 'measured-gate');
  assert.equal(stagesOf(r).at(-1).reason, 'LOCAL_TASK_TOO_LARGE');
  assert.equal(fs.existsSync(path.join(ws, 'TASK-LEDGER.json')), false);
});

// --- CLI fixtures ---

function writeEntries(dir, entries) {
  const evDir = path.join(dir, 'evidence');
  fs.mkdirSync(evDir, { recursive: true });
  const evFile = (n) => { const p = path.join(evDir, n); fs.writeFileSync(p, `${n}\n`); return { path: `evidence/${n}`, sha256: shaFile(p) }; };
  const withEvidence = entries.map(e => ({
    ...e,
    capabilities: (e.capabilities || []).map(nm => ({ name: nm, verified: true, evidence: evFile(`${e.model_id}-${nm}.txt`) })),
  }));
  const pins = withEvidence.map(e => ({
    ref: `${e.provider}/${e.model_id}`, provider: e.provider, model_id: e.model_id, model_version: e.model_version || '1.0.0',
    fingerprint: fingerprintSharedEntry(e), cost_source: e.cost_source || 'fixture:ws692',
  }));
  const file = path.join(dir, 'entries.json');
  fs.writeFileSync(file, JSON.stringify({ entries: withEvidence, pins, evidenceRoot: dir }));
  return file;
}

function writeTask(dir) {
  const repo = path.join(dir, 'repo');
  fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'src/calc.mjs'), CALC_SRC);
  fs.mkdirSync(path.join(repo, 'tests'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'tests/calc.test.mjs'), CALC_TEST);
  fs.writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ name: 'ws692-fixture', type: 'module', private: true }) + '\n');
  const env = { ...process.env, HOME: repo };
  const git = (a) => spawnSync('git', a, { cwd: repo, encoding: 'utf8', timeout: 60000, env });
  git(['init', '-q', '-b', 'main']); git(['config', 'user.email', 't@t.local']); git(['config', 'user.name', 't']);
  git(['add', '-A']); git(['commit', '-qm', 'base']);
  const taskFile = path.join(dir, 'task.json');
  fs.writeFileSync(taskFile, JSON.stringify({
    id: 'WS692-CLI', title: 'Fix add() bug', description: 'add returns a-b; tests fail.',
    files: ['src/calc.mjs'], testCommand: 'node --test tests/calc.test.mjs', acceptance: 'add(2,3)===5',
  }));
  return { repo, taskFile };
}

const AUTO_CLI = path.join(ROOT, 'm0.5/project-control/autonomous-coding.mjs');
const FREE_ENTRY = { provider: 'prov', model_id: 'free-x', model_version: '1.0.0', status: 'AVAILABLE', cost: 'FREE', context_limit: 128000, capabilities: ['read', 'write', 'test', 'report'] };

test('WS692 autonomous CLI: --no-policy alone is BLOCKED; --model-id override denied', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws692-cli-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const { repo, taskFile } = writeTask(dir);
  const entriesFile = writeEntries(dir, [FREE_ENTRY]);
  const base = ['--task', taskFile, '--root', repo, '--workspace', path.join(dir, 'ws'), '--model-ref', 'prov/free-x', '--snapshot-entries', entriesFile];
  const ungated = spawnSync(process.execPath, [AUTO_CLI, ...base, '--no-policy'], { cwd: ROOT, encoding: 'utf8', timeout: 120000 });
  assert.equal(ungated.status, 2, ungated.stdout + ungated.stderr);
  assert.match(ungated.stdout, /allow-ungated-fixture/);

  const override = spawnSync(process.execPath, [AUTO_CLI, ...base, '--model-id', 'prov/other'], { cwd: ROOT, encoding: 'utf8', timeout: 120000 });
  assert.equal(override.status, 2, override.stdout + override.stderr);
  assert.match(override.stdout, /POLICY_OVERRIDE_DENIED/);
});

test('WS692 autonomous CLI: --allow-ungated-fixture is the only ungated path and warns', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws692-cli2-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const { repo, taskFile } = writeTask(dir);
  const entriesFile = writeEntries(dir, [FREE_ENTRY]);
  const marker = path.join(dir, 'opencode-spawned.txt');
  const fakeBin = path.join(dir, 'opencode');
  fs.writeFileSync(fakeBin, `#!/bin/sh\ntouch ${marker}\nexit 3\n`, { mode: 0o755 });
  const env = { ...process.env, PATH: `${dir}:${process.env.PATH}` };
  const r = spawnSync(process.execPath, [AUTO_CLI, '--task', taskFile, '--root', repo, '--workspace', path.join(dir, 'ws'), '--model-ref', 'prov/free-x', '--snapshot-entries', entriesFile, '--no-policy', '--allow-ungated-fixture', '--no-consult'], { cwd: ROOT, encoding: 'utf8', timeout: 180000, env: { ...env, CAI_UNGATED_FIXTURE: '1' } });
  assert.match(r.stdout, /WARNING ungated fixture mode/);
  assert.equal(fs.existsSync(marker), true, 'fixture mode is the only path that may reach spawn (with the fake binary)');
});

test('WS692 supervisor library: requireDispatchPolicy without policy denies every item before executor', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws692-sup-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const stateDir = path.join(dir, 'state');
  const planPath = path.join(dir, 'plan.json');
  fs.writeFileSync(planPath, JSON.stringify({ items: [
    { id: 'A', title: 'a', deps: [], priority: 'P1' },
    { id: 'B', title: 'b', deps: [], priority: 'P1' },
  ] }));
  const calls = [];
  const r = await runBacklogLoop({ allowLegacyExecutor: true,
    authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'WS692_STUB' }),
    root: ROOT, stateDir, planPath, maxItemsPerCycle: 1, intervalMs: 10, maxCycles: 10,
    requireDispatchPolicy: true,
    executor: async (item) => { calls.push(item.id); return { ok: true, version: 'cai-result-v1', evidence: [ws44Evidence(`done:${item.id}`)] }; },
  });
  assert.deepEqual(calls, [], 'executor must never run without a dispatch policy');
  assert.equal(r.ok, true);
});

test('WS692 cai-runner production composition: pinned model without policy proof never spawns', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws692-runner-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const repo = path.join(dir, 'repo');
  fs.mkdirSync(repo, { recursive: true });
  const planPath = path.join(dir, 'plan.json');
  fs.writeFileSync(planPath, JSON.stringify({ items: [{ id: 'A', title: 'a', deps: [], priority: 'P1' }] }));
  const marker = path.join(dir, 'opencode-spawned.txt');
  const fakeBin = path.join(dir, 'opencode');
  fs.writeFileSync(fakeBin, `#!/bin/sh\ntouch ${marker}\nexit 3\n`, { mode: 0o755 });
  const prevPath = process.env.PATH;
  process.env.PATH = `${dir}:${prevPath}`;
  try {
    const r = await runCaiRunner({
      root: repo, stateDir: path.join(dir, 'state'), planPath, maxCycles: 1, maxItemsPerCycle: 1, intervalMs: 10,
      model: 'prov/paid-x',
      sandbox: { enabled: true, required: true, sourceDir: repo, writableDir: dir },
      intentAuditDir: path.join(dir, 'intent-audit'),
      authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'WS692_STUB' }),
    });
    assert.equal(r.ok, true, JSON.stringify(r).slice(0, 400));
    assert.equal(fs.existsSync(marker), false, 'no model process may spawn when policy proof is missing');
  } finally {
    process.env.PATH = prevPath;
  }
});
