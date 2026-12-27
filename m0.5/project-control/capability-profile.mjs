/**
 * Minimal task capability profile validator (I04).
 * Uses existing CAI task fields; no new permission/ownership engine.
 * Unknown/missing required capability => fail-closed.
 */
const KNOWN_CAPABILITIES = new Set(['read','write','test','report','network:allowlist','tvbox:read','tvbox:heavy','redbox:adb']);
const KNOWN_TASK_CLASSES = new Set(['LIGHT','HEAVY','REPORT','VERIFY','GOVERNANCE']);

export function validateCapabilityProfile(task={}, workerCaps={}){
  const reasons=[];
  const required = Array.isArray(task.required_capabilities) ? task.required_capabilities : [];
  const provided = new Set(Array.isArray(workerCaps.capabilities) ? workerCaps.capabilities : []);
  for (const c of required) {
    if (typeof c !== 'string' || !c) { reasons.push('BAD_CAPABILITY'); continue; }
    if (!KNOWN_CAPABILITIES.has(c)) reasons.push(`UNKNOWN_CAPABILITY:${c}`);
    if (!provided.has(c)) reasons.push(`MISSING_CAPABILITY:${c}`);
  }
  const cls = task.task_class;
  if (cls && !KNOWN_TASK_CLASSES.has(cls)) reasons.push(`UNKNOWN_TASK_CLASS:${cls}`);
  const rr = task.resource_requirements || {};
  if (rr && typeof rr === 'object') {
    for (const k of ['ram_mb','cpu_cores','disk_mb']) {
      if (k in rr && !(Number.isFinite(rr[k]) && rr[k] >= 0)) reasons.push(`BAD_RESOURCE:${k}`);
    }
  }
  return { ok: reasons.length===0, reasons };
}

export function getKnownCapabilities(){ return [...KNOWN_CAPABILITIES].sort(); }
export function getKnownTaskClasses(){ return [...KNOWN_TASK_CLASSES].sort(); }

/**
 * WS787 REUSE/EXTEND/NEW/DEFER gate before adding a module/subsystem.
 * Reuses this existing validator home; no new engine/coordinator.
 * Fail-closed: no survey of existing mechanisms => not ok.
 * proposal: {decision, existing_surveyed[], extend_target, gap,
 *   why_not_extend, benefit, cost, risk, defer_condition, owner_gated}
 */
export const REUSE_DECISIONS = ['REUSE','EXTEND','NEW','DEFER'];
const nonEmpty = v => typeof v === 'string' && v.trim().length > 0;
export function evaluateReuseGate(proposal = {}) {
  const reasons = [];
  const decision = typeof proposal.decision === 'string' ? proposal.decision.toUpperCase() : '';
  if (!REUSE_DECISIONS.includes(decision)) reasons.push('BAD_REUSE_DECISION');
  const surveyed = Array.isArray(proposal.existing_surveyed)
    ? proposal.existing_surveyed.filter(nonEmpty) : [];
  if (surveyed.length === 0) reasons.push('EXISTING_NOT_SURVEYED');
  if (decision === 'EXTEND') {
    if (!nonEmpty(proposal.extend_target)) reasons.push('EXTEND_TARGET_REQUIRED');
    else if (!surveyed.includes(proposal.extend_target)) reasons.push('EXTEND_TARGET_NOT_SURVEYED');
  }
  if (decision === 'NEW') {
    for (const f of ['gap','why_not_extend','benefit','cost','risk']) {
      if (!nonEmpty(proposal[f])) reasons.push(`NEW_REQUIRES_${f.toUpperCase()}`);
    }
    if (proposal.owner_gated === true) reasons.push('OWNER_GATED_DEFER');
  }
  if (decision === 'DEFER' && !nonEmpty(proposal.defer_condition)) {
    reasons.push('DEFER_CONDITION_REQUIRED');
  }
  return { ok: reasons.length === 0, decision: decision || null, reasons };
}

/**
 * WS789 context budget by task class (EXTEND, no new module).
 * Caps align with existing TASK_PROMPT_BUDGETS char budgets
 * (freellm-optimization) and measured local tiers (ws679):
 * packet delta by hash instead of raw history/log; selective KB refs;
 * memory never grants authorization; learning only from VERIFIED.
 */
