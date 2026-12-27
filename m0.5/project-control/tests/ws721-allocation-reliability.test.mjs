// CAI-WORK-721 (Allocation Reliability & Provider Concentration Remediation):
// proves the F-PRIM-CONCENTRATION fix (worker-seeded band tiebreak spreads
// primaries across tied providers without touching capability fit),
// latency-aware selection when WS716 perf data exists, independent
// reliability assessment for the local tier (F-LOCAL-RELIABILITY-GAP
// annotation without tier change), and that hard gates stay intact.
// Read-only toward production; no dispatch, no inference.
import { canonicalProtectedPresent, CANONICAL_SKIP_REASON } from './helpers/ws608-protected-fixture.mjs';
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
  RELIABILITY_SCHEMA, RELIABILITY_RULES,
  applyReliabilityTiebreak, assessAllocationReliability, reliableAllocate,
} from '../allocation-reliability.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const PC = path.join(ROOT, 'm0.5/project-control');
const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const NOW = '2026-12-14T00:00:00Z';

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
function localIdentity(over = {}) {
  return {
    ref: 'llama-local/tiny-1b', provider: 'llama-local', model_id: 'tiny-1b',
    alias: { runtime_model_id: 'tiny:1b' }, cost_status: 'FREE',
    classification: 'IMMUTABLE_IDENTITY_VERIFIED', version: 'sha256-' + 'b'.repeat(64),
    context_limit: 8192, tool_calling_declared: true, checked_at: '2026-12-01T00:00:00Z',
    ...over,
  };
}
function canonicalLocal(over = {}) {
  return {
    provider: 'llama-local', model_id: 'tiny-1b', model_version: 'sha256-' + 'b'.repeat(64),
    status: 'AVAILABLE', cost: 'FREE', context_limit: 8192, tool_calling: true,
    capabilities: [
      { name: 'read', verified: true, evidence: { path: 'evidence/t.txt', sha256: 'c'.repeat(64) } },
      { name: 'write', verified: true, evidence: { path: 'evidence/t.txt', sha256: 'c'.repeat(64) } },
      { name: 'test', verified: true, evidence: { path: 'evidence/t.txt', sha256: 'c'.repeat(64) } },
      { name: 'report', verified: true, evidence: { path: 'evidence/t.txt', sha256: 'c'.repeat(64) } },
    ],
    ...over,
  };
}
const syntheticCatalog = (hosted) => buildUnifiedCatalog({ hosted, localIdentities: [localIdentity()], canonical: [canonicalLocal()] });
const CODING_TASK = { text: 'Refactor the architecture module', task_class: 'CODING' };

test('WS721 rules are documented, frozen, and the module has no dispatch surface', () => {
  assert.equal(RELIABILITY_SCHEMA, 'cai-allocation-reliability-v1');
  assert.deepEqual(Object.keys(RELIABILITY_RULES).sort(), ['band', 'gates', 'reliability_independence', 'tiebreak']);
  assert.match(RELIABILITY_RULES.band, /capability fit never decreases/);
  const src = fs.readFileSync(path.join(PC, 'allocation-reliability.mjs'), 'utf8');
  for (const banned of ['spawnSync', 'spawn(', "from 'node:child_process'", 'board.claim', 'authorizeDispatch(', 'fetch(', 'writeFileSync']) {
    assert.equal(src.includes(banned), false, `reliability module must not contain ${banned}`);
  }
  assert.match(src, /NOT_GRANTED/);
});

test('WS721 concentration remediated on real registry: hosted primaries spread, band members only', () => {
  const cat = realCatalog();
  const hostedProfiles = WORKER_PROFILES.filter((p) => p.expectedTier === 'HOSTED_FREE');
  assert.equal(hostedProfiles.length, 4);
  const primaries = hostedProfiles.map((p) => {
    const a = reliableAllocate({ catalog: cat, task: p.task, workerId: p.id, nowIso: NOW });
    assert.equal(a.tier, 'HOSTED_FREE', p.id);
    assert.equal(a.reliability_tiebreak, 'WORKER_SEEDED_SPREAD', p.id);
    assert.deepEqual([...a.reliability_band].sort(), [
      'kilo/meta/muse-ember-1.1:free',
      'openrouter/meta/muse-ember-1.1:free',
    ].sort(), `${p.id} band must be the two tied muses`);
    assert.ok(a.reliability_band.includes(a.primary.ref), `${p.id} primary outside band`);
    assert.equal(a.primary.reliability, 0.9, `${p.id} primary reliability must stay at band max`);
    // The other tied provider becomes the first fallback (diversity preserved).
    assert.equal(a.fallbacks[0].ref, a.primary.ref.startsWith('kilo/') ? 'openrouter/meta/muse-ember-1.1:free' : 'kilo/meta/muse-ember-1.1:free', p.id);
    assert.notEqual(a.fallbacks[0].quota_scope, a.primary.quota_scope);
    assert.equal(a.authorization.decision, 'NOT_GRANTED');
    return a.primary.ref;
  });
  assert.ok(new Set(primaries).size >= 2, `concentration not remediated: ${primaries.join(', ')}`);
});

