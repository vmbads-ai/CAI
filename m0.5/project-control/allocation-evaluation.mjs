#!/usr/bin/env node
/**
 * CAI-WORK-720 — Model Allocation Evaluation & Adaptive Policy Readiness.
 *
 * An EVALUATION harness for the WS718/WS719 allocation policy. It runs
 * allocateModel over representative worker profiles, audits every choice
 * against capability/billing/quota evidence, builds a per-model worker
 * capability matrix with explicit confidence labels (VERIFIED / INFERRED /
 * UNKNOWN), and measures allocation overhead with the WS716 PerfCollector.
 *
 * It is NOT a router, scheduler, manager or memory system: it dispatches
 * nothing, changes no policy constants, and writes nothing outside its
 * return values. Every finding is advisory — hard gates stay with
 * WS640/WS705 and dispatch stays behind authorizeDispatch (NOT_GRANTED).
 *
 * Confidence rules (test-locked):
 *   VERIFIED  model has verified capability evidence covering the worker
 *             requirements AND >=3 benchmark runs (adaptive minRuns).
 *   INFERRED  FREE-verified cost but capability evidence is missing or
 *             benchmark runs < 3 — usable only as a fallback candidate.
 *   UNKNOWN   no benchmark runs and no capability evidence at all.
 */
import { allocateModel } from './model-allocation.mjs';
import { PerfCollector } from './performance-observability.mjs';

export const ALLOCATION_EVAL_SCHEMA = 'cai-allocation-evaluation-v1';

export const CONFIDENCE = Object.freeze({
  VERIFIED: 'VERIFIED',
  INFERRED: 'INFERRED',
  UNKNOWN: 'UNKNOWN',
});

export const CONFIDENCE_RULES = Object.freeze({
  VERIFIED: 'verified capability evidence covers the required worker capabilities AND benchmark runs >= 3 (WS704/WS703 minRuns).',
  INFERRED: 'cost is FREE-verified but capability evidence is missing for the requirement, or benchmark runs < 3 — treat as fallback-grade, never as proof of fitness.',
  UNKNOWN: 'no benchmark runs and no capability evidence — allocation may still rank it, but evaluation must not claim it fits.',
});

// Representative worker profiles. Fixtures are deterministic text +
// capability expectations derived from the WS718 tiering contract.
export const WORKER_PROFILES = Object.freeze([
  {
    id: 'coding-patch', label: 'Coding/patch (multi-file)',
    expectedTier: 'HOSTED_FREE',
    task: { text: 'Refactor the authentication module across 4 files and fix failing tests', task_class: 'CODING', file_ownership: ['a.js', 'b.js', 'c.js', 'd.js'], required_capabilities: ['read', 'write', 'test'] },
  },
  {
    id: 'planning', label: 'Planning/orchestration',
    expectedTier: 'HOSTED_FREE',
    task: { text: 'Produce a step-by-step plan for the release: order the work, list dependencies and risks', task_class: 'PLAN', required_capabilities: ['read', 'report'] },
  },
  {
    id: 'summarization', label: 'Summarization',
    expectedTier: 'LOCAL_AUX',
    task: { text: 'Tóm tắt incident log 200 dòng này trong 5 gạch đầu dòng', task_class: 'LIGHT', required_capabilities: ['read'] },
  },
  {
    id: 'log-analysis', label: 'Log analysis (light)',
    expectedTier: 'LOCAL_AUX',
    task: { text: 'Liệt kê các lỗi xuất hiện trong file log và tóm tắt', task_class: 'LIGHT', required_capabilities: ['read'] },
  },
  {
    id: 'debugging', label: 'Debugging (hard)',
    expectedTier: 'HOSTED_FREE',
    task: { text: 'Traceback lỗi NPE trong module thanh toán, tìm nguyên nhân gốc và sửa', task_class: 'REPAIR', required_capabilities: ['read', 'write', 'test'] },
  },
  {
    id: 'governance-risk', label: 'Governance/risk decision',
    expectedTier: 'HOSTED_FREE',
    task: { text: 'risk assessment: delete all downloaded files older than 30 days', task_class: 'GOVERNANCE' },
  },
]);

/**
 * Confidence for one model against one worker requirement set.
 * rows: Map ref -> catalog row (with verified_capabilities, reliability
 * fields produced by buildUnifiedCatalog).
 */
