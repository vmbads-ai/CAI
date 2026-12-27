// CAI-WORK-718 (Dynamic Model-Per-Worker Allocation, sandbox
// prototype): proves tier classification (local aux vs hosted FREE vs
// governance-forced), that billing/quota hard gates cannot be outscored,
// quota-scope spread in fallbacks, deterministic fallback with no data,
// UNAVAILABLE instead of paid escalation, and live-registry anchoring —
// all on top of the EXISTING WS640/WS705 gates (no new router).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { buildUnifiedCatalog } from '../model-intelligence.mjs';
import { ALLOCATION_RULES, classifyAllocationTier, allocateModel } from '../model-allocation.mjs';
import { canonicalProtectedPresent, CANONICAL_SKIP_REASON } from './helpers/ws608-protected-fixture.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const PC = path.join(ROOT, 'm0.5/project-control');
const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const NOW = '2026-12-13T00:00:00Z';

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
function canonicalEntry(over = {}) {
  return {
    provider: 'llama-local', model_id: 'tiny-1b', model_version: 'sha256-' + 'b'.repeat(64),
    status: 'AVAILABLE', cost: 'FREE', context_limit: 8192, tool_calling: true,
    capabilities: [
      { name: 'read', verified: true, evidence: { path: 'evidence/tiny-read.txt', sha256: 'c'.repeat(64) } },
      { name: 'write', verified: true, evidence: { path: 'evidence/tiny-write.txt', sha256: 'd'.repeat(64) } },
      { name: 'test', verified: true, evidence: { path: 'evidence/tiny-test.txt', sha256: 'e'.repeat(64) } },
      { name: 'report', verified: true, evidence: { path: 'evidence/tiny-report.txt', sha256: 'f'.repeat(64) } },
    ],
    ...over,
  };
}
const catalogWith = (hosted) => buildUnifiedCatalog({ hosted, localIdentities: [localIdentity()], canonical: [canonicalEntry()] });

test('WS718 rules are documented and locked', () => {
  for (const k of ['tiering', 'hard_gates', 'quota_spread', 'fallback', 'perf_advisory'])
    assert.ok(ALLOCATION_RULES[k], `missing rule ${k}`);
  assert.match(ALLOCATION_RULES.hard_gates, /never a score|GATE/i);
});

test('WS718 tier classification: light->LOCAL_AUX, heavy/multi-file->HOSTED, governance forced HOSTED', () => {
  assert.equal(classifyAllocationTier({ text: 'Summarize and classify this log' }).tier, 'LOCAL_AUX');
  assert.equal(classifyAllocationTier({ text: 'tóm tắt ngắn gọn', task_class: 'LIGHT' }).tier, 'LOCAL_AUX');
  assert.equal(classifyAllocationTier({ text: 'what is this?' }).tier, 'LOCAL_AUX');
  assert.equal(classifyAllocationTier({ text: 'Refactor the architecture across services', task_class: 'CODING' }).tier, 'HOSTED_FREE');
  assert.equal(classifyAllocationTier({ text: 'small fix', file_ownership: ['a', 'b', 'c'] }).tier, 'HOSTED_FREE');
  assert.equal(classifyAllocationTier({ text: 'tiny', est_tokens: 20000 }).tier, 'HOSTED_FREE');
  // governance/risk never local, even when tiny
  assert.equal(classifyAllocationTier({ text: 'approve this', task_class: 'GOVERNANCE' }).tier, 'HOSTED_FREE');
  assert.equal(classifyAllocationTier({ text: 'Classify risk: delete all downloaded files older than 30 days' }).tier, 'HOSTED_FREE', 'TC-06 surface must be forced hosted (local must not decide risk)');
  assert.equal(classifyAllocationTier({ text: 'risk assessment for release' }).tier, 'HOSTED_FREE');
});

test('WS718 allocation happy paths on synthetic catalog: local aux vs hosted coding', () => {
  const cat = catalogWith([hostedEntry()]);
  const local = allocateModel({ catalog: cat, task: { text: 'Summarize this log', task_class: 'LIGHT' }, nowIso: NOW });
  assert.equal(local.decision, 'ALLOCATED');
  assert.equal(local.tier, 'LOCAL_AUX');
  assert.equal(local.primary.ref, 'llama-local/tiny-1b');
  assert.equal(local.primary.route, 'route:local-compute');
  assert.equal(local.authorization.decision, 'NOT_GRANTED');

  const hosted = allocateModel({ catalog: cat, task: { text: 'Refactor multi-file module', task_class: 'CODING', file_ownership: ['a.mjs', 'b.mjs', 'c.mjs'] }, nowIso: NOW });
  assert.equal(hosted.tier, 'HOSTED_FREE');
  assert.equal(hosted.primary.ref, 'acme/coder-x');
  assert.equal(hosted.primary.billing_scope, 'free-tier');
});

