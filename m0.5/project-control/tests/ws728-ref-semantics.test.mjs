// CAI-WORK-728 (Provider Ref Semantics Verification): audits the live
// model-fallback plugin SOURCE for how refs are parsed, recognized and
// routed, then verifies per-ref evidence for every OpenRouter catalog
// ref. Conclusions are evidence-bound: exact routable membership or
// nothing. No alias is opened without proof; recovery via the Kilo
// route (WS727) remains the only sanctioned muse path. Sandbox only.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { buildUnifiedCatalog } from '../model-intelligence.mjs';
import { WORKER_PROFILES } from '../allocation-evaluation.mjs';
import {
  REF_CONTRACT_VERSION, PLUGIN_REF_ALIASES,
  classifyRef, resolvePluginRef, checkCandidateCompatibility,
} from '../provider-ref-contract.mjs';
import { runSandboxDispatch } from '../sandbox-allocation-adapter.mjs';
import { canonicalProtectedPresent, CANONICAL_SKIP_REASON } from './helpers/ws608-protected-fixture.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const PC = path.join(ROOT, 'm0.5/project-control');
const PLUGIN_DIR = path.join(os.homedir(), '.config/opencode/plugins/model-fallback');
const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const NOW = '2026-12-14T00:00:00Z';
const KILO_MUSE = 'kilo/meta/muse-ember-1.1:free';
const OPENROUTER_MUSE = 'openrouter/meta/muse-ember-1.1:free';
const OPENROUTER_REFS = [
  'openrouter/meta/muse-ember-1.1:free',
  'openrouter/nvidia/nemotron-3.5-lightning:free',
  'openrouter/nvidia/nemotron-3.5-super-vl:free',
  'openrouter/nvidia/nemotron-3-ultra-550b-a55b:free',
  'openrouter/nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free',
  'openrouter/google/gemma-4-26b-a4b-it:free',
  'openrouter/google/gemma-4-31b-it:free',
  'openrouter/liquid/lfm-3-1.7b:free',
  'openrouter/recursive/flint-v1.1:free',
];
const debugging = WORKER_PROFILES.find((p) => p.id === 'debugging');

function realCatalog() {
  return buildUnifiedCatalog({
    hosted: readJson(path.join(ROOT, 'reports/hosted-free-model-registry.json')).models,
    localIdentities: readJson(path.join(PC, 'local-models/local-model-identities.json')).identities,
    canonical: readJson(path.join(PC, 'local-models/operational-registry.json')).models,
  });
}
function liveConfig() {
  const p = path.join(PLUGIN_DIR, 'fallback-chain.json');
  return fs.existsSync(p) ? readJson(p) : null;
}
function routableKeys(cfg) {
  const key = (r) => (typeof r === 'string' && r.indexOf('/') > 0 ? r : null);
  return new Set([...(cfg.chain || []), ...(cfg.routing?.heavy || []), ...(cfg.routing?.light || [])].map(key).filter(Boolean));
}
const allow = async () => ({ decision: 'ALLOW', auditIntegrityOk: true });
const recorder = () => {
  const calls = [];
  const fn = async (arg) => { calls.push(arg); return { ok: true }; };
  return { calls, fn };
};

test('WS728 plugin source audit anchors: parseRef split, routableKeys construction, pinned-model semantics', () => {
  const pluginPath = path.join(PLUGIN_DIR, 'index.js');
  if (!fs.existsSync(pluginPath)) return; // same guard pattern as live-plugin hash checks
  const src = fs.readFileSync(pluginPath, 'utf8');
  // Provider identity = prefix before first '/', model identity = remainder.
  assert.match(src, /function parseRef\(ref\)/);
  assert.match(src, /providerID: ref\.slice\(0, i\)/);
  assert.match(src, /function refKey\(model\)/);
  // Recognition set = chain + routing heavy/light (exact strings).
  assert.match(src, /routableKeys/);
  assert.match(src, /manually pinned model/);
  // Default chain in code contains only ONE openrouter entry, a different model id.
  const idx = src.indexOf('const DEFAULT_CHAIN');
  assert.ok(idx > 0);
  const defs = src.slice(idx, idx + 1600);
  assert.match(defs, /"openrouter\/openrouter\/free"/);
  assert.equal(defs.includes('openrouter/meta/muse-ember-1.1:free'), false, 'DEFAULT_CHAIN must not contain the registry openrouter muse ref');
});

