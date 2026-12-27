// CAI-WORK-720 (Model Allocation Evaluation & Adaptive Policy Readiness):
// builds the worker capability matrix with explicit VERIFIED/INFERRED/
// UNKNOWN confidence, evaluates the WS718 allocation policy per worker
// profile against the real registry (tier fit, capability fit, billing/
// quota gates, honest findings), measures allocation overhead, and proves
// hard gates/policy constants were not changed by this evaluation.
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
import { classifyAllocationTier, ALLOCATION_RULES } from '../model-allocation.mjs';
import {
  ALLOCATION_EVAL_SCHEMA, CONFIDENCE, CONFIDENCE_RULES, WORKER_PROFILES,
  confidenceFor, buildCapabilityMatrix, evaluateAllocation, measureAllocationOverhead,
} from '../allocation-evaluation.mjs';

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

test('WS720 evaluation is documented, frozen, and has no dispatch surface', () => {
  assert.equal(ALLOCATION_EVAL_SCHEMA, 'cai-allocation-evaluation-v1');
  assert.equal(Object.keys(CONFIDENCE_RULES).sort().join(','), 'INFERRED,UNKNOWN,VERIFIED');
  assert.equal(WORKER_PROFILES.length, 6);
  const ids = WORKER_PROFILES.map((p) => p.id);
  assert.deepEqual(ids, ['coding-patch', 'planning', 'summarization', 'log-analysis', 'debugging', 'governance-risk']);
  // Every profile carries an expected tier derived from the WS718 contract.
  for (const p of WORKER_PROFILES) {
    assert.ok(['LOCAL_AUX', 'HOSTED_FREE'].includes(p.expectedTier), p.id);
    assert.ok(Array.isArray(p.task.required_capabilities) || p.id === 'governance-risk', p.id);
  }
  // Module is pure: no dispatch/IO/authority surfaces.
  const src = fs.readFileSync(path.join(PC, 'allocation-evaluation.mjs'), 'utf8');
  for (const banned of ['spawnSync', 'spawn(', 'board.claim', 'authorizeDispatch(', 'fetch(', 'writeFileSync', 'renameSync']) {
    assert.equal(src.includes(banned), false, `evaluation must not contain ${banned}`);
  }
  assert.match(src, /NOT_GRANTED/);
});

test('WS720 confidence rules: VERIFIED needs caps + runs>=3; else INFERRED/UNKNOWN', () => {
  const verifiedRow = { benchmark_history: { runs: 20, clean_passes: 18 }, verified_capabilities: ['read', 'write'] };
  assert.equal(confidenceFor(verifiedRow, ['read', 'write']).confidence, CONFIDENCE.VERIFIED);
  // caps covered but evidence thin -> INFERRED
  assert.equal(confidenceFor({ benchmark_history: { runs: 1, clean_passes: 1 }, verified_capabilities: ['read'] }, ['read']).confidence, CONFIDENCE.INFERRED);
  // caps missing + no runs -> UNKNOWN
  assert.equal(confidenceFor({ benchmark_history: { runs: 0 }, verified_capabilities: [] }, ['write']).confidence, CONFIDENCE.UNKNOWN);
  // caps missing but history exists -> INFERRED (fallback-grade)
  assert.equal(confidenceFor({ benchmark_history: { runs: 5, clean_passes: 4 }, verified_capabilities: ['read'] }, ['test']).confidence, CONFIDENCE.INFERRED);
  assert.equal(confidenceFor(null, []).confidence, CONFIDENCE.UNKNOWN);
});

test('WS720 capability matrix on real registry: evidence tiers counted honestly', () => {
  const cat = realCatalog();
  const { matrix, summary } = buildCapabilityMatrix({ catalog: cat });
  assert.equal(matrix.length, 26);
  assert.equal(summary.models, 26);
  // Known evidence distribution from the registry (anchored, drift-guarded).
  assert.equal(summary.with_runs_ge_3, 13);
  assert.equal(summary.with_zero_runs, 13);
  const muse = matrix.find((m) => m.ref === 'kilo/meta/muse-ember-1.1:free');
  assert.equal(muse.cells['coding-patch'].confidence, CONFIDENCE.VERIFIED);
  assert.equal(muse.benchmark_runs, 20);
  const groq = matrix.find((m) => m.ref === 'groq/openai/gpt-oss-120b');
  assert.equal(groq.benchmark_runs, 0);
  assert.equal(groq.cells['coding-patch'].confidence, CONFIDENCE.UNKNOWN, 'zero-run + no caps must be UNKNOWN for coding');
  // No model may claim VERIFIED without runs>=3.
  for (const m of matrix) {
    for (const [pid, cell] of Object.entries(m.cells)) {
      if (cell.confidence === CONFIDENCE.VERIFIED) assert.ok(m.benchmark_runs >= 3, `${m.ref}/${pid}`);
      if (cell.confidence === CONFIDENCE.UNKNOWN) assert.ok(cell.reason.startsWith('NO_DATA') || cell.reason === 'NOT_IN_CATALOG', `${m.ref}/${pid}: ${cell.reason}`);
    }
  }
});

