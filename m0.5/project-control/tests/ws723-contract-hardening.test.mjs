// CAI-WORK-723 (Allocation Contract Hardening): closes B-722-1. Every
// predictable malformed input to allocateModel / classifyAllocationTier /
// reliableAllocate / applyReliabilityTiebreak returns the existing
// UNAVAILABLE schema (NOT_GRANTED, no fabricated candidate) instead of
// throwing or silently allocating; internal/programming errors still
// propagate (no try/catch masking). Hard gates, ranking, band policy and
// provider diversification are unchanged for valid inputs.
// Read-only toward production; no dispatch, no inference.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { buildUnifiedCatalog } from '../model-intelligence.mjs';
import { allocateModel, classifyAllocationTier, isValidTaskInput } from '../model-allocation.mjs';
import { reliableAllocate, applyReliabilityTiebreak } from '../allocation-reliability.mjs';
import { canonicalProtectedPresent, CANONICAL_SKIP_REASON } from './helpers/ws608-protected-fixture.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const PC = path.join(ROOT, 'm0.5/project-control');
const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const NOW = '2026-12-14T00:00:00Z';
const CODING = { text: 'Refactor authentication module across 4 files and fix failing tests', task_class: 'CODING', file_ownership: ['a.js', 'b.js', 'c.js', 'd.js'], required_capabilities: ['read', 'write', 'test'] };

