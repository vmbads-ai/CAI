// CAI-WORK-729 (Runtime Dispatch Integration Design & Sandbox Verification):
// verifies the minimal integration seam between the sandbox adapter
// (WS724-727, hardened WS723/726/728) and the model-fallback plugin's
// real selection semantics (pickFromRefs -> switchModel, preflight
// quota/context, failover within maxSwitchesPerPrompt) — simulated in
// fixture because the live plugin must not be touched. The plugin's
// runtime LLM call itself is OpenCode's; the plugin only routes.
// No provider calls, no inference, no production mutation.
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
import { buildPluginCandidateOrder, REF_CONTRACT_VERSION } from '../provider-ref-contract.mjs';
import { runSandboxDispatch } from '../sandbox-allocation-adapter.mjs';
import { canonicalProtectedPresent, CANONICAL_SKIP_REASON } from './helpers/ws608-protected-fixture.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const PC = path.join(ROOT, 'm0.5/project-control');
const PLUGIN = path.join(os.homedir(), '.config/opencode/plugins/model-fallback/index.js');
const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const NOW = '2026-12-14T00:00:00Z';
const KILO_MUSE = 'kilo/meta/muse-ember-1.1:free';
const OPENROUTER_MUSE = 'openrouter/meta/muse-ember-1.1:free';
const coding = WORKER_PROFILES.find((p) => p.id === 'coding-patch');
const debugging = WORKER_PROFILES.find((p) => p.id === 'debugging');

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
function entry(ref, provider, mid, passes, runs = 20) {
  return {
    ref, provider, upstream_model_id: mid,
    cost_status: 'FREE_TIER_VERIFIED', status: null, tool_calling: true,
    context_limit: 128000,
    capability_evidence: { verified_capabilities_from_benchmark: ['read', 'write', 'test'], clean_tasks: ['CODING'] },
    benchmark_history: { runs, clean_passes: passes },
    evidence_at: '2026-12-01T00:00:00Z', stale_after_days: 365,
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
const deny = async () => ({ decision: 'DENY', reason: 'WS729_FIXTURE_DENY' });
const recorder = () => {
  const calls = [];
  const fn = async (arg) => { calls.push(arg); return { ok: true }; };
  return { calls, fn };
};

// Sandbox replica of the plugin seam semantics read from source:
// eligibleCandidates skips quota/context-rejected refs, pickFromRefs
// chooses among eligible, failover pickNext switches again within
// maxSwitchesPerPrompt (8). Allocation order is preserved (plugin
// healthOrder re-sorts by LEARNED runtime stats in production — the
// integration contract is that the supplied order is the preference
// order the plugin consumes; stats-based reordering is a documented
// activation risk, not reproduced here).
function simulatePluginRouting(orderRefs, { exhausted = new Set(), failFirst = new Set(), ceiling = 8 } = {}) {
  const switches = [];
  for (const ref of orderRefs) {
    if (switches.length >= ceiling) break;
    if (exhausted.has(ref)) continue; // preflightRejectReason quota/context analogue
    const i = ref.indexOf('/');
    switches.push({ providerID: ref.slice(0, i), id: ref.slice(i + 1) });
    if (!failFirst.has(ref)) return { switches, picked: ref, ok: true };
  }
  return { switches, picked: null, ok: false };
}

test('WS729 plugin source anchors: switchModel seam, pickFromRefs, preflight, switch ceiling, pinned semantics', () => {
  if (!fs.existsSync(PLUGIN)) return;
  const src = fs.readFileSync(PLUGIN, 'utf8');
  assert.match(src, /async function|function pickFromRefs\(refs/);
  assert.match(src, /pickFromRefs\(refs, currentKey, triedSet/);
  assert.match(src, /preflightRejectReason\(key, estimatedTokens\)/);
  assert.match(src, /maxSwitchesPerPrompt/);
  assert.match(src, /ctx\.session\.switchModel\(\{ sessionID, model: \{ providerID:/);
  assert.match(src, /routableKeys/);
  assert.match(src, /manually pinned model/);
  assert.match(src, /eligibleCandidates\(refs, currentKey, triedSet, est\)/);
  // Adapter + contract remain pure seams: no plugin/coordinator coupling code.
  for (const f of ['sandbox-allocation-adapter.mjs', 'provider-ref-contract.mjs']) {
    const s = fs.readFileSync(path.join(PC, f), 'utf8');
    for (const banned of ['switchModel', "from 'node:child_process'", 'spawn(', 'fetch(']) {
      assert.equal(s.includes(banned), false, `${f} must not contain ${banned}`);
    }
  }
});

test('WS729 buildPluginCandidateOrder: allocator order preserved, unrecognized skipped with reasons, collision-safe', async () => {
  const set = liveChainRefs();
  if (!set) return;
  const cat = realCatalog();
  const { reliableAllocate } = await import('../allocation-reliability.mjs');
  const a = reliableAllocate({ catalog: cat, task: coding.task, workerId: 'coding-patch', nowIso: NOW });
  const order = buildPluginCandidateOrder(a, { recognizedRefs: set });
  assert.deepEqual(order.refs, [KILO_MUSE]);
  assert.deepEqual(order.skipped, [{ ref: OPENROUTER_MUSE, reason: 'NOT_IN_PLUGIN_CHAIN' }]);
  assert.equal(order.contractVersion, REF_CONTRACT_VERSION);
  const mismatch = buildPluginCandidateOrder(a, { recognizedRefs: set, contractVersion: 'v0-old' });
  assert.deepEqual(mismatch.refs, []);
  assert.ok(mismatch.skipped.every((s) => s.reason === 'CONTRACT_VERSION_MISMATCH'));
  // Dedupe: primary and fallback resolving to same pluginRef appear once.
  const dup = buildPluginCandidateOrder(
    { primary: { ref: 'acme/m1-free' }, fallbacks: [{ ref: 'acme/m2-free' }] },
    { recognizedRefs: new Set(['acme/shared']), aliases: { 'acme/m1-free': 'acme/shared', 'acme/m2-free': 'acme/shared' } },
  );
  // NOTE: both alias to same target is a collision per WS728 — resolution
  // rejects BOTH, so refs must be empty (fail-closed, never ambiguous).
  assert.deepEqual(dup.refs, []);
  assert.ok(dup.skipped.every((s) => s.reason === 'ALIAS_COLLISION'));
});

test('WS729 seam happy path: Kilo primary flows adapter -> order -> switchModel stub exactly once', async () => {
  const set = liveChainRefs();
  if (!set) return;
  const cat = realCatalog();
  const ex = recorder();
  const r = await runSandboxDispatch({ catalog: cat, task: debugging.task, workerId: 'debugging', authorizer: allow, executor: ex.fn, recognizedRefs: set, nowIso: NOW });
  assert.equal(r.stage, 'EXECUTED');
  const order = buildPluginCandidateOrder(r.freshAllocation, { recognizedRefs: set });
  assert.deepEqual(order.refs, [KILO_MUSE]);
  const sim = simulatePluginRouting(order.refs);
  assert.equal(sim.ok, true);
  assert.deepEqual(sim.switches, [{ providerID: 'kilo', id: 'meta/muse-ember-1.1:free' }]);
});

test('WS729 OpenRouter unverified: adapter recovery lands on Kilo; seam never sees openrouter ref as pick', async () => {
  const set = liveChainRefs();
  if (!set) return;
  const cat = realCatalog();
  const ex = recorder();
  const r = await runSandboxDispatch({ catalog: cat, task: coding.task, workerId: 'coding-patch', authorizer: allow, executor: ex.fn, recognizedRefs: set, nowIso: NOW });
  assert.equal(r.stage, 'EXECUTED');
  assert.equal(r.recovery.toRef, KILO_MUSE);
  // Planned allocation still shows the unrecognized openrouter primary...
  const plannedOrder = buildPluginCandidateOrder(r.allocation, { recognizedRefs: set });
  assert.deepEqual(plannedOrder.refs, [KILO_MUSE]);
  assert.ok(plannedOrder.skipped.some((s) => s.ref === OPENROUTER_MUSE && s.reason === 'NOT_IN_PLUGIN_CHAIN'));
  // ...while the effective (post-recovery) allocation carries only Kilo.
  const order = buildPluginCandidateOrder(r.freshAllocation, { recognizedRefs: set });
  assert.deepEqual(order.refs, [KILO_MUSE]);
  assert.deepEqual(order.skipped, []);
  const sim = simulatePluginRouting(order.refs);
  assert.deepEqual(sim.switches, [{ providerID: 'kilo', id: 'meta/muse-ember-1.1:free' }]);
});

test('WS729 unknown ref: no candidate order, no switchModel call', async () => {
  const cat = buildUnifiedCatalog({
    hosted: [entry('nosuch/model-x:free', 'nosuch', 'model-x', 18)],
    localIdentities: [localIdentity()], canonical: [canonicalLocal()],
  });
  const ex = recorder();
  const r = await runSandboxDispatch({
    catalog: cat, task: { text: 'Refactor the architecture module', task_class: 'CODING' },
    workerId: 'coding-patch', authorizer: allow, executor: ex.fn,
    recognizedRefs: new Set(['someone/else:free']), nowIso: NOW,
  });
  assert.equal(r.stage, 'UNRECOGNIZED_REF');
  assert.equal(ex.calls.length, 0);
  const order = buildPluginCandidateOrder(r.freshAllocation, { recognizedRefs: new Set(['someone/else:free']) });
  assert.deepEqual(order.refs, []);
  assert.deepEqual(simulatePluginRouting(order.refs).switches, []);
});

test('WS729 plugin-side quota exhaustion: seam skips exhausted pick to next eligible in order', async () => {
  const cat = buildUnifiedCatalog({
    hosted: [
      entry('acme/muse-x:free', 'acme', 'muse-x', 19),
      entry('bravo/muse-x:free', 'bravo', 'muse-x', 18),
      entry('charlie/muse-x:free', 'charlie', 'muse-x', 18),
    ],
    localIdentities: [localIdentity()], canonical: [canonicalLocal()],
  });
  const recognized = new Set(['acme/muse-x:free', 'bravo/muse-x:free', 'charlie/muse-x:free']);
  const ex = recorder();
  const r = await runSandboxDispatch({
    catalog: cat, task: { text: 'Refactor the architecture module', task_class: 'CODING', required_capabilities: ['read', 'write', 'test'] },
    workerId: 'coding-patch', authorizer: allow, executor: ex.fn, recognizedRefs: recognized, nowIso: NOW,
  });
  assert.equal(r.stage, 'EXECUTED');
  assert.equal(r.allocation.primary.ref, 'acme/muse-x:free');
  const order = buildPluginCandidateOrder(r.freshAllocation, { recognizedRefs: recognized });
  assert.deepEqual(order.refs, ['acme/muse-x:free', 'bravo/muse-x:free', 'charlie/muse-x:free']);
  const sim = simulatePluginRouting(order.refs, { exhausted: new Set(['acme/muse-x:free']) });
  assert.deepEqual(sim.switches, [{ providerID: 'bravo', id: 'muse-x:free' }]);
});

test('WS729 billing PAID: allocator rejects before seam; only FREE recognized ref can switch', async () => {
  const cat = buildUnifiedCatalog({
    hosted: [
      entry('acme/paid-star:free-form', 'acme', 'paid-star', 100, 100),
      entry('bravo/free-ok', 'bravo', 'free-ok', 1, 2),
    ],
    localIdentities: [localIdentity()], canonical: [canonicalLocal()],
  });
  // Force the paid entry to actually be PAID cost (entry() defaults FREE).
  cat.models.find((m) => m.ref === 'acme/paid-star:free-form').cost_status = 'PAID';
  const ex = recorder();
  const r = await runSandboxDispatch({
    catalog: cat, task: { text: 'Refactor the architecture module', task_class: 'CODING', required_capabilities: ['read', 'write', 'test'] },
    workerId: 'coding-patch', authorizer: allow, executor: ex.fn,
    recognizedRefs: new Set(['acme/paid-star:free-form', 'bravo/free-ok']), nowIso: NOW,
  });
  assert.equal(r.stage, 'EXECUTED');
  assert.equal(ex.calls[0].allocation.primary.ref, 'bravo/free-ok');
  assert.ok(r.allocation.rejected.some((x) => x.ref === 'acme/paid-star:free-form'));
  const order = buildPluginCandidateOrder(r.freshAllocation, { recognizedRefs: new Set(['acme/paid-star:free-form', 'bravo/free-ok']) });
  assert.deepEqual(order.refs, ['bravo/free-ok']);
});

test('WS729 stale recognition at seam: rebuilt order after revocation yields no switch', async () => {
  const set = liveChainRefs();
  if (!set) return;
  const cat = realCatalog();
  const ex = recorder();
  const r = await runSandboxDispatch({ catalog: cat, task: debugging.task, workerId: 'debugging', authorizer: allow, executor: ex.fn, recognizedRefs: set, nowIso: NOW });
  assert.equal(r.stage, 'EXECUTED');
  const before = buildPluginCandidateOrder(r.freshAllocation, { recognizedRefs: set });
  assert.deepEqual(before.refs, [KILO_MUSE]);
  const revoked = new Set([...set].filter((x) => x !== KILO_MUSE));
  const after = buildPluginCandidateOrder(r.freshAllocation, { recognizedRefs: revoked });
  assert.deepEqual(after.refs, [], 'revoked recognition must empty the order — no stale snapshot');
  assert.deepEqual(simulatePluginRouting(after.refs).switches, []);
});

test('WS729 retry/fallback at seam: first pick fails, pickNext lands second within ceiling; adapter dispatched once', async () => {
  const cat = buildUnifiedCatalog({
    hosted: [
      entry('acme/muse-x:free', 'acme', 'muse-x', 19),
      entry('bravo/muse-x:free', 'bravo', 'muse-x', 18),
      entry('charlie/muse-x:free', 'charlie', 'muse-x', 18),
    ],
    localIdentities: [localIdentity()], canonical: [canonicalLocal()],
  });
  const recognized = new Set(['acme/muse-x:free', 'bravo/muse-x:free', 'charlie/muse-x:free']);
  const ex = recorder();
  const r = await runSandboxDispatch({
    catalog: cat, task: { text: 'Refactor the architecture module', task_class: 'CODING', required_capabilities: ['read', 'write', 'test'] },
    workerId: 'coding-patch', authorizer: allow, executor: ex.fn, recognizedRefs: recognized, nowIso: NOW,
  });
  assert.equal(r.stage, 'EXECUTED');
  assert.equal(ex.calls.length, 1, 'adapter dispatch is a single attempt; failover lives at the seam');
  const order = buildPluginCandidateOrder(r.freshAllocation, { recognizedRefs: recognized });
  const sim = simulatePluginRouting(order.refs, { failFirst: new Set(['acme/muse-x:free']) });
  assert.equal(sim.ok, true);
  assert.deepEqual(sim.switches, [
    { providerID: 'acme', id: 'muse-x:free' },
    { providerID: 'bravo', id: 'muse-x:free' },
  ]);
  assert.ok(sim.switches.length <= 8, 'within maxSwitchesPerPrompt ceiling');
});

test('WS729 authorizer gate at seam: DENY -> zero switches; ALLOW -> seam runs once', async () => {
  const set = liveChainRefs();
  if (!set) return;
  const cat = realCatalog();
  const exDeny = recorder();
  const rd = await runSandboxDispatch({ catalog: cat, task: debugging.task, workerId: 'debugging', authorizer: deny, executor: exDeny.fn, recognizedRefs: set, nowIso: NOW });
  assert.equal(rd.stage, 'AUTHORIZATION_DENIED');
  assert.equal(exDeny.calls.length, 0);
  const exAllow = recorder();
  const ra = await runSandboxDispatch({ catalog: cat, task: debugging.task, workerId: 'debugging', authorizer: allow, executor: exAllow.fn, recognizedRefs: set, nowIso: NOW });
  assert.equal(ra.stage, 'EXECUTED');
  const order = buildPluginCandidateOrder(ra.freshAllocation, { recognizedRefs: set });
  assert.equal(simulatePluginRouting(order.refs).switches.length, 1);
});

test('WS729 overhead: adapter + candidate order pipeline p95 bounded (fixture timing)', async () => {
  const set = liveChainRefs();
  if (!set) return;
  const cat = realCatalog();
  const s = [];
  for (let i = 0; i < 100; i++) {
    const t0 = process.hrtime.bigint();
    const r = await runSandboxDispatch({ catalog: cat, task: debugging.task, workerId: 'debugging', authorizer: allow, executor: async () => ({ ok: true }), recognizedRefs: set, nowIso: NOW });
    buildPluginCandidateOrder(r.freshAllocation, { recognizedRefs: set });
    s.push(Number(process.hrtime.bigint() - t0) / 1e6);
  }
  s.sort((a, b) => a - b);
  assert.ok(s[Math.floor(s.length * 0.95)] < 50, `p95=${s[Math.floor(s.length * 0.95)]}ms`);
});

test('WS729 governance: plugin/coordinator/authorizer untouched; anchors recorded; no mutation', (t) => {
  if (!canonicalProtectedPresent()) { t.skip(CANONICAL_SKIP_REASON); return; }
  assert.ok(sha(path.join(PC, 'coordinator.mjs')).startsWith('55737cb02f86'));
  assert.ok(sha(path.join(PC, 'controlled-executor.mjs')).startsWith('ce694f1e55cb'));
  assert.ok(sha(path.join(PC, 'sandbox-allocation-adapter.mjs')).startsWith('ce4befcc809c'));
  assert.ok(sha(path.join(PC, 'provider-ref-contract.mjs')).startsWith('5925362153e6'));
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
