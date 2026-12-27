// CAI-WORK-727 (Provider Compatibility & Candidate Recovery): when the
// planned primary ref is not plugin-recognized, the sandbox adapter may
// recover to a fallback ONLY when it preserves model identity, full
// capability fit, reliability band, and scope/billing consistency —
// otherwise it blocks fail-closed. Classification into RECOGNIZED /
// VERIFIED_ALIAS / UNRECOGNIZED / INCOMPATIBLE is pinned against the
// live plugin chain. Sandbox only; no dispatch, no inference.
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
  classifyRef, checkCandidateCompatibility,
} from '../provider-ref-contract.mjs';
import { runSandboxDispatch } from '../sandbox-allocation-adapter.mjs';
import { canonicalProtectedPresent, CANONICAL_SKIP_REASON } from './helpers/ws608-protected-fixture.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const PC = path.join(ROOT, 'm0.5/project-control');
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
const recorder = () => {
  const calls = [];
  const fn = async (arg) => { calls.push(arg); return { ok: true }; };
  return { calls, fn };
};
const mutCatalog = (cat, ref, patch) => ({
  ...cat,
  models: cat.models.map((m) => (m.ref === ref ? { ...m, ...patch } : m)),
});

test('WS727 classification inventory: 26 refs -> 6 RECOGNIZED / 0 VERIFIED_ALIAS / 20 UNRECOGNIZED (live chain)', () => {
  const set = liveChainRefs();
  if (!set) return;
  const cat = realCatalog();
  const groups = { RECOGNIZED: 0, VERIFIED_ALIAS: 0, UNRECOGNIZED: 0, INCOMPATIBLE: 0 };
  for (const m of cat.models) {
    const c = classifyRef(m.ref, { recognizedRefs: set });
    groups[c.group]++;
    assert.equal(checkCandidateCompatibility(m).ok, true, `${m.ref} must be scope/billing consistent`);
  }
  assert.deepEqual(groups, { RECOGNIZED: 6, VERIFIED_ALIAS: 0, UNRECOGNIZED: 20, INCOMPATIBLE: 0 });
  assert.equal(classifyRef(KILO_MUSE, { recognizedRefs: set }).group, 'RECOGNIZED');
  assert.equal(classifyRef(OPENROUTER_MUSE, { recognizedRefs: set }).group, 'UNRECOGNIZED');
  assert.equal(classifyRef('garbage', { recognizedRefs: set }).group, 'INCOMPATIBLE');
  assert.equal(
    classifyRef(OPENROUTER_MUSE, { recognizedRefs: set, aliases: { [OPENROUTER_MUSE]: KILO_MUSE } }).group,
    'INCOMPATIBLE',
    'cross-provider alias classifies INCOMPATIBLE',
  );
  assert.equal(
    classifyRef(KILO_MUSE, { recognizedRefs: set, expectedModelId: 'other/model' }).group,
    'INCOMPATIBLE',
  );
  assert.deepEqual({ ...PLUGIN_REF_ALIASES }, {}, 'no alias may be asserted without evidence (B-726-1)');
});

test('WS727 case 1+2: recognized primary direct; unrecognized primary recovers same-model Kilo', async () => {
  const set = liveChainRefs();
  if (!set) return;
  const cat = realCatalog();
  const ex1 = recorder();
  const r1 = await runSandboxDispatch({ catalog: cat, task: debugging.task, workerId: 'debugging', authorizer: allow, executor: ex1.fn, recognizedRefs: set, nowIso: NOW });
  assert.equal(r1.stage, 'EXECUTED');
  assert.equal(r1.recovery, null, 'recognized primary needs no recovery');
  assert.equal(ex1.calls[0].pluginRef, KILO_MUSE);
  const ex2 = recorder();
  const r2 = await runSandboxDispatch({ catalog: cat, task: coding.task, workerId: 'coding-patch', authorizer: allow, executor: ex2.fn, recognizedRefs: set, nowIso: NOW });
  assert.equal(r2.stage, 'EXECUTED');
  assert.equal(r2.allocation.primary.ref, OPENROUTER_MUSE);
  assert.equal(r2.recovery.recovered, true);
  assert.equal(r2.recovery.fromRef, OPENROUTER_MUSE);
  assert.equal(r2.recovery.toRef, KILO_MUSE);
  assert.equal(r2.recovery.via, 'IDENTITY');
  assert.equal(ex2.calls[0].allocation.primary.ref, KILO_MUSE);
  assert.equal(ex2.calls[0].pluginRef, KILO_MUSE);
  // Model identity preserved; capability fit full; reliability unchanged.
  const kiloRow = cat.models.find((m) => m.ref === KILO_MUSE);
  for (const cap of coding.task.required_capabilities) assert.ok(kiloRow.verified_capabilities.includes(cap), `recovery dropped ${cap}`);
  assert.equal(r2.freshAllocation.primary.reliability, r2.allocation.primary.reliability);
  assert.equal(r2.freshAllocation.primary.quota_scope, 'provider-pool:kilo');
  assert.equal(r2.freshAllocation.primary.billing_scope, 'free-tier');
});

