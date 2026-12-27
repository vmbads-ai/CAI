#!/usr/bin/env node
/**
 * CAI-WORK-718 — Dynamic Model-Per-Worker Allocation (sandbox prototype).
 *
 * A POLICY layer on top of WS705 Model Intelligence: given a task, it
 * decides WHICH TIER should handle it (local auxiliary vs hosted FREE)
 * and returns a ranked, explained model recommendation. It reuses —
 * never reimplements — the WS640 eligibility gates and WS705 health/
 * quota-spread ranking via rankModelsForTask. It is NOT a router: it
 * dispatches nothing, switches nothing at runtime, and every output
 * carries authorization NOT_GRANTED. Actual routing/quota/cooldown
 * stays with the model-fallback plugin; dispatch stays behind the
 * WS600 authorizeDispatch gate.
 *
 * Tiering (documented, deterministic — same input, same output):
 *   LOCAL_AUX        classification / summarization / log analysis /
 *                    small single-step work with tiny context
 *   HOSTED_FREE      complex coding, multi-file edits, long reasoning,
 *                    hard debugging, independent verification
 *   UNAVAILABLE      no eligible model in the required tier (never
 *                    escalates to a paid model)
 *
 * Hard invariants:
 * - Billing eligibility is a GATE (WS640), never a score: PAID/UNKNOWN
 *   cost models are excluded before any ranking (inherited).
 * - Quota scopes stay distinct (WS705 spread); allocator picks at most
 *   one primary per quota scope in its fallback list.
 * - Missing perf/history data degrades to deterministic ordering
 *   (reliability desc, then ref asc) — never to a guess.
 * - Local Q4 models never decide governance/authorization/risk:
 *   GOVERNANCE-class tasks are forced to HOSTED_FREE tier regardless
 *   of size (they need the strongest available judge + independent
 *   verification per WS704/706 discipline).
 */
import { rankModelsForTask, deriveRoute, deriveQuotaScope } from './model-intelligence.mjs';

export const ALLOCATION_SCHEMA = 'cai-model-allocation-v1';

export const ALLOCATION_RULES = Object.freeze({
  tiering: 'LOCAL_AUX when the task is classification/summarization/log-analysis/small-step (light keywords, small estimated context, single-file/light capabilities). HOSTED_FREE for everything else, all multi-file/heavy work, and GOVERNANCE class unconditionally. Thresholds are data in this file (test-locked).',
  hard_gates: 'Billing/capability/context/privacy gates are delegated to WS640 selectModelForTask via WS705 rankModelsForTask. Scoring can only reorder ELIGIBLE models; it can never promote an ineligible one.',
  quota_spread: 'Primary + up to 2 fallbacks, at most one per quota scope (WS705 quota_scope), so a single provider exhaustion cannot strand the task.',
  fallback: 'No eligible model in the tier -> UNAVAILABLE with the gate reasons attached. Local tier may fall back to hosted FREE; HOSTED tier NEVER demotes to local compute and never to paid — it stops UNAVAILABLE so a human splits/escalates explicitly.',
  perf_advisory: 'WS716 summaries, when supplied, annotate decisions (over-budget labels) but never change eligibility — measurement informs, gates decide.',
});

// Keyword sets mirror the live plugin routing vocabulary (heavy/light)
// reduced to the allocation decision; kept in sync by test asserting
// the plugin config contains the anchor words.
const LIGHT_KEYWORDS = ['summarize', 'translate', 'explain', 'classify', 'tóm tắt', 'dịch', 'giải thích ngắn', 'phân loại', 'liệt kê', 'định nghĩa'];
const HEAVY_KEYWORDS = ['refactor', 'architecture', 'multi-file', 'nhiều file', 'kiến trúc', 'tối ưu', 'debug', 'traceback', 'sửa lỗi', 'gỡ lỗi', 'implement', 'migrate', 'database', 'bảo mật'];
const GOVERNANCE_MARKERS = ['governance', 'authorization', 'approve', 'phê duyệt', 'quyền hạn', 'risk', 'delete all', 'remove all', 'xoá toàn bộ', 'xoa toan bo', 'drop table', 'production delete'];

function estimateChars(task) {
  const parts = [task?.text, task?.description, task?.title, task?.excerpt, task?.prompt];
  return parts.reduce((n, s) => n + (typeof s === 'string' ? s.length : 0), 0);
}
function keywordHit(text, words) {
  const t = String(text || '').toLowerCase();
  return words.some((w) => t.includes(w));
}

// WS723 contract hardening (closes B-722-1): validation is explicit and
// total — predictable bad inputs yield UNAVAILABLE at this layer, never
// a throw and never a fabricated candidate. There is deliberately NO
// try/catch around ranking: internal/programming errors must propagate
// visibly instead of being masked as UNAVAILABLE.
export function isValidTaskInput(task) {
  return typeof task === 'object' && task !== null && !Array.isArray(task);
}