test('WS728 evidence matrix (live config): kilo VERIFIED_RECOGNIZED; all 9 openrouter refs UNVERIFIED', () => {
  const cfg = liveConfig();
  if (!cfg) return;
  const routable = routableKeys(cfg);
  const allLists = new Set([...(cfg.chain || []), ...(cfg.overflow || []), ...(cfg.bigContext || [])].filter((x) => typeof x === 'string'));
  // Kilo muse: exact member of both sets -> VERIFIED_RECOGNIZED by contract.
  assert.equal(routable.has(KILO_MUSE), true);
  assert.equal(allLists.has(KILO_MUSE), true);
  assert.equal(classifyRef(KILO_MUSE, { recognizedRefs: routable }).group, 'RECOGNIZED');
  // Every catalog openrouter ref: absent from routable AND from every list.
  for (const ref of OPENROUTER_REFS) {
    assert.equal(routable.has(ref), false, `${ref} must not be routable`);
    assert.equal(allLists.has(ref), false, `${ref} must not be in any plugin list`);
    assert.equal(classifyRef(ref, { recognizedRefs: routable }).group, 'UNRECOGNIZED', ref);
  }
  // The only openrouter entry the plugin knows is a DIFFERENT model id.
  assert.deepEqual([...routable].filter((r) => r.startsWith('openrouter/')), ['openrouter/openrouter/free']);
  assert.deepEqual({ ...PLUGIN_REF_ALIASES }, {}, 'no alias opened without evidence (B-726-1 pending)');
});

test('WS728 case 1+2+3: exact ref executes; model/provider expectation mismatches classify INCOMPATIBLE', async () => {
  const cfg = liveConfig();
  const cat = realCatalog();
  const ex = recorder();
  const set = cfg ? routableKeys(cfg) : new Set([KILO_MUSE]);
  const r = await runSandboxDispatch({ catalog: cat, task: debugging.task, workerId: 'debugging', authorizer: allow, executor: ex.fn, recognizedRefs: set, nowIso: NOW });
  assert.equal(r.stage, 'EXECUTED');
  assert.equal(ex.calls[0].pluginRef, KILO_MUSE);
  assert.equal(classifyRef(KILO_MUSE, { recognizedRefs: set, expectedModelId: 'meta/other:free' }).group, 'INCOMPATIBLE');
  assert.equal(classifyRef(KILO_MUSE, { recognizedRefs: set, expectedModelId: 'meta/other:free' }).reason, 'MODEL_ID_MISMATCH');
  assert.equal(classifyRef(OPENROUTER_MUSE, { recognizedRefs: set, expectedProvider: 'kilo' }).group, 'INCOMPATIBLE');
  assert.equal(classifyRef(OPENROUTER_MUSE, { recognizedRefs: set, expectedProvider: 'kilo' }).reason, 'PROVIDER_MISMATCH');
  // Cross-provider alias attempt is INCOMPATIBLE, never a rescue path.
  assert.equal(
    classifyRef(OPENROUTER_MUSE, { recognizedRefs: set, aliases: { [OPENROUTER_MUSE]: KILO_MUSE } }).group,
    'INCOMPATIBLE',
  );
});

