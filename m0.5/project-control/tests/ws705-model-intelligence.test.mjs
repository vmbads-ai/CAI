// CAI-WORK-705 (Model Intelligence & Unified Model Registry): proves
// the unified catalog merges the three registry silos by identity with
// fail-closed conflicts, route/quota-scope/billing-scope derivation,
// health folding that REPORTED evidence can demote but never promote,
// quota-exhaustion detection, quota-spread ranking with delegated WS640
// gates, learning fold from adaptive-experience, integrations with
// WS703 (bottleneck drift) and WS704 (model-backed strategies), the
// read-only CLI, and governance invariants. No network, no inference,
// no production store writes.
import { canonicalProtectedPresent, CANONICAL_SKIP_REASON } from './helpers/ws608-protected-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { validateModelEntry, createModelRegistry, selectModelForTask } from '../model-registry.mjs';
import { generateStrategies } from '../adaptive-problem-solving.mjs';
import {
  INTELLIGENCE_RULES, HEALTH_RULES, deriveRoute, deriveQuotaScope,
  buildUnifiedCatalog, toCanonicalRegistry, assessModelHealth,
  parsePluginStatusStats, parsePluginProfiles, rankModelsForTask,
  extractModelSignalsFromEvaluation,
} from '../model-intelligence.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const PC = path.join(ROOT, 'm0.5/project-control');
const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));

function hostedEntry(over = {}) {
  return {
    ref: 'acme/coder-x', provider: 'acme', upstream_model_id: 'coder-x',
    cost_status: 'FREE_TIER_VERIFIED', status: null, tool_calling: true,
    context_limit: 128000,
    capability_evidence: {
      verified_capabilities_from_benchmark: ['read', 'write', 'test'],
      verified_capabilities: ['read', 'write', 'test'],
      clean_tasks: ['CODING'],
    },
    benchmark_history: { runs: 10, clean_passes: 9 },
    evidence_at: '2026-12-01T00:00:00Z', stale_after_days: 365,
    ...over,
  };
}
function localEntry(over = {}) {
  return {
    ref: 'llama-local/tiny-1b', provider: 'llama-local', model_id: 'tiny-1b',
    alias: { runtime_model_id: 'tiny:1b' },
    cost_status: 'FREE', classification: 'IMMUTABLE_IDENTITY_VERIFIED',
    version: 'sha256-' + 'b'.repeat(64), context_limit: 8192,
    tool_calling_declared: true, checked_at: '2026-12-01T00:00:00Z',
    ...over,
  };
}
function canonicalEntry(over = {}) {
  return {
    provider: 'acme', model_id: 'coder-x', model_version: 'v1',
    status: 'AVAILABLE', cost: 'FREE', context_limit: 128000,
    capabilities: [
      { name: 'read', verified: true, evidence: { path: 'evidence/acme-read.txt', sha256: 'c'.repeat(64) } },
      { name: 'write', verified: true, evidence: { path: 'evidence/acme-write.txt', sha256: 'd'.repeat(64) } },
      { name: 'test', verified: true, evidence: { path: 'evidence/acme-test.txt', sha256: 'e'.repeat(64) } },
    ],
    tool_calling: true,
    ...over,
  };
}
const CODING = { taskType: 'CODING' };

test('WS705 rules are documented and locked', () => {
  for (const k of ['merge', 'route', 'quota_scope', 'billing_scope', 'health', 'ranking'])
    assert.ok(INTELLIGENCE_RULES[k], `missing rule ${k}`);
  assert.equal(HEALTH_RULES.quota_signal_threshold, 3);
  assert.equal(HEALTH_RULES.min_verified_runs, 3);
  assert.equal(deriveRoute('freellmapi/auto', 'freellmapi'), 'route:freellmapi-meta');
  assert.equal(deriveQuotaScope('freellmapi/auto', 'freellmapi', 'owner-attested-free'), 'shared-pool:freellmapi');
  assert.equal(deriveQuotaScope('llama-local/x', 'llama-local', 'local-compute'), 'quota:none');
  assert.equal(deriveQuotaScope('acme/y', 'acme', 'free-tier'), 'provider-pool:acme');
});