export const CONTEXT_BUDGETS = Object.freeze({
  VERY_LIGHT: 4000, LIGHT: 8000, REPORT: 12000, VERIFY: 12000,
  MEDIUM: 16000, HEAVY: 32000, GOVERNANCE: 32000,
});
export function contextBudgetFor(taskClass, kind) {
  const cls = typeof taskClass === 'string' ? taskClass.toUpperCase() : '';
  if (CONTEXT_BUDGETS[cls]) return CONTEXT_BUDGETS[cls];
  const k = typeof kind === 'string' ? kind.toLowerCase() : '';
  if (['read','report','verify','review'].includes(k)) return CONTEXT_BUDGETS.REPORT;
  if (['plan','coding','code','repair','execute'].includes(k)) return CONTEXT_BUDGETS.MEDIUM;
  return CONTEXT_BUDGETS.LIGHT;
}
const REL_PATH = v => typeof v === 'string' && v.length > 0 && v.length <= 512
  && !v.startsWith('/') && !v.split('/').includes('..') && !v.includes('\\');
export function evaluateContextBudget(decl = {}, { taskClass = null, kind = null, estimatedTokens = 0 } = {}) {
  const reasons = [];
  const cap = contextBudgetFor(taskClass, kind);
  let budget = cap;
  if (decl.max_tokens !== undefined) {
    if (!Number.isInteger(decl.max_tokens) || decl.max_tokens <= 0) reasons.push('BAD_MAX_TOKENS');
    else if (decl.max_tokens > cap) reasons.push('MAX_TOKENS_ABOVE_CLASS_CAP');
    else budget = decl.max_tokens;
  }
  if (!Number.isFinite(estimatedTokens) || estimatedTokens < 0) reasons.push('BAD_ESTIMATE');
  else if (estimatedTokens > budget) reasons.push('CONTEXT_BUDGET_EXCEEDED');
  const kbRefs = decl.kb_refs === undefined ? [] : decl.kb_refs;
  if (!Array.isArray(kbRefs) || kbRefs.length > 8 || kbRefs.some(v => !REL_PATH(v))) reasons.push('BAD_KB_REFS');
  const evRefs = decl.evidence_refs === undefined ? [] : decl.evidence_refs;
  if (!Array.isArray(evRefs) || evRefs.length > 8 || evRefs.some(v => !v || typeof v !== 'object'
      || !REL_PATH(v.ref) || typeof v.hash !== 'string' || !/^[0-9a-f]{8,64}$/i.test(v.hash))) reasons.push('BAD_EVIDENCE_REFS');
  const cacheKeys = decl.cache_keys === undefined ? [] : decl.cache_keys;
  if (!Array.isArray(cacheKeys) || cacheKeys.length > 8
      || cacheKeys.some(v => typeof v !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/.test(v))) reasons.push('BAD_CACHE_KEYS');
  if (decl.raw_history === true) reasons.push('RAW_HISTORY_NOT_ALLOWED');
  return {
    ok: reasons.length === 0, reasons, budget_tokens: budget, class_cap_tokens: cap,
    estimated_tokens: estimatedTokens, kb_refs: Array.isArray(kbRefs) ? kbRefs : [],
    evidence_refs: Array.isArray(evRefs) ? evRefs : [],
    cache_keys: Array.isArray(cacheKeys) ? cacheKeys : [],
    raw_history_allowed: false, memory_authority: false, learn_from: 'VERIFIED_ONLY',
  };
}

/**
 * WS791 decision-policy (EXTEND, no new module/skill).
 * Routes WHO decides, never grants authorization: AUTO = Muse decides
 * inside recorded authorization; CONSULT = advisory multi-model packet
 * (agy/Edison/Sunny/free model, delta only) before deciding; OWNER =
 * money/legal/secret/privacy/OTP/Protected Trio/D2/release/paid/
 * force-push/production/irreversible or CRITICAL. Fail-closed on
 * invalid declaration or self-grant fields; missing evidence on
 * MEDIUM+ routes to CONSULT, never silent AUTO.
 */