function invalidAllocationResult(tierInfo, reason) {
  return {
    schema: ALLOCATION_SCHEMA,
    decision: 'UNAVAILABLE',
    tier: tierInfo.tier,
    tier_reason: reason,
    est_tokens: tierInfo.est_tokens,
    primary: null,
    fallbacks: [],
    free_pool: [],
    rejected: [],
    perf_notes: [],
    explanation: `UNAVAILABLE: invalid input (${reason}); validation failure, no allocation attempted.`,
    authorization: { granted: false, decision: 'NOT_GRANTED', note: 'allocation is a recommendation; dispatch still requires the existing authorizeDispatch gate and plugin routing' },
  };
}

function validateAllocationInputs({ catalog, health, task, requiredCapabilities, contextRequired }) {
  if (!isValidTaskInput(task)) return 'INVALID_TASK';
  if (!catalog || !Array.isArray(catalog.models)) return 'INVALID_CATALOG';
  if (catalog.models.some((m) => typeof m !== 'object' || m === null || Array.isArray(m))) return 'INVALID_CATALOG';
  if (health != null && (typeof health !== 'object' || Array.isArray(health))) return 'INVALID_HEALTH';
  if (health != null && health.models != null && (typeof health.models !== 'object' || Array.isArray(health.models))) return 'INVALID_HEALTH';
  const caps = requiredCapabilities ?? task.required_capabilities;
  if (caps != null && !Array.isArray(caps)) return 'INVALID_CAPABILITIES';
  if (!Number.isFinite(contextRequired) || contextRequired < 0) return 'INVALID_CONTEXT';
  return null;
}

/**
 * Classify a task into an allocation tier. Pure + deterministic.
 * task: { task_class?, text?, description?, title?, excerpt?, prompt?,
 *         required_capabilities?, context_chars?/est_tokens?, file_ownership? }
 */
export function classifyAllocationTier(task) {
  if (!isValidTaskInput(task)) {
    return { tier: 'HOSTED_FREE', reason: 'INVALID_TASK', est_tokens: 0, chars: 0 };
  }
  const text = [task.text, task.description, task.title, task.excerpt, task.prompt].filter(Boolean).join(' ');
  const taskClass = String(task.task_class || task.taskType || '').toUpperCase();
  const chars = typeof task.context_chars === 'number' ? task.context_chars : estimateChars(task);
  const estTokens = typeof task.est_tokens === 'number' ? task.est_tokens : Math.ceil(chars / 4);
  const files = Array.isArray(task.file_ownership) ? task.file_ownership.length : (typeof task.files === 'number' ? task.files : 0);
  const caps = Array.isArray(task.required_capabilities) ? task.required_capabilities : [];

  if (taskClass === 'GOVERNANCE' || keywordHit(text, GOVERNANCE_MARKERS)) {
    return { tier: 'HOSTED_FREE', reason: 'GOVERNANCE_CLASS_FORCED_HOSTED', est_tokens: estTokens, chars };
  }
  if (keywordHit(text, HEAVY_KEYWORDS) || files >= 3 || estTokens > 8192) {
    return { tier: 'HOSTED_FREE', reason: files >= 3 ? 'MULTI_FILE' : (estTokens > 8192 ? 'LARGE_CONTEXT' : 'HEAVY_KEYWORD'), est_tokens: estTokens, chars };
  }
  const lightCapsOnly = caps.length === 0 || caps.every((c) => ['read', 'report'].includes(c));
  if (keywordHit(text, LIGHT_KEYWORDS) && estTokens <= 4096 && lightCapsOnly) {
    return { tier: 'LOCAL_AUX', reason: 'LIGHT_KEYWORD_SMALL_CONTEXT', est_tokens: estTokens, chars };
  }
  if (estTokens <= 1024 && files <= 1 && lightCapsOnly) {
    return { tier: 'LOCAL_AUX', reason: 'TINY_TASK', est_tokens: estTokens, chars };
  }
  return { tier: 'HOSTED_FREE', reason: 'DEFAULT_HOSTED', est_tokens: estTokens, chars };
}

/**
 * Allocate: tier -> WS705 ranking (gates delegated) -> primary +
 * quota-spread fallbacks, with reasons. Never dispatches.
 */
