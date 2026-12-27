#!/usr/bin/env node
/**
 * CAI-WORK-721 — Allocation Reliability & Provider Concentration Remediation.
 *
 * A sandbox POLICY refinement on top of WS718 allocation. WS720 found
 * F-PRIM-CONCENTRATION: every HOSTED worker profile allocated the same
 * primary because two candidates tied on reliability (0.9) and the
 * allocator's ref-asc tiebreak always picked the same one. This module
 * applies a worker-weighted tiebreak INSIDE an equivalence band only:
 * candidates with equal-best capability fit and reliability within
 * epsilon of the best. Latency (WS716 perf, n>=3) decides when measured;
 * otherwise a deterministic per-worker seeded pick spreads primaries
 * across providers. It also assesses reliability INDEPENDENTLY of tier
 * eligibility (F-LOCAL-RELIABILITY-GAP annotation) without ever changing
 * the tier the allocator chose.
 *
 * Hard invariants (inherited, never weakened):
 * - Only reorders candidates the allocator already made eligible;
 *   capability fit can never decrease to gain diversity.
 * - Never promotes ineligible/paid models; never demotes HOSTED to local.
 * - Every output keeps authorization NOT_GRANTED; dispatches nothing.
 */
import crypto from 'node:crypto';
import { allocateModel, isValidTaskInput } from './model-allocation.mjs';

export const RELIABILITY_SCHEMA = 'cai-allocation-reliability-v1';

export const RELIABILITY_RULES = Object.freeze({
  band: 'Equivalence band = candidates with equal-best capability fit (verified caps vs required) AND reliability within epsilon (default 0.05) of the band maximum. Diversity is chosen only inside the band; capability fit never decreases.',
  tiebreak: 'Inside the band: (1) lowest p95 latency when WS716 perf labels exist (n>=3) for at least two members; (2) otherwise a deterministic worker-seeded pick (sha256 of workerId + sorted band refs) so different workers spread across tied providers while the same worker stays reproducible; (3) ref asc as final stabilizer.',
  reliability_independence: 'Reliability is assessed per candidate from benchmark evidence and reported alongside the allocation. It annotations only — tier eligibility (LOCAL_AUX vs HOSTED_FREE) is never changed by reliability.',
  gates: 'Band construction consumes only allocateModel-eligible candidates (WS640/WS705 gates already applied). PAID/UNKNOWN/exhausted models can never enter the band.',
});

function fitScore(candidate, required) {
  const verified = Array.isArray(candidate.verified_capabilities) ? candidate.verified_capabilities : [];
  if (!required.length) return 2;
  const have = required.filter((c) => verified.includes(c)).length;
  if (have === required.length) return 2;
  if (have > 0) return 1;
  return 0;
}

function perfOf(perfSummary, ref) {
  const lbl = perfSummary?.labels?.[ref];
  return lbl && lbl.n >= 3 ? lbl : null;
}

/**
 * Pure tiebreak over already-eligible candidates (allocator order).
 * candidates: [{ ref, reliability, quota_scope, verified_capabilities? }]
 * Returns reordered { primary, fallbacks, band_refs, tiebreak }.
 */
