// CAI-WORK-726 (Provider Ref Recognition Contract): closes B-725-1.
// Pins the exact-match recognition contract between allocation refs and
// the plugin chain vocabulary: model identity vs provider route identity
// kept distinct, explicit same-provider aliases only, no fuzzy matching,
// unrecognized refs blocked before the executor, quota/billing scopes
// never rewritten by resolution. Live-chain anchors are drift guards:
// if the Owner changes the plugin chain, these tests fail loudly for
// contract review. Sandbox only; no dispatch, no inference.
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
  splitRefIdentity, resolvePluginRef, checkAllocationRecognition,
} from '../provider-ref-contract.mjs';
import { runSandboxDispatch } from '../sandbox-allocation-adapter.mjs';
import { canonicalProtectedPresent, CANONICAL_SKIP_REASON } from './helpers/ws608-protected-fixture.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const PC = path.join(ROOT, 'm0.5/project-control');
const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const NOW = '2026-12-14T00:00:00Z';
const coding = WORKER_PROFILES.find((p) => p.id === 'coding-patch');
const debugging = WORKER_PROFILES.find((p) => p.id === 'debugging');
const KILO_MUSE = 'kilo/meta/muse-ember-1.1:free';
const OPENROUTER_MUSE = 'openrouter/meta/muse-ember-1.1:free';

function realCatalog() {
  return buildUnifiedCatalog({
    hosted: readJson(path.join(ROOT, 'reports/hosted-free-model-registry.json')).models,
    localIdentities: readJson(path.join(PC, 'local-models/local-model-identities.json')).identities,
    canonical: readJson(path.join(PC, 'local-models/operational-registry.json')).models,
  });
}
function liveChainRefs() {
  const p = path.join(os.homedir(), '.config/opencode/plugins/model-fallback/fallback-chain.json');
  if (!fs.existsSync(p)) return null;
  const cfg = readJson(p);
  return new Set([...(cfg.chain || []), ...(cfg.overflow || []), ...(cfg.bigContext || [])].filter((x) => typeof x === 'string'));
}
function hostedEntry(over = {}) {
  return {
    ref: 'acme/coder-x', provider: 'acme', upstream_model_id: 'coder-x',
    cost_status: 'FREE_TIER_VERIFIED', status: null, tool_calling: true,
    context_limit: 128000,
    capability_evidence: { verified_capabilities_from_benchmark: ['read', 'write', 'test'], clean_tasks: ['CODING'] },
    benchmark_history: { runs: 10, clean_passes: 9 },
    evidence_at: '2026-12-01T00:00:00Z', stale_after_days: 365,
    ...over,
  };
}
function localIdentity() {
  return {
    ref: 'llama-local/tiny-1b', provider: 'llama-local', model_id: 'tiny-1b',
    alias: { runtime_model_id: 'tiny:1b' }, cost_status: 'FREE',
    classification: 'IMMUTABLE_IDENTITY_VERIFIED', version: 'sha256-' + 'b'.repeat(64),
    context_limit: 8192, tool_calling_declared: true, checked_at: '2026-12-01T00:00:00Z',
  };
}
function canonicalLocal() {
  return {
    provider: 'llama-local', model_id: 'tiny-1b', model_version: 'sha256-' + 'b'.repeat(64),
    status: 'AVAILABLE', cost: 'FREE', context_limit: 8192, tool_calling: true,
    capabilities: [
      { name: 'read', verified: true, evidence: { path: 'evidence/t.txt', sha256: 'c'.repeat(64) } },
      { name: 'write', verified: true, evidence: { path: 'evidence/t.txt', sha256: 'c'.repeat(64) } },
      { name: 'test', verified: true, evidence: { path: 'evidence/t.txt', sha256: 'c'.repeat(64) } },
      { name: 'report', verified: true, evidence: { path: 'evidence/t.txt', sha256: 'c'.repeat(64) } },
    ],
  };
}
const allow = async () => ({ decision: 'ALLOW', auditIntegrityOk: true });
const recorder = () => {
  const calls = [];
  const fn = async (arg) => { calls.push(arg); return { ok: true }; };
  return { calls, fn };
};

test('WS726 contract module: versioned, frozen empty aliases, pure (no fs/dispatch surfaces)', () => {
  assert.equal(REF_CONTRACT_VERSION, 'cai-provider-ref-contract-v1');
  assert.deepEqual({ ...PLUGIN_REF_ALIASES }, {});
  assert.equal(Object.isFrozen(PLUGIN_REF_ALIASES), true);
  const src = fs.readFileSync(path.join(PC, 'provider-ref-contract.mjs'), 'utf8');
  for (const banned of ["node:fs", 'spawn(', "from 'node:child_process'", 'fetch(', 'writeFileSync', 'board.claim']) {
    assert.equal(src.includes(banned), false, `contract module must not contain ${banned}`);
  }
});