test('WS728 case 4+5: quota/billing scope mismatch rows are INCOMPATIBLE at adapter gate', async () => {
  const cfg = liveConfig();
  if (!cfg) return;
  const set = routableKeys(cfg);
  const cat = realCatalog();
  const mut = (patch) => ({ ...cat, models: cat.models.map((m) => (m.ref === KILO_MUSE ? { ...m, ...patch } : m)) });
  const ex1 = recorder();
  const r1 = await runSandboxDispatch({ catalog: mut({ quota_scope: 'provider-pool:openrouter' }), task: debugging.task, workerId: 'debugging', authorizer: allow, executor: ex1.fn, recognizedRefs: set, nowIso: NOW });
  assert.equal(r1.stage, 'INCOMPATIBLE_REF');
  assert.equal(r1.compatibility.reason, 'QUOTA_SCOPE_MISMATCH');
  assert.equal(ex1.calls.length, 0);
  const ex2 = recorder();
  const r2 = await runSandboxDispatch({ catalog: mut({ billing_scope: 'local-compute' }), task: debugging.task, workerId: 'debugging', authorizer: allow, executor: ex2.fn, recognizedRefs: set, nowIso: NOW });
  assert.equal(r2.stage, 'INCOMPATIBLE_REF');
  assert.equal(r2.compatibility.reason, 'BILLING_SCOPE_MISMATCH');
  assert.equal(ex2.calls.length, 0);
  // Untouched rows remain compatible.
  assert.equal(checkCandidateCompatibility(cat.models.find((m) => m.ref === KILO_MUSE)).ok, true);
});

test('WS728 case 6: alias collision — two allocation refs to one plugin target resolve NEITHER', () => {
  const set = new Set(['acme/shared-plugin']);
  const aliases = { 'acme/m1-free': 'acme/shared-plugin', 'acme/m2-free': 'acme/shared-plugin' };
  for (const ref of ['acme/m1-free', 'acme/m2-free']) {
    const r = resolvePluginRef(ref, { recognizedRefs: set, aliases });
    assert.equal(r.recognized, false, ref);
    assert.equal(r.reason, 'ALIAS_COLLISION', ref);
    assert.equal(classifyRef(ref, { recognizedRefs: set, aliases }).group, 'INCOMPATIBLE', ref);
  }
  // Removing the collision restores clean alias resolution.
  const ok = resolvePluginRef('acme/m1-free', { recognizedRefs: set, aliases: { 'acme/m1-free': 'acme/shared-plugin' } });
  assert.equal(ok.recognized, true);
  assert.equal(ok.via, 'ALIAS');
});

test('WS728 case 7+8: unknown ref blocked; contract version mismatch dominates recognition', async () => {
  const cfg = liveConfig();
  const set = cfg ? routableKeys(cfg) : new Set([KILO_MUSE]);
  assert.equal(classifyRef('nosuch/model-x:free', { recognizedRefs: set }).group, 'UNRECOGNIZED');
  assert.equal(resolvePluginRef(KILO_MUSE, { recognizedRefs: set, contractVersion: 'v0' }).reason, 'CONTRACT_VERSION_MISMATCH');
  assert.equal(classifyRef(KILO_MUSE, { recognizedRefs: set, contractVersion: 'v0' }).group, 'INCOMPATIBLE');
  assert.equal(classifyRef(KILO_MUSE, { recognizedRefs: set, contractVersion: REF_CONTRACT_VERSION }).group, 'RECOGNIZED');
  const cat = realCatalog();
  const ex = recorder();
  const r = await runSandboxDispatch({
    catalog: cat, task: debugging.task, workerId: 'debugging', authorizer: allow, executor: ex.fn,
    recognizedRefs: set, contractVersion: 'cai-provider-ref-contract-v999', nowIso: NOW,
  });
  assert.equal(r.stage, 'UNRECOGNIZED_REF');
  assert.equal(r.recognition.reason, 'CONTRACT_VERSION_MISMATCH');
  assert.equal(ex.calls.length, 0);
});

test('WS728 case 9: recognition revoked between dispatches — recovery cannot resurrect it', async () => {
  const cfg = liveConfig();
  if (!cfg) return;
  const cat = realCatalog();
  const ex = recorder();
  const full = routableKeys(cfg);
  const r1 = await runSandboxDispatch({ catalog: cat, task: debugging.task, workerId: 'debugging', authorizer: allow, executor: ex.fn, recognizedRefs: full, nowIso: NOW });
  assert.equal(r1.stage, 'EXECUTED');
  assert.equal(ex.calls.length, 1);
  const revoked = new Set([...full].filter((x) => x !== KILO_MUSE));
  const r2 = await runSandboxDispatch({ catalog: cat, task: debugging.task, workerId: 'debugging', authorizer: allow, executor: ex.fn, recognizedRefs: revoked, nowIso: NOW });
  // Kilo primary now unrecognized; the only other muse route (openrouter)
  // is itself unrecognized — recovery has nowhere legal to land.
  assert.equal(r2.stage, 'UNRECOGNIZED_REF');
  assert.equal(r2.recovery.recovered, false);
  assert.equal(ex.calls.length, 1, 'revoked recognition must not produce another executor call');
});