export function applyReliabilityTiebreak({
  candidates = [],
  requiredCapabilities = [],
  workerId = 'worker-default',
  perfSummary = null,
  epsilon = 0.05,
  maxFallbacks = 2,
} = {}) {
  // WS723: malformed candidate lists / epsilon degrade to an empty band
  // (NO_CANDIDATES) instead of throwing on predictable bad input.
  if (!Array.isArray(candidates) || !candidates.length) return { primary: null, fallbacks: [], band_refs: [], tiebreak: 'NO_CANDIDATES' };
  const required = Array.isArray(requiredCapabilities) ? requiredCapabilities.filter((c) => typeof c === 'string') : [];
  const eps = Number.isFinite(epsilon) && epsilon >= 0 ? epsilon : 0.05;
  const bestFit = Math.max(...candidates.map((c) => fitScore(c, required)));
  const fitPool = candidates.filter((c) => fitScore(c, required) === bestFit);
  const relOf = (c) => (typeof c.reliability === 'number' ? c.reliability : -1);
  const maxRel = Math.max(...fitPool.map(relOf));
  const band = fitPool.filter((c) => relOf(c) >= maxRel - eps);
  const band_refs = band.map((c) => c.ref);

  let primary;
  let tiebreak;
  const measured = band.filter((c) => perfOf(perfSummary, c.ref));
  if (band.length === 1) {
    primary = band[0];
    tiebreak = 'SOLE_BEST';
  } else if (measured.length >= 2) {
    primary = [...band].sort((a, b) => {
      const pa = perfOf(perfSummary, a.ref);
      const pb = perfOf(perfSummary, b.ref);
      const va = pa ? [pa.p95 ?? Infinity, pa.p50 ?? Infinity] : [Infinity, Infinity];
      const vb = pb ? [pb.p95 ?? Infinity, pb.p50 ?? Infinity] : [Infinity, Infinity];
      return va[0] - vb[0] || va[1] - vb[1] || String(a.ref).localeCompare(String(b.ref));
    })[0];
    tiebreak = 'LATENCY_P95';
  } else {
    const seed = crypto.createHash('sha256').update(`${workerId}|${[...band_refs].sort().join('|')}`).digest();
    const idx = seed.readUInt32BE(0) % band.length;
    primary = band[idx];
    tiebreak = 'WORKER_SEEDED_SPREAD';
  }

  // Fallbacks: remaining allocator-ordered candidates, quota-spread, capped.
  const fallbacks = [];
  const seenScopes = new Set(primary.quota_scope ? [primary.quota_scope] : []);
  for (const cand of candidates) {
    if (fallbacks.length >= maxFallbacks) break;
    if (cand.ref === primary.ref) continue;
    if (cand.quota_scope && seenScopes.has(cand.quota_scope)) continue;
    if (cand.quota_scope) seenScopes.add(cand.quota_scope);
    fallbacks.push(cand);
  }
  return { primary, fallbacks, band_refs, tiebreak };
}

function benchmarkReliability(row) {
  const bh = row?.benchmark_history;
  return bh && bh.runs > 0 ? bh.clean_passes / bh.runs : null;
}

/**
 * Independent reliability assessment of an allocation (advisory only).
 * For LOCAL_AUX tiers, reports the gap vs the best hosted FREE candidate
 * so the quality trade-off is explicit instead of silent.
 */
export function assessAllocationReliability({ catalog, allocation } = {}) {
  const modelRows = (Array.isArray(catalog?.models) ? catalog.models : []).filter((m) => m && typeof m === 'object');
  const rows = new Map(modelRows.map((m) => [m.ref, m]));
  const perCandidate = [allocation?.primary, ...(allocation?.fallbacks || [])].filter(Boolean).map((c) => {
    const row = rows.get(c.ref);
    return {
      ref: c.ref,
      reliability: typeof c.reliability === 'number' ? c.reliability : benchmarkReliability(row),
      benchmark_runs: row?.benchmark_history?.runs ?? null,
      verified_capabilities: row?.verified_capabilities || [],
      quota_scope: c.quota_scope ?? row?.quota_scope ?? null,
      provider: row?.provider ?? null,
    };
  });
  let localGap = null;
  if (allocation?.tier === 'LOCAL_AUX' && allocation?.primary) {
    const primaryRel = perCandidate[0]?.reliability;
    let bestHosted = null;
    for (const row of modelRows) {
      if (row.provider === 'llama-local' || row.route === 'route:local-compute') continue;
      if (!String(row.cost_status || row.cost || '').startsWith('FREE')) continue;
      const rel = benchmarkReliability(row);
      if (rel === null) continue;
      if (!bestHosted || rel > bestHosted.reliability) bestHosted = { ref: row.ref, reliability: rel };
    }
    if (primaryRel !== null && primaryRel !== undefined && bestHosted) {
      const gap = +(bestHosted.reliability - primaryRel).toFixed(3);
      localGap = {
        primary: allocation.primary.ref,
        primary_reliability: primaryRel,
        best_hosted_ref: bestHosted.ref,
        best_hosted_reliability: bestHosted.reliability,
        gap,
        flagged: gap > 0.2,
        note: gap > 0.2
          ? 'Local tier chosen by tier rule, not quality evidence; advisory only — tier eligibility unchanged (calibrate with RECORD outcomes, B-720-2).'
          : 'Local reliability within tolerance of hosted.',
      };
    }
  }
  return { per_candidate: perCandidate, local_gap: localGap };
}