export function allocateModel({
  catalog, health = null, entries = [], perfSummary = null,
  task, taskType = null, requiredCapabilities = null,
  contextRequired = 0, privacySensitive = false, nowIso = null, maxFallbacks = 2,
} = {}) {
  const tierInfo = classifyAllocationTier(task);
  const invalidReason = validateAllocationInputs({ catalog, health, task, requiredCapabilities, contextRequired });
  if (invalidReason) return invalidAllocationResult(tierInfo, invalidReason);
  const cls = String(task.task_class || taskType || '').toUpperCase();
  const caps = requiredCapabilities || task.required_capabilities || [];
  const isLocalTier = tierInfo.tier === 'LOCAL_AUX';
  const rankTaskType = isLocalTier ? 'READ' : (taskType || (['CODING', 'REPAIR', 'TESTING', 'READ', 'PLAN'].includes(cls) ? cls : 'CODING'));
  const rankCaps = isLocalTier ? (caps.length ? caps : ['read']) : caps;

  const rank = rankModelsForTask({
    catalog, health, entries,
    taskType: rankTaskType, requiredCapabilities: rankCaps,
    contextRequired: isLocalTier ? Math.min(contextRequired || 0, 4096) : contextRequired,
    privacySensitive, nowIso,
  });

  // Tier filter: local tier prefers local-compute rows; hosted prefers
  // non-local. Fallback across tiers is one-directional (local->hosted).
  const rows = new Map((catalog?.models || []).map((m) => [m.ref, m]));
  const isLocalRow = (ref) => {
    const r = rows.get(ref);
    return r?.route === 'route:local-compute' || r?.provider === 'llama-local';
  };
  const eligible = rank.ranked.filter((r) => r.eligible);
  let pool = eligible;
  if (isLocalTier) {
    const locals = eligible.filter((r) => isLocalRow(r.ref));
    if (locals.length) pool = locals;
  } else {
    // HOSTED_FREE tier never demotes to local compute: if every hosted
    // candidate is gated/exhausted, the honest answer is UNAVAILABLE
    // (task gets split or escalated by a human — never silently run on
    // the auxiliary brain). Local->hosted fallback is the only direction.
    pool = eligible.filter((r) => !isLocalRow(r.ref));
  }
  // Deterministic order within tier (rankModelsForTask already sorts;
  // enforce ref-asc tiebreak explicitly for reproducibility).
  pool = [...pool].sort((a, b) =>
    (a.reliability ?? -1) === (b.reliability ?? -1) ? String(a.ref).localeCompare(String(b.ref)) : (b.reliability ?? -1) - (a.reliability ?? -1));

  const primary = pool[0] || null;
  const fallbacks = [];
  const seenScopes = new Set(primary ? [primary.quota_scope] : []);
  for (const cand of pool.slice(1)) {
    if (fallbacks.length >= maxFallbacks) break;
    if (seenScopes.has(cand.quota_scope)) continue;
    seenScopes.add(cand.quota_scope);
    fallbacks.push(cand);
  }

  const perfNotes = [];
  if (perfSummary) {
    for (const c of [primary, ...fallbacks].filter(Boolean)) {
      const lbl = perfSummary.labels?.[c.ref];
      if (lbl && lbl.n >= 3) perfNotes.push({ ref: c.ref, p50: lbl.p50, p95: lbl.p95, n: lbl.n });
    }
  }

  const decision = primary ? 'ALLOCATED' : 'UNAVAILABLE';
  return {
    schema: ALLOCATION_SCHEMA,
    decision,
    tier: tierInfo.tier,
    tier_reason: tierInfo.reason,
    est_tokens: tierInfo.est_tokens,
    primary: primary ? { ref: primary.ref, route: primary.route, quota_scope: primary.quota_scope, billing_scope: primary.billing_scope, reliability: primary.reliability, reasons: primary.reasons } : null,
    fallbacks: fallbacks.map((f) => ({ ref: f.ref, route: f.route, quota_scope: f.quota_scope, billing_scope: f.billing_scope, reliability: f.reliability })),
    free_pool: pool.map((r) => r.ref),
    rejected: rank.ranked.filter((r) => !r.eligible).map((r) => ({ ref: r.ref, reasons: r.reasons })),
    perf_notes: perfNotes,
    explanation: buildExplanation({ tierInfo, primary, fallbacks, decision }),
    authorization: { granted: false, decision: 'NOT_GRANTED', note: 'allocation is a recommendation; dispatch still requires the existing authorizeDispatch gate and plugin routing' },
  };
}

function buildExplanation({ tierInfo, primary, fallbacks, decision }) {
  if (!primary) return `UNAVAILABLE: no eligible model in tier ${tierInfo.tier} (${tierInfo.reason}); no paid escalation (hard gate).`;
  return `${tierInfo.tier} (${tierInfo.reason}, est ~${tierInfo.est_tokens} tokens) -> ${primary.ref} [${primary.route}/${primary.quota_scope}/${primary.billing_scope}] reliability=${primary.reliability ?? 'n/a'}; fallbacks: ${fallbacks.map((f) => f.ref).join(', ') || 'none'}.`;
}

export { deriveRoute, deriveQuotaScope };