test('WS705 unified merge: real repo silos collapse to 26 identities, zero conflicts', () => {
  const hosted = readJson(path.join(ROOT, 'reports/hosted-free-model-registry.json')).models;
  const local = readJson(path.join(PC, 'local-models/local-model-identities.json')).identities;
  const operational = readJson(path.join(PC, 'local-models/operational-registry.json')).models;
  const cat = buildUnifiedCatalog({ hosted, localIdentities: local, canonical: operational });
  assert.equal(cat.stats.source_entries, 42);
  assert.equal(cat.stats.unique_identities, 26);
  assert.equal(cat.errors.length, 0, JSON.stringify(cat.errors));
  assert.equal(cat.conflicts.length, 0, JSON.stringify(cat.conflicts));
  const byRef = Object.fromEntries(cat.models.map((m) => [m.ref, m]));
  // meta-route: shared pool + owner attestation
  const meta = byRef['freellmapi/auto'];
  assert.equal(meta.route, 'route:freellmapi-meta');
  assert.equal(meta.quota_scope, 'shared-pool:freellmapi');
  assert.equal(meta.billing_scope, 'owner-attested-free');
  assert.equal(meta.attested, true);
  // alias punctuation divergence must still collapse (qwen3:1.7b -> qwen3-1.7b)
  assert.ok(byRef['llama-local/qwen3-1.7b'], 'alias variant must merge via model_id');
  assert.equal(byRef['llama-local/qwen3-1.7b'].billing_scope, 'local-compute');
  assert.deepEqual(byRef['llama-local/k2-horizon-1b'].sources, ['canonical', 'hosted', 'local']);
  // hosted free tier preserved, not upgraded/downgraded
  assert.equal(byRef['kilo/meta/muse-ember-1.1:free'].billing_scope, 'free-tier');
  assert.equal(byRef['kilo/meta/muse-ember-1.1:free'].quota_scope, 'provider-pool:kilo');
});

test('WS705 conflicts fail closed: PAID anywhere bills, UNAVAILABLE anywhere blocks, broken attestation ignored', () => {
  const cat = buildUnifiedCatalog({
    hosted: [hostedEntry({ ref: 'acme/paid-ish', upstream_model_id: 'paid-ish' })],
    canonical: [canonicalEntry({ model_id: 'paid-ish', cost: 'PAID', capabilities: [] })],
  });
  const m = cat.models.find((x) => x.ref === 'acme/paid-ish');
  assert.equal(m.billing_scope, 'paid-metered');
  assert.ok(cat.conflicts.some((c) => c.kind === 'COST_SOURCE_DISAGREEMENT' && c.identity === 'acme/paid-ish'));

  const cat2 = buildUnifiedCatalog({
    hosted: [hostedEntry({ ref: 'acme/down', upstream_model_id: 'down' })],
    canonical: [canonicalEntry({ model_id: 'down', status: 'UNAVAILABLE', capabilities: [] })],
  });
  assert.equal(cat2.models[0].status, 'UNAVAILABLE');

  const cat3 = buildUnifiedCatalog({
    hosted: [hostedEntry({
      ref: 'freellmapi/auto', provider: 'freellmapi', upstream_model_id: 'auto',
      billing_status: 'OWNER_ATTESTED_FREE', approval_source: 'SOMEONE_ELSE', paid_fallback_allowed: false,
    })],
  });
  const meta = cat3.models[0];
  assert.equal(meta.attested, false, 'incomplete attestation must not count');
  assert.notEqual(meta.billing_scope, 'owner-attested-free');
  assert.ok(cat3.conflicts.some((c) => c.kind === 'ATTESTATION_INCOMPLETE'));
});

test('WS705 canonical conversion: versioned rows validate, versionless skipped honestly', () => {
  const cat = buildUnifiedCatalog({ hosted: [hostedEntry()], canonical: [canonicalEntry()] });
  const { entries, skipped } = toCanonicalRegistry(cat);
  assert.ok(entries.length >= 1);
  for (const e of entries) {
    const v = validateModelEntry(e);
    assert.equal(v.ok, true, JSON.stringify(v.errors));
  }
  // hosted-only row has no model_version -> skipped, never invented
  const cat2 = buildUnifiedCatalog({ hosted: [hostedEntry()] });
  const conv2 = toCanonicalRegistry(cat2);
  assert.equal(conv2.entries.length, 0);
  assert.equal(conv2.skipped[0].reason, 'NO_VERSION');
  // and the canonical registry built from converted entries loads
  const reg = createModelRegistry(toCanonicalRegistry(buildUnifiedCatalog({ canonical: [canonicalEntry()] })).entries);
  assert.equal(reg.ok, true, JSON.stringify(reg.errors));
});