/**
 * Full remediation wrapper: WS718 allocation -> reliability tiebreak
 * inside the equivalence band -> explained, quota-spread, NOT_GRANTED.
 */
export function reliableAllocate({
  catalog, health = null, task, workerId = null,
  perfSummary = null, epsilon = 0.05, nowIso = null, contextRequired = 0, privacySensitive = false,
} = {}) {
  // WS723 (B-722-1): pass the ORIGINAL task to allocateModel so its
  // validation returns INVALID_TASK UNAVAILABLE; safeTask only feeds
  // local reads (required caps, workerId default) and never fabricates
  // a task. workerId is normalized: non-string/empty values fall back
  // to the task-class-derived default instead of leaking into the seed.
  const safeTask = isValidTaskInput(task) ? task : {};
  const workerKey = (typeof workerId === 'string' && workerId.length > 0)
    ? workerId
    : String(safeTask.task_class || 'worker-default');
  const allocation = allocateModel({ catalog, health, perfSummary, task, contextRequired, privacySensitive, nowIso });
  const modelRows = (Array.isArray(catalog?.models) ? catalog.models : []).filter((m) => m && typeof m === 'object');
  const rows = new Map(modelRows.map((m) => [m.ref, m]));
  const enrich = (c) => c && ({
    ...c,
    verified_capabilities: rows.get(c.ref)?.verified_capabilities || [],
  });
  const candidates = [allocation.primary, ...allocation.fallbacks].filter(Boolean).map(enrich);
  const tb = candidates.length
    ? applyReliabilityTiebreak({
        candidates,
        requiredCapabilities: Array.isArray(safeTask.required_capabilities) ? safeTask.required_capabilities : [],
        workerId: workerKey,
        perfSummary,
        epsilon,
      })
    : { primary: null, fallbacks: [], band_refs: [], tiebreak: 'NO_CANDIDATES' };

  const assessment = assessAllocationReliability({ catalog, allocation });
  const primary = tb.primary || null;
  return {
    ...allocation,
    primary: primary ? { ref: primary.ref, route: primary.route, quota_scope: primary.quota_scope, billing_scope: primary.billing_scope, reliability: primary.reliability, reasons: primary.reasons } : null,
    fallbacks: tb.fallbacks.map((f) => ({ ref: f.ref, route: f.route, quota_scope: f.quota_scope, billing_scope: f.billing_scope, reliability: f.reliability })),
    reliability_tiebreak: tb.tiebreak,
    reliability_band: tb.band_refs,
    reliability_assessment: assessment,
    explanation: buildReliabilityExplanation(allocation, tb, assessment),
    authorization: allocation.authorization,
  };
}

function buildReliabilityExplanation(allocation, tb, assessment) {
  if (!allocation.primary) return allocation.explanation;
  const base = allocation.explanation;
  const gapNote = assessment.local_gap?.flagged ? ` Reliability note: ${assessment.local_gap.note}` : '';
  return `${base} Tiebreak=${tb.tiebreak} band=[${tb.band_refs.join(', ')}] primary=${tb.primary?.ref}.${gapNote}`;
}