test('WS721 capability fit is never sacrificed for diversity (pure band logic)', () => {
  const full = { ref: 'acme/full', reliability: 0.9, quota_scope: 'qs:a', verified_capabilities: ['read', 'write', 'test'] };
  const partial = { ref: 'bravo/partial', reliability: 0.9, quota_scope: 'qs:b', verified_capabilities: ['read', 'report'] };
  for (const workerId of ['w1', 'w2', 'w3', 'coding-patch', 'planning', 'debugging', 'governance-risk']) {
    const r = applyReliabilityTiebreak({ candidates: [partial, full], requiredCapabilities: ['read', 'write'], workerId });
    assert.equal(r.primary.ref, 'acme/full', `${workerId}: equal reliability but partial fit must lose`);
    assert.deepEqual(r.band_refs, ['acme/full']);
  }
  // Reliability gap beyond epsilon beats seeding.
  const weak = { ref: 'bravo/weak', reliability: 0.5, quota_scope: 'qs:b', verified_capabilities: ['read', 'write'] };
  const strong = { ref: 'acme/strong', reliability: 0.95, quota_scope: 'qs:a', verified_capabilities: ['read', 'write'] };
  const r2 = applyReliabilityTiebreak({ candidates: [weak, strong], requiredCapabilities: ['read', 'write'], workerId: 'any' });
  assert.equal(r2.primary.ref, 'acme/strong');
  assert.equal(r2.tiebreak, 'SOLE_BEST');
  // null reliability is treated as worst, never as a free pass.
  const unknown = { ref: 'bravo/unknown', reliability: null, quota_scope: 'qs:b', verified_capabilities: ['read', 'write'] };
  const r3 = applyReliabilityTiebreak({ candidates: [unknown, strong], requiredCapabilities: ['read', 'write'], workerId: 'any' });
  assert.equal(r3.primary.ref, 'acme/strong');
});

test('WS721 latency tiebreak: measured p95 (n>=3) beats seed; thin perf data is ignored', () => {
  const a = { ref: 'acme/a', reliability: 0.9, quota_scope: 'qs:a', verified_capabilities: ['read'] };
  const b = { ref: 'bravo/b', reliability: 0.9, quota_scope: 'qs:b', verified_capabilities: ['read'] };
  const perf = { labels: { 'acme/a': { p50: 900, p95: 5000, n: 10 }, 'bravo/b': { p50: 100, p95: 200, n: 10 } } };
  const r = applyReliabilityTiebreak({ candidates: [a, b], requiredCapabilities: ['read'], workerId: 'debugging', perfSummary: perf });
  assert.equal(r.primary.ref, 'bravo/b');
  assert.equal(r.tiebreak, 'LATENCY_P95');
  assert.equal(r.fallbacks[0].ref, 'acme/a');
  // n=1 labels must not be treated as measurement.
  const thin = { labels: { 'acme/a': { p50: 1, p95: 2, n: 1 }, 'bravo/b': { p50: 1, p95: 3, n: 1 } } };
  const r2 = applyReliabilityTiebreak({ candidates: [a, b], requiredCapabilities: ['read'], workerId: 'debugging', perfSummary: thin });
  assert.equal(r2.tiebreak, 'WORKER_SEEDED_SPREAD');
});

test('WS721 reliability is independent of tier: local gap annotated, tier unchanged', () => {
  const cat = realCatalog();
  const sum = WORKER_PROFILES.find((p) => p.id === 'summarization');
  const a = reliableAllocate({ catalog: cat, task: sum.task, workerId: sum.id, nowIso: NOW });
  assert.equal(a.tier, 'LOCAL_AUX', 'reliability annotation must never change tier eligibility');
  assert.equal(a.primary.ref, 'llama-local/k2-horizon-1b');
  const gap = a.reliability_assessment.local_gap;
  assert.ok(gap && gap.flagged, JSON.stringify(gap));
  assert.equal(gap.primary_reliability, 0.4);
  assert.equal(gap.best_hosted_reliability, 0.9);
  assert.ok(gap.gap > 0.2);
  assert.match(gap.note, /tier eligibility unchanged/);
  // Governance still forced hosted regardless of reliability data.
  const gov = WORKER_PROFILES.find((p) => p.id === 'governance-risk');
  const g = reliableAllocate({ catalog: cat, task: gov.task, workerId: gov.id, nowIso: NOW });
  assert.equal(g.tier, 'HOSTED_FREE');
  assert.ok(!g.primary.ref.startsWith('llama-local/'));
  assert.equal(g.reliability_assessment.local_gap, null);
});