test('WS705 selection delegates gates to WS640: PAID/UNKNOWN/no-caps excluded with WS640 reasons', () => {
  const cat = buildUnifiedCatalog({
    hosted: [
      hostedEntry({ ref: 'acme/free-ok', upstream_model_id: 'free-ok' }),
      hostedEntry({ ref: 'acme/paid-x', upstream_model_id: 'paid-x', cost_status: 'PAID' }),
      hostedEntry({ ref: 'acme/unknown-x', upstream_model_id: 'unknown-x', cost_status: 'UNKNOWN', capability_evidence: { verified_capabilities_from_benchmark: ['read', 'write', 'test'] } }),
      hostedEntry({ ref: 'acme/nocaps', upstream_model_id: 'nocaps', capability_evidence: { verified_capabilities_from_benchmark: [], verified_capabilities: [] } }),
    ],
  });
  const rank = rankModelsForTask({ catalog: cat, ...CODING });
  assert.equal(rank.selected, 'acme/free-ok');
  assert.equal(rank.authorization.decision, 'NOT_GRANTED');
  const byRef = Object.fromEntries(rank.ranked.map((r) => [r.ref, r]));
  assert.ok(byRef['acme/unknown-x'].reasons.includes('COST_NOT_VERIFIED_FREE'), JSON.stringify(byRef['acme/unknown-x'].reasons));
  assert.ok(byRef['acme/nocaps'].reasons.includes('INSUFFICIENT_CAPABILITY_EVIDENCE'));
  assert.ok(byRef['acme/paid-x'].reasons.includes('COST_NOT_VERIFIED_FREE'));
  // delegated gate agrees with the direct WS640 selector on the same rows
  const direct = selectModelForTask(cat.models, CODING);
  assert.equal(direct.selected.ref, 'acme/free-ok');
});

test('WS705 learning fold: VERIFIED adaptive runs lift ranking; REPORTED-only never promotes', () => {
  const shaA = 'a'.repeat(64);
  const verifiedEntry = (modelRef, i) => ({
    taskType: 'CODING', modelRef, outcome: 'DONE_VERIFIED',
    evidenceSha256: shaA, quality: 'VERIFIED',
    capabilities: ['read', 'write', 'test'], at: `2026-12-0${i + 1}T00:00:00Z`, source: 'test',
  });
  const reportedEntry = (modelRef) => ({
    taskType: 'CODING', modelRef, outcome: 'DONE_VERIFIED', quality: 'REPORTED',
    evidenceSha256: null, capabilities: ['read', 'write', 'test'], source: 'test',
  });
  const cat = buildUnifiedCatalog({
    hosted: [
      hostedEntry({ ref: 'acme/learned', upstream_model_id: 'learned', benchmark_history: { runs: 1, clean_passes: 0 } }),
      hostedEntry({ ref: 'acme/benchonly', upstream_model_id: 'benchonly', benchmark_history: { runs: 10, clean_passes: 5 } }),
      hostedEntry({ ref: 'acme/reportedonly', upstream_model_id: 'reportedonly', benchmark_history: { runs: 1, clean_passes: 0 } }),
    ],
  });
  const entries = [
    verifiedEntry('acme/learned', 1), verifiedEntry('acme/learned', 2), verifiedEntry('acme/learned', 3),
    reportedEntry('acme/reportedonly'), reportedEntry('acme/reportedonly'), reportedEntry('acme/reportedonly'),
    reportedEntry('acme/reportedonly'), reportedEntry('acme/reportedonly'),
  ];
  const health = assessModelHealth({ catalog: cat, entries });
  // 3 VERIFIED @100% -> HEALTHY (learned); REPORTED-only can never be HEALTHY
  assert.equal(health.models['acme/learned'].verdict, 'HEALTHY');
  assert.notEqual(health.models['acme/reportedonly'].verdict, 'HEALTHY');
  const rank = rankModelsForTask({ catalog: cat, health, entries, ...CODING });
  assert.equal(rank.selected, 'acme/learned', JSON.stringify(rank.ranked.map((r) => [r.ref, r.reliability])));
  const rel = Object.fromEntries(rank.ranked.map((r) => [r.ref, r.reliability]));
  assert.ok(rel['acme/learned'] > rel['acme/benchonly'], 'learned reliability must beat benchmark-only');
  assert.ok(rel['acme/reportedonly'] == null || rel['acme/reportedonly'] < rel['acme/learned']);
});

