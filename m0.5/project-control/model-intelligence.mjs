#!/usr/bin/env node
/**
 * CAI-WORK-705 — Model Intelligence & Unified Model Registry.
 *
 * A read-only intelligence layer over the existing model silos:
 *   - canonical WS640 registry entries (operational-registry shape),
 *   - hosted-free registry entries (reports/hosted-free-model-registry.json),
 *   - local identity audit entries (local-model-identities.json),
 *   - optional plugin evidence (fallback-chain refs, model-profiles,
 *     status stats) imported as REPORTED-grade signals only.
 *
 * It answers, from evidence alone:
 *   1. What is each model's unified identity? (provider/model_id merged
 *      across sources; versions unioned, never invented)
 *   2. Which provider ROUTE serves it? (concrete provider route vs the
 *      freellmapi meta-route pool vs local compute)
 *   3. What QUOTA SCOPE does it draw from? (shared pool / per-provider
 *      pool / none for local compute)
 *   4. What is its BILLING SCOPE? (free-tier / owner-attested-free /
 *      registry-free / local-compute / paid-metered / unknown)
 *   5. Which free models fit a task, ranked by learned evidence with
 *      reasons — folding adaptive-experience reliability, benchmark
 *      history and (reported-grade) plugin stats, demoting routes that
 *      show quota exhaustion, and spreading picks across quota scopes.
 *
 * Hard boundaries (per WS705 §1 + governance):
 * - Registry + intelligence ONLY: no router, no fallback engine, no
 *   quota manager. Nothing here dispatches, switches at runtime, or
 *   calls a provider. Every output carries authorization NOT_GRANTED;
 *   dispatch still requires the existing WS600 authorizeDispatch gate.
 * - Eligibility gates are NOT re-implemented: ranking delegates the
 *   FREE/capability/context/privacy gates to WS640 selectModelForTask
 *   (single source of truth), then re-ranks the eligible set by health
 *   and learned reliability. Conflicting sources fail closed:
 *   PAID anywhere => billed; UNAVAILABLE anywhere => unavailable.
 * - Learning guards are inherited: only VERIFIED adaptive-experience
 *   runs lift reliability; REPORTED (incl. all plugin stats) can demote
 *   but never promote a model to trusted/HEALTHY on its own.
 * - UNKNOWN cost is never assumed free; owner attestation counts only
 *   when complete (ownerAttestationStatus from local-resource-policy).
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { selectModelForTask } from './model-registry.mjs';
import { summarizeExperience, evaluateExperience } from './adaptive-experience.mjs';
import { ownerAttestationStatus } from './local-resource-policy.mjs';
import { classifyFreeLLMError } from './freellm-optimization.mjs';

export const MODEL_INTELLIGENCE_SCHEMA = 'cai-model-intelligence-v1';
const REF_RE = /^[^/@\s]+\/[^/@\s]+$/;

export const INTELLIGENCE_RULES = Object.freeze({
  merge: 'Identity key = provider/model_id (versionless). Versions from all sources are unioned (never invented). Status UNAVAILABLE in any source wins; PAID in any source wins billing. Cost disagreement is recorded as a conflict and the verified-free vote wins only over UNKNOWN, never over PAID.',
  route: 'freellmapi/auto => route:freellmapi-meta (shared upstream pool); provider llama-local => route:local-compute; otherwise route:<provider>.',
  quota_scope: 'freellmapi meta-route => shared-pool:freellmapi (exhaustion is pool-wide, WS647/648 evidence); local compute => quota:none; every other FREE provider => provider-pool:<provider>; PAID/UNKNOWN => quota:unknown.',
  billing_scope: 'owner-attested-free (complete WS698 triple) | free-tier (FREE_TIER_VERIFIED) | local-compute (FREE_VERIFIED_LOCAL or llama-local) | registry-free (canonical FREE+AVAILABLE) | paid-metered | unknown.',
  health: 'QUOTA_EXHAUSTED when >=3 quota-classified failure outcomes; DEGRADED when verified reliability <0.5 (verified runs>=3) or reported success rate <0.5 (reported runs>=5); HEALTHY when verified reliability >=0.7 (verified runs>=3); otherwise UNKNOWN. REPORTED evidence alone can never yield HEALTHY.',
  ranking: 'Eligibility delegated to WS640 selectModelForTask. Then: health tier (HEALTHY>UNKNOWN>DEGRADED; QUOTA_EXHAUSTED/UNAVAILABLE excluded) > blended reliability (adaptive-verified x3 if runs>=3, benchmark x2, reported x1) > hosted-before-local > quota-spread swap (distinct quota scope within 0.05 reliability) > ref.',
});

/** Deterministic identity + scope derivation (test-locked). */
export function identityKeyOf({ provider, model_id }) {
  return `${String(provider || '').trim()}/${String(model_id || '').trim()}`;
}
export function deriveRoute(ref, provider) {
  if (ref === 'freellmapi/auto') return 'route:freellmapi-meta';
  if (provider === 'llama-local') return 'route:local-compute';
  return `route:${provider}`;
}
export function deriveQuotaScope(ref, provider, billingScope) {
  if (ref === 'freellmapi/auto') return 'shared-pool:freellmapi';
  if (provider === 'llama-local' || billingScope === 'local-compute') return 'quota:none';
  if (billingScope === 'paid-metered' || billingScope === 'unknown') return 'quota:unknown';
  return `provider-pool:${provider}`;
}