function realCatalog() {
  return buildUnifiedCatalog({
    hosted: readJson(path.join(ROOT, 'reports/hosted-free-model-registry.json')).models,
    localIdentities: readJson(path.join(PC, 'local-models/local-model-identities.json')).identities,
    canonical: readJson(path.join(PC, 'local-models/operational-registry.json')).models,
  });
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
const SCHEMA_KEYS = ['schema', 'decision', 'tier', 'tier_reason', 'est_tokens', 'primary', 'fallbacks', 'free_pool', 'rejected', 'explanation', 'authorization'];

test('WS723 task validation: null/undefined/wrong-type -> UNAVAILABLE INVALID_TASK, no throw, full schema', () => {
  const cat = realCatalog();
  assert.equal(isValidTaskInput({}), true);
  assert.equal(isValidTaskInput(null), false);
  for (const bad of [null, undefined, 42, 'task', true]) {
    const a = allocateModel({ catalog: cat, task: bad, nowIso: NOW });
    assert.equal(a.decision, 'UNAVAILABLE', String(bad));
    assert.equal(a.tier_reason, 'INVALID_TASK', String(bad));
    assert.equal(a.primary, null);
    assert.deepEqual(a.fallbacks, []);
    assert.deepEqual(a.free_pool, []);
    assert.equal(a.authorization.decision, 'NOT_GRANTED');
    for (const k of SCHEMA_KEYS) assert.ok(k in a, `missing ${k}`);
    const r = reliableAllocate({ catalog: cat, task: bad, workerId: 'coding-patch', nowIso: NOW });
    assert.equal(r.decision, 'UNAVAILABLE', String(bad));
    assert.equal(r.tier_reason, 'INVALID_TASK');
    assert.equal(r.reliability_tiebreak, 'NO_CANDIDATES');
    assert.equal(r.authorization.decision, 'NOT_GRANTED');
  }
  // Arrays are not tasks either.
  assert.equal(allocateModel({ catalog: cat, task: [], nowIso: NOW }).tier_reason, 'INVALID_TASK');
  // A valid empty object task keeps legacy behavior (TINY_TASK local) — hardening only rejects malformed shapes.
  assert.equal(allocateModel({ catalog: cat, task: {}, nowIso: NOW }).decision, 'ALLOCATED');
});

test('WS723 classifyAllocationTier is total: garbage in -> INVALID_TASK out, valid anchors unchanged', () => {
  for (const bad of [null, undefined, 42, 'hello', [], true]) {
    const c = classifyAllocationTier(bad);
    assert.equal(c.tier, 'HOSTED_FREE', String(bad));
    assert.equal(c.reason, 'INVALID_TASK', String(bad));
  }
  assert.equal(classifyAllocationTier({ text: 'risk: delete all files', task_class: 'LIGHT' }).tier, 'HOSTED_FREE');
  assert.equal(classifyAllocationTier({ text: 'risk: delete all files', task_class: 'LIGHT' }).reason, 'GOVERNANCE_CLASS_FORCED_HOSTED');
  assert.equal(classifyAllocationTier(CODING).tier, 'HOSTED_FREE');
});

test('WS723 workerId normalization: missing/wrong-type falls back deterministically, never throws', () => {
  const cat = realCatalog();
  const base = reliableAllocate({ catalog: cat, task: CODING, workerId: 'coding-patch', nowIso: NOW });
  for (const wid of [undefined, null, '', 42, {}, [], true]) {
    const r = reliableAllocate({ catalog: cat, task: CODING, workerId: wid, nowIso: NOW });
    assert.equal(r.decision, 'ALLOCATED', String(wid));
    assert.equal(r.authorization.decision, 'NOT_GRANTED');
    // Deterministic: same wrong-type input twice -> same output.
    const r2 = reliableAllocate({ catalog: cat, task: CODING, workerId: wid, nowIso: NOW });
    assert.equal(r2.primary.ref, r.primary.ref, `workerId=${String(wid)} must be reproducible`);
  }
  // Explicit string workerId still drives the seeded spread.
  assert.equal(base.primary.ref, 'openrouter/meta/muse-ember-1.1:free');
});

test('WS723 catalog validation: missing/malformed registry -> UNAVAILABLE INVALID_CATALOG', () => {
  const cat = realCatalog();
  for (const bad of [undefined, null, {}, { models: 'x' }, { models: 5 }, { models: [null] }, { models: [42] }, { models: [['x']] }, 'nope']) {
    const a = allocateModel({ catalog: bad, task: CODING, nowIso: NOW });
    assert.equal(a.decision, 'UNAVAILABLE', JSON.stringify(bad));
    assert.equal(a.tier_reason, 'INVALID_CATALOG', JSON.stringify(bad));
    assert.equal(a.primary, null);
    assert.equal(a.authorization.decision, 'NOT_GRANTED');
  }
  // Empty (but well-formed) catalog goes through normal ranking -> UNAVAILABLE without validation reason.
  const empty = allocateModel({ catalog: { models: [] }, task: CODING, nowIso: NOW });
  assert.equal(empty.decision, 'UNAVAILABLE');
  assert.notEqual(empty.tier_reason, 'INVALID_CATALOG');
  // Valid catalog unaffected.
  assert.equal(allocateModel({ catalog: cat, task: CODING, nowIso: NOW }).decision, 'ALLOCATED');
});

test('WS723 health/caps/context validation: malformed -> UNAVAILABLE with precise reason', () => {
  const cat = realCatalog();
  for (const bad of ['x', 5, [], { models: 5 }, { models: 'x' }, { models: [] }]) {
    const a = allocateModel({ catalog: cat, task: CODING, health: bad, nowIso: NOW });
    assert.equal(a.decision, 'UNAVAILABLE', JSON.stringify(bad));
    assert.equal(a.tier_reason, 'INVALID_HEALTH', JSON.stringify(bad));
  }
  const capsBad = allocateModel({ catalog: cat, task: { ...CODING, required_capabilities: 'read' }, nowIso: NOW });
  assert.equal(capsBad.tier_reason, 'INVALID_CAPABILITIES');
  const capsBad2 = allocateModel({ catalog: cat, task: CODING, requiredCapabilities: { read: true }, nowIso: NOW });
  assert.equal(capsBad2.tier_reason, 'INVALID_CAPABILITIES');
  for (const badCtx of [NaN, -5, 'big', null, Infinity]) {
    const a = allocateModel({ catalog: cat, task: CODING, contextRequired: badCtx, nowIso: NOW });
    assert.equal(a.decision, 'UNAVAILABLE', String(badCtx));
    assert.equal(a.tier_reason, 'INVALID_CONTEXT', String(badCtx));
  }
  // Well-formed optional inputs still allocate.
  const ok = allocateModel({ catalog: cat, task: CODING, health: { models: {}, routes: {} }, contextRequired: 1000, nowIso: NOW });
  assert.equal(ok.decision, 'ALLOCATED');
});

test('WS723 internal errors are NOT masked as UNAVAILABLE (no catch-all hiding)', () => {
  const task = CODING;
  const poison = {};
  Object.defineProperty(poison, 'models', { get() { throw new Error('BOOM_INTERNAL'); } });
  assert.throws(() => allocateModel({ catalog: poison, task, nowIso: NOW }), /BOOM_INTERNAL/);
  const cat = realCatalog();
  const poisonPerf = {};
  Object.defineProperty(poisonPerf, 'labels', { get() { throw new Error('BOOM_PERF'); } });
  assert.throws(() => reliableAllocate({ catalog: cat, task, workerId: 'coding-patch', perfSummary: poisonPerf, nowIso: NOW }), /BOOM_PERF/);
  // Source-level proof: no try/catch was introduced to swallow failures.
  for (const f of ['model-allocation.mjs', 'allocation-reliability.mjs']) {
    const src = fs.readFileSync(path.join(PC, f), 'utf8');
    assert.equal(/\bcatch\s*[(]/.test(src), false, `${f} must not gain a catch block`);
  }
});

test('WS723 hard gates unchanged for valid inputs: PAID/UNKNOWN/exhausted still gated, fit preserved', () => {
  const cat = buildUnifiedCatalog({
    hosted: [
      hostedEntry({ ref: 'acme/paid-star', upstream_model_id: 'paid-star', cost_status: 'PAID', benchmark_history: { runs: 100, clean_passes: 100 } }),
      hostedEntry({ ref: 'acme/unknown-bill', upstream_model_id: 'unknown-bill', cost_status: 'UNKNOWN', benchmark_history: { runs: 100, clean_passes: 100 } }),
      hostedEntry({ ref: 'bravo/free-ok', provider: 'bravo', upstream_model_id: 'free-ok', benchmark_history: { runs: 2, clean_passes: 1 } }),
    ],
    localIdentities: [localIdentity()], canonical: [canonicalLocal()],
  });
  const task = { text: 'Refactor the architecture module', task_class: 'CODING' };
  const a = reliableAllocate({ catalog: cat, task, workerId: 'coding-patch', nowIso: NOW });
  assert.equal(a.primary.ref, 'bravo/free-ok');
  assert.ok(a.rejected.some((r) => r.ref === 'acme/paid-star' && r.reasons.includes('COST_NOT_VERIFIED_FREE')));
  const health = { models: { 'bravo/free-ok': { verdict: 'QUOTA_EXHAUSTED' } }, routes: {} };
  const b = reliableAllocate({ catalog: cat, health, task, workerId: 'coding-patch', nowIso: NOW });
  assert.equal(b.decision, 'UNAVAILABLE');
  assert.equal(b.fallbacks.length, 0);
  // Band fit on real registry: coding band members all fully fit.
  const real = realCatalog();
  const r = reliableAllocate({ catalog: real, task: CODING, workerId: 'coding-patch', nowIso: NOW });
  assert.equal(r.reliability_tiebreak, 'WORKER_SEEDED_SPREAD');
  assert.equal(r.primary.ref, 'openrouter/meta/muse-ember-1.1:free');
});

test('WS723 tiebreak helper total: malformed candidates/epsilon -> NO_CANDIDATES or sanitized epsilon', () => {
  assert.deepEqual(applyReliabilityTiebreak({ candidates: 'nope' }), { primary: null, fallbacks: [], band_refs: [], tiebreak: 'NO_CANDIDATES' });
  assert.equal(applyReliabilityTiebreak({ candidates: null }).tiebreak, 'NO_CANDIDATES');
  const one = [{ ref: 'a/x', reliability: 1, quota_scope: 'q', verified_capabilities: ['read'] }];
  assert.equal(applyReliabilityTiebreak({ candidates: one, epsilon: NaN }).primary.ref, 'a/x');
  assert.equal(applyReliabilityTiebreak({ candidates: one, epsilon: -3 }).primary.ref, 'a/x');
  assert.equal(applyReliabilityTiebreak({ candidates: one, epsilon: 'wide' }).primary.ref, 'a/x');
  // Non-string required capabilities are filtered, not thrown on.
  const r = applyReliabilityTiebreak({ candidates: one, requiredCapabilities: ['read', 7, null] });
  assert.equal(r.primary.ref, 'a/x');
});

test('WS723 validation-UNAVAILABLE can never reach an executor (pipeline fixture)', async () => {
  const cat = realCatalog();
  const calls = [];
  // Minimal §A-order stand-in: allocation must be ALLOCATED before executor seam.
  const allocation = reliableAllocate({ catalog: cat, task: null, workerId: 'coding-patch', nowIso: NOW });
  assert.equal(allocation.decision, 'UNAVAILABLE');
  const executed = allocation.decision === 'ALLOCATED' ? (calls.push(allocation.primary.ref), true) : false;
  assert.equal(executed, false);
  assert.equal(calls.length, 0);
  const badCatalog = reliableAllocate({ catalog: { models: 'x' }, task: CODING, workerId: 'coding-patch', nowIso: NOW });
  assert.equal(badCatalog.decision, 'UNAVAILABLE');
  assert.equal(badCatalog.primary, null);
});

test('WS723 governance: protected hashes intact; hardened module anchors recorded', (t) => {
  if (!canonicalProtectedPresent()) { t.skip(CANONICAL_SKIP_REASON); return; }
  assert.ok(sha(path.join(PC, 'model-allocation.mjs')).startsWith('bd1e3e2564ca'));
  assert.ok(sha(path.join(PC, 'allocation-reliability.mjs')).startsWith('6c9b2513ed8d'));
  assert.ok(sha(path.join(PC, 'allocation-evaluation.mjs')).startsWith('c1ae803fe15f'), 'WS720 module untouched by WS723');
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