test('WS705 quota detection: >=3 quota failures exclude the route; 2 do not', () => {
  const quotaFail = (modelRef) => ({
    taskType: 'CODING', modelRef, outcome: 'FAILED', quality: 'UNVERIFIED',
    reason: 'RATE_LIMITED quota exhausted: all routes reset in ~80s', evidenceSha256: null, source: 'test',
  });
  const cat = buildUnifiedCatalog({
    hosted: [
      hostedEntry({ ref: 'acme/quota-hit', upstream_model_id: 'quota-hit' }),
      hostedEntry({ ref: 'acme/almost', upstream_model_id: 'almost' }),
      hostedEntry({ ref: 'acme/clean', upstream_model_id: 'clean' }),
    ],
  });
  const entries = [quotaFail('acme/quota-hit'), quotaFail('acme/quota-hit'), quotaFail('acme/quota-hit'),
    quotaFail('acme/almost'), quotaFail('acme/almost')];
  const health = assessModelHealth({ catalog: cat, entries });
  assert.equal(health.models['acme/quota-hit'].verdict, 'QUOTA_EXHAUSTED');
  assert.notEqual(health.models['acme/almost'].verdict, 'QUOTA_EXHAUSTED');
  const rank = rankModelsForTask({ catalog: cat, health, entries, ...CODING });
  const byRef = Object.fromEntries(rank.ranked.map((r) => [r.ref, r]));
  assert.equal(byRef['acme/quota-hit'].eligible, false);
  assert.ok(byRef['acme/quota-hit'].reasons.includes('ROUTE_QUOTA_EXHAUSTED'));
  assert.notEqual(rank.selected, 'acme/quota-hit');
});

test('WS705 quota spread: distinct quota scopes preferred within the reliability window', () => {
  const mk = (ref, provider, passes) => hostedEntry({
    ref, provider, upstream_model_id: ref.split('/')[1],
    benchmark_history: { runs: 100, clean_passes: passes },
  });
  const cat = buildUnifiedCatalog({
    hosted: [
      mk('acme/m1', 'acme', 90),       // pool acme, rel 0.90
      mk('acme/m2', 'acme', 88),       // pool acme, rel 0.88
      mk('bravo/m3', 'bravo', 87),     // pool bravo, rel 0.87 (within 0.05 of m2)
    ],
  });
  const rank = rankModelsForTask({ catalog: cat, ...CODING });
  assert.deepEqual(rank.free_pool, ['acme/m1', 'bravo/m3', 'acme/m2']);
  const byRef = Object.fromEntries(rank.ranked.map((r) => [r.ref, r]));
  assert.equal(byRef['acme/m1'].quota_spread_hint, 'FRESH_SCOPE');
  assert.equal(byRef['acme/m2'].quota_spread_hint, 'SHARED_SCOPE_WITH_HIGHER_RANK');
});