/* ------------------------------------------------------------------ *
 * Shape adapters: each source entry -> partial unified row (or null  *
 * with coded errors). Adapters never invent fields: missing evidence *
 * stays missing.                                                     *
 * ------------------------------------------------------------------ */

function toFiniteInt(v) {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.trunc(n) : null;
}

export function fromHostedEntry(e, idx = 0) {
  const errors = [];
  if (!e || typeof e !== 'object' || Array.isArray(e)) return { row: null, errors: [{ code: 'ENTRY_OBJECT_REQUIRED', field: `hosted[${idx}]` }] };
  const ref = typeof e.ref === 'string' ? e.ref.trim() : null;
  const provider = typeof e.provider === 'string' ? e.provider.trim() : (ref && REF_RE.test(ref) ? ref.split('/')[0] : null);
  const modelId = typeof e.upstream_model_id === 'string' ? e.upstream_model_id.trim()
    : (ref && REF_RE.test(ref) ? ref.slice(ref.indexOf('/') + 1) : null);
  if (!provider || !modelId) errors.push({ code: 'IDENTITY_INCOMPLETE', field: `hosted[${idx}]` });
  if (errors.length) return { row: null, errors };
  const att = ownerAttestationStatus(e);
  const caps = new Set();
  const benchCaps = e.capability_evidence?.verified_capabilities_from_benchmark;
  const verCaps = e.capability_evidence?.verified_capabilities;
  for (const c of [...(Array.isArray(benchCaps) ? benchCaps : []), ...(Array.isArray(verCaps) ? verCaps : []), ...(Array.isArray(e.benchmark_clean_tasks) ? [] : [])]) {
    if (typeof c === 'string') caps.add(c.trim());
  }
  // Hosted benchmark evidence is per clean-task; capability names for the
  // gate come from the verified lists above. clean_tasks kept separately.
  const cleanTasks = e.capability_evidence?.clean_tasks;
  const bench = e.benchmark_history && typeof e.benchmark_history === 'object' ? e.benchmark_history : null;
  return {
    row: {
      source: 'hosted', ref: ref || `${provider}/${modelId}`, provider, model_id: modelId,
      model_version: typeof e.model_version === 'string' ? e.model_version : null,
      // Hosted entries carry no availability claim; null (not 'UNKNOWN')
      // so the WS640 gate's "no claim" path applies. A materialized
      // 'UNKNOWN' string would be read as an unavailable assertion.
      status: typeof e.status === 'string' ? e.status.toUpperCase() : null,
      cost_status: typeof e.cost_status === 'string' ? e.cost_status : null,
      cost: typeof e.cost === 'string' ? e.cost.toUpperCase() : null,
      billing_status: typeof e.billing_status === 'string' ? e.billing_status : null,
      attested: att.attested === true,
      attestation_code: att.code,
      context_limit: toFiniteInt(e.context_limit),
      tool_calling: e.tool_calling === true,
      tool_calling_note: typeof e.tool_calling === 'string' ? e.tool_calling : null,
      verified_capabilities: [...caps].sort(),
      clean_tasks: Array.isArray(cleanTasks) ? cleanTasks.filter((x) => typeof x === 'string') : null,
      benchmark_history: bench ? { runs: Number(bench.runs) || 0, clean_passes: Number(bench.clean_passes) || 0 } : null,
      identity_status: typeof e.identity_status === 'string' ? e.identity_status : null,
      evidence_at: typeof e.evidence_at === 'string' ? e.evidence_at : null,
      stale_after_days: Number.isInteger(e.stale_after_days) ? e.stale_after_days : null,
      quota_note: typeof e.quota_note === 'string' ? e.quota_note : null,
    },
    errors: [],
  };
}