test('WS720 per-worker evaluation: tier fit + capability fit + gates on real registry', () => {
  const cat = realCatalog();
  const ev = evaluateAllocation({ catalog: cat, nowIso: NOW });
  assert.equal(ev.summary.cases, 6);
  assert.equal(ev.summary.tier_ok, 6, 'every worker profile must land in its expected tier');
  assert.equal(ev.summary.gates_ok, 6, 'no paid primary, no rejected-selected, quota spread intact');
  for (const c of ev.cases) {
    assert.ok(c.tier_ok, `${c.worker}: ${c.actual_tier} != ${c.expected_tier}`);
    assert.ok(c.gates_ok, `${c.worker}: ${JSON.stringify(c.gates_detail)}`);
    assert.ok(c.primary, `${c.worker} must allocate a primary`);
    assert.ok(c.explanation.includes(c.primary), `${c.worker} explanation must name the primary`);
    assert.equal(c.authorization.decision, 'NOT_GRANTED');
    // quota spread across primary + fallbacks
    assert.equal(new Set([c.primary, ...c.fallbacks]).size === 1 + c.fallbacks.length, true);
  }
  // Anchors: light workers on local compute, governance never local.
  const sum = ev.cases.find((c) => c.worker === 'summarization');
  assert.equal(sum.actual_tier, 'LOCAL_AUX');
  assert.ok(sum.primary.startsWith('llama-local/'));
  const gov = ev.cases.find((c) => c.worker === 'governance-risk');
  assert.equal(gov.actual_tier, 'HOSTED_FREE');
  assert.ok(!gov.primary.startsWith('llama-local/'));
  // No paid/unknown-billing model ever selected.
  for (const c of ev.cases) {
    const row = cat.models.find((m) => m.ref === c.primary);
    assert.match(String(row.cost_status), /^FREE/, `${c.worker}: paid/unknown billing selected`);
  }
});

test('WS720 findings are honest and advisory: concentration + local gap, no policy mutation', () => {
  const cat = realCatalog();
  const ev = evaluateAllocation({ catalog: cat, nowIso: NOW });
  const ids = ev.findings.map((f) => f.id);
  // Hosted concentration is a real property of current evidence (4 hosted
  // profiles share one primary) — must be reported, not hidden.
  assert.ok(ids.includes('F-PRIM-CONCENTRATION'), `findings: ${ids.join(',')}`);
  const conc = ev.findings.find((f) => f.id === 'F-PRIM-CONCENTRATION');
  assert.equal(conc.confidence, CONFIDENCE.VERIFIED);
  assert.equal(conc.severity, 'MEDIUM');
  assert.match(conc.detail, /HOSTED_FREE/);
  // Local reliability gap is INFERRED (quality data, not proof).
  const gap = ev.findings.find((f) => f.id === 'F-LOCAL-RELIABILITY-GAP');
  assert.ok(gap);
  assert.equal(gap.confidence, CONFIDENCE.INFERRED);
  // Findings are advisory: remediation must not alter gates/policy.
  for (const f of ev.findings) {
    assert.ok(f.remediation && f.remediation.length > 10, f.id);
    assert.equal(ev.authorization.decision, 'NOT_GRANTED');
  }
  // Hard gates untouched: WS718 policy file as hardened by WS723 (B-722-1
  // validation only; ALLOCATION_RULES and ranking behavior unchanged).
  assert.equal(sha(path.join(PC, 'model-allocation.mjs')), 'bd1e3e2564ca11f8ea0240188f9854685e66e9797561d74aa4ebfd82c27360e0');
  assert.equal(ALLOCATION_RULES.hard_gates.includes('never promote an ineligible one'), true);
  // classifyAllocationTier unchanged behavior on governance anchor.
  assert.equal(classifyAllocationTier({ text: 'risk: delete all files', task_class: 'LIGHT' }).tier, 'HOSTED_FREE');
});

test('WS720 adaptive readiness: evaluation is deterministic (same input -> same output)', () => {
  const cat = realCatalog();
  const a = evaluateAllocation({ catalog: cat, nowIso: NOW });
  const b = evaluateAllocation({ catalog: cat, nowIso: NOW });
  assert.deepEqual(a.cases, b.cases);
  assert.deepEqual(a.findings, b.findings);
  assert.deepEqual(a.summary, b.summary);
  // Confidence matrix also deterministic.
  assert.deepEqual(buildCapabilityMatrix({ catalog: cat }), buildCapabilityMatrix({ catalog: cat }));
});

test('WS720 allocation overhead: measured with hrtime, bounded, per-profile', () => {
  const cat = realCatalog();
  const oh = measureAllocationOverhead({ catalog: cat, nowIso: NOW, iterations: 50 });
  assert.equal(oh.iterations_per_profile, 50);
  assert.equal(Object.keys(oh.per_profile).length, 6);
  for (const [id, x] of Object.entries(oh.per_profile)) {
    assert.equal(x.n, 50, id);
    assert.ok(x.p50_ms > 0 && x.p95_ms >= x.p50_ms, `${id}: ${JSON.stringify(x)}`);
    assert.ok(x.p95_ms < 50, `${id} p95 must stay far below dispatch budgets: ${x.p95_ms}ms`);
  }
  assert.ok(oh.overall_p95_ms < 50);
  assert.match(oh.note, /no inference/);
  assert.equal(oh.authorization.decision, 'NOT_GRANTED');
});

test('WS720 governance: no production mutation from the evaluation', (t) => {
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