test('WS705 free pool expansion + local last resort at equal reliability', () => {
  const cat = buildUnifiedCatalog({
    hosted: [
      hostedEntry({ ref: 'llama-local/tiny-1b-hosted', provider: 'llama-local', upstream_model_id: 'tiny-1b-hosted', cost_status: 'FREE_VERIFIED_LOCAL', benchmark_history: { runs: 10, clean_passes: 9 } }),
      hostedEntry({ ref: 'acme/hosted-a', upstream_model_id: 'hosted-a', benchmark_history: { runs: 10, clean_passes: 9 } }),
      hostedEntry({ ref: 'bravo/hosted-b', provider: 'bravo', upstream_model_id: 'hosted-b', benchmark_history: { runs: 10, clean_passes: 9 } }),
    ],
    localIdentities: [localEntry()],
  });
  const rank = rankModelsForTask({ catalog: cat, ...CODING });
  assert.equal(rank.free_pool.length, 3, JSON.stringify(rank.free_pool));
  assert.equal(new Set(rank.free_pool.map((r) => r.split('/')[0])).size, 3, 'three distinct providers in pool');
  // hosted before local at equal reliability (local is last resort)
  assert.ok(rank.free_pool.indexOf('acme/hosted-a') < rank.free_pool.indexOf('llama-local/tiny-1b-hosted'));
  assert.ok(rank.free_pool.indexOf('bravo/hosted-b') < rank.free_pool.indexOf('llama-local/tiny-1b-hosted'));
});

test('WS705 plugin parsers: v3 status shape + profiles; garbage fails soft', () => {
  const st = parsePluginStatusStats({ version: 3, modelStats: {
    'acme/x': { success: 9, failure: 1, avgLatencyMs: 1200, samples: 10 },
    'acme/y': { success: 1, failure: 4, avgLatencyMs: 3000, samples: 5 },
  } });
  assert.equal(st.records.length, 2);
  assert.equal(st.records[0].quality, 'REPORTED');
  const pr = parsePluginProfiles({ profiles: { 'acme/x': { quotaCallsCap: 10, quotaTokensCap: 99, healthScore: 0.9 } } });
  assert.equal(pr.records[0].quota_calls_cap, 10);
  const bad = parsePluginStatusStats(null);
  assert.ok(bad.errors.length);
  const bad2 = parsePluginProfiles('nope');
  assert.ok(bad2.errors.length);
  // reported stats fold into health as REPORTED (demote-only)
  const cat = buildUnifiedCatalog({ hosted: [hostedEntry({ ref: 'acme/y', upstream_model_id: 'y' })] });
  const health = assessModelHealth({ catalog: cat, pluginStats: parsePluginStatusStats({ modelStats: { 'acme/y': { success: 1, failure: 4 } } }).records });
  assert.equal(health.models['acme/y'].verdict, 'DEGRADED'); // reported_runs=5>=5, rate 0.2<0.5: demote-only folding
});

test('WS705 WS704 integration: unified rows feed model-backed strategies; PAID-only excluded', () => {
  const task = { task_id: 'X1', task_class: 'CODING', required_capabilities: ['read', 'write', 'test'], state: 'FAILED', attempt_count: 3, command: 'true' };
  const cat = buildUnifiedCatalog({ hosted: [hostedEntry({ ref: 'acme/free-ok', upstream_model_id: 'free-ok' })] });
  const g = generateStrategies(task, 'EXECUTOR_FAILURE', { models: cat.models });
  const mb = g.strategies.find((s) => s.kind === 'model-backed');
  assert.ok(mb, JSON.stringify(g));
  assert.equal(mb.model_ref, 'acme/free-ok');
  const paidCat = buildUnifiedCatalog({ hosted: [hostedEntry({ ref: 'acme/paid-x', upstream_model_id: 'paid-x', cost_status: 'PAID' })] });
  const g2 = generateStrategies(task, 'EXECUTOR_FAILURE', { models: paidCat.models });
  assert.ok(!g2.strategies.some((s) => s.kind === 'model-backed'));
  assert.ok(g2.excluded.some((e) => e.kind === 'model-backed' && /COST_NOT_VERIFIED_FREE/.test(e.reason)), JSON.stringify(g2.excluded));
});

