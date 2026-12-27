// WS689 (CAI-WORK-689 end-to-end policy audit): adversarial checks that
// dispatch paths cannot bypass the WS688 model policy — local context
// hard cap with estimator safety factor, hosted billing taxonomy at the
// coding-loop gate, and the stacked plugin billing-guard candidate
// (WS673A context guard + WS689 billing guard) on a COPY of the live
// plugin. Live plugin/config are only read; no inference, no benchmark.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { evaluateLocalLastResort, classifyModelUnknown } from '../local-resource-policy.mjs';
import { runCodingCoordinatorCycle } from '../local-coding-loop.mjs';

// WS774: prefer the live plugin; fall back to the tracked vendor copy
// so clean clones/CI run these tests instead of skipping them.
const PLUGIN_DIR_WS774 = (() => {
  const live = path.join(os.homedir(), '.config/opencode/plugins/model-fallback');
  if (fs.existsSync(path.join(live, 'index.js'))) return live;
  return path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../../vendor-model-fallback');
})();




const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../..');
const PLUGIN_SRC = path.join(PLUGIN_DIR_WS774, 'index.js');
const PATCH_673A = path.join(ROOT, 'm0.5/project-control/patches/ws673a-context-budget-guard.patch');
const PATCH_689 = path.join(ROOT, 'm0.5/project-control/patches/ws689-hosted-billing-guard.patch');
const shaFile = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');

test('WS689 local estimator safety: caller estimate inflated 1.25x before budget check', () => {
  // Raw 3000 tokens fits the 3468 usable budget at face value, but with
  // the estimator safety factor it is 3750 > 3468 → must deny.
  const inflated = evaluateLocalLastResort({ taskType: 'READ', estimateTokens: 3000, modelId: 'qwen2.5-coder-3b', memAvailableMiB: 13000 });
  assert.equal(inflated.ok, false, JSON.stringify(inflated));
  assert.equal(inflated.code, 'LOCAL_TASK_TOO_LARGE');
  assert.equal(inflated.accounting.effective_estimate, 3750);
  const fits = evaluateLocalLastResort({ taskType: 'READ', estimateTokens: 2700, modelId: 'qwen2.5-coder-3b', memAvailableMiB: 13000 });
  assert.equal(fits.ok, true, JSON.stringify(fits));
  assert.equal(fits.accounting.effective_estimate, 3375);
});

test('WS689 billing taxonomy edges: empty hosting fails closed, escalation denies even when FREE', () => {
  assert.equal(classifyModelUnknown({}).code, 'UNKNOWN_BILLING');
  assert.equal(classifyModelUnknown({ billingTier: 'FREE', costVerified: true, mayEscalateToPaid: true }).code, 'UNKNOWN_QUOTA_RISK');
  assert.equal(classifyModelUnknown({ billingTier: 'free', costVerified: true, identityKnown: false }).ok, true, 'case-insensitive tier');
});

// Minimal coding-loop fixture (ws657 shape).
const CALC_SRC = 'export function add(a, b) { return a - b; }\n';
const CALC_TEST = [
  "import test from 'node:test';", "import assert from 'node:assert/strict';",
  "import { add } from '../src/calc.mjs';", "test('add', () => { assert.equal(add(2, 3), 5); });", '',
].join('\n');
const GOOD_DIFF = [
  'diff --git a/src/calc.mjs b/src/calc.mjs', '--- a/src/calc.mjs', '+++ b/src/calc.mjs',
  '@@ -1 +1 @@', '-export function add(a, b) { return a - b; }', '+export function add(a, b) { return a + b; }', '',
].join('\n');
const REQUEST = { id: 'WS689-1', title: 'Fix add() bug', description: 'add(a,b) must return a+b.', files: ['src/calc.mjs'], testCommand: 'node --test tests/calc.test.mjs' };
const STUB_ALLOW = async () => ({ decision: 'ALLOW', reason: 'WS689_TEST_STUB' });