export function fromLocalIdentity(e, idx = 0) {
  const errors = [];
  if (!e || typeof e !== 'object' || Array.isArray(e)) return { row: null, errors: [{ code: 'ENTRY_OBJECT_REQUIRED', field: `local[${idx}]` }] };
  const ref = typeof e.ref === 'string' ? e.ref.trim() : null;
  const provider = typeof e.provider === 'string' ? e.provider.trim() : (ref && REF_RE.test(ref) ? ref.split('/')[0] : null);
  // model_id is the canonical identity field across all sources; the
  // runtime alias can diverge in punctuation (e.g. 'qwen3:1.7b' vs
  // 'qwen3-1.7b') and must never become the merge key.
  const modelId = (typeof e.model_id === 'string' && e.model_id.trim())
    || (typeof e.alias?.runtime_model_id === 'string' && e.alias.runtime_model_id.trim())
    || (ref && REF_RE.test(ref) ? ref.slice(ref.indexOf('/') + 1) : null);
  if (!provider || !modelId) errors.push({ code: 'IDENTITY_INCOMPLETE', field: `local[${idx}]` });
  if (errors.length) return { row: null, errors };
  return {
    row: {
      source: 'local', ref: ref || `${provider}/${modelId}`, provider, model_id: modelId,
      model_version: typeof e.version === 'string' ? e.version : null,
      status: null, // identity audit proves existence, not serving availability: no claim
      cost_status: typeof e.cost_status === 'string' ? e.cost_status : null,
      cost: e.cost_status === 'FREE' ? 'FREE' : null,
      billing_status: null, attested: false, attestation_code: 'NO_BILLING_STATUS',
      context_limit: toFiniteInt(e.context_limit),
      // tool_calling_declared is a declaration, not verification: never
      // promoted to tool_calling=true here (write tasks stay gated).
      tool_calling: false,
      tool_calling_note: e.tool_calling_declared === true ? 'DECLARED_ONLY' : null,
      verified_capabilities: [],
      clean_tasks: null, benchmark_history: null,
      identity_status: typeof e.classification === 'string' ? e.classification : null,
      evidence_at: typeof e.checked_at === 'string' ? e.checked_at : null,
      stale_after_days: null, quota_note: null,
    },
    errors: [],
  };
}

export function fromCanonicalEntry(e, idx = 0) {
  const errors = [];
  if (!e || typeof e !== 'object' || Array.isArray(e)) return { row: null, errors: [{ code: 'ENTRY_OBJECT_REQUIRED', field: `canonical[${idx}]` }] };
  const provider = typeof e.provider === 'string' ? e.provider.trim() : null;
  const modelId = typeof e.model_id === 'string' ? e.model_id.trim() : null;
  if (!provider || !modelId) errors.push({ code: 'IDENTITY_INCOMPLETE', field: `canonical[${idx}]` });
  if (errors.length) return { row: null, errors };
  const caps = Array.isArray(e.capabilities)
    ? e.capabilities.filter((c) => c && c.verified === true && typeof c.name === 'string').map((c) => c.name)
    : (Array.isArray(e.verified_capabilities) ? e.verified_capabilities.filter((x) => typeof x === 'string') : []);
  const ref = typeof e.ref === 'string' ? e.ref : `${provider}/${modelId}`;
  return {
    row: {
      source: 'canonical', ref, provider, model_id: modelId,
      model_version: typeof e.model_version === 'string' ? e.model_version : null,
      status: typeof e.status === 'string' ? e.status.toUpperCase() : null,
      cost_status: typeof e.cost_status === 'string' ? e.cost_status : null,
      cost: typeof e.cost === 'string' ? e.cost.toUpperCase() : null,
      billing_status: typeof e.billing_status === 'string' ? e.billing_status : null,
      attested: ownerAttestationStatus(e).attested === true,
      attestation_code: ownerAttestationStatus(e).code,
      context_limit: toFiniteInt(e.context_limit),
      tool_calling: e.tool_calling === true,
      tool_calling_note: null,
      verified_capabilities: [...new Set(caps)].sort(),
      clean_tasks: Array.isArray(e.capability_evidence?.clean_tasks) ? e.capability_evidence.clean_tasks : null,
      benchmark_history: e.benchmark_history && typeof e.benchmark_history === 'object'
        ? { runs: Number(e.benchmark_history.runs) || 0, clean_passes: Number(e.benchmark_history.clean_passes) || 0 } : null,
      identity_status: typeof e.identity_status === 'string' ? e.identity_status : null,
      evidence_at: typeof e.evidence_at === 'string' ? e.evidence_at : null,
      stale_after_days: Number.isInteger(e.stale_after_days) ? e.stale_after_days : null,
      quota_note: null,
    },
    errors: [],
  };
}

/* ------------------------------------------------------------------ *
 * WS-A/B: unified catalog merge (fail-closed conflict handling).     *
 * ------------------------------------------------------------------ */

function billingVote(row) {
  if (row.attested) return 'free-verified';
  if (row.cost_status === 'PAID' || row.cost === 'PAID') return 'paid';
  if (row.cost_status === 'FREE_TIER_VERIFIED' || row.cost_status === 'FREE_VERIFIED_LOCAL') return 'free-verified';
  // Local identity audit: artifact-proven local compute cannot bill an
  // upstream provider, but it also asserts no serving status; count the
  // FREE cost claim as free-verified-local, not as a disagreement.
  if (row.source === 'local' && row.cost_status === 'FREE') return 'free-verified';
  if (row.cost === 'FREE' && row.status === 'AVAILABLE') return 'free-verified';
  if (row.cost_status === 'FREE' && row.status === 'AVAILABLE') return 'free-verified';
  return 'unknown';
}
function billingScopeOf(effective, attested) {
  if (effective === 'paid') return 'paid-metered';
  if (attested) return 'owner-attested-free';
  return effective === 'free-verified' ? 'free-tier' : 'unknown';
}