test('WS705 WS703 integration: unregistered-model bottlenecks become drift signals', () => {
  const evalReport = {
    bottlenecks: [
      { id: 'BN-1', kind: 'UNREGISTERED_MODEL', severity: 'HIGH', subject: 'ghost/model-9', evidence: { runs: 4 } },
      { id: 'BN-2', kind: 'MISSING_EVIDENCE', severity: 'CRITICAL', subject: 'T1' },
      { id: 'BN-3', kind: 'MODEL_LATENCY', severity: 'LOW', subject: 'acme/x' },
    ],
  };
  const signals = extractModelSignalsFromEvaluation(evalReport);
  assert.equal(signals.length, 2);
  assert.equal(signals[0].kind, 'DRIFT_UNREGISTERED_MODEL');
  assert.equal(signals[0].subject, 'ghost/model-9');
  assert.equal(signals[1].kind, 'MODEL_SIGNAL');
  assert.deepEqual(extractModelSignalsFromEvaluation({}), []);
  assert.deepEqual(extractModelSignalsFromEvaluation(null), []);
});

test('WS705 CLI: real-data --list (26 identities) and --select CODING with reasons; missing file fails closed', () => {
  const mi = path.join(PC, 'model-intelligence.mjs');
  const base = [mi, '--hosted', path.join(ROOT, 'reports/hosted-free-model-registry.json'),
    '--local', path.join(PC, 'local-models/local-model-identities.json'),
    '--operational', path.join(PC, 'local-models/operational-registry.json')];
  const list = spawnSync(process.execPath, [...base, '--list'], { encoding: 'utf8' });
  assert.equal(list.status, 0, list.stderr);
  const lj = JSON.parse(list.stdout);
  assert.equal(lj.stats.unique_identities, 26);
  const sel = spawnSync(process.execPath, [...base, '--select', 'CODING'], { encoding: 'utf8' });
  assert.equal(sel.status, 0, sel.stderr);
  const sj = JSON.parse(sel.stdout);
  assert.equal(sj.selection, 'kilo/meta/muse-ember-1.1:free');
  assert.ok(sj.free_pool.length >= 3);
  assert.equal(sj.authorization.decision, 'NOT_GRANTED');
  const selTop = sj.ranked.find((r) => r.ref === sj.selection);
  assert.equal(selTop.billing_scope, 'free-tier');
  assert.equal(selTop.quota_scope, 'provider-pool:kilo');
  const bad = spawnSync(process.execPath, [mi, '--hosted', '/nonexistent-hosted.json', '--list'], { encoding: 'utf8' });
  assert.equal(bad.status, 1);
});

test('WS705 wiring + governance: tier manifest, CLI modes, protected invariants', (t) => {
  if (!canonicalProtectedPresent()) { t.skip(CANONICAL_SKIP_REASON); return; }
  const mod = fs.readFileSync(path.join(PC, 'model-intelligence.mjs'), 'utf8');
  assert.match(mod, /buildUnifiedCatalog/);
  assert.match(mod, /rankModelsForTask/);
  assert.match(mod, /assessModelHealth/);
  assert.match(mod, /NOT_GRANTED/);
  const handoff = fs.readFileSync(path.join(PC, 'local-handoff-check.mjs'), 'utf8');
  assert.ok(handoff.includes("'m0.5/project-control/model-intelligence.mjs'"), 'module must be in HANDOFF_TIERS.mvp');
  assert.equal(sha(path.join(PC, 'TASK-LEDGER.json')), '3a2264198d514d9bf57efe03a8dde7a0390f738a9c7721bf75655c4e5b120391');
  assert.equal(sha(path.join(PC, '../approval-broker/src/lock.js')), 'c73c8b95c82f4cf963a952aa947dbd61fa73d607a02837f21ddb304b94da38c0');
  assert.equal(sha(path.join(PC, '../approval-broker/src/wal.js')), '4430dcde7be592b867ca89b27dce707754582172e8f52069c4af45c031091007');
  const live = path.join(os.homedir(), '.config/opencode/plugins/model-fallback/index.js');
  const chain = path.join(os.homedir(), '.config/opencode/plugins/model-fallback/fallback-chain.json');
  if (fs.existsSync(live)) assert.equal(sha(live), 'b297b1a5c7b5abca9b0dce5e5cd1f3c6fb19ad402956408f6cebe89ce1da3e02');
  if (fs.existsSync(chain)) assert.equal(sha(chain), '5f903747fdad4de1d30b902e2a85313a6d5be7d2813bc3a6c1e09a784d3bef43');
  assert.equal(fs.existsSync(path.join(os.homedir(), '.local/share/cai/experience')), false, 'no production store may be created');
});
