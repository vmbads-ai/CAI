// WS699 (CAI-WORK-699 plugin activation readiness): end-to-end FREE
// routing verification on an ISOLATED COPY of the live plugin with the
// prepared candidate configuration (WS673A + WS689 stacked, freeRefs =
// the registry-verified pool incl. Owner-attested freellmapi/auto).
// The live plugin/config are only read; nothing is applied to them.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { deriveRefDispatchPolicy, evaluateDispatchBoundary, verifiedFreeRefsFromRegistry } from '../local-resource-policy.mjs';
import { privateTreePresent, PRIVATE_TREE_SKIP_REASON } from './helpers/ws608-protected-fixture.mjs';

// WS774: prefer the live plugin; fall back to the tracked vendor copy
// so clean clones/CI run these tests instead of skipping them.
const PLUGIN_DIR_WS774 = (() => {
  const live = path.join(os.homedir(), '.config/opencode/plugins/model-fallback');
  if (fs.existsSync(path.join(live, 'index.js'))) return live;
  return path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../../vendor-model-fallback');
})();




const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const PLUGIN_DIR = PLUGIN_DIR_WS774;
const PLUGIN_SRC = path.join(PLUGIN_DIR, 'index.js');
const LIVE_CHAIN = path.join(PLUGIN_DIR, 'fallback-chain.json');
const PATCH_673A = path.join(ROOT, 'm0.5/project-control/patches/ws673a-context-budget-guard.patch');
const PATCH_689 = path.join(ROOT, 'm0.5/project-control/patches/ws689-hosted-billing-guard.patch');
// WS801: single source of truth is vendor-model-fallback/plugin-pin.json.
const PLUGIN_PIN = JSON.parse(fs.readFileSync(path.join(ROOT, 'vendor-model-fallback/plugin-pin.json'), 'utf8'));
const LIVE_SHA256 = PLUGIN_PIN.files['index.js'];
const LIVE_CHAIN_SHA256 = PLUGIN_PIN.files['fallback-chain.json'];
const STACKED_SHA256 = '5ee6aafc616db6bd33f0908dbf5e03ce6e8421d3b1ffbdd1ad68ede950c8cae4';
const CANDIDATE_CHAIN_SHA256 = '794d1bc6fc6e8e5786f2b6ee122a3847954e810a3fc4f1d86b5d83ba3fb392a7';
const AUTO = 'freellmapi/auto';
const LOCAL = 'llama-local/qwen2.5-0.5b-instruct-q4km';
const shaFile = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');

let dir = null;
let candidateChain = null;
let freeRefs = null;

async function loadStacked(t, chain) {
  fs.writeFileSync(path.join(dir, 'fallback-chain.json'), JSON.stringify(chain, null, 2));
  const plugin = (await import(pathToFileURL(path.join(dir, 'index.js')).href + `?v=${Math.random()}`)).default;
  const handlers = {};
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
      switchModel: async () => {},
      prompt: async () => {},
      context: async () => [],
    },
    tool: { hook: async (name, fn) => { handlers[`tool:${name}`] = fn; return { dispose: async () => {} }; } },
    event: { subscribe: async function* () { return; } },
  };
  const dispose = await plugin.setup(ctx);
  t.after(() => { try { dispose?.(); } catch {} });
  assert.ok(dispose.__test, 'plugin must expose __test');
  return { T: dispose.__test, handlers };
}

function smallChain(refs) {
  return {
    chain: refs,
    overflow: ['prov/ovf-unlisted'],
    bigContext: ['prov/big-unlisted'],
    routing: { enabled: false },
    maxSwitchesPerPrompt: 3,
    embedding: { enabled: false, autoStart: false },
    loadBalancing: { enabled: false },
    loopGuard: { enabled: false },
    sharedCore: { enabled: false },
    billingGuard: { enabled: true, freeRefs },
  };
}