export function buildUnifiedCatalog({ hosted = [], localIdentities = [], canonical = [] } = {}) {
  const errors = [];
  const partials = [];
  (hosted || []).forEach((e, i) => { const r = fromHostedEntry(e, i); errors.push(...r.errors); if (r.row) partials.push(r.row); });
  (localIdentities || []).forEach((e, i) => { const r = fromLocalIdentity(e, i); errors.push(...r.errors); if (r.row) partials.push(r.row); });
  (canonical || []).forEach((e, i) => { const r = fromCanonicalEntry(e, i); errors.push(...r.errors); if (r.row) partials.push(r.row); });

  const byKey = new Map();
  for (const row of partials) {
    const key = identityKeyOf(row);
    if (!byKey.has(key)) byKey.set(key, []);
    byKey.get(key).push(row);
  }

  const conflicts = [];
  const models = [];
  for (const [key, rows] of [...byKey.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const ref = rows.find((r) => r.ref)?.ref || key;
    const provider = rows[0].provider;
    const modelId = rows[0].model_id;
    // status: UNAVAILABLE anywhere wins (fail closed); no claim => null
    // (hosted/local sources assert nothing; WS640 gate treats null as
    // "no claim" and does not block).
    const statusVotes = rows.map((r) => r.status).filter(Boolean);
    const statuses = new Set(statusVotes);
    const status = statuses.has('UNAVAILABLE') ? 'UNAVAILABLE' : (statuses.has('AVAILABLE') ? 'AVAILABLE' : null);
    if (statuses.size > 1) conflicts.push({ kind: 'STATUS_SOURCE_DISAGREEMENT', identity: key, sources: rows.map((r) => `${r.source}:${r.status}`).filter((s) => !s.endsWith(':null')) });
    // billing votes
    const votes = rows.map((r) => billingVote(r));
    const attested = rows.some((r) => r.attested);
    const attestationIncomplete = rows.some((r) => r.billing_status === 'OWNER_ATTESTED_FREE' && !r.attested);
    if (attestationIncomplete) conflicts.push({ kind: 'ATTESTATION_INCOMPLETE', identity: key, note: 'OWNER_ATTESTED_FREE claimed but approval_source/paid_fallback_allowed incomplete; attestation ignored' });
    let effectiveCost;
    if (votes.includes('paid')) effectiveCost = 'paid';
    else if (votes.includes('free-verified')) effectiveCost = 'free-verified';
    else effectiveCost = 'unknown';
    if (new Set(votes).size > 1) conflicts.push({ kind: 'COST_SOURCE_DISAGREEMENT', identity: key, votes: rows.map((r, i) => `${r.source}:${votes[i]}`), resolved: effectiveCost });
    // Local compute is identified by provider/identity, not by free-tier claims.
    const billingScope = effectiveCost === 'paid' ? 'paid-metered'
      : provider === 'llama-local' ? 'local-compute'
        : attested ? 'owner-attested-free'
          : effectiveCost === 'free-verified' ? (rows.some((r) => r.cost === 'FREE' && r.cost_status == null) ? 'registry-free' : 'free-tier')
            : 'unknown';
    const route = deriveRoute(ref, provider);
    const quotaScope = deriveQuotaScope(ref, provider, billingScope);
    // context: most restrictive positive claim wins
    const ctxs = rows.map((r) => r.context_limit).filter((n) => Number.isInteger(n) && n > 0);
    const contextLimit = ctxs.length ? Math.min(...ctxs) : null;
    // capabilities: union of VERIFIED names only
    const capSet = new Set(rows.flatMap((r) => r.verified_capabilities || []));
    const cleanSet = new Set(rows.flatMap((r) => r.clean_tasks || []));
    const toolCalling = rows.some((r) => r.tool_calling === true);
    const benchSrc = rows.find((r) => r.benchmark_history && r.benchmark_history.runs > 0) || rows.find((r) => r.benchmark_history) || null;
    const versions = [...new Set(rows.map((r) => r.model_version).filter(Boolean))];
    if (versions.length > 1) conflicts.push({ kind: 'VERSION_REPRESENTATIONS', identity: key, versions });
    // cost_status preserves source semantics: a canonical FREE claim is
    // NOT upgraded to benchmark-verified FREE_TIER_VERIFIED.
    const costStatus = effectiveCost === 'paid' ? 'PAID'
      : rows.some((r) => r.cost_status === 'FREE_TIER_VERIFIED') ? 'FREE_TIER_VERIFIED'
        : rows.some((r) => r.cost_status === 'FREE_VERIFIED_LOCAL') || provider === 'llama-local' ? (effectiveCost === 'free-verified' ? 'FREE_VERIFIED_LOCAL' : 'UNKNOWN')
          : effectiveCost === 'free-verified' ? null : 'UNKNOWN';
    models.push({
      key, ref, provider, model_id: modelId,
      model_version: versions[0] || null, versions,
      status, status_claim: status ? 'ASSERTED' : 'NONE', cost_status: costStatus,
      cost: effectiveCost === 'paid' ? 'PAID' : effectiveCost === 'free-verified' ? (rows.some((r) => r.cost === 'FREE') && !rows.some((r) => r.cost_status) ? 'FREE' : null) : null,
      billing_scope: billingScope, route, quota_scope: quotaScope,
      context_limit: contextLimit,
      tool_calling: toolCalling,
      verified_capabilities: [...capSet].sort(),
      capability_evidence: cleanSet.size ? { clean_tasks: [...cleanSet].sort() } : null,
      benchmark_history: benchSrc ? benchSrc.benchmark_history : null,
      identity_status: rows.find((r) => r.identity_status)?.identity_status || null,
      evidence_at: rows.find((r) => r.evidence_at)?.evidence_at || null,
      stale_after_days: rows.find((r) => Number.isInteger(r.stale_after_days))?.stale_after_days ?? null,
      attested,
      sources: [...new Set(rows.map((r) => r.source))].sort(),
    });
  }
  return {
    schema: MODEL_INTELLIGENCE_SCHEMA,
    models, conflicts, errors,
    stats: {
      source_entries: partials.length,
      unique_identities: models.length,
      by_billing_scope: countBy(models, (m) => m.billing_scope),
      by_route: countBy(models, (m) => m.route),
      conflicts: conflicts.length,
    },
  };
}
function countBy(arr, fn) {
  const out = {};
  for (const x of arr) { const k = fn(x); out[k] = (out[k] || 0) + 1; }
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => a.localeCompare(b)));
}

