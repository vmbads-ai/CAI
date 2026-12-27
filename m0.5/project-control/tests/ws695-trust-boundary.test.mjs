// WS695 (CAI-WORK-695 trust boundary closure): quota-exhausted hosted
// denial, loop requireDispatchPolicy fail-closed, supervisor trust
// marking + production default, and the --no-policy CLI gate. No model
// inference: every spawn path below must be denied before execution.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { evaluateHostedAssignment } from '../local-resource-policy.mjs';
import { runCodingCoordinatorCycle } from '../local-coding-loop.mjs';
import { runBacklogLoop } from '../cai-supervisor.mjs';
import { fingerprintSharedEntry } from '../shared-model-core.mjs';
import { makeEvidence as ws44Evidence } from './helpers/ws44-evidence.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../..');
const shaFile = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');

test('WS695 hosted quota exhausted denies even when FREE is verified', () => {
  const v = evaluateHostedAssignment({
    taskType: 'CODING', estimateTokens: 500, servingContextTest: undefined,
    model: { servingContext: 32768, hasCleanPassForTask: true },
    hosting: { billingTier: 'FREE', costVerified: true, identityKnown: true, capabilityKnown: true, quotaExhausted: true },
  });
  assert.equal(v.ok, false);
  assert.equal(v.code, 'UNKNOWN_QUOTA_RISK');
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
const REQUEST = { id: 'WS695-1', title: 'Fix add() bug', description: 'add(a,b) must return a+b.', files: ['src/calc.mjs'], testCommand: 'node --test tests/calc.test.mjs' };
const STUB_ALLOW = async () => ({ decision: 'ALLOW', reason: 'WS695_TEST_STUB' });

function makeRepo(t) {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'ws695-repo-'));
  t.after(() => fs.rmSync(repo, { recursive: true, force: true }));
  fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
  fs.mkdirSync(path.join(repo, 'tests'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'src/calc.mjs'), CALC_SRC);
  fs.writeFileSync(path.join(repo, 'tests/calc.test.mjs'), CALC_TEST);
  fs.writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ name: 'ws695-fixture', type: 'module', private: true }) + '\n');
  const env = { ...process.env, HOME: repo };
  const git = (a) => spawnSync('git', a, { cwd: repo, encoding: 'utf8', timeout: 60000, env });
  git(['init', '-q', '-b', 'main']); git(['config', 'user.email', 't@t.local']); git(['config', 'user.name', 't']);
  git(['add', '-A']); git(['commit', '-qm', 'base']);
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'ws695-ws-'));
  t.after(() => fs.rmSync(ws, { recursive: true, force: true }));
  return { repo, ws };
}
const stagesOf = (r) => r.report?.stages ?? r.stages;

test('WS695 loop: requireDispatchPolicy without policyDispatch denies before submit', async (t) => {
  const { repo, ws } = makeRepo(t);
  const r = await runCodingCoordinatorCycle({
    root: repo, request: REQUEST, diffText: GOOD_DIFF, workspace: ws,
    runTests: true, authorizeDispatch: STUB_ALLOW,
    requireDispatchPolicy: true,
  });
  assert.equal(r.ok, false, JSON.stringify(stagesOf(r)));
  assert.equal(stagesOf(r).at(-1).stage, 'policy-gate');
  assert.equal(stagesOf(r).at(-1).reason, 'DISPATCH_POLICY_REQUIRED');
  assert.equal(fs.existsSync(path.join(ws, 'TASK-LEDGER.json')), false);
});

test('WS695 loop: hosted quotaExhausted denies at measured-gate', async (t) => {
  const { repo, ws } = makeRepo(t);
  const r = await runCodingCoordinatorCycle({
    root: repo, request: REQUEST, diffText: GOOD_DIFF, workspace: ws,
    runTests: true, authorizeDispatch: STUB_ALLOW,
    policyDispatch: {
      servingContext: 32768, hasCleanPassForTask: true,
      hostedRef: 'prov/free-x',
      hosting: { billingTier: 'FREE', costVerified: true, identityKnown: true, capabilityKnown: true, quotaExhausted: true },
    },
  });
  assert.equal(r.ok, false, JSON.stringify(stagesOf(r)));
  assert.equal(stagesOf(r).at(-1).stage, 'measured-gate');
  assert.equal(stagesOf(r).at(-1).reason, 'UNKNOWN_QUOTA_RISK');
});

