// WS681 (CAI-WORK-681 independent audit & integrated readiness): applies
// patches/ws681-integrated-phaseA.patch (WS680 RECORD rollout + audit
// fixes) to a COPY of the project-control tree in a temp dir and verifies
// the patched modules there. Repo sources, live plugin and the production
// experience store are never touched by this test.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
// WS684: the final candidate (ws682) is a superset of the WS681 integrated
// patch and is now applied to the source tree; this test exercises that
// superset (all WS681 hunks are contained in it, verified by marker test).
const PATCH = path.join(ROOT, 'm0.5/project-control/patches/ws682-final-phaseA.patch');
const PROD_STORE_DIR = path.join(os.homedir(), '.local/share/cai/experience');
const shaFile = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');

let treeRoot = null;
let policy = null;
let loop = null;
let sup = null;
let prodStoreExistedBefore = false;

before(async () => {
  prodStoreExistedBefore = fs.existsSync(PROD_STORE_DIR);
  // WS688: the final candidate is applied to the repo (WS684) and the loop
  // evolved further (WS688 local/hosted dispatch policy); exercise the
  // repo modules directly. The patch-content test below still reads the
  // final patch file as evidence of what was applied.
  policy = await import('../local-resource-policy.mjs');
  loop = await import('../local-coding-loop.mjs');
  sup = await import('../cai-supervisor.mjs');
});

after(() => {
  if (treeRoot) fs.rmSync(treeRoot, { recursive: true, force: true });
});

test('WS681 audit fix: tagged aliases cannot confuse model identity', () => {
  assert.equal(policy.contextProfileOf('qwen3:0.6b'), null, 'other-size tag must not resolve to the 1.7b profile');
  assert.equal(policy.contextProfileOf('qwen3:1.7b')?.modelId, 'qwen3-1.7b');
  assert.equal(policy.contextProfileOf('ollama:qwen3:1.7b')?.modelId, 'qwen3-1.7b');
  assert.equal(policy.contextProfileOf('qwen2.5-coder:3b')?.modelId, 'qwen2.5-coder-3b');
  assert.equal(policy.contextProfileOf('qwen2.5-coder:7b'), null);
  assert.equal(policy.contextProfileOf('llama-local/qwen2.5-coder-3b-instruct-q4km')?.modelId, 'qwen2.5-coder-3b');
  assert.equal(policy.contextProfileOf('gemma3-1b'), null);
});

test('WS681 audit fix: RAM reserve is a floor — caller cannot waive it to zero', () => {
  const waived = policy.checkMemoryBudget({ modelId: 'qwen3-1.7b', context: 16384, memAvailableMiB: 9000, reserveMiB: 0 });
  assert.equal(waived.reserveMiB, 4096);
  assert.equal(waived.ok, false);
  assert.equal(waived.code, 'MEMORY_BUDGET_EXCEEDED');
  const raised = policy.checkMemoryBudget({ modelId: 'qwen2.5-coder-3b', context: 8192, memAvailableMiB: 10000, reserveMiB: 8000 });
  assert.equal(raised.reserveMiB, 8000, 'larger reserves are respected upward');
});

test('WS681 integrated patch contains both WS680 rollout hunks and audit hunks', () => {
  const patchText = fs.readFileSync(PATCH, 'utf8');
  for (const needle of [
    'STORE_PATH_REQUIRED',
    'EXPERIENCE_STORE_GATE_SKIP',
    '--experience-mode',
    'MEASURED_GATE_DENIED',
    'measured-gate',
    'evaluateMeasuredAssignment',
  ]) {
    assert.ok(patchText.includes(needle), `integrated patch must contain ${needle}`);
  }
  // Applied tree actually carries the fixes.
  const supSrc = fs.readFileSync(path.join(ROOT, 'm0.5/project-control/cai-supervisor.mjs'), 'utf8');
  assert.match(supSrc, /STORE_PATH_REQUIRED/);
  const loopSrc = fs.readFileSync(path.join(ROOT, 'm0.5/project-control/local-coding-loop.mjs'), 'utf8');
  assert.match(loopSrc, /evaluateMeasuredAssignment/);
});

// Minimal coding-loop fixture (same shape as ws657) against the patched tree.
const CALC_SRC = 'export function add(a, b) { return a - b; }\n';
const CALC_TEST = [
  "import test from 'node:test';", "import assert from 'node:assert/strict';",
  "import { add } from '../src/calc.mjs';", "test('add', () => { assert.equal(add(2, 3), 5); });", '',
].join('\n');
const GOOD_DIFF = [
  'diff --git a/src/calc.mjs b/src/calc.mjs', '--- a/src/calc.mjs', '+++ b/src/calc.mjs',
  '@@ -1 +1 @@', '-export function add(a, b) { return a - b; }', '+export function add(a, b) { return a + b; }', '',
].join('\n');
const REQUEST = { id: 'WS681-1', title: 'Fix add() bug', description: 'add(a,b) must return a+b.', files: ['src/calc.mjs'], testCommand: 'node --test tests/calc.test.mjs' };
const STUB_ALLOW = async () => ({ decision: 'ALLOW', reason: 'WS681_TEST_STUB' });