/**
 * Convert unified rows to strict WS640 registry entries. Rows without a
 * version or with unverified capabilities are converted honestly
 * (verified=false, no fabricated evidence); rows lacking a mandatory
 * field are reported in `skipped` instead of invented.
 */
export function toCanonicalRegistry(catalog) {
  const entries = [];
  const skipped = [];
  for (const m of catalog?.models || []) {
    if (!m.model_version || !Number.isInteger(m.context_limit) || m.context_limit < 1) {
      skipped.push({ ref: m.ref, reason: !m.model_version ? 'NO_VERSION' : 'NO_CONTEXT_LIMIT' });
      continue;
    }
    const cost = m.billing_scope === 'paid-metered' ? 'PAID' : (m.cost_status === 'UNKNOWN' ? 'UNKNOWN' : 'FREE');
    entries.push({
      provider: m.provider, model_id: m.model_id, model_version: m.model_version,
      status: ['AVAILABLE', 'UNAVAILABLE', 'UNKNOWN'].includes(m.status) ? m.status : 'UNKNOWN',
      cost, context_limit: m.context_limit,
      capabilities: (m.verified_capabilities || []).map((name) => ({ name, verified: false, evidence: null })),
    });
  }
  return { entries, skipped };
}

/* ------------------------------------------------------------------ *
 * WS-E: health from outcomes (evidence folding, guards inherited).   *
 * Outcomes: adaptive-experience entries (evaluated by quality) and/or *
 * plugin reported stats (quality forced REPORTED).                    *
 * ------------------------------------------------------------------ */

export const HEALTH_RULES = Object.freeze({
  quota_signal_threshold: 3,
  degraded_verified_floor: 0.5,
  healthy_verified_floor: 0.7,
  min_verified_runs: 3,
  reported_degraded_floor: 0.5,
  min_reported_runs: 5,
});

const QUOTA_RE = /quota|exhausted|routes? exhausted|reset/i;
function isQuotaOutcome(outcomeText) {
  if (QUOTA_RE.test(String(outcomeText || ''))) return true;
  try { return classifyFreeLLMError(String(outcomeText || '')).category === 'ROUTES_EXHAUSTED'; } catch { return false; }
}

export function parsePluginStatusStats(statusJson) {
  const records = [];
  const errors = [];
  if (!statusJson || typeof statusJson !== 'object') return { records, errors: [{ code: 'PLUGIN_STATUS_INVALID' }] };
  const entries = [];
  // Live plugin shape (v3): { modelStats: { ref: {success, failure, ...} } }
  const map = (statusJson.modelStats && typeof statusJson.modelStats === 'object') ? statusJson.modelStats
    : (statusJson.models && typeof statusJson.models === 'object' && !Array.isArray(statusJson.models)) ? statusJson.models
      : null;
  if (Array.isArray(statusJson.models)) entries.push(...statusJson.models.map((m) => ({ ref: m.ref || m.model || m.id, stats: m })));
  else if (map) entries.push(...Object.entries(map).map(([ref, s]) => ({ ref, stats: s })));
  else if (typeof statusJson === 'object') entries.push(...Object.entries(statusJson).filter(([, v]) => v && typeof v === 'object').map(([ref, s]) => ({ ref, stats: s })));
  for (const { ref, stats } of entries) {
    if (!ref || !stats) continue;
    const success = Number(stats.success ?? stats.successes ?? 0) || 0;
    const failure = Number(stats.failure ?? stats.failures ?? 0) || 0;
    records.push({
      ref: String(ref), success, failure,
      avg_latency_ms: Number.isFinite(Number(stats.avgLatencyMs ?? stats.avg_latency_ms)) ? Number(stats.avgLatencyMs ?? stats.avg_latency_ms) : null,
      quality: 'REPORTED', source: 'plugin-status',
    });
  }
  if (!records.length) errors.push({ code: 'PLUGIN_STATUS_UNRECOGNIZED_SHAPE' });
  return { records, errors };
}