test('WS726 identity split: same model identity, distinct provider route identities (never merged)', () => {
  const k = splitRefIdentity(KILO_MUSE);
  const o = splitRefIdentity(OPENROUTER_MUSE);
  assert.equal(k.modelId, 'meta/muse-ember-1.1:free');
  assert.equal(o.modelId, 'meta/muse-ember-1.1:free');
  assert.equal(k.provider, 'kilo');
  assert.equal(o.provider, 'openrouter');
  assert.notEqual(k.provider, o.provider);
  for (const bad of [null, undefined, 42, '', 'noslash', '/x', 'x/', {}]) {
    assert.equal(splitRefIdentity(bad), null, String(bad));
  }
  // Resolution never merges routes: openrouter ref resolves NONE or to an
  // openrouter target — never to the kilo ref.
  const set = new Set([KILO_MUSE]);
  const r = resolvePluginRef(OPENROUTER_MUSE, { recognizedRefs: set });
  assert.equal(r.recognized, false);
  assert.notEqual(r.pluginRef, KILO_MUSE);
});

test('WS726 exact-match only: no fuzzy, case, whitespace, or prefix recognition', () => {
  const set = new Set([KILO_MUSE]);
  const ok = resolvePluginRef(KILO_MUSE, { recognizedRefs: set });
  assert.deepEqual({ rec: ok.recognized, via: ok.via, ref: ok.pluginRef }, { rec: true, via: 'IDENTITY', ref: KILO_MUSE });
  for (const variant of [
    'KILO/meta/muse-ember-1.1:free',
    'kilo/meta/muse-ember-1.1:free ',
    ' kilo/meta/muse-ember-1.1:free',
    'kilo/meta/muse-ember-1.1',
    'kilo/meta/muse-ember-1.1:free/extra',
    'kilo',
  ]) {
    const r = resolvePluginRef(variant, { recognizedRefs: set });
    assert.equal(r.recognized, false, JSON.stringify(variant));
    assert.equal(r.via, 'NONE');
  }
  // Malformed inputs resolve NONE instead of throwing.
  for (const bad of [null, undefined, 42, {}, []]) {
    assert.equal(resolvePluginRef(bad, { recognizedRefs: set }).reason, 'INVALID_REF', String(bad));
  }
  assert.equal(resolvePluginRef(KILO_MUSE, { recognizedRefs: null }).reason, 'NO_RECOGNITION_SET');
  assert.equal(resolvePluginRef(KILO_MUSE, {}).reason, 'NO_RECOGNITION_SET');
});

test('WS726 alias rules: same-provider explicit alias only; cross-provider forbidden', () => {
  const set = new Set(['acme/m1-plugin', KILO_MUSE]);
  const good = resolvePluginRef('acme/m1-free', { recognizedRefs: set, aliases: { 'acme/m1-free': 'acme/m1-plugin' } });
  assert.deepEqual({ rec: good.recognized, via: good.via, ref: good.pluginRef }, { rec: true, via: 'ALIAS', ref: 'acme/m1-plugin' });
  const cross = resolvePluginRef(OPENROUTER_MUSE, { recognizedRefs: set, aliases: { [OPENROUTER_MUSE]: KILO_MUSE } });
  assert.equal(cross.recognized, false);
  assert.equal(cross.reason, 'ALIAS_CROSS_PROVIDER_FORBIDDEN');
  const ghost = resolvePluginRef('acme/m1-free', { recognizedRefs: set, aliases: { 'acme/m1-free': 'acme/ghost' } });
  assert.equal(ghost.reason, 'ALIAS_TARGET_UNRECOGNIZED');
  const malformed = resolvePluginRef('acme/m1-free', { recognizedRefs: set, aliases: { 'acme/m1-free': 'noslash' } });
  assert.equal(malformed.reason, 'ALIAS_INVALID');
  // Default (empty) alias table: openrouter muse stays unrecognized.
  assert.equal(resolvePluginRef(OPENROUTER_MUSE, { recognizedRefs: set }).reason, 'NOT_IN_PLUGIN_CHAIN');
});

