// WS693 (CAI-WORK-693 context accounting & autonomous execution):
// measured-context enforcement (real inputs, not caller estimates),
// supervisor production-default fail-closed, and cai-runner composition
// policy carriage. No inference; all executors are stubs.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { measureContextContent, evaluateLocalLastResort } from '../local-resource-policy.mjs';
import { runCodingCoordinatorCycle } from '../local-coding-loop.mjs';
import { runBacklogLoop } from '../cai-supervisor.mjs';
import { runCaiRunner } from '../cai-runner.mjs';
import { makeEvidence as ws44Evidence } from './helpers/ws44-evidence.mjs';

const MEM = 13000;

test('WS693 measureContextContent: conservative sum, invalid inputs fail closed', () => {
  const ok = measureContextContent({ fileChars: 4000, diffChars: 400, requestChars: 3600, extraChars: 0 });
  assert.equal(ok.ok, true);
  assert.equal(ok.contentTokens, 2000);
  assert.equal(ok.totalChars, 8000);
  for (const bad of [{ fileChars: -1 }, { diffChars: 1.5 }, { requestChars: 'x' }, { extraChars: NaN }]) {
    const r = measureContextContent(bad);
    assert.equal(r.ok, false, JSON.stringify(bad));
    assert.equal(r.code, 'CONTEXT_MEASURE_INVALID');
  }
  assert.equal(measureContextContent({}).ok, true, 'all-zero is a valid (empty) measurement');
});

test('WS693 measured beats estimate: small lie denied, invalid measurement denied', () => {
  const lie = evaluateLocalLastResort({ taskType: 'READ', estimateTokens: 100, measuredContentTokens: 10000, measuredProvenance: 'dispatch-site', modelId: 'qwen2.5-coder-3b', memAvailableMiB: MEM });
  assert.equal(lie.ok, false);
  assert.equal(lie.code, 'LOCAL_TASK_TOO_LARGE');
  assert.equal(lie.accounting.measured_content_estimate, 10000);
  const invalid = evaluateLocalLastResort({ taskType: 'READ', estimateTokens: 100, measuredContentTokens: 'many', measuredProvenance: 'dispatch-site', modelId: 'qwen2.5-coder-3b', memAvailableMiB: MEM });
  assert.equal(invalid.ok, false);
  assert.equal(invalid.code, 'LOCAL_CONTEXT_UNMEASURED');
  const zero = evaluateLocalLastResort({ taskType: 'READ', estimateTokens: 100, measuredContentTokens: 0, measuredProvenance: 'dispatch-site', modelId: 'qwen2.5-coder-3b', memAvailableMiB: MEM });
  assert.equal(zero.code, 'LOCAL_CONTEXT_UNMEASURED');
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
const STUB_ALLOW = async () => ({ decision: 'ALLOW', reason: 'WS693_TEST_STUB' });

function makeRepo(t, { bigFile = false } = {}) {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'ws693-repo-'));
  t.after(() => fs.rmSync(repo, { recursive: true, force: true }));
  fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
  fs.mkdirSync(path.join(repo, 'tests'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'src/calc.mjs'), bigFile ? CALC_SRC + '// padding padding padding padding padding padding\n'.repeat(2500) : CALC_SRC);
  fs.writeFileSync(path.join(repo, 'tests/calc.test.mjs'), CALC_TEST);
  fs.writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ name: 'ws693-fixture', type: 'module', private: true }) + '\n');
  const env = { ...process.env, HOME: repo };
  const git = (a) => spawnSync('git', a, { cwd: repo, encoding: 'utf8', timeout: 60000, env });
  git(['init', '-q', '-b', 'main']); git(['config', 'user.email', 't@t.local']); git(['config', 'user.name', 't']);
  git(['add', '-A']); git(['commit', '-qm', 'base']);
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'ws693-ws-'));
  t.after(() => fs.rmSync(ws, { recursive: true, force: true }));
  return { repo, ws };
}
const stagesOf = (r) => r.report?.stages ?? r.stages;

test('WS693 loop: oversized declared file measured from real inputs denies local', async (t) => {
  const { repo, ws } = makeRepo(t, { bigFile: true });
  const request = { id: 'WS693-1', title: 'Fix add() bug', description: 'add(a,b) must return a+b.', files: ['src/calc.mjs'], testCommand: 'node --test tests/calc.test.mjs' };
  const r = await runCodingCoordinatorCycle({
    root: repo, request, diffText: GOOD_DIFF, workspace: ws,
    runTests: true, authorizeDispatch: STUB_ALLOW,
    policyDispatch: { servingContext: 8192, hasCleanPassForTask: true, modelId: 'qwen2.5-coder-3b', memAvailableMiB: 13000 },
  });
  assert.equal(r.ok, false, JSON.stringify(stagesOf(r)));
  assert.equal(stagesOf(r).at(-1).stage, 'measured-gate');
  assert.equal(stagesOf(r).at(-1).reason, 'LOCAL_TASK_TOO_LARGE');
  assert.equal(fs.existsSync(path.join(ws, 'TASK-LEDGER.json')), false);
});

test('WS693 supervisor production default: production=true without policy never calls executor', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws693-sup-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const stateDir = path.join(dir, 'state');
  const planPath = path.join(dir, 'plan.json');
  fs.writeFileSync(planPath, JSON.stringify({ items: [
    { id: 'A', title: 'a', deps: [], priority: 'P1' },
    { id: 'B', title: 'b', deps: [], priority: 'P1' },
  ] }));
  const calls = [];
  const r = await runBacklogLoop({ allowLegacyExecutor: true,
    authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'WS693_STUB' }),
    root: process.cwd(), stateDir, planPath, maxItemsPerCycle: 1, intervalMs: 10, maxCycles: 10,
    production: true,
    executor: async (item) => { calls.push(item.id); return { ok: true, version: 'cai-result-v1', evidence: [ws44Evidence(`done:${item.id}`)] }; },
  });
  assert.equal(r.ok, true);
  assert.deepEqual(calls, [], 'production loop without dispatchPolicy must fail closed per item');
});

test('WS693 cai-runner composition: injected executor wrapped by caller dispatchPolicy (PAID denied)', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws693-runner-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const planPath = path.join(dir, 'plan.json');
  fs.writeFileSync(planPath, JSON.stringify({ items: [{ id: 'A', title: 'a', deps: [], priority: 'P1' }] }));
  const calls = [];
  const r = await runCaiRunner({
    root: process.cwd(), stateDir: path.join(dir, 'state'), planPath, maxCycles: 2, maxItemsPerCycle: 1, intervalMs: 10,
    authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'WS693_STUB' }),
    dispatchPolicy: {
      model: 'prov/paid-x', servingContext: 32768, hasCleanPassForTask: true, estimateTokens: 500,
      hosting: { billingTier: 'PAID', costVerified: true, identityKnown: true, capabilityKnown: true },
    },
    executor: async (item) => { calls.push(item.id); return { ok: true, version: 'cai-result-v1', evidence: [ws44Evidence('done:A')] }; },
  });
  assert.equal(r.ok, true, JSON.stringify(r).slice(0, 400));
  assert.deepEqual(calls, [], 'PAID dispatchPolicy must deny before the injected executor runs');
});