async function primeSession(handlers, sessionID, text = 'small prompt') {
  await handlers.prompt({ sessionID, prompt: { text: 'hi', files: [] }, model: { providerID: 'prov', id: 'current' } });
  await handlers.context({ sessionID, messages: [{ role: 'user', content: text }] });
}

before(() => {
  if (!fs.existsSync(PLUGIN_SRC) || !fs.existsSync(LIVE_CHAIN)) return; // clean clone/CI: live plugin is developer-local; tests skip below
  if (privateTreePresent()) assert.equal(shaFile(PLUGIN_SRC), LIVE_SHA256, 'live plugin identity must match the WS697 baseline');
  assert.equal(shaFile(LIVE_CHAIN), LIVE_CHAIN_SHA256, 'live chain must be untouched');
  // Candidate config: live chain + billingGuard with the registry-verified
  // pool (incl. the WS698 Owner-attested meta-router). Written only to the
  // isolated temp dir — never to the live config directory.
  const registry = JSON.parse(fs.readFileSync(path.join(ROOT, 'reports/hosted-free-model-registry.json'), 'utf8'));
  freeRefs = verifiedFreeRefsFromRegistry(registry);
  candidateChain = JSON.parse(fs.readFileSync(LIVE_CHAIN, 'utf8'));
  candidateChain.billingGuard = { enabled: true, freeRefs };
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws699-plugin-'));
  fs.writeFileSync(path.join(dir, 'fallback-chain.candidate.json'), JSON.stringify(candidateChain, null, 2) + '\n');
  if (privateTreePresent()) assert.equal(shaFile(path.join(dir, 'fallback-chain.candidate.json')), CANDIDATE_CHAIN_SHA256,
    'candidate chain bytes must match the prepared activation artifact');
  fs.copyFileSync(PLUGIN_SRC, path.join(dir, 'index.js'));
  fs.writeFileSync(path.join(dir, 'package.json'), '{"type":"module"}\n'); // WS774: plugin index.js is ESM; Node 18 needs explicit type
  for (const p of [PATCH_673A, PATCH_689]) {
    const applied = spawnSync('patch', ['-p1', '--forward', '-i', p], { cwd: dir, encoding: 'utf8' });
    assert.equal(applied.status, 0, `stacked patch ${path.basename(p)} must apply: ${applied.stdout}${applied.stderr}`);
  }
  if (privateTreePresent()) assert.equal(shaFile(path.join(dir, 'index.js')), STACKED_SHA256);
  assert.equal(spawnSync(process.execPath, ['--check', path.join(dir, 'index.js')], { encoding: 'utf8' }).status, 0);
});

after(() => {
  if (dir) fs.rmSync(dir, { recursive: true, force: true });
});

test('WS699 candidate config: attested auto in freeRefs, sharedCore off, local last', (t) => {
  if (!fs.existsSync(PLUGIN_SRC)) { t.skip('live plugin not present'); return; }
  assert.ok(freeRefs.includes(AUTO), 'freeRefs must include freellmapi/auto (OWNER_ATTESTED_FREE, WS698)');
  assert.equal(freeRefs.length, 17);
  assert.equal(candidateChain.sharedCore.enabled, false);
  assert.equal(candidateChain.billingGuard.enabled, true);
  const main = candidateChain.chain;
  const firstLocal = main.findIndex(r => r.startsWith('llama-local/'));
  assert.ok(firstLocal > 0, 'live chain carries local refs');
  assert.ok(main.slice(firstLocal).every(r => r.startsWith('llama-local/')), 'local CPU/RAM stays the last-resort tail of the chain');
  assert.ok(!candidateChain.chain.includes(AUTO) || main.indexOf(AUTO) < firstLocal);
});