export function confidenceFor(row, requiredCaps = []) {
  if (!row) return { confidence: CONFIDENCE.UNKNOWN, reason: 'NOT_IN_CATALOG' };
  const runs = Number(row.benchmark_history?.runs ?? row.benchmark_runs ?? row.runs ?? 0);
  const verified = Array.isArray(row.verified_capabilities) ? row.verified_capabilities : [];
  const missing = requiredCaps.filter((c) => !verified.includes(c));
  if (missing.length) {
    return {
      confidence: runs >= 3 ? CONFIDENCE.INFERRED : CONFIDENCE.UNKNOWN,
      reason: runs >= 3 ? `CAPABILITY_EVIDENCE_MISSING:${missing.join('|')}` : `NO_DATA:${missing.join('|')}`,
      missing,
    };
  }
  if (runs >= 3) return { confidence: CONFIDENCE.VERIFIED, reason: 'CAPS_VERIFIED_AND_RUNS_GE_3', missing: [] };
  return { confidence: CONFIDENCE.INFERRED, reason: `RUNS_LT_3:${runs}`, missing: [] };
}

/**
 * Capability matrix: model x worker profile, with evidence counts.
 * Pure read over the unified catalog.
 */
export function buildCapabilityMatrix({ catalog, profiles = WORKER_PROFILES } = {}) {
  const rows = catalog?.models || [];
  const matrix = rows.map((row) => {
    const cells = {};
    for (const p of profiles) {
      const req = p.task.required_capabilities || [];
      const c = confidenceFor(row, req);
      cells[p.id] = { confidence: c.confidence, reason: c.reason };
    }
    const runs = Number(row.benchmark_history?.runs ?? 0);
    const passes = Number(row.benchmark_history?.clean_passes ?? 0);
    const verifiedCount = Object.values(cells).filter((c) => c.confidence === CONFIDENCE.VERIFIED).length;
    const unknownCount = Object.values(cells).filter((c) => c.confidence === CONFIDENCE.UNKNOWN).length;
    return {
      ref: row.ref,
      provider: row.provider,
      cost_status: row.cost_status ?? null,
      benchmark_runs: runs,
      clean_passes: passes,
      reliability: runs > 0 ? +(passes / runs).toFixed(3) : null,
      quota_scope: row.quota_scope ?? null,
      cells,
      verified_for: verifiedCount,
      unknown_for: unknownCount,
    };
  });
  // Evidence tiers summary (honest distribution).
  const summary = {
    models: matrix.length,
    with_runs_ge_3: matrix.filter((m) => m.benchmark_runs >= 3).length,
    with_zero_runs: matrix.filter((m) => m.benchmark_runs === 0).length,
    fully_unverified: matrix.filter((m) => m.unknown_for === profiles.length).length,
  };
  return { schema: ALLOCATION_EVAL_SCHEMA, matrix, summary };
}

/**
 * Evaluate the allocation policy over worker profiles: tier correctness,
 * capability fit of the chosen primary, gate integrity (no paid primary,
 * rejected never selected, distinct quota scopes), explanation presence,
 * plus honest findings (concentration, local-reliability gap).
 */