test('WS721 hard gates intact through the wrapper: PAID/UNKNOWN/exhausted never primary', () => {
  const cat = syntheticCatalog([
    hostedEntry({ ref: 'acme/paid-star', upstream_model_id: 'paid-star', cost_status: 'PAID', benchmark_history: { runs: 100, clean_passes: 100 } }),
    hostedEntry({ ref: 'acme/unknown-bill', upstream_model_id: 'unknown-bill', cost_status: 'UNKNOWN', benchmark_history: { runs: 100, clean_passes: 100 } }),
    hostedEntry({ ref: 'bravo/free-ok', provider: 'bravo', upstream_model_id: 'free-ok', benchmark_history: { runs: 2, clean_passes: 1 } }),
  ]);
  const a = reliableAllocate({ catalog: cat, task: CODING_TASK, workerId: 'coding-patch', nowIso: NOW });
  assert.equal(a.primary.ref, 'bravo/free-ok');
  assert.ok(a.rejected.some((r) => r.ref === 'acme/paid-star'), 'paid must stay rejected');
  // All FREE exhausted -> UNAVAILABLE passthrough, no paid/local fallback.
  const health = { models: { 'bravo/free-ok': { verdict: 'QUOTA_EXHAUSTED' } }, routes: {} };
  const b = reliableAllocate({ catalog: cat, health, task: CODING_TASK, workerId: 'coding-patch', nowIso: NOW });
  assert.equal(b.decision, 'UNAVAILABLE');
  assert.equal(b.primary, null);
  assert.equal(b.fallbacks.length, 0);
  assert.equal(b.authorization.decision, 'NOT_GRANTED');
});

test('WS721 provider-exhausted fault: primary moves to the other tied provider deterministically', () => {
  const cat = realCatalog();
  const coding = WORKER_PROFILES.find((p) => p.id === 'coding-patch');
  const health = { models: { 'kilo/meta/muse-ember-1.1:free': { verdict: 'QUOTA_EXHAUSTED' } }, routes: {} };
  const a = reliableAllocate({ catalog: cat, health, task: coding.task, workerId: coding.id, nowIso: NOW });
  assert.equal(a.primary.ref, 'openrouter/meta/muse-ember-1.1:free');
  assert.equal(a.reliability_tiebreak, 'SOLE_BEST');
  assert.ok(a.rejected.some((r) => r.ref === 'kilo/meta/muse-ember-1.1:free' && r.reasons.includes('ROUTE_QUOTA_EXHAUSTED')));
  // Determinism across recovery re-runs (same inputs -> same outputs).
  const b1 = reliableAllocate({ catalog: cat, task: coding.task, workerId: coding.id, nowIso: NOW });
  const b2 = reliableAllocate({ catalog: cat, task: coding.task, workerId: coding.id, nowIso: NOW });
  assert.deepEqual(
    { p: b1.primary?.ref, f: b1.fallbacks.map((x) => x.ref), tb: b1.reliability_tiebreak },
    { p: b2.primary?.ref, f: b2.fallbacks.map((x) => x.ref), tb: b2.reliability_tiebreak },
  );
});

test('WS721 assessAllocationReliability is advisory-only and complete', () => {
  const cat = realCatalog();
  const sum = WORKER_PROFILES.find((p) => p.id === 'summarization');
  const a = reliableAllocate({ catalog: cat, task: sum.task, workerId: sum.id, nowIso: NOW });
  const assessment = assessAllocationReliability({ catalog: cat, allocation: a });
  assert.equal(assessment.per_candidate.length, 1);
  assert.equal(assessment.per_candidate[0].benchmark_runs, 10);
  assert.deepEqual(assessment.per_candidate[0].verified_capabilities, ['read', 'report', 'test', 'write']);
  assert.equal(assessment.per_candidate[0].provider, 'llama-local');
});

test('WS721 governance: WS718/WS720 policy files untouched, no production mutation', (t) => {
  if (!canonicalProtectedPresent()) { t.skip(CANONICAL_SKIP_REASON); return; }
  assert.ok(sha(path.join(PC, 'model-allocation.mjs')).startsWith('bd1e3e2564ca'), 'WS718 policy as hardened by WS723 (validation guards only)');
  assert.ok(sha(path.join(PC, 'allocation-evaluation.mjs')).startsWith('c1ae803fe15f'), 'WS720 evaluation must be byte-identical');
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