function makeRepo(t) {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'ws689-repo-'));
  t.after(() => fs.rmSync(repo, { recursive: true, force: true }));
  fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
  fs.mkdirSync(path.join(repo, 'tests'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'src/calc.mjs'), CALC_SRC);
  fs.writeFileSync(path.join(repo, 'tests/calc.test.mjs'), CALC_TEST);
  fs.writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ name: 'ws689-fixture', type: 'module', private: true }) + '\n');
  const env = { ...process.env, HOME: repo };
  const git = (a) => spawnSync('git', a, { cwd: repo, encoding: 'utf8', timeout: 60000, env });
  git(['init', '-q', '-b', 'main']); git(['config', 'user.email', 't@t.local']); git(['config', 'user.name', 't']);
  git(['add', '-A']); git(['commit', '-qm', 'base']);
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'ws689-ws-'));
  t.after(() => fs.rmSync(ws, { recursive: true, force: true }));
  return { repo, ws };
}
const stagesOf = (r) => r.report?.stages ?? r.stages;

test('WS689 loop adversarial: huge diff cannot sneak past local 8192 budget via small files', async (t) => {
  const { repo, ws } = makeRepo(t);
  const hugeDiff = GOOD_DIFF + ('+' + 'x'.repeat(120) + '\n').repeat(400);
  const r = await runCodingCoordinatorCycle({
    root: repo, request: REQUEST, diffText: hugeDiff, workspace: ws,
    runTests: true, authorizeDispatch: STUB_ALLOW,
    policyDispatch: { servingContext: 8192, hasCleanPassForTask: true, modelId: 'qwen2.5-coder-3b', memAvailableMiB: 13000 },
  });
  assert.equal(r.ok, false, JSON.stringify(stagesOf(r)));
  assert.equal(stagesOf(r).at(-1).stage, 'measured-gate');
  assert.equal(stagesOf(r).at(-1).reason, 'LOCAL_TASK_TOO_LARGE');
  assert.equal(fs.existsSync(path.join(ws, 'TASK-LEDGER.json')), false);
});

test('WS689 loop adversarial: hostedRef without hosting proof denies UNKNOWN_BILLING', async (t) => {
  const { repo, ws } = makeRepo(t);
  const r = await runCodingCoordinatorCycle({
    root: repo, request: REQUEST, diffText: GOOD_DIFF, workspace: ws,
    runTests: true, authorizeDispatch: STUB_ALLOW,
    policyDispatch: { servingContext: 32768, hasCleanPassForTask: true, hostedRef: 'prov/mystery' },
  });
  assert.equal(r.ok, false);
  assert.equal(stagesOf(r).at(-1).stage, 'measured-gate');
  assert.equal(stagesOf(r).at(-1).reason, 'UNKNOWN_BILLING');
});

// ---------- plugin billing-guard candidate (stacked on WS673A) ----------