export function parsePluginProfiles(profilesJson) {
  const records = [];
  const errors = [];
  if (!profilesJson || typeof profilesJson !== 'object') return { records, errors: [{ code: 'PLUGIN_PROFILES_INVALID' }] };
  const map = profilesJson.profiles && typeof profilesJson.profiles === 'object' ? profilesJson.profiles : profilesJson;
  for (const [ref, p] of Object.entries(map)) {
    if (!p || typeof p !== 'object') continue;
    records.push({
      ref: String(ref),
      quota_calls_cap: Number.isFinite(Number(p.quotaCallsCap)) ? Number(p.quotaCallsCap) : null,
      quota_tokens_cap: Number.isFinite(Number(p.quotaTokensCap)) ? Number(p.quotaTokensCap) : null,
      health_score: Number.isFinite(Number(p.healthScore)) ? Number(p.healthScore) : null,
      quality: 'REPORTED', source: 'plugin-profiles',
    });
  }
  if (!records.length) errors.push({ code: 'PLUGIN_PROFILES_UNRECOGNIZED_SHAPE' });
  return { records, errors };
}

export function assessModelHealth({ catalog, entries = [], pluginStats = [], pluginProfiles = [] } = {}) {
  const byRef = new Map(); // ref -> accumulator
  const acc = (ref) => {
    if (!byRef.has(ref)) byRef.set(ref, { verified_runs: 0, verified_ok: 0, reported_runs: 0, reported_ok: 0, unverified_runs: 0, quota_signals: 0, signals: [] });
    return byRef.get(ref);
  };
  for (const e of entries || []) {
    if (!e || typeof e !== 'object' || !e.modelRef) continue;
    const ev = evaluateExperience(e);
    const a = acc(e.modelRef);
    const reasonText = `${e.reason || ''} ${e.outcome || ''} ${e.detail || ''}`;
    const ok = e.outcome === 'DONE_VERIFIED';
    if (ev.quality === 'VERIFIED') { a.verified_runs += 1; if (ok) a.verified_ok += 1; }
    else if (ev.quality === 'REPORTED') { a.reported_runs += 1; if (ok) a.reported_ok += 1; }
    else a.unverified_runs += 1;
    if (!ok && isQuotaOutcome(reasonText)) a.quota_signals += 1;
  }
  const profileByRef = new Map((pluginProfiles || []).map((p) => [p.ref, p]));
  for (const s of pluginStats || []) {
    const a = acc(s.ref);
    a.reported_runs += (s.success || 0) + (s.failure || 0);
    a.reported_ok += s.success || 0;
    if ((s.failure || 0) > 0 && isQuotaOutcome(s.reason || '')) a.quota_signals += s.failure;
  }
  const models = {};
  const routes = {};
  for (const row of catalog?.models || []) {
    const a = byRef.get(row.ref) || { verified_runs: 0, verified_ok: 0, reported_runs: 0, reported_ok: 0, unverified_runs: 0, quota_signals: 0 };
    const verifiedRel = a.verified_runs > 0 ? a.verified_ok / a.verified_runs : null;
    const reportedRate = a.reported_runs > 0 ? a.reported_ok / a.reported_runs : null;
    let verdict;
    if (row.status === 'UNAVAILABLE') verdict = 'UNAVAILABLE';
    else if (a.quota_signals >= HEALTH_RULES.quota_signal_threshold) verdict = 'QUOTA_EXHAUSTED';
    else if (a.verified_runs >= HEALTH_RULES.min_verified_runs && verifiedRel != null && verifiedRel < HEALTH_RULES.degraded_verified_floor) verdict = 'DEGRADED';
    else if (a.reported_runs >= HEALTH_RULES.min_reported_runs && reportedRate != null && reportedRate < HEALTH_RULES.reported_degraded_floor) verdict = 'DEGRADED';
    else if (a.verified_runs >= HEALTH_RULES.min_verified_runs && verifiedRel != null && verifiedRel >= HEALTH_RULES.healthy_verified_floor) verdict = 'HEALTHY';
    else verdict = 'UNKNOWN';
    const prof = profileByRef.get(row.ref) || null;
    models[row.ref] = {
      verdict, verified_runs: a.verified_runs, verified_reliability: verifiedRel == null ? null : Number(verifiedRel.toFixed(3)),
      reported_runs: a.reported_runs, reported_success_rate: reportedRate == null ? null : Number(reportedRate.toFixed(3)),
      quota_signals: a.quota_signals,
      observed_quota: prof ? { quota_calls_cap: prof.quota_calls_cap, quota_tokens_cap: prof.quota_tokens_cap, health_score: prof.health_score } : null,
      route: row.route, quota_scope: row.quota_scope,
    };
    const r = routes[row.route] ||= { models: 0, quota_signals: 0, worst: 'UNKNOWN' };
    r.models += 1;
    r.quota_signals += a.quota_signals;
    const rank = { HEALTHY: 0, UNKNOWN: 1, DEGRADED: 2, QUOTA_EXHAUSTED: 3, UNAVAILABLE: 4 };
    if (rank[verdict] > rank[r.worst]) r.worst = verdict;
  }
  // Route-level quota exhaustion: pool-wide signal (e.g. freellmapi-meta).
  for (const [route, r] of Object.entries(routes)) {
    if (r.quota_signals >= HEALTH_RULES.quota_signal_threshold && r.worst !== 'UNAVAILABLE') r.worst = 'QUOTA_EXHAUSTED';
  }
  return { models, routes, authorization: { granted: false, decision: 'NOT_GRANTED' } };
}