test('WS727 case 3: all candidates unrecognized -> UNRECOGNIZED_REF, executor untouched', async () => {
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
  assert.equal(r.recovery.attempted, true);
  assert.equal(r.recovery.recovered, false);
  assert.equal(ex.calls.length, 0);
});

test('WS727 case 4+5: same-provider alias executes via ALIAS; cross-provider alias cannot rescue primary', async () => {
  const cat = buildUnifiedCatalog({
    hosted: [entry('nosuch/model-x:free', 'nosuch', 'model-x', 18)],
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
  assert.equal(ex.calls[0].allocation.primary.ref, 'nosuch/model-x:free');

  const real = realCatalog();
  const set = liveChainRefs();
  if (!set) return;
  const ex2 = recorder();
  const r2 = await runSandboxDispatch({
    catalog: real, task: coding.task, workerId: 'coding-patch', authorizer: allow, executor: ex2.fn,
    recognizedRefs: set, refAliases: { [OPENROUTER_MUSE]: KILO_MUSE }, nowIso: NOW,
  });
  // Primary alias is cross-provider (forbidden); recovery still lands on
  // Kilo via IDENTITY recognition of the fallback itself — never via alias.
  assert.equal(r2.stage, 'EXECUTED');
  assert.equal(r2.recovery.via, 'IDENTITY');
  assert.equal(r2.recognition.via, 'IDENTITY');
  assert.equal(ex2.calls[0].pluginRef, KILO_MUSE);
});

test('WS727 case 6: model-identity mismatch blocks recovery (different model is not a substitute)', async () => {
  const cat = buildUnifiedCatalog({
    hosted: [
      entry('acme/muse-x:free', 'acme', 'muse-x', 99, 100),
      entry('bravo/other:free', 'bravo', 'other', 18),
    ],
    localIdentities: [localIdentity()], canonical: [canonicalLocal()],
  });
  const ex = recorder();
  const r = await runSandboxDispatch({
    catalog: cat, task: { text: 'Refactor the architecture module', task_class: 'CODING', required_capabilities: ['read', 'write', 'test'] },
    workerId: 'coding-patch', authorizer: allow, executor: ex.fn,
    recognizedRefs: new Set(['bravo/other:free']), nowIso: NOW,
  });
  assert.equal(r.allocation.primary.ref, 'acme/muse-x:free');
  assert.equal(r.stage, 'UNRECOGNIZED_REF');
  assert.equal(r.recovery.recovered, false);
  assert.equal(ex.calls.length, 0);
});

test('WS727 case 7+8: quota/billing scope mismatch on recognized primary -> INCOMPATIBLE_REF blocked', async () => {
  const set = liveChainRefs();
  if (!set) return;
  const cat = realCatalog();
  const ex1 = recorder();
  const badQuota = mutCatalog(cat, KILO_MUSE, { quota_scope: 'provider-pool:openrouter' });
  const r1 = await runSandboxDispatch({ catalog: badQuota, task: debugging.task, workerId: 'debugging', authorizer: allow, executor: ex1.fn, recognizedRefs: set, nowIso: NOW });
  assert.equal(r1.stage, 'INCOMPATIBLE_REF');
  assert.equal(r1.compatibility.reason, 'QUOTA_SCOPE_MISMATCH');
  assert.equal(ex1.calls.length, 0);
  const ex2 = recorder();
  const badBilling = mutCatalog(cat, KILO_MUSE, { billing_scope: 'local-compute' });
  const r2 = await runSandboxDispatch({ catalog: badBilling, task: debugging.task, workerId: 'debugging', authorizer: allow, executor: ex2.fn, recognizedRefs: set, nowIso: NOW });
  assert.equal(r2.stage, 'INCOMPATIBLE_REF');
  assert.equal(r2.compatibility.reason, 'BILLING_SCOPE_MISMATCH');
  assert.equal(ex2.calls.length, 0);
});

test('WS727 case 9+10: provider down at plan, quota exhausted -> blocked with zero executor calls', async () => {
  const set = liveChainRefs();
  if (!set) return;
  const cat = realCatalog();
  const kiloDown = { models: { [KILO_MUSE]: { verdict: 'QUOTA_EXHAUSTED' } }, routes: {} };
  const ex1 = recorder();
  const r1 = await runSandboxDispatch({ catalog: cat, task: debugging.task, workerId: 'debugging', health: kiloDown, authorizer: allow, executor: ex1.fn, recognizedRefs: set, nowIso: NOW });
  assert.equal(r1.allocation.primary.ref, OPENROUTER_MUSE, 'kilo excluded by health at plan time');
  assert.equal(r1.stage, 'UNRECOGNIZED_REF');
  assert.equal(ex1.calls.length, 0);
  const bothDown = { models: { [KILO_MUSE]: { verdict: 'QUOTA_EXHAUSTED' }, [OPENROUTER_MUSE]: { verdict: 'QUOTA_EXHAUSTED' } }, routes: {} };
  const ex2 = recorder();
  const r2 = await runSandboxDispatch({ catalog: cat, task: debugging.task, workerId: 'debugging', health: bothDown, authorizer: allow, executor: ex2.fn, recognizedRefs: set, nowIso: NOW });
  assert.equal(r2.stage, 'UNAVAILABLE');
  assert.equal(ex2.calls.length, 0);
});

test('WS727 case 11: multi-level recovery walks allocator order (acme -> bravo skip -> charlie)', async () => {
  const cat = buildUnifiedCatalog({
    hosted: [
      entry('acme/muse-x:free', 'acme', 'muse-x', 19),
      entry('bravo/muse-x:free', 'bravo', 'muse-x', 18),
      entry('charlie/muse-x:free', 'charlie', 'muse-x', 18),
    ],
    localIdentities: [localIdentity()], canonical: [canonicalLocal()],
  });
  const ex = recorder();
  const r = await runSandboxDispatch({
    catalog: cat, task: { text: 'Refactor the architecture module', task_class: 'CODING', required_capabilities: ['read', 'write', 'test'] },
    workerId: 'coding-patch', authorizer: allow, executor: ex.fn,
    recognizedRefs: new Set(['charlie/muse-x:free']), nowIso: NOW,
  });
  assert.equal(r.allocation.primary.ref, 'acme/muse-x:free');
  assert.equal(r.stage, 'EXECUTED');
  assert.equal(r.recovery.fromRef, 'acme/muse-x:free');
  assert.equal(r.recovery.toRef, 'charlie/muse-x:free');
  assert.deepEqual(ex.calls.map((c) => c.allocation.primary.ref), ['charlie/muse-x:free']);
  assert.equal(ex.calls[0].pluginRef, 'charlie/muse-x:free');
});

test('WS727 case 12: retry never reuses a previous recognition grant (old ref)', async () => {
  const set = liveChainRefs();
  if (!set) return;
  const cat = realCatalog();
  const ex = recorder();
  const r1 = await runSandboxDispatch({ catalog: cat, task: debugging.task, workerId: 'debugging', authorizer: allow, executor: ex.fn, recognizedRefs: set, nowIso: NOW });
  assert.equal(r1.stage, 'EXECUTED');
  assert.equal(ex.calls.length, 1);
  const shrunk = new Set([...set].filter((x) => x !== KILO_MUSE));
  const r2 = await runSandboxDispatch({ catalog: cat, task: debugging.task, workerId: 'debugging', authorizer: allow, executor: ex.fn, recognizedRefs: shrunk, nowIso: NOW });
  assert.equal(r2.stage, 'UNRECOGNIZED_REF', 'retry must re-check recognition, never reuse attempt-1 grant');
  assert.equal(ex.calls.length, 1, 'no additional executor call');
});

test('WS727 case 13: contract version mismatch blocks even recognized refs', async () => {
  const set = liveChainRefs();
  if (!set) return;
  const cat = realCatalog();
  const ex = recorder();
  const r = await runSandboxDispatch({
    catalog: cat, task: debugging.task, workerId: 'debugging', authorizer: allow, executor: ex.fn,
    recognizedRefs: set, contractVersion: 'cai-provider-ref-contract-v0', nowIso: NOW,
  });
  assert.equal(r.stage, 'UNRECOGNIZED_REF');
  assert.equal(r.recognition.reason, 'CONTRACT_VERSION_MISMATCH');
  assert.equal(ex.calls.length, 0);
  assert.equal(classifyRef(KILO_MUSE, { recognizedRefs: set, contractVersion: 'v0' }).group, 'INCOMPATIBLE');
  const ex2 = recorder();
  const ok = await runSandboxDispatch({
    catalog: cat, task: debugging.task, workerId: 'debugging', authorizer: allow, executor: ex2.fn,
    recognizedRefs: set, contractVersion: REF_CONTRACT_VERSION, nowIso: NOW,
  });
  assert.equal(ok.stage, 'EXECUTED');
});

test('WS727 §E quality: fit/reliability preserved after recovery; concentration consequence documented', async () => {
  const set = liveChainRefs();
  if (!set) return;
  const cat = realCatalog();
  const hostedProfiles = WORKER_PROFILES.filter((p) => p.expectedTier === 'HOSTED_FREE');
  assert.equal(hostedProfiles.length, 4);
  const executedRefs = [];
  for (const p of hostedProfiles) {
    const ex = recorder();
    const r = await runSandboxDispatch({ catalog: cat, task: p.task, workerId: p.id, authorizer: allow, executor: ex.fn, recognizedRefs: set, nowIso: NOW });
    assert.equal(r.stage, 'EXECUTED', p.id);
    const executed = ex.calls[0].allocation.primary;
    executedRefs.push(executed.ref);
    const row = cat.models.find((m) => m.ref === executed.ref);
    const plannedId = r.allocation.primary.ref.split('/').slice(1).join('/');
    const executedId = executed.ref.split('/').slice(1).join('/');
    assert.equal(executedId, plannedId, `${p.id}: model identity must survive recovery`);
    for (const cap of p.task.required_capabilities || []) {
      assert.ok(row.verified_capabilities.includes(cap), `${p.id}: fit lost ${cap}`);
    }
    assert.equal(executed.reliability, r.allocation.primary.reliability, `${p.id}: reliability must not drop`);
  }
  // Honest consequence: Kilo is currently the ONLY recognized muse route,
  // so recovery necessarily concentrates primaries there. Reliability is
  // identical (0.9); diversity returns when B-726-1 lands.
  assert.deepEqual([...new Set(executedRefs)], [KILO_MUSE]);
});

test('WS727 §E overhead: recognition+recovery path stays negligible (fixture timing)', async () => {
  const set = liveChainRefs();
  if (!set) return;
  const cat = realCatalog();
  const s = [];
  for (let i = 0; i < 100; i++) {
    const t0 = process.hrtime.bigint();
    await runSandboxDispatch({ catalog: cat, task: coding.task, workerId: 'coding-patch', authorizer: allow, executor: async () => ({ ok: true }), recognizedRefs: set, nowIso: NOW });
    s.push(Number(process.hrtime.bigint() - t0) / 1e6);
  }
  s.sort((a, b) => a - b);
  assert.ok(s[Math.floor(s.length * 0.95)] < 50, `p95 must stay negligible: ${s[Math.floor(s.length * 0.95)]}ms`);
});

test('WS727 governance: production untouched, anchors updated, no mutation', (t) => {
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