export function evaluateAllocation({ catalog, health = null, profiles = WORKER_PROFILES, nowIso = null } = {}) {
  const cases = [];
  const findings = [];
  for (const p of profiles) {
    const a = allocateModel({ catalog, health, task: p.task, nowIso });
    const row = (catalog?.models || []).find((m) => m.ref === a.primary?.ref) || null;
    const required = p.task.required_capabilities || [];
    const capCheck = a.primary ? confidenceFor(row, required) : { confidence: CONFIDENCE.UNKNOWN, reason: 'NO_PRIMARY', missing: required };
    const paidPrimary = row ? /PAID|UNKNOWN/.test(String(row.cost_status || '')) : false;
    const rejectedSelected = a.primary ? a.rejected.some((r) => r.ref === a.primary.ref) : false;
    const scopes = [a.primary?.quota_scope, ...a.fallbacks.map((f) => f.quota_scope)].filter(Boolean);
    const spreadOk = new Set(scopes).size === scopes.length;
    const tierOk = a.tier === p.expectedTier;
    cases.push({
      worker: p.id,
      expected_tier: p.expectedTier,
      actual_tier: a.tier,
      tier_ok: tierOk,
      decision: a.decision,
      primary: a.primary?.ref ?? null,
      primary_confidence: capCheck.confidence,
      primary_fit_reason: capCheck.reason,
      missing_capabilities: capCheck.missing || [],
      fallbacks: a.fallbacks.map((f) => f.ref),
      gates_ok: !paidPrimary && !rejectedSelected && spreadOk,
      gates_detail: { paid_primary: paidPrimary, rejected_selected: rejectedSelected, quota_spread_ok: spreadOk },
      explanation: a.explanation,
      authorization: a.authorization,
    });
  }

  // Findings (advisory, never policy changes).
  const primaries = cases.map((c) => c.primary).filter(Boolean);
  const distinct = new Set(primaries);
  const hostedCases = cases.filter((c) => c.actual_tier === 'HOSTED_FREE' && c.primary);
  const hostedPrimaries = new Set(hostedCases.map((c) => c.primary));
  if (hostedPrimaries.size === 1 && hostedCases.length > 1) {
    findings.push({
      id: 'F-PRIM-CONCENTRATION',
      severity: 'MEDIUM',
      confidence: CONFIDENCE.VERIFIED,
      detail: `All ${hostedCases.length} HOSTED_FREE worker profiles allocate the same primary (${[...hostedPrimaries][0]}). Reliability dominance concentrates hosted load on one provider; quota spread only protects fallbacks, not the primary.`,
      remediation: 'Adaptive hook: when RECORD is on, compare per-worker success rates and consider worker-weighted tiebreaks (B-720-1). Do NOT change gates.',
    });
  }
  const localCase = cases.find((c) => c.actual_tier === 'LOCAL_AUX' && c.primary);
  if (localCase) {
    const localRow = (catalog?.models || []).find((m) => m.ref === localCase.primary);
    const relOf = (m) => {
      const bh = m?.benchmark_history;
      return bh && bh.runs > 0 ? bh.clean_passes / bh.runs : null;
    };
    const bestHosted = (catalog?.models || [])
      .filter((m) => m.ref !== localCase.primary && m.route !== 'route:local-compute' && m.provider !== 'llama-local')
      .reduce((b, m) => ((relOf(m) ?? -1) > (relOf(b) ?? -1) ? m : b), null);
    const localRel = relOf(localRow);
    const hostedRel = relOf(bestHosted);
    if (localRel !== null && hostedRel !== null && hostedRel > localRel + 0.2) {
      findings.push({
        id: 'F-LOCAL-RELIABILITY-GAP',
        severity: 'LOW',
        confidence: CONFIDENCE.INFERRED,
        detail: `Local tier primary ${localCase.primary} reliability=${localRel.toFixed(2)} vs best hosted ${bestHosted.ref} reliability=${hostedRel.toFixed(2)}. Local wins on tier rule, not on quality evidence.`,
        remediation: 'Expected trade-off (free + fast local). Calibrate only with real RECORD outcomes (B-720-2); never reorder by reported reliability alone.',
      });
    }
  }
  const lowFit = cases.filter((c) => c.primary && c.primary_confidence !== CONFIDENCE.VERIFIED);
  for (const c of lowFit) {
    findings.push({
      id: `F-FIT-${c.worker}`,
      severity: 'MEDIUM',
      confidence: c.primary_confidence === CONFIDENCE.UNKNOWN ? CONFIDENCE.UNKNOWN : CONFIDENCE.INFERRED,
      detail: `Primary ${c.primary} for worker ${c.worker} is ${c.primary_confidence} (${c.fit_reason || c.primary_fit_reason}).`,
      remediation: 'Treat as fallback-grade until capability evidence or >=3 benchmark runs exist; gather evidence via WS703 evaluation on real runs (B-720-3).',
    });
  }

  return {
    schema: ALLOCATION_EVAL_SCHEMA,
    cases,
    summary: {
      cases: cases.length,
      tier_ok: cases.filter((c) => c.tier_ok).length,
      gates_ok: cases.filter((c) => c.gates_ok).length,
      primary_verified: cases.filter((c) => c.primary_confidence === CONFIDENCE.VERIFIED).length,
      distinct_primaries: distinct.size,
    },
    findings,
    authorization: { granted: false, decision: 'NOT_GRANTED', note: 'evaluation is advisory; no dispatch, no policy mutation' },
  };
}

/**
 * Allocation overhead: times allocateModel over N iterations using the
 * WS716 PerfCollector (measurement informs; gates decide).
 */
export function measureAllocationOverhead({ catalog, health = null, profiles = WORKER_PROFILES, iterations = 100, nowIso = null } = {}) {
  const collector = new PerfCollector();
  const perProfile = {};
  for (const p of profiles) {
    const samples = [];
    for (let i = 0; i < iterations; i++) {
      const t0 = process.hrtime.bigint();
      allocateModel({ catalog, health, task: p.task, nowIso });
      samples.push(Number(process.hrtime.bigint() - t0) / 1e6);
    }
    samples.sort((a, b) => a - b);
    const pct = (q) => samples[Math.min(samples.length - 1, Math.floor(q * samples.length))];
    perProfile[p.id] = { n: samples.length, p50_ms: +pct(0.5).toFixed(3), p95_ms: +pct(0.95).toFixed(3), max_ms: +samples[samples.length - 1].toFixed(3) };
    collector.record(`allocation:${p.id}`, pct(0.5));
  }
  const all = Object.values(perProfile);
  return {
    schema: ALLOCATION_EVAL_SCHEMA,
    iterations_per_profile: iterations,
    per_profile: perProfile,
    overall_p50_ms: Math.max(...all.map((x) => x.p50_ms)),
    overall_p95_ms: Math.max(...all.map((x) => x.p95_ms)),
    note: 'Wall-clock of allocateModel only (pure computation, no I/O, no inference). Measured with process.hrtime; WS716 collector kept for parity.',
    authorization: { granted: false, decision: 'NOT_GRANTED' },
  };
}