/* ------------------------------------------------------------------ *
 * WS-C/D/F: ranked selection (gates delegated to WS640), learning    *
 * fold, quota-spread. Proposal only — never dispatch authorization. *
 * ------------------------------------------------------------------ */

function blendedReliability(ref, row, health, summary) {
  const parts = [];
  const ad = summary?.byModel?.[ref];
  if (ad && ad.runs >= 3) parts.push({ w: 3, v: ad.reliability });
  const bench = row?.benchmark_history;
  if (bench && bench.runs > 0) parts.push({ w: 2, v: bench.clean_passes / bench.runs });
  const h = health?.models?.[ref];
  if (h && h.verified_reliability != null && h.verified_runs >= 3) parts.push({ w: 3, v: h.verified_reliability });
  else if (h && h.reported_success_rate != null && h.reported_runs >= 5) parts.push({ w: 1, v: h.reported_success_rate });
  if (!parts.length) return null;
  const tot = parts.reduce((s, p) => s + p.w, 0);
  return Number((parts.reduce((s, p) => s + p.w * p.v, 0) / tot).toFixed(3));
}
const HEALTH_TIER = { HEALTHY: 0, UNKNOWN: 1, DEGRADED: 2, QUOTA_EXHAUSTED: 3, UNAVAILABLE: 4 };

export function rankModelsForTask({
  catalog, health = null, entries = [],
  taskType, requiredCapabilities = [], contextRequired = 0, privacySensitive = false, nowIso = null,
} = {}) {
  const rows = catalog?.models || [];
  const gate = selectModelForTask(rows, { taskType, requiredCapabilities, contextRequired, privacySensitive, nowIso });
  const summary = summarizeExperience(entries || []);
  const byRef = new Map(rows.map((r) => [r.ref, r]));
  const ranked = gate.ranked.map((r) => {
    const row = byRef.get(r.ref) || {};
    const h = health?.models?.[r.ref] || null;
    const verdict = h?.verdict || 'UNKNOWN';
    const reasons = [...(r.reasons || [])];
    let eligible = r.eligible === true;
    if (eligible && verdict === 'QUOTA_EXHAUSTED') { eligible = false; reasons.push('ROUTE_QUOTA_EXHAUSTED'); }
    if (eligible && verdict === 'UNAVAILABLE') { eligible = false; reasons.push('MODEL_HEALTH_UNAVAILABLE'); }
    return {
      ref: r.ref, eligible, reasons,
      route: row.route || deriveRoute(r.ref, row.provider), quota_scope: row.quota_scope || 'quota:unknown',
      billing_scope: row.billing_scope || 'unknown', provider: row.provider || null,
      health: verdict, reliability: blendedReliability(r.ref, row, health, summary),
      benchmark_reliability: r.reliability, isLocal: r.isLocal === true,
      context_limit: r.context_limit ?? row.context_limit ?? null,
    };
  });
  const eligible = ranked.filter((x) => x.eligible);
  eligible.sort((a, b) =>
    (HEALTH_TIER[a.health] - HEALTH_TIER[b.health]) ||
    (((b.reliability ?? -1) - (a.reliability ?? -1))) ||
    (a.isLocal === b.isLocal ? 0 : a.isLocal ? 1 : -1) ||
    String(a.ref).localeCompare(String(b.ref)));
  // Quota-spread pass: within the same health tier and a 0.05 reliability
  // window, prefer a candidate whose quota scope is not yet represented.
  const spread = [];
  const seenScopes = new Set();
  const rest = [...eligible];
  while (rest.length) {
    let pick = 0;
    for (let i = 1; i < rest.length; i++) {
      const cand = rest[i]; const cur = rest[pick];
      if (seenScopes.has(cur.quota_scope) && !seenScopes.has(cand.quota_scope)
        && HEALTH_TIER[cand.health] === HEALTH_TIER[cur.health]
        && Math.abs((cand.reliability ?? 0) - (cur.reliability ?? 0)) <= 0.05) { pick = i; break; }
    }
    const [c] = rest.splice(pick, 1);
    c.quota_spread_hint = seenScopes.has(c.quota_scope) ? 'SHARED_SCOPE_WITH_HIGHER_RANK' : 'FRESH_SCOPE';
    seenScopes.add(c.quota_scope);
    spread.push(c);
  }
  const selected = spread[0] || null;
  return {
    schema: MODEL_INTELLIGENCE_SCHEMA,
    selected: selected ? selected.ref : null,
    ranked: [...spread, ...ranked.filter((x) => !x.eligible)],
    free_pool: spread.map((x) => x.ref),
    eligibility_source: 'WS640 selectModelForTask (delegated gates)',
    authorization: { granted: false, decision: 'NOT_GRANTED', note: 'selection is a recommendation; dispatch still requires the existing authorizeDispatch gate' },
  };
}