test('WS726 live inventory anchors: 6/26 registry refs recognized; kilo YES, openrouter muse NO', () => {
  const set = liveChainRefs();
  if (!set) return; // same existsSync guard pattern as live-plugin hash checks
  const cat = realCatalog();
  assert.equal(set.has(KILO_MUSE), true);
  assert.equal(set.has(OPENROUTER_MUSE), false, 'drift guard: if plugin chain gains this ref, revisit WS726 contract docs');
  assert.equal(set.has('freellmapi/auto'), true);
  assert.equal(set.has('llama-local/k2-horizon-1b'), true);
  const recognized = cat.models.filter((m) => set.has(m.ref));
  assert.equal(recognized.length, 6, `recognized refs drifted: ${recognized.map((m) => m.ref).join(', ')}`);
  // Every catalog row carries route + quota + billing scope fields.
  for (const m of cat.models) {
    assert.ok(m.route && m.quota_scope && (m.billing_scope || m.cost), m.ref);
  }
  // Same model, distinct routes/scopes: kilo vs openrouter muse rows.
  const kRow = cat.models.find((m) => m.ref === KILO_MUSE);
  const oRow = cat.models.find((m) => m.ref === OPENROUTER_MUSE);
  assert.notEqual(kRow.route, oRow.route);
  assert.notEqual(kRow.quota_scope, oRow.quota_scope);
  assert.equal(kRow.billing_scope, oRow.billing_scope, 'both free-tier: billing equal, route/scope distinct');
});

test('WS726 adapter gate with live set: kilo primary executes; openrouter primary recovers to kilo (WS727)', async () => {
  const set = liveChainRefs();
  if (!set) return;
  const cat = realCatalog();
  const ex1 = recorder();
  const r1 = await runSandboxDispatch({ catalog: cat, task: debugging.task, workerId: 'debugging', authorizer: allow, executor: ex1.fn, recognizedRefs: set, nowIso: NOW });
  assert.equal(r1.stage, 'EXECUTED');
  assert.equal(r1.recognition.via, 'IDENTITY');
  assert.equal(ex1.calls[0].pluginRef, KILO_MUSE);
  assert.equal(ex1.calls[0].allocation.primary.ref, KILO_MUSE);
  const ex2 = recorder();
  const r2 = await runSandboxDispatch({ catalog: cat, task: coding.task, workerId: 'coding-patch', authorizer: allow, executor: ex2.fn, recognizedRefs: set, nowIso: NOW });
  assert.equal(r2.allocation.primary.ref, OPENROUTER_MUSE, 'planned primary is still the openrouter route');
  // WS727 supersedes the WS726 block: recognition failure now recovers
  // to the same-model recognized fallback (kilo) instead of blocking.
  assert.equal(r2.stage, 'EXECUTED');
  assert.equal(r2.recovery.fromRef, OPENROUTER_MUSE);
  assert.equal(r2.recovery.toRef, KILO_MUSE);
  assert.equal(r2.recognition.recoveredFrom, OPENROUTER_MUSE);
  assert.equal(ex2.calls[0].allocation.primary.ref, KILO_MUSE);
  assert.equal(ex2.calls[0].pluginRef, KILO_MUSE);
});

test('WS726 unknown provider ref blocked when recognition set supplied; cross-provider alias cannot rescue', async () => {
  const cat = buildUnifiedCatalog({
    hosted: [hostedEntry({ ref: 'nosuch/model-x:free', provider: 'nosuch', upstream_model_id: 'model-x' })],
    localIdentities: [localIdentity()], canonical: [canonicalLocal()],
  });
  const task = { text: 'Refactor the architecture module', task_class: 'CODING' };
  const live = liveChainRefs() || new Set();
  const ex = recorder();
  const r = await runSandboxDispatch({ catalog: cat, task, workerId: 'coding-patch', authorizer: allow, executor: ex.fn, recognizedRefs: live, nowIso: NOW });
  assert.equal(r.stage, 'UNRECOGNIZED_REF');
  assert.equal(ex.calls.length, 0);
  // Even an explicit cross-provider alias to a recognized kilo ref is refused.
  const ex2 = recorder();
  const r2 = await runSandboxDispatch({
    catalog: cat, task, workerId: 'coding-patch', authorizer: allow, executor: ex2.fn,
    recognizedRefs: new Set([KILO_MUSE]), refAliases: { 'nosuch/model-x:free': KILO_MUSE }, nowIso: NOW,
  });
  assert.equal(r2.stage, 'UNRECOGNIZED_REF');
  assert.equal(r2.recognition.reason, 'ALIAS_CROSS_PROVIDER_FORBIDDEN');
  assert.equal(ex2.calls.length, 0);
});