test('WS699 E2E billing: attested auto selectable; UNKNOWN/PAID-shaped refs DENY forever', async (t) => {
  if (!fs.existsSync(PLUGIN_SRC)) { t.skip('live plugin not present'); return; }
  const refs = ['prov/current', AUTO, 'prov/paid-x', 'google/gemini-3.5-flash', LOCAL];
  const h = await loadStacked(t, smallChain(refs));
  assert.equal(String(h.T.preflightRejectReason(AUTO, 100) || '').includes('billing'), false,
    'OWNER_ATTESTED_FREE ref must pass the billing gate as a freeRefs member');
  assert.match(h.T.preflightRejectReason('prov/paid-x', 100) || '', /^billing UNKNOWN_BILLING/);
  assert.match(h.T.preflightRejectReason('google/gemini-3.5-flash', 100) || '', /^billing UNKNOWN_BILLING/,
    'a non-listed PAID-shaped ref is denied the same way — the guard never routes to paid');

  h.T.profileOf(AUTO).contextTokens = 64000;
  await primeSession(h.handlers, 'w699a');
  const pick = h.T.pickNext('w699a', 'prov/current', {});
  assert.equal(pick.key, AUTO, JSON.stringify(pick));
  assert.match(pick.skippedBilling?.reason || '', /UNKNOWN_BILLING/);
});

test('WS699 E2E quota: exhausted attested ref falls to the next verified FREE, never to paid', async (t) => {
  if (!fs.existsSync(PLUGIN_SRC)) { t.skip('live plugin not present'); return; }
  const OTHER = 'openrouter/meta/muse-ember-1.1:free'; // also in freeRefs
  const h = await loadStacked(t, smallChain(['prov/current', AUTO, OTHER, 'prov/paid-x']));
  const prof = h.T.profileOf(AUTO);
  prof.contextTokens = 64000;
  prof.quotaTokensCap = 100;
  prof.tokensUsedWindow = 99;
  assert.match(h.T.preflightRejectReason(AUTO, 100) || '', /quota/i);
  h.T.profileOf(OTHER).contextTokens = 128000;
  await primeSession(h.handlers, 'w699b');
  const pick = h.T.pickNext('w699b', 'prov/current', {});
  assert.equal(pick.key, OTHER, `quota-exhausted auto must yield to next verified FREE: ${JSON.stringify(pick)}`);
});

test('WS699 E2E context: request above the window is never dispatched to that model', async (t) => {
  if (!fs.existsSync(PLUGIN_SRC)) { t.skip('live plugin not present'); return; }
  const h = await loadStacked(t, smallChain(['prov/current', AUTO]));
  h.T.profileOf(AUTO).contextTokens = 4096;
  const reason = h.T.preflightRejectReason(AUTO, 20000) || '';
  assert.match(reason, /^context /);
  await primeSession(h.handlers, 'w699c', 'x'.repeat(40000));
  const pick = h.T.pickNext('w699c', 'prov/current', {});
  assert.notEqual(pick.key, AUTO, JSON.stringify(pick));
  assert.equal(pick.model, null, 'only candidate too small => UNAVAILABLE, not a silent dispatch');
});

test('WS699 E2E no suitable FREE => UNAVAILABLE (null), no paid fallback invented', async (t) => {
  if (!fs.existsSync(PLUGIN_SRC)) { t.skip('live plugin not present'); return; }
  const h = await loadStacked(t, { ...smallChain(['prov/current', 'prov/paid-x']), billingGuard: { enabled: true, freeRefs: [] } });
  h.T.profileOf('prov/paid-x').contextTokens = 128000;
  await primeSession(h.handlers, 'w699d');
  const pick = h.T.pickNext('w699d', 'prov/current', {});
  assert.equal(pick.model, null, JSON.stringify(pick));
  assert.ok(pick.skippedBilling, 'denial must be recorded');
});