test('WS728 case 10: adapter holds no recognition snapshot — same Set mutated between attempts is honored', async () => {
  const cfg = liveConfig();
  if (!cfg) return;
  const cat = realCatalog();
  const ex = recorder();
  const live = routableKeys(cfg); // same Set object across attempts
  const r1 = await runSandboxDispatch({ catalog: cat, task: debugging.task, workerId: 'debugging', authorizer: allow, executor: ex.fn, recognizedRefs: live, nowIso: NOW });
  assert.equal(r1.stage, 'EXECUTED');
  live.delete(KILO_MUSE); // simulate chain revocation in the caller's set
  const r2 = await runSandboxDispatch({ catalog: cat, task: debugging.task, workerId: 'debugging', authorizer: allow, executor: ex.fn, recognizedRefs: live, nowIso: NOW });
  assert.equal(r2.stage, 'UNRECOGNIZED_REF', 'retry must re-read recognition state, not a stale snapshot');
  assert.equal(ex.calls.length, 1);
  assert.equal(r2.allocation.authorization.decision, 'NOT_GRANTED', 'retry mints no authority');
});

test('WS728 governance: plugin/coordinator untouched; contract anchor updated; no mutation', (t) => {
  if (!canonicalProtectedPresent()) { t.skip(CANONICAL_SKIP_REASON); return; }
  assert.ok(sha(path.join(PC, 'coordinator.mjs')).startsWith('55737cb02f86'));
  assert.ok(sha(path.join(PC, 'controlled-executor.mjs')).startsWith('ce694f1e55cb'));
  assert.ok(sha(path.join(PC, 'model-allocation.mjs')).startsWith('bd1e3e2564ca'));
  assert.ok(sha(path.join(PC, 'allocation-reliability.mjs')).startsWith('6c9b2513ed8d'));
  assert.ok(sha(path.join(PC, 'provider-ref-contract.mjs')).startsWith('5925362153e6'), 'contract as extended by WS728 (alias collision)');  
  assert.ok(sha(path.join(PC, 'sandbox-allocation-adapter.mjs')).startsWith('ce4befcc809c'));
  assert.equal(sha(path.join(PC, 'TASK-LEDGER.json')), '3a2264198d514d9bf57efe03a8dde7a0390f738a9c7721bf75655c4e5b120391');
  assert.equal(sha(path.join(PC, '../approval-broker/src/lock.js')), 'c73c8b95c82f4cf963a952aa947dbd61fa73d607a02837f21ddb304b94da38c0');
  assert.equal(sha(path.join(PC, '../approval-broker/src/wal.js')), '4430dcde7be592b867ca89b27dce707754582172e8f52069c4af45c031091007');
  const live = path.join(os.homedir(), '.config/opencode/plugins/model-fallback/index.js');
  const chain = path.join(os.homedir(), '.config/opencode/plugins/model-fallback/fallback-chain.json');
  if (fs.existsSync(live)) assert.equal(sha(live), 'b297b1a5c7b5abca9b0dce5e5cd1f3c6fb19ad402956408f6cebe89ce1da3e02');
  if (fs.existsSync(chain)) assert.equal(sha(chain), '5f903747fdad4de1d30b902e2a85313a6d5be7d2813bc3a6c1e09a784d3bef43');
  assert.equal(fs.existsSync(path.join(os.homedir(), '.local/share/cai/experience')), false);
  const staged = spawnSync('git', ['diff', '--cached', '--name-only'], { cwd: ROOT, encoding: 'utf8' });
  assert.equal(staged.stdout.trim(), '');
});