export const OWNER_GATED_TOUCHES = Object.freeze(['money','legal','secret','privacy','otp','protected_trio','d2_transport','release','paid','force_push','production','irreversible']);
const CONSULT_SOURCES = new Set(['agy','edison','sunny','free_model']);
const EVIDENCE_LEVELS = ['none','reported','verified'];
export function evaluateDecisionPolicy(decl = {}, { riskLevel = 'LOW' } = {}) {
  const reasons = [];
  const risk = typeof riskLevel === 'string' ? riskLevel.toUpperCase() : '';
  if (!['LOW','MEDIUM','HIGH','CRITICAL'].includes(risk)) reasons.push('BAD_RISK_LEVEL');
  for (const f of ['route','auto_decide','grants_authorization','approved','allow']) {
    if (decl[f] !== undefined) reasons.push(`SELF_GRANT_FIELD:${f}`);
  }
  const touches = decl.touches === undefined ? [] : decl.touches;
  if (!Array.isArray(touches) || touches.some(v => typeof v !== 'string')) reasons.push('BAD_TOUCHES');
  const touchList = Array.isArray(touches) ? touches.map(v => String(v).toLowerCase()) : [];
  for (const t of touchList) if (!OWNER_GATED_TOUCHES.includes(t)) reasons.push(`UNKNOWN_TOUCH:${t}`);
  const reversible = decl.reversible === undefined ? null : decl.reversible;
  if (reversible !== null && typeof reversible !== 'boolean') reasons.push('BAD_REVERSIBLE');
  const evidence = decl.evidence_level === undefined ? 'none' : String(decl.evidence_level).toLowerCase();
  if (!EVIDENCE_LEVELS.includes(evidence)) reasons.push('BAD_EVIDENCE_LEVEL');
  const cost = decl.cost_class === undefined ? 'FREE' : String(decl.cost_class).toUpperCase();
  if (!['FREE','GIFTED','TRIAL','UNKNOWN','PAID'].includes(cost)) reasons.push('BAD_COST_CLASS');
  const consult = decl.consult === undefined ? ['agy','edison'] : decl.consult;
  if (!Array.isArray(consult) || consult.length > 4 || consult.some(v => !CONSULT_SOURCES.has(v))) reasons.push('BAD_CONSULT');
  const gated = touchList.filter(t => OWNER_GATED_TOUCHES.includes(t));
  let route = 'AUTO';
  const why = [];
  if (reasons.length > 0) { route = 'BLOCKED'; why.push('INVALID_DECLARATION'); }
  else if (gated.length > 0 || cost === 'PAID') { route = 'OWNER'; why.push(...gated.map(t => `OWNER_GATED:${t}`), ...(cost === 'PAID' ? ['OWNER_GATED:paid'] : [])); }
  else if (risk === 'CRITICAL') { route = 'OWNER'; why.push('RISK_CRITICAL'); }
  else if (risk === 'HIGH' || reversible === false || cost === 'UNKNOWN'
      || (risk === 'MEDIUM' && (reversible !== true || evidence === 'none'))) {
    route = 'CONSULT';
    if (risk === 'HIGH') why.push('RISK_HIGH');
    if (reversible === false) why.push('IRREVERSIBLE_OR_UNKNOWN_ROLLBACK');
    if (cost === 'UNKNOWN') why.push('COST_UNKNOWN');
    if (evidence === 'none') why.push('EVIDENCE_MISSING');
  } else why.push('WITHIN_RECORDED_AUTHORIZATION');
  return {
    ok: reasons.length === 0, reasons, route, why,
    risk_level: risk || null, reversible, evidence_level: evidence, cost_class: cost,
    touches: touchList, consult_advisory: route === 'CONSULT' ? [...consult] : [],
    consult_packet: route === 'CONSULT' ? 'delta_only' : null,
    evidence_required_before_done: evidence !== 'verified',
    grants_authorization: false,
    metrics_to_record: ['decision_route','owner_interventions','consult_rounds','tokens','duration_ms','rework'],
  };
}