test('WS699 repo-side routing: attested auto passes boundary; quota/context still deny', () => {
  const entry = {
    provider: 'freellmapi', model_id: 'auto', model_version: '1.0.0', status: 'AVAILABLE', cost: 'FREE',
    context_limit: 64000, capabilities: [], billing_status: 'OWNER_ATTESTED_FREE', approval_source: 'OWNER', paid_fallback_allowed: false,
  };
  const drv = deriveRefDispatchPolicy({ ref: AUTO, entries: [entry], pins: [{ ref: AUTO, cost_source: 'OWNER_ATTESTED_FREE:WS698' }] });
  assert.equal(drv.ok, true);
  const ok = evaluateDispatchBoundary({ taskType: 'CODING', estimateTokens: 500, model: AUTO, hosting: drv.policy.hosting, servingContext: 64000, hasCleanPassForTask: true });
  assert.equal(ok.ok, true, 'attested meta-router must be dispatchable when sized');
  const quota = evaluateDispatchBoundary({ taskType: 'CODING', estimateTokens: 500, model: AUTO, hosting: { ...drv.policy.hosting, quotaExhausted: true }, servingContext: 64000, hasCleanPassForTask: true });
  assert.equal(quota.ok, false);
  assert.equal(quota.code, 'UNKNOWN_QUOTA_RISK');
  const big = evaluateDispatchBoundary({ taskType: 'CODING', estimateTokens: 200000, model: AUTO, hosting: drv.policy.hosting, servingContext: 64000, hasCleanPassForTask: true });
  assert.equal(big.ok, false, 'oversized request must not dispatch');
});

test('WS699 rollback rehearsal on copy + live untouched invariant', () => {
  if (!fs.existsSync(PLUGIN_SRC)) return;
  const rb = fs.mkdtempSync(path.join(os.tmpdir(), 'ws699-rollback-'));
  try {
    fs.copyFileSync(PLUGIN_SRC, path.join(rb, 'index.js'));
    fs.writeFileSync(path.join(rb, 'package.json'), '{"type":"module"}\n'); // WS774: plugin index.js is ESM; Node 18 needs explicit type
    for (const p of [PATCH_673A, PATCH_689]) {
      assert.equal(spawnSync('patch', ['-p1', '--forward', '-i', p], { cwd: rb, encoding: 'utf8' }).status, 0);
    }
    if (privateTreePresent()) assert.equal(shaFile(path.join(rb, 'index.js')), STACKED_SHA256);
    for (const p of [PATCH_689, PATCH_673A]) {
      assert.equal(spawnSync('patch', ['-p1', '-R', '--forward', '-i', p], { cwd: rb, encoding: 'utf8' }).status, 0);
    }
    assert.equal(shaFile(path.join(rb, 'index.js')), shaFile(PLUGIN_SRC), 'rollback restores live bytes exactly');
  } finally {
    fs.rmSync(rb, { recursive: true, force: true });
  }
  if (privateTreePresent()) {
    assert.equal(shaFile(PLUGIN_SRC), LIVE_SHA256);
    assert.equal(shaFile(LIVE_CHAIN), LIVE_CHAIN_SHA256);
  }
});

test('WS699 dispatch-path audit anchors: repo spawn sites stay boundary-guarded', () => {
  const auto = fs.readFileSync(path.join(ROOT, 'm0.5/project-control/autonomous-coding.mjs'), 'utf8');
  assert.equal([...auto.matchAll(/spawnSync\('opencode'/g)].length, 3);
  assert.ok([...auto.matchAll(/dispatchBoundaryDeny\(ref, dispatchPolicy/g)].length >= 3);
  const runner = fs.readFileSync(path.join(ROOT, 'm0.5/project-control/cai-runner.mjs'), 'utf8');
  assert.match(runner, /evaluateDispatchBoundary|wrapExecutorWithDispatchPolicy/);
  const sup = fs.readFileSync(path.join(ROOT, 'm0.5/project-control/cai-supervisor.mjs'), 'utf8');
  assert.match(sup, /allowLegacyExecutor/, 'legacy supervisor path stays explicit opt-out only');
  assert.match(sup, /dispatchTrust/, 'trust marking must remain in reports');
});