test('WS726 approved same-provider alias executes with pluginRef; scopes and allocation untouched', async () => {
  const cat = buildUnifiedCatalog({
    hosted: [hostedEntry({ ref: 'nosuch/model-x:free', provider: 'nosuch', upstream_model_id: 'model-x' })],
    localIdentities: [localIdentity()], canonical: [canonicalLocal()],
  });
  const task = { text: 'Refactor the architecture module', task_class: 'CODING' };
  const ex = recorder();
  const r = await runSandboxDispatch({
    catalog: cat, task, workerId: 'coding-patch', authorizer: allow, executor: ex.fn,
    recognizedRefs: new Set(['nosuch/model-x-plugin']),
    refAliases: { 'nosuch/model-x:free': 'nosuch/model-x-plugin' },
    nowIso: NOW,
  });
  assert.equal(r.stage, 'EXECUTED');
  assert.equal(r.recognition.via, 'ALIAS');
  assert.equal(ex.calls[0].pluginRef, 'nosuch/model-x-plugin');
  // Allocation identity untouched by aliasing: ref + scopes exactly as allocated.
  assert.equal(ex.calls[0].allocation.primary.ref, 'nosuch/model-x:free');
  assert.equal(r.freshAllocation.primary.quota_scope, r.allocation.primary.quota_scope);
  assert.equal(r.freshAllocation.primary.billing_scope, r.allocation.primary.billing_scope);
  // checkAllocationRecognition is read-only.
  const alloc = { primary: { ref: 'nosuch/model-x:free', quota_scope: 'provider-pool:nosuch', billing_scope: 'free-tier' } };
  const snapshot = JSON.stringify(alloc);
  checkAllocationRecognition(alloc, { recognizedRefs: new Set(['nosuch/model-x-plugin']), aliases: { 'nosuch/model-x:free': 'nosuch/model-x-plugin' } });
  assert.equal(JSON.stringify(alloc), snapshot);
});

test('WS726 no recognition set supplied: transparent opt-out recorded, legacy sandbox behavior intact', async () => {
  const cat = realCatalog();
  const ex = recorder();
  const r = await runSandboxDispatch({ catalog: cat, task: coding.task, workerId: 'coding-patch', authorizer: allow, executor: ex.fn, nowIso: NOW });
  assert.equal(r.stage, 'EXECUTED');
  assert.equal(r.recognition.checked, false);
  assert.equal(r.recognition.reason, 'NO_RECOGNITION_SET_SUPPLIED');
  assert.equal(ex.calls[0].pluginRef, OPENROUTER_MUSE, 'without a set, pluginRef falls back to the allocation ref itself');
});

test('WS726 hard gates intact under recognition: PAID rejected, empty recognition set blocks all', async () => {
  const cat = buildUnifiedCatalog({
    hosted: [
      hostedEntry({ ref: 'acme/paid-star', upstream_model_id: 'paid-star', cost_status: 'PAID', benchmark_history: { runs: 100, clean_passes: 100 } }),
      hostedEntry({ ref: 'bravo/free-ok', provider: 'bravo', upstream_model_id: 'free-ok', benchmark_history: { runs: 2, clean_passes: 1 } }),
    ],
    localIdentities: [localIdentity()], canonical: [canonicalLocal()],
  });
  const task = { text: 'Refactor the architecture module', task_class: 'CODING' };
  const ex = recorder();
  const r = await runSandboxDispatch({ catalog: cat, task, workerId: 'coding-patch', authorizer: allow, executor: ex.fn, recognizedRefs: new Set(['bravo/free-ok']), nowIso: NOW });
  assert.equal(r.stage, 'EXECUTED');
  assert.equal(ex.calls[0].allocation.primary.ref, 'bravo/free-ok');
  assert.ok(r.allocation.rejected.some((x) => x.ref === 'acme/paid-star'));
  const ex2 = recorder();
  const r2 = await runSandboxDispatch({ catalog: cat, task, workerId: 'coding-patch', authorizer: allow, executor: ex2.fn, recognizedRefs: new Set(), nowIso: NOW });
  assert.equal(r2.stage, 'UNRECOGNIZED_REF');
  assert.equal(ex2.calls.length, 0);
});

test('WS726 governance: production untouched, contract + adapter anchors, no mutation', (t) => {
  if (!canonicalProtectedPresent()) { t.skip(CANONICAL_SKIP_REASON); return; }
  assert.ok(sha(path.join(PC, 'coordinator.mjs')).startsWith('55737cb02f86'));
  assert.ok(sha(path.join(PC, 'controlled-executor.mjs')).startsWith('ce694f1e55cb'));
  assert.ok(sha(path.join(PC, 'model-allocation.mjs')).startsWith('bd1e3e2564ca'));
  assert.ok(sha(path.join(PC, 'allocation-reliability.mjs')).startsWith('6c9b2513ed8d'));
  assert.ok(sha(path.join(PC, 'provider-ref-contract.mjs')).startsWith('5925362153e6'));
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