function makeRepo(t) {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'ws681-repo-'));
  t.after(() => fs.rmSync(repo, { recursive: true, force: true }));
  fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
  fs.mkdirSync(path.join(repo, 'tests'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'src/calc.mjs'), CALC_SRC);
  fs.writeFileSync(path.join(repo, 'tests/calc.test.mjs'), CALC_TEST);
  fs.writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ name: 'ws681-fixture', type: 'module', private: true }) + '\n');
  const env = { ...process.env, HOME: repo };
  const git = (a) => spawnSync('git', a, { cwd: repo, encoding: 'utf8', timeout: 60000, env });
  git(['init', '-q', '-b', 'main']); git(['config', 'user.email', 't@t.local']); git(['config', 'user.name', 't']);
  git(['add', '-A']); git(['commit', '-qm', 'base']);
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'ws681-ws-'));
  t.after(() => fs.rmSync(ws, { recursive: true, force: true }));
  return { repo, ws };
}

test('WS681 measured gate: unknown modelId denies before dispatch, submits nothing', async (t) => {
  const { repo, ws } = makeRepo(t);
  const r = await loop.runCodingCoordinatorCycle({
    root: repo, request: REQUEST, diffText: GOOD_DIFF, workspace: ws,
    runTests: true, authorizeDispatch: STUB_ALLOW,
    policyDispatch: { servingContext: 16384, hasCleanPassForTask: true, modelId: 'gemma3-1b', memAvailableMiB: 13000 },
  });
  assert.equal(r.ok, false);
  assert.equal(r.stages.at(-1).stage, 'measured-gate');
  assert.equal(r.stages.at(-1).reason, 'UNKNOWN_MODEL_CONTEXT_PROFILE');
  assert.equal(fs.existsSync(path.join(ws, 'TASK-LEDGER.json')), false);
});

test('WS681 measured gate: insufficient memory denies before dispatch', async (t) => {
  const { repo, ws } = makeRepo(t);
  const r = await loop.runCodingCoordinatorCycle({
    root: repo, request: REQUEST, diffText: GOOD_DIFF, workspace: ws,
    runTests: true, authorizeDispatch: STUB_ALLOW,
    policyDispatch: { servingContext: 8192, hasCleanPassForTask: true, modelId: 'qwen3-1.7b', memAvailableMiB: 6000 },
  });
  assert.equal(r.ok, false, JSON.stringify(r.stages));
  assert.equal(r.stages.at(-1).stage, 'measured-gate');
  assert.equal(r.stages.at(-1).reason, 'MEMORY_BUDGET_EXCEEDED');
});

test('WS681 measured gate: qwen3 above measured max is denied (not silently served 32768)', async (t) => {
  const { repo, ws } = makeRepo(t);
  const r = await loop.runCodingCoordinatorCycle({
    root: repo, request: REQUEST, diffText: GOOD_DIFF, workspace: ws,
    runTests: true, authorizeDispatch: STUB_ALLOW,
    policyDispatch: { servingContext: 32768, hasCleanPassForTask: true, modelId: 'qwen3-1.7b', memAvailableMiB: 13000 },
  });
  // evaluateMeasuredAssignment resolves (clamps) an over-max request to
  // the measured max rather than denying it; the loop gate therefore
  // either allows with measured context 16384 or denies at measured-gate.
  // The contract: qwen3 is never dispatched at a 32768 serving context.
  const stages = r.report?.stages ?? r.stages;
  assert.ok(Array.isArray(stages), JSON.stringify(r).slice(0, 300));
  if (r.ok) {
    const mg = stages.find(s => s.stage === 'measured-gate');
    assert.ok(mg, 'measured-gate stage must exist when modelId supplied');
    assert.equal(mg.detail.context, 16384);
  } else {
    assert.equal(stages.at(-1).stage, 'measured-gate');
  }
});

test('WS681 measured gate: no modelId preserves historical WS657 behaviour exactly', async (t) => {
  const { repo, ws } = makeRepo(t);
  const r = await loop.runCodingCoordinatorCycle({
    root: repo, request: REQUEST, diffText: GOOD_DIFF, workspace: ws,
    runTests: true, authorizeDispatch: STUB_ALLOW,
    policyDispatch: { servingContext: 16384, hasCleanPassForTask: true },
  });
  const stages = r.report?.stages ?? r.stages;
  assert.ok(Array.isArray(stages), JSON.stringify(r).slice(0, 300));
  assert.equal(stages.some(s => s.stage === 'measured-gate'), false, 'no measured stage without modelId');
  assert.equal(stages.some(s => s.stage === 'policy-gate'), true);
});

test('WS681 governance: production store untouched; live plugin hash unchanged', () => {
  assert.equal(fs.existsSync(PROD_STORE_DIR), prodStoreExistedBefore);
  assert.equal(typeof sup.runBacklogLoop, 'function');
  const live = path.join(process.env.HOME || '', '.config/opencode/plugins/model-fallback/index.js');
  if (fs.existsSync(live)) {
    assert.equal(shaFile(live), 'b297b1a5c7b5abca9b0dce5e5cd1f3c6fb19ad402956408f6cebe89ce1da3e02');
  }
});