test('WS695 supervisor trust marking: legacy labelled, production denied without policy', async (t) => {
  const mk = () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws695-sup-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const planPath = path.join(dir, 'plan.json');
    fs.writeFileSync(planPath, JSON.stringify({ items: [{ id: 'A', title: 'a', deps: [], priority: 'P1' }] }));
    return { dir, planPath };
  };
  const legacy = mk();
  const legacyCalls = [];
  const r1 = await runBacklogLoop({
    authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'WS695_STUB' }),
    allowLegacyExecutor: true,
    root: ROOT, stateDir: path.join(legacy.dir, 'state'), planPath: legacy.planPath, maxItemsPerCycle: 1, intervalMs: 10, maxCycles: 3,
    executor: async (item) => { legacyCalls.push(item.id); return { ok: true, version: 'cai-result-v1', evidence: [ws44Evidence('done:A')] }; },
  });
  assert.equal(r1.ok, true);
  assert.equal(r1.dispatchTrust, 'legacy-in-process');
  assert.deepEqual(legacyCalls, ['A'], 'legacy library compat: executor still runs, but is labelled');

  const prod = mk();
  const prodCalls = [];
  const r2 = await runBacklogLoop({
    authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'WS695_STUB' }),
    root: ROOT, stateDir: path.join(prod.dir, 'state'), planPath: prod.planPath, maxItemsPerCycle: 1, intervalMs: 10, maxCycles: 3,
    production: true,
    executor: async (item) => { prodCalls.push(item.id); return { ok: true, version: 'cai-result-v1', evidence: [ws44Evidence('done:A')] }; },
  });
  assert.equal(r2.ok, true);
  assert.equal(r2.dispatchTrust, 'policy-required-denied');
  assert.deepEqual(prodCalls, [], 'production loop without policy must not call the executor');
});

test('WS695 autonomous CLI: --no-policy without fixture flag is BLOCKED (exit 2)', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws695-cli-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const { repo } = (() => {
    const repoDir = path.join(dir, 'repo');
    fs.mkdirSync(path.join(repoDir, 'src'), { recursive: true });
    fs.writeFileSync(path.join(repoDir, 'src/calc.mjs'), CALC_SRC);
    return { repo: repoDir };
  })();
  const evDir = path.join(dir, 'evidence');
  fs.mkdirSync(evDir, { recursive: true });
  const evFile = (n) => { const p = path.join(evDir, n); fs.writeFileSync(p, `${n}\n`); return { path: `evidence/${n}`, sha256: shaFile(p) }; };
  const cap = (nm) => ({ name: nm, verified: true, evidence: evFile(`${nm}.txt`) });
  const entry = {
    provider: 'prov', model_id: 'free-x', model_version: '1.0.0', status: 'AVAILABLE', cost: 'FREE', context_limit: 128000,
    capabilities: [cap('read'), cap('write'), cap('test')],
  };
  const pins = [{ ref: 'prov/free-x', provider: 'prov', model_id: 'free-x', model_version: '1.0.0', fingerprint: fingerprintSharedEntry(entry), cost_source: 'fixture:ws695' }];
  const entriesFile = path.join(dir, 'entries.json');
  fs.writeFileSync(entriesFile, JSON.stringify({ entries: [entry], pins, evidenceRoot: dir }));
  const taskFile = path.join(dir, 'task.json');
  fs.writeFileSync(taskFile, JSON.stringify({ id: 'WS695-CLI', title: 'Fix add()', description: 'add returns a-b', files: ['src/calc.mjs'], testCommand: 'node --test tests/calc.test.mjs', acceptance: 'add(2,3)===5' }));
  const cli = path.join(ROOT, 'm0.5/project-control/autonomous-coding.mjs');
  const r = spawnSync(process.execPath, [cli, '--task', taskFile, '--root', repo, '--workspace', path.join(dir, 'ws'), '--model-ref', 'prov/free-x', '--snapshot-entries', entriesFile, '--no-policy'], { cwd: ROOT, encoding: 'utf8', timeout: 120000 });
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stdout, /BLOCKED.*allow-ungated-fixture/);
  assert.equal(fs.existsSync(path.join(dir, 'ws', 'autonomous-report.json')), false, 'no cycle may start');
});