async function loadPatchedPlugin(t, chain) {
  if (!fs.existsSync(PLUGIN_SRC)) { t.skip('model-fallback plugin not present'); return null; }
  if (!fs.existsSync(PATCH_673A) || !fs.existsSync(PATCH_689)) { t.skip('candidate patches not present'); return null; }
  const liveBefore = shaFile(PLUGIN_SRC);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws689-plugin-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.copyFileSync(PLUGIN_SRC, path.join(dir, 'index.js'));
  fs.writeFileSync(path.join(dir, 'package.json'), '{"type":"module"}\n'); // WS774: plugin index.js is ESM; Node 18 needs explicit type
  for (const p of [PATCH_673A, PATCH_689]) {
    const applied = spawnSync('patch', ['-p1', '--forward', '-i', p], { cwd: dir, encoding: 'utf8' });
    assert.equal(applied.status, 0, `stacked patch ${path.basename(p)} must apply: ${applied.stdout}${applied.stderr}`);
  }
  assert.equal(shaFile(PLUGIN_SRC), liveBefore, 'live plugin must be untouched');
  fs.writeFileSync(path.join(dir, 'fallback-chain.json'), JSON.stringify(chain, null, 2));
  const plugin = (await import(path.join(dir, 'index.js'))).default;
  const handlers = {};
  const switches = [];
  const ctx = {
    options: {
      embedding: { enabled: false, autoStart: false },
      loadBalancing: { enabled: false },
      sharedCore: { enabled: false },
      billingGuard: chain.billingGuard,
      statusFile: path.join(dir, 'status.json'),
      profilesFile: path.join(dir, 'model-profiles.json'),
    },
    session: {
      hook: async (name, fn) => { handlers[name] = fn; return { dispose: async () => {} }; },
      get: async () => null,
      switchModel: async ({ model }) => { switches.push(`${model.providerID}/${model.id}`); },
      prompt: async () => {},
      context: async () => [],
    },
    tool: { hook: async (name, fn) => { handlers[`tool:${name}`] = fn; return { dispose: async () => {} }; } },
    event: { subscribe: async function* () { return; } },
  };
  const dispose = await plugin.setup(ctx);
  t.after(() => { try { dispose?.(); } catch {} });
  assert.ok(dispose.__test, 'plugin must expose __test');
  return { T: dispose.__test, handlers, switches, dir };
}

const LOCAL = 'llama-local/qwen2.5-0.5b-instruct-q4km';
function pluginChain(billingGuard) {
  return {
    chain: ['prov/current', 'prov/paid-x', 'prov/free-unknown', LOCAL],
    overflow: ['prov/ovf-paid'],
    bigContext: ['prov/big-paid'],
    routing: { enabled: false },
    maxSwitchesPerPrompt: 3,
    embedding: { enabled: false, autoStart: false },
    loadBalancing: { enabled: false },
    loopGuard: { enabled: false },
    sharedCore: { enabled: false },
    billingGuard,
  };
}

test('WS689 plugin billing guard: PAID/unknown-billing refs denied, FREE-verified unknown identity allowed', async (t) => {
  const h = await loadPatchedPlugin(t, pluginChain({ enabled: true, freeRefs: ['prov/free-unknown'] }));
  if (!h) return;
  const { T, handlers } = h;
  // Preflight level (small measured context so the context gate passes):
  assert.match(T.preflightRejectReason('prov/paid-x', 100) || '', /^billing UNKNOWN_BILLING/);
  assert.equal(String(T.preflightRejectReason('prov/free-unknown', 100) || '').includes('billing'), false, 'listed FREE ref (identity unknown) must pass billing');
  assert.equal(String(T.preflightRejectReason(LOCAL, 100) || '').includes('billing'), false, 'local refs are never billing-rejected');

  // End-to-end pick: measured small context; free-unknown has a verified
  // profile cap so it is pickable; paid-x must never be chosen.
  T.profileOf('prov/free-unknown').contextTokens = 128000;
  await handlers.prompt({ sessionID: 'p1', prompt: { text: 'hi', files: [] }, model: { providerID: 'prov', id: 'current' } });
  await handlers.context({ sessionID: 'p1', messages: [{ role: 'user', content: 'small prompt' }] });
  const pick = T.pickNext('p1', 'prov/current', {});
  assert.equal(pick.key, 'prov/free-unknown', JSON.stringify(pick));
  assert.match(pick.skippedBilling?.reason || '', /UNKNOWN_BILLING/);
});

test('WS689 plugin billing guard disabled: legacy behaviour unchanged (no billing denial)', async (t) => {
  const h = await loadPatchedPlugin(t, pluginChain({ enabled: false, freeRefs: [] }));
  if (!h) return;
  const { T } = h;
  const reason = T.preflightRejectReason('prov/paid-x', 100);
  assert.equal((reason || '').includes('billing'), false, `disabled guard must not deny on billing, got ${reason}`);
});