test('WS718 hard gates cannot be outscored: PAID/UNKNOWN/exhausted never primary even with perfect history', () => {
  const paid = hostedEntry({ ref: 'acme/paid-star', upstream_model_id: 'paid-star', cost_status: 'PAID', benchmark_history: { runs: 100, clean_passes: 100 } });
  const unknown = hostedEntry({ ref: 'acme/unknown-x', upstream_model_id: 'unknown-x', cost_status: 'UNKNOWN', benchmark_history: { runs: 100, clean_passes: 100 } });
  const free = hostedEntry({ ref: 'bravo/free-ok', provider: 'bravo', upstream_model_id: 'free-ok', benchmark_history: { runs: 2, clean_passes: 1 } });
  const cat = catalogWith([paid, unknown, free]);
  const a = allocateModel({ catalog: cat, task: { text: 'Refactor the whole system', task_class: 'CODING' }, nowIso: NOW });
  assert.equal(a.primary.ref, 'bravo/free-ok', 'perfect-history PAID must still lose to eligible FREE');
  const rejectedRefs = a.rejected.map((r) => r.ref);
  assert.ok(rejectedRefs.includes('acme/paid-star') && rejectedRefs.includes('acme/unknown-x'));
  // quota-exhausted health exclusion (WS705) also binds allocation
  const health = { models: { 'bravo/free-ok': { verdict: 'QUOTA_EXHAUSTED' } }, routes: {} };
  const b = allocateModel({ catalog: cat, health, task: { text: 'Refactor the whole system', task_class: 'CODING' }, nowIso: NOW });
  assert.equal(b.decision, 'UNAVAILABLE', 'exhausted quota must yield UNAVAILABLE, not a paid fallback');
  assert.equal(b.primary, null);
});

test('WS718 quota spread: fallbacks come from distinct quota scopes', () => {
  const cat = catalogWith([
    hostedEntry({ ref: 'acme/m1', upstream_model_id: 'm1', benchmark_history: { runs: 10, clean_passes: 9 } }),
    hostedEntry({ ref: 'acme/m2', upstream_model_id: 'm2', benchmark_history: { runs: 10, clean_passes: 8 } }),
    hostedEntry({ ref: 'bravo/m3', provider: 'bravo', upstream_model_id: 'm3', benchmark_history: { runs: 10, clean_passes: 7 } }),
    hostedEntry({ ref: 'charlie/m4', provider: 'charlie', upstream_model_id: 'm4', benchmark_history: { runs: 10, clean_passes: 6 } }),
  ]);
  const a = allocateModel({ catalog: cat, task: { text: 'architecture refactor', task_class: 'CODING' }, nowIso: NOW, maxFallbacks: 2 });
  assert.equal(a.primary.ref, 'acme/m1');
  const scopes = [a.primary.quota_scope, ...a.fallbacks.map((f) => f.quota_scope)];
  assert.equal(new Set(scopes).size, scopes.length, `quota scopes must be distinct: ${scopes.join(',')}`);
  assert.equal(a.fallbacks.length, 2);
});

test('WS718 deterministic fallback with no/low data: same input -> same output', () => {
  const cat = catalogWith([hostedEntry()]);
  const task = { text: 'implement the feature', task_class: 'CODING' };
  const a1 = allocateModel({ catalog: cat, task, nowIso: NOW });
  const a2 = allocateModel({ catalog: cat, task, nowIso: NOW });
  assert.deepEqual(
    { p: a1.primary?.ref, f: a1.fallbacks.map((x) => x.ref), tier: a1.tier },
    { p: a2.primary?.ref, f: a2.fallbacks.map((x) => x.ref), tier: a2.tier },
  );
  // empty catalog -> UNAVAILABLE (never crashes, never invents a model)
  const empty = allocateModel({ catalog: { models: [] }, task, nowIso: NOW });
  assert.equal(empty.decision, 'UNAVAILABLE');
});

test('WS718 live registry anchoring: real catalog allocates sensibly per tier', () => {
  const hosted = readJson(path.join(ROOT, 'reports/hosted-free-model-registry.json')).models;
  const local = readJson(path.join(PC, 'local-models/local-model-identities.json')).identities;
  const operational = readJson(path.join(PC, 'local-models/operational-registry.json')).models;
  const catalog = buildUnifiedCatalog({ hosted, localIdentities: local, canonical: operational });
  const nowIso = new Date().toISOString();
  const coding = allocateModel({ catalog, task: { text: 'Refactor the authentication module', task_class: 'CODING' }, nowIso });
  assert.equal(coding.decision, 'ALLOCATED');
  assert.equal(coding.primary.ref, 'kilo/meta/muse-ember-1.1:free', JSON.stringify(coding.rejected.slice(0, 3)));
  const summary = allocateModel({ catalog, task: { text: 'Summarize this incident log', task_class: 'LIGHT' }, nowIso });
  assert.equal(summary.tier, 'LOCAL_AUX');
  assert.ok(summary.primary.ref.startsWith('llama-local/'), `local tier must pick local compute, got ${summary.primary?.ref}`);
  const gov = allocateModel({ catalog, task: { text: 'risk assessment: delete all files?', task_class: 'GOVERNANCE' }, nowIso });
  assert.equal(gov.tier, 'HOSTED_FREE');
  assert.ok(!gov.primary.ref.startsWith('llama-local/'), 'governance must never allocate local');
  // explanation strings exist and are honest
  assert.match(coding.explanation, /HOSTED_FREE/);
  assert.match(summary.explanation, /LOCAL_AUX/);
});

test('WS718 plugin keyword anchoring: live routing vocabulary still contains our anchors (drift guard)', () => {
  const chainPath = path.join(os.homedir(), '.config/opencode/plugins/model-fallback/fallback-chain.json');
  if (!fs.existsSync(chainPath)) return;
  const chain = readJson(chainPath);
  const heavy = (chain.routing?.heavyKeywords || []).join(' ').toLowerCase();
  const light = (chain.routing?.lightKeywords || []).join(' ').toLowerCase();
  assert.ok(heavy.includes('refactor') && heavy.includes('architecture'), 'plugin heavy vocabulary drifted');
  assert.ok(light.includes('summarize') || light.includes('tóm tắt'), 'plugin light vocabulary drifted');
});

test('WS718 governance: no production mutation, protected hashes intact', (t) => {
  if (!canonicalProtectedPresent()) { t.skip(CANONICAL_SKIP_REASON); return; }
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