/**
 * WS703 fold: translate evaluation bottlenecks about models into
 * intelligence drift signals (unregistered attributions, weak models).
 */
export function extractModelSignalsFromEvaluation(evalReport) {
  const signals = [];
  for (const b of evalReport?.bottlenecks || []) {
    if (b.kind === 'UNREGISTERED_MODEL') signals.push({ kind: 'DRIFT_UNREGISTERED_MODEL', subject: b.subject, severity: b.severity, evidence: b.evidence || null });
    else if (/MODEL/i.test(String(b.kind || ''))) signals.push({ kind: 'MODEL_SIGNAL', source_kind: b.kind, subject: b.subject, severity: b.severity, evidence: b.evidence || null });
  }
  return signals;
}

/* ------------------------------------------------------------------ *
 * CLI (read-only; stdout JSON). Exit 0 ok / 1 no-eligible|invalid /  *
 * 2 usage.                                                           *
 * ------------------------------------------------------------------ */

function readJson(p) {
  try { return JSON.parse(fs.readFileSync(path.resolve(p), 'utf8')); }
  catch (e) { throw new Error(`cannot read ${p}: ${e.message}`); }
}
function readJsonl(p) {
  return fs.readFileSync(path.resolve(p), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
}
function usage() {
  console.log([
    'Usage: node model-intelligence.mjs --hosted <hosted-registry.json> [--local <local-identities.json>] [--operational <operational-registry.json>] [--canonical <canonical-registry.json>]',
    '       [--plugin-status <status.json>] [--plugin-profiles <model-profiles.json>] [--entries <experience.jsonl>]',
    '       --list | --select <TASK_TYPE> [--capability read,write,test] [--context N] [--out FILE]',
    '  Read-only unified catalog + evidence-ranked FREE selection. No dispatch, no provider call.',
  ].join('\n'));
}
function main(argv) {
  const get = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : null; };
  if (argv.includes('--help') || (!get('--hosted') && !get('--local') && !get('--operational') && !get('--canonical'))) { usage(); return argv.includes('--help') ? 0 : 2; }
  try {
    const hosted = get('--hosted') ? (readJson(get('--hosted')).models || []) : [];
    const localIdentities = get('--local') ? (readJson(get('--local')).identities || []) : [];
    let canonical = [];
    if (get('--operational')) canonical = canonical.concat(readJson(get('--operational')).models || []);
    if (get('--canonical')) { const c = readJson(get('--canonical')); canonical = canonical.concat(c.models || c.entries || []); }
    const catalog = buildUnifiedCatalog({ hosted, localIdentities, canonical });
    const pluginStats = get('--plugin-status') ? parsePluginStatusStats(readJson(get('--plugin-status'))).records : [];
    const pluginProfiles = get('--plugin-profiles') ? parsePluginProfiles(readJson(get('--plugin-profiles'))).records : [];
    const entries = get('--entries') ? readJsonl(get('--entries')) : [];
    const health = assessModelHealth({ catalog, entries, pluginStats, pluginProfiles });
    let outDoc;
    if (argv.includes('--list')) {
      outDoc = {
        stats: catalog.stats, conflicts: catalog.conflicts,
        models: catalog.models.map((m) => ({ ref: m.ref, route: m.route, quota_scope: m.quota_scope, billing_scope: m.billing_scope, status: m.status, cost_status: m.cost_status, context_limit: m.context_limit, tool_calling: m.tool_calling, verified_capabilities: m.verified_capabilities, health: health.models[m.ref]?.verdict || 'UNKNOWN', sources: m.sources })),
      };
    } else if (get('--select')) {
      const rank = rankModelsForTask({
        catalog, health, entries,
        taskType: get('--select'),
        requiredCapabilities: get('--capability') ? get('--capability').split(',').map((s) => s.trim()).filter(Boolean) : [],
        contextRequired: Number(get('--context') || 0) || 0,
        nowIso: new Date().toISOString(),
      });
      outDoc = { selection: rank.selected, free_pool: rank.free_pool, ranked: rank.ranked.slice(0, 12), authorization: rank.authorization };
      if (get('--out')) fs.writeFileSync(path.resolve(get('--out')), JSON.stringify(outDoc, null, 2) + '\n');
      console.log(JSON.stringify(outDoc, null, 2));
      return rank.selected ? 0 : 1;
    } else { usage(); return 2; }
    if (get('--out')) fs.writeFileSync(path.resolve(get('--out')), JSON.stringify(outDoc, null, 2) + '\n');
    console.log(JSON.stringify(outDoc, null, 2));
    return 0;
  } catch (e) {
    console.log(JSON.stringify({ ok: false, error: String(e?.message || e).slice(0, 300) }));
    return 1;
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  process.exitCode = main(process.argv.slice(2));
}
