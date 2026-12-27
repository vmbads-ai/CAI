#!/usr/bin/env node
/**
 * WS655A Local Model Resource Policy (pure, offline).
 *
 * Local models are the LAST-RESORT fallback after independently
 * verified hosted FREE models. They only receive small, independent
 * tasks within their served context; they never auto-grow context,
 * never retry without bounds, and never take whole-repository coding.
 *
 * This module encodes that policy as data + pure evaluation. It is
 * not a router: plugin model-fallback remains the runtime selector,
 * and the coordinator remains the only dispatch authority. Checks
 * here answer only "would this local assignment be within policy?".
 */
import crypto from 'node:crypto';

export const LOCAL_RESOURCE_POLICY_SCHEMA = 'cai-local-resource-policy-v1';

export const POLICY = Object.freeze({
  // Timeout budget per attempt. The 10-minute exception exists only
  // for CODING/REPAIR on a model with a prior clean pass of the same
  // task type (evidence-based), never as a default.
  defaultTimeoutMs: 300_000,
  exceptionTimeoutMs: 600_000,
  exceptionTasks: Object.freeze(['CODING', 'REPAIR']),
  // No unbounded retry: at most one re-dispatch of a split subtask,
  // and only onto a different eligible model (plugin switch caps
  // remain the runtime ceiling inside a session).
  maxRedispatches: 1,
  lastResortAfterHostedFree: true,
  autoGrowContext: false,
  tiers: Object.freeze({
    A: Object.freeze({ minServingContext: 8192, maxEstimateTokens: 8192, maxFiles: 3, tasks: Object.freeze(['READ', 'PLAN', 'RESEARCH', 'TESTING']) }),
    B: Object.freeze({ minServingContext: 16384, maxEstimateTokens: 16384, maxFiles: 8, tasks: Object.freeze(['CODING', 'REPAIR']) }),
    C: Object.freeze({ minServingContext: 32768, maxEstimateTokens: 32768, maxFiles: 20, tasks: Object.freeze(['CODING', 'REPAIR', 'RESEARCH']) }),
    L: Object.freeze({ minServingContext: 64000, maxEstimateTokens: 64000, maxFiles: Infinity, tasks: Object.freeze(['RESEARCH', 'CODING', 'REPAIR', 'PLAN']) }),
  }),
});

function sha256Hex(s) { return crypto.createHash('sha256').update(String(s)).digest('hex'); }

// WS657 (Owner-approved enforcement): scaffold allowance and output
// reserve that context eligibility must always include -- neither is
// ever waived to squeeze a task into a tier.
export const SCAFFOLD_TOKENS = 3700;
export const OUTPUT_RESERVE_TOKENS = 1024;

// Usable budget of a tier for task content: serving context minus
// scaffold and output reserve. Never negative-clamped into a pass.
export function tierUsableBudget(servingContext) {
  const serving = Number(servingContext) || 0;
  return serving - SCAFFOLD_TOKENS - OUTPUT_RESERVE_TOKENS;
}

// WS657: apply the policy gate for one concrete model assignment.
// estimateTokens here is the CONTENT estimate (estimator output);
// scaffold + reserve are added by this gate, never by callers.
export function checkPolicyDispatch({ taskType, estimateTokens, fileCount = 0, checkpoint = null, model = {} } = {}) {
  const serving = Number(model.servingContext) || 0;
  const total = (Number.isInteger(estimateTokens) ? estimateTokens : 0) + SCAFFOLD_TOKENS + OUTPUT_RESERVE_TOKENS;
  const gated = evaluateLocalAssignment({
    taskType, estimateTokens: total, fileCount, checkpoint,
    model: { servingContext: serving, hasCleanPassForTask: model.hasCleanPassForTask },
  });
  return {
    ...gated,
    accounting: { content_estimate: estimateTokens ?? null, scaffold: SCAFFOLD_TOKENS, output_reserve: OUTPUT_RESERVE_TOKENS, total_estimate: total },
  };
}
function canonical(v) {
  if (v === null || typeof v !== 'object') return JSON.stringify(v) ?? 'null';
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(',')}}`;
}

// Evaluate one local assignment against the policy.
// Input: { taskType, estimateTokens, fileCount, checkpoint,
//          model: { servingContext, hasCleanPassForTask } }
// Fail-closed reasons: UNKNOWN_TASK_TYPE, CONTEXT_MISMATCH,
// REQUIRES_SPLIT, INSUFFICIENT_EVIDENCE.
export function evaluateLocalAssignment({ taskType, estimateTokens, fileCount = 0, checkpoint = null, model = {} } = {}) {
  const type = typeof taskType === 'string' ? taskType.toUpperCase() : null;
  const checkpointCopy = checkpoint == null ? null : JSON.parse(JSON.stringify(checkpoint));
  const base = {
    schema: LOCAL_RESOURCE_POLICY_SCHEMA,
    task_type: type,
    checkpoint: checkpointCopy,
    checkpoint_sha256: checkpointCopy === null ? null : sha256Hex(canonical(checkpointCopy)),
    last_resort_after_hosted_free: POLICY.lastResortAfterHostedFree,
    authorization: { granted: false, decision: 'NOT_GRANTED' },
  };
  if (!type || !Object.values(POLICY.tiers).some((t) => t.tasks.includes(type))) {
    return { ...base, ok: false, reason: 'UNKNOWN_TASK_TYPE' };
  }
  if (!Number.isInteger(estimateTokens) || estimateTokens < 1) {
    return { ...base, ok: false, reason: 'ESTIMATE_REQUIRED' };
  }
  // Smallest tier whose serving floor fits the model AND whose task
  // size limits fit the estimate; if the estimate exceeds even that
  // tier's budget the caller must split the task first.
  const serving = Number(model.servingContext) || 0;
  const candidates = Object.entries(POLICY.tiers)
    .filter(([, t]) => t.tasks.includes(type) && serving >= t.minServingContext)
    .sort((a, b) => a[1].minServingContext - b[1].minServingContext);
  if (candidates.length === 0) {
    return { ...base, ok: false, reason: 'CONTEXT_MISMATCH', serving_context: serving };
  }
  const [tierId, tier] = candidates[0];
  if (estimateTokens > tier.maxEstimateTokens || fileCount > tier.maxFiles) {
    return {
      ...base, ok: false, reason: 'REQUIRES_SPLIT', tier: tierId,
      estimate_tokens: estimateTokens, file_count: fileCount,
      budget: { maxEstimateTokens: tier.maxEstimateTokens, maxFiles: tier.maxFiles },
    };
  }
  if (!model.hasCleanPassForTask) {
    return { ...base, ok: false, reason: 'INSUFFICIENT_EVIDENCE', tier: tierId };
  }
  const exceptional = POLICY.exceptionTasks.includes(type);
  return {
    ...base,
    ok: true,
    tier: tierId,
    serving_context: serving,
    estimate_tokens: estimateTokens,
    timeout_ms: exceptional ? POLICY.exceptionTimeoutMs : POLICY.defaultTimeoutMs,
    timeout_kind: exceptional ? 'exception-task-type' : 'default',
    max_redispatches: POLICY.maxRedispatches,
  };
}

// ---------------------------------------------------------------------------
// WS679 measured context profiles (WS673D evidence, 2026-12-12).
//
// Per-model serving tiers measured on the 16GB target machine: default and
// maximum contexts, KV-cache cost per token (from GGUF attention metadata),
// observed peak RSS per tier. These are MEASURED ceilings, not the declared
// metadata context lengths. Unknown models have no profile and fail closed.
// ---------------------------------------------------------------------------
export const WS679_MEASURED_EVIDENCE = 'ws673d-context-benchmark-2026-12-12';
export const MEMORY_RESERVE_MIB_DEFAULT = 4096;
export const MEMORY_OVERHEAD_MIB = 1536;

export const MODEL_CONTEXT_PROFILES = Object.freeze({
  'qwen2.5-coder-3b': Object.freeze({
    modelId: 'qwen2.5-coder-3b',
    aliases: Object.freeze(['qwen2.5-coder-3b-instruct', 'qwen2.5-coder:3b']),
    defaultContext: 8192,
    maxContext: 32768,
    weightsMiB: 1840,
    kvBytesPerToken: 36864,
    rssSafetyFactor: 1.35,
    observedRssMiB: Object.freeze({ 4096: 3678, 8192: 4024, 16384: 4724, 32768: 6120 }),
    evidence: WS679_MEASURED_EVIDENCE,
  }),
  'granite3.3-2b': Object.freeze({
    modelId: 'granite3.3-2b',
    aliases: Object.freeze(['granite3.3:2b', 'granite-3.3-2b']),
    defaultContext: 8192,
    maxContext: 16384,
    weightsMiB: 1474,
    kvBytesPerToken: 81920,
    rssSafetyFactor: 1.35,
    observedRssMiB: Object.freeze({ 4096: 3616, 8192: 4362, 16384: 5851, 32768: null }),
    evidence: WS679_MEASURED_EVIDENCE,
  }),
  'qwen3-1.7b': Object.freeze({
    modelId: 'qwen3-1.7b',
    aliases: Object.freeze(['qwen3:1.7b', 'qwen3-1.7b-q4']),
    defaultContext: 8192,
    maxContext: 16384,
    weightsMiB: 1296,
    kvBytesPerToken: 114688,
    rssSafetyFactor: 1.7,
    observedRssMiB: Object.freeze({ 4096: 3279, 8192: 4076, 16384: 6514, 32768: 10811 }),
    evidence: WS679_MEASURED_EVIDENCE,
  }),
});

export function contextProfileOf(modelRef) {
  if (typeof modelRef !== 'string' || !modelRef.trim()) return null;
  const ref = modelRef.trim().toLowerCase();
  if (MODEL_CONTEXT_PROFILES[ref]) return MODEL_CONTEXT_PROFILES[ref];
  for (const p of Object.values(MODEL_CONTEXT_PROFILES)) {
    if (p.aliases.some(a => a.toLowerCase() === ref)) return p;
  }
  // Provider-prefixed refs (e.g. llama-local/<slug>) and tag suffixes.
  // WS681 audit fix: a tag, when present, must MATCH the profile's tag —
  // `ollama:qwen3:1.7b` resolves, but `qwen3:0.6b` must never be confused
  // with the measured 1.7b profile (bare-name-only matching did that).
  const slug = ref.slice(ref.lastIndexOf('/') + 1);
  const colonIdx = slug.indexOf(':');
  const bare = colonIdx >= 0 ? slug.slice(0, colonIdx) : slug;
  const tag = colonIdx >= 0 ? slug.slice(colonIdx + 1) : null;
  if (MODEL_CONTEXT_PROFILES[bare]) return !tag || MODEL_CONTEXT_PROFILES[bare].aliases.some(a => a.toLowerCase() === `${bare}:${tag}`) ? MODEL_CONTEXT_PROFILES[bare] : null;
  for (const p of Object.values(MODEL_CONTEXT_PROFILES)) {
    if (p.aliases.some(a => slug === a.toLowerCase())) return p;
    if (!tag && p.aliases.some(a => bare === a.toLowerCase().split(':')[0])) return p;
  }
  if (slug.includes('coder') && slug.includes('3b') && slug.includes('qwen2.5')) return MODEL_CONTEXT_PROFILES['qwen2.5-coder-3b'];
  if (slug.includes('granite')) return MODEL_CONTEXT_PROFILES['granite3.3-2b'];
  if (slug.includes('qwen3') && slug.includes('1.7')) return MODEL_CONTEXT_PROFILES['qwen3-1.7b'];
  return null;
}

export function predictPeakRssMiB(profile, context) {
  if (!profile || !Number.isFinite(Number(context)) || Number(context) <= 0) return null;
  const base = profile.weightsMiB * 1.15 + (Number(context) * profile.kvBytesPerToken) / 1048576 + MEMORY_OVERHEAD_MIB;
  return Math.ceil(base * profile.rssSafetyFactor);
}

export function resolveMeasuredContext({ modelId, requestedContext } = {}) {
  const profile = contextProfileOf(modelId);
  if (!profile) return { ok: false, code: 'UNKNOWN_MODEL_CONTEXT_PROFILE', context: null, modelId: modelId ?? null };
  if (requestedContext === undefined || requestedContext === null) {
    return { ok: true, code: 'DEFAULT_CONTEXT', context: profile.defaultContext, clampedDown: false,
      modelId: profile.modelId, maxContext: profile.maxContext, tierMeasured: true };
  }
  const req = Number(requestedContext);
  if (!Number.isFinite(req) || req <= 0 || !Number.isInteger(req)) {
    return { ok: false, code: 'INVALID_CONTEXT', context: null, modelId: profile.modelId, requested: requestedContext };
  }
  if (req > profile.maxContext) {
    return { ok: true, code: 'CLAMPED_TO_MEASURED_MAX', context: profile.maxContext, clampedDown: true,
      modelId: profile.modelId, maxContext: profile.maxContext, requested: req, tierMeasured: true };
  }
  return { ok: true, code: 'REQUESTED_CONTEXT', context: req, clampedDown: false,
    modelId: profile.modelId, maxContext: profile.maxContext, requested: req,
    tierMeasured: Object.prototype.hasOwnProperty.call(profile.observedRssMiB, req) };
}

export function checkMemoryBudget({ modelId, context, memAvailableMiB, reserveMiB = MEMORY_RESERVE_MIB_DEFAULT } = {}) {
  const profile = contextProfileOf(modelId);
  if (!profile) return { ok: false, code: 'UNKNOWN_MODEL_CONTEXT_PROFILE', modelId: modelId ?? null };
  const ctx = Number(context);
  if (!Number.isFinite(ctx) || ctx <= 0) return { ok: false, code: 'INVALID_CONTEXT', modelId: profile.modelId, context: context ?? null };
  if (ctx > profile.maxContext) {
    return { ok: false, code: 'CONTEXT_ABOVE_MEASURED_MAX', modelId: profile.modelId, context: ctx, maxContext: profile.maxContext };
  }
  const avail = Number(memAvailableMiB);
  if (!Number.isFinite(avail) || avail <= 0) {
    return { ok: false, code: 'MEMORY_ESTIMATE_REQUIRED', modelId: profile.modelId, context: ctx };
  }
  const predictedMiB = predictPeakRssMiB(profile, ctx);
  // WS681 audit fix: the safety reserve is a floor, not caller-waivable —
  // a caller-supplied smaller (or zero/negative) reserve never lowers it.
  const reserve = Math.max(MEMORY_RESERVE_MIB_DEFAULT,
    Number.isFinite(Number(reserveMiB)) ? Number(reserveMiB) : MEMORY_RESERVE_MIB_DEFAULT);
  const ok = predictedMiB <= avail - reserve;
  return {
    ok, code: ok ? 'MEMORY_OK' : 'MEMORY_BUDGET_EXCEEDED', modelId: profile.modelId, context: ctx,
    predictedMiB, memAvailableMiB: avail, reserveMiB: reserve,
    safetyFactor: profile.rssSafetyFactor, evidence: profile.evidence,
  };
}

// WS679: measured-context assignment = profile resolution + memory gate +
// the existing policy gate. Fail-closed at every stage; authorization is
// never granted here (the coordinator remains the dispatch authority).
export function evaluateMeasuredAssignment({
  taskType, estimateTokens, fileCount = 0, checkpoint = null,
  modelId, requestedContext, memAvailableMiB, reserveMiB, hasCleanPassForTask = false,
} = {}) {
  const profile = contextProfileOf(modelId);
  if (!profile) {
    return { ok: false, code: 'UNKNOWN_MODEL_CONTEXT_PROFILE', modelId: modelId ?? null,
      authorization: { granted: false, decision: 'NOT_GRANTED' } };
  }
  const resolved = resolveMeasuredContext({ modelId: profile.modelId, requestedContext });
  if (!resolved.ok) return { ...resolved, authorization: { granted: false, decision: 'NOT_GRANTED' } };
  const memory = checkMemoryBudget({ modelId: profile.modelId, context: resolved.context, memAvailableMiB, reserveMiB });
  if (!memory.ok) {
    return { ok: false, code: memory.code, modelId: profile.modelId, context: resolved.context,
      clampedDown: resolved.clampedDown, memory, authorization: { granted: false, decision: 'NOT_GRANTED' } };
  }
  const gate = checkPolicyDispatch({
    taskType, estimateTokens, fileCount, checkpoint,
    model: { servingContext: resolved.context, hasCleanPassForTask },
  });
  return {
    ...gate,
    measured: {
      modelId: profile.modelId, context: resolved.context, clampedDown: resolved.clampedDown,
      contextCode: resolved.code, tierMeasured: resolved.tierMeasured === true,
      memory, evidence: profile.evidence,
    },
  };
}

// WS679: split a file list so every chunk fits the usable content budget of
// the resolved context (tier minus scaffold+reserve, policy accounting).
export function splitTaskForBudget({ files = [], modelId, context } = {}) {
  const resolved = resolveMeasuredContext({ modelId, requestedContext: context });
  if (!resolved.ok) return { ok: false, code: resolved.code, chunks: [], modelId: modelId ?? null };
  const usable = tierUsableBudget(resolved.context);
  if (!Array.isArray(files) || files.length === 0) {
    return { ok: false, code: 'NO_FILES', chunks: [], context: resolved.context, usableBudget: usable, modelId: resolved.modelId };
  }
  if (usable <= 0) {
    return { ok: false, code: 'TIER_UNUSABLE_BUDGET', chunks: [], context: resolved.context, usableBudget: usable, modelId: resolved.modelId };
  }
  const norm = files.map((f) => {
    const name = typeof f === 'string' ? f : (f?.name ?? null);
    const est = typeof f === 'object' && f !== null ? Number(f.estimateTokens) : NaN;
    return { name, estimateTokens: Number.isFinite(est) && est > 0 ? Math.floor(est) : null };
  });
  if (norm.some(f => !f.name || f.estimateTokens === null)) {
    return { ok: false, code: 'FILE_ESTIMATE_REQUIRED', chunks: [], context: resolved.context, usableBudget: usable, modelId: resolved.modelId };
  }
  const chunks = [];
  let cur = [];
  let curEst = 0;
  const flush = () => { if (cur.length) chunks.push({ files: cur.map(f => f.name), estimateTokens: curEst, blocked: false }); cur = []; curEst = 0; };
  for (const f of norm) {
    if (f.estimateTokens > usable) {
      flush();
      chunks.push({ files: [f.name], estimateTokens: f.estimateTokens, blocked: true, code: 'FILE_EXCEEDS_TIER_BUDGET' });
      continue;
    }
    if (curEst + f.estimateTokens > usable) flush();
    cur.push(f);
    curEst += f.estimateTokens;
  }
  flush();
  const blocked = chunks.filter(c => c.blocked);
  return {
    ok: blocked.length === 0,
    code: blocked.length ? 'FILE_EXCEEDS_TIER_BUDGET' : 'SPLIT_OK',
    context: resolved.context, clampedDown: resolved.clampedDown,
    usableBudget: usable, modelId: resolved.modelId, chunks,
  };
}

// WS679: classify a benchmark-shaped failure record so capability evidence
// never confuses infrastructure failure with model failure.
// Returns one of: PASS, INFRA_CONTEXT_OVERFLOW, INFRA_TRANSPORT, INFRA_OOM,
// MODEL_LOGIC, MODEL_FORMAT, MODEL_ANSWER, UNKNOWN.
export function classifyFailureKind(rec = {}) {
  if (!rec || typeof rec !== 'object') return 'UNKNOWN';
  if (rec.pass === true) return 'PASS';
  const text = [rec.error, rec.errorText, rec.applyDetail, rec.scoreDetail].filter(Boolean).join(' ');
  if (/exceeds the available context|context.*(?:exceed|overflow)|too (?:large|long)|n_ctx/i.test(text)) return 'INFRA_CONTEXT_OVERFLOW';
  if (rec.httpStatus === 400 && /context/i.test(text)) return 'INFRA_CONTEXT_OVERFLOW';
  if (rec.timedOut === true || /fetch failed|socket hang up|ECONNRESET|ECONNREFUSED|request timeout|timed?\s?out/i.test(text)) return 'INFRA_TRANSPORT';
  if (typeof rec.httpStatus === 'number' && rec.httpStatus >= 500) return 'INFRA_TRANSPORT';
  if (/out of memory|\bOOM\b|memory pressure|Cannot allocate/i.test(text)) return 'INFRA_OOM';
  if (rec.kind === 'patch' || rec.kind === 'iter') {
    const rounds = Array.isArray(rec.rounds) ? rec.rounds : [rec];
    const anyApplied = rounds.some(r => r.patchApplied === true);
    const anyDiff = rounds.some(r => !!(r.diff && String(r.diff).trim()));
    if (anyApplied) return 'MODEL_LOGIC';
    if (anyDiff) return 'MODEL_FORMAT';
    return (rec.output && String(rec.output).trim()) ? 'MODEL_FORMAT' : 'UNKNOWN';
  }
  if (rec.kind === 'answer' || rec.kind === 'messages' || Array.isArray(rec.checks)) return 'MODEL_ANSWER';
  if (rec.testsPass === false) return 'MODEL_LOGIC';
  return 'UNKNOWN';
}

// WS679 Phase A dry-run: replay recorded benchmark assignments through
// evaluateMeasuredAssignment without dispatching anything. Pure: entries
// are normalized observations {source, model, tier, task, taskType,
// estimateTokens, fileCount, memAvailableMiB, hasCleanPassForTask,
// observedPass}. The summary separates policy denials from capability
// failures so evidence never confuses the two.
export function buildPhaseADryRun(entries = []) {
  const decisions = (Array.isArray(entries) ? entries : []).map((e) => {
    const verdict = evaluateMeasuredAssignment({
      taskType: e.taskType,
      estimateTokens: Number.isInteger(e.estimateTokens) && e.estimateTokens >= 1 ? e.estimateTokens : 0,
      fileCount: Number.isInteger(e.fileCount) && e.fileCount >= 1 ? e.fileCount : 1,
      modelId: e.model,
      requestedContext: e.tier,
      memAvailableMiB: e.memAvailableMiB,
      hasCleanPassForTask: e.hasCleanPassForTask === true,
    });
    return {
      source: e.source ?? null,
      model: e.model ?? null,
      tier: e.tier ?? null,
      task: e.task ?? null,
      taskType: e.taskType ?? null,
      observedPass: e.observedPass === true,
      decision: verdict.ok ? 'ALLOW' : 'DENY',
      code: verdict.ok ? 'ALLOW' : (verdict.code || verdict.reason || 'DENY'),
      policyTier: verdict.tier ?? null,
      context: verdict.measured?.context ?? null,
      clampedDown: verdict.measured?.clampedDown === true,
      predictedMiB: verdict.measured?.memory?.predictedMiB ?? null,
    };
  });
  const byCode = {};
  for (const d of decisions) byCode[d.code] = (byCode[d.code] || 0) + 1;
  const capabilityFailures = decisions.filter(d => d.decision === 'ALLOW' && !d.observedPass).length;
  const infraBlockedButPassed = decisions.filter(d => d.decision === 'DENY' && d.observedPass).length;
  return {
    schema: 'cai-ws679-phasea-dryrun-v1',
    generatedFrom: 'ws673c+ws673d recorded evidence (offline replay, no dispatch)',
    total: decisions.length,
    allow: decisions.filter(d => d.decision === 'ALLOW').length,
    deny: decisions.filter(d => d.decision === 'DENY').length,
    byCode,
    capabilityFailures,
    infraBlockedButPassed,
    decisions,
    authorization: { granted: false, decision: 'NOT_GRANTED', note: 'dry-run only; no dispatch, no routing or serving change' },
  };
}

// ---------------------------------------------------------------------------
// WS688 mandated model policy (supersedes tier-floor-only local dispatch):
//  - Hosted FREE is the primary execution source. An UNKNOWN upstream
//    identity is NOT a denial reason when the FREE tier is verified and
//    billing cannot escalate; UNKNOWN billing or PAID always deny.
//  - Local models are last-resort only: measured profiles only, small
//    tasks only, serving context hard-capped at 8192 (prompt + history
//    included), never auto-grown, memory budget always enforced.
// ---------------------------------------------------------------------------
export const LOCAL_LAST_RESORT_MAX_CONTEXT = 8192;
export const LOCAL_SMALL_MAX_FILES = 3;
export const HOSTED_UNKNOWN_CAPABILITY_MAX_CONTENT = 3468; // tierUsableBudget(8192)

// Classify billing/identity knowledge. Categories (WS688 addendum):
//   KNOWN_FREE | UNKNOWN_MODEL_IDENTITY | UNKNOWN_CAPABILITY |
//   UNKNOWN_BILLING | UNKNOWN_QUOTA | PAID_MODEL
export function classifyModelUnknown({ identityKnown = false, capabilityKnown = false, billingTier = null, costVerified = false, mayEscalateToPaid = false } = {}) {
  const bt = typeof billingTier === 'string' ? billingTier.trim().toUpperCase() : null;
  if (bt === 'PAID') return { ok: false, code: 'PAID_MODEL', category: 'PAID_MODEL', identityKnown: identityKnown === true, capabilityKnown: capabilityKnown === true };
  if (bt !== 'FREE' || costVerified !== true) {
    return { ok: false, code: 'UNKNOWN_BILLING', category: 'UNKNOWN_BILLING', identityKnown: identityKnown === true, capabilityKnown: capabilityKnown === true };
  }
  if (mayEscalateToPaid === true) {
    // Billing/quota risk cannot be ruled out → do not send.
    return { ok: false, code: 'UNKNOWN_QUOTA_RISK', category: 'UNKNOWN_QUOTA', identityKnown: identityKnown === true, capabilityKnown: capabilityKnown === true };
  }
  if (identityKnown !== true) {
    return { ok: true, code: 'ALLOW_UNKNOWN_IDENTITY_FREE_VERIFIED', category: 'UNKNOWN_MODEL_IDENTITY', identityKnown: false, capabilityKnown: capabilityKnown === true };
  }
  if (capabilityKnown !== true) {
    return { ok: true, code: 'ALLOW_UNKNOWN_CAPABILITY_FREE_VERIFIED', category: 'UNKNOWN_CAPABILITY', identityKnown: true, capabilityKnown: false };
  }
  return { ok: true, code: 'ALLOW_KNOWN_FREE', category: 'KNOWN_FREE', identityKnown: true, capabilityKnown: true };
}

// Hosted assignment gate: FREE-verified unknowns are allowed with a
// controlled budget; billing risk always denies. Delegates size/tier
// accounting to the existing policy gate; authorization never granted.
export function evaluateHostedAssignment({
  taskType, estimateTokens, fileCount = 0, checkpoint = null,
  hosting = {}, model = {},
} = {}) {
  const cls = classifyModelUnknown(hosting);
  if (hosting && hosting.quotaExhausted === true) {
    return { ok: false, code: 'UNKNOWN_QUOTA_RISK', category: 'UNKNOWN_QUOTA', hosting: cls,
      authorization: { granted: false, decision: 'NOT_GRANTED' } };
  }
  if (!cls.ok) {
    return { ok: false, code: cls.code, category: cls.category, hosting: cls,
      authorization: { granted: false, decision: 'NOT_GRANTED' } };
  }
  if (!cls.capabilityKnown) {
    const est = Number.isInteger(estimateTokens) ? estimateTokens : NaN;
    if (!Number.isFinite(est) || est < 1) return { ok: false, code: 'ESTIMATE_REQUIRED', category: cls.category, hosting: cls, authorization: { granted: false, decision: 'NOT_GRANTED' } };
    if (est > HOSTED_UNKNOWN_CAPABILITY_MAX_CONTENT) {
      return { ok: false, code: 'UNKNOWN_CAPABILITY_REQUIRES_SMALL_TASK', category: cls.category, hosting: cls,
        authorization: { granted: false, decision: 'NOT_GRANTED' } };
    }
  }
  const gate = checkPolicyDispatch({
    taskType, estimateTokens, fileCount, checkpoint,
    model: { servingContext: Number(model.servingContext) || 0, hasCleanPassForTask: model.hasCleanPassForTask === true },
  });
  return { ...gate, code: gate.ok ? cls.code : (gate.code || gate.reason), hosted: cls };
}

// Local last-resort gate: measured profile + small task + context hard
// cap 8192 + memory budget. Anything else is UNAVAILABLE for local use
// (caller routes to hosted FREE or splits the task).
export function evaluateLocalLastResort({
  taskType, estimateTokens, fileCount = 0, checkpoint = null,
  modelId, requestedContext, memAvailableMiB, reserveMiB,
  hasCleanPassForTask = false, complex = false, expectedRepairs = 0,
  measuredContentTokens = null, measuredProvenance = null,
} = {}) {
  const profile = contextProfileOf(modelId);
  if (!profile) {
    return { ok: false, code: 'UNKNOWN_MODEL_CONTEXT_PROFILE', modelId: modelId ?? null,
      authorization: { granted: false, decision: 'NOT_GRANTED' } };
  }
  const type = typeof taskType === 'string' && taskType.trim() ? taskType.trim().toUpperCase() : null;
  const smallTypes = ['READ', 'PLAN', 'RESEARCH', 'TESTING', 'CODING', 'REPAIR'];
  if (!type || !smallTypes.includes(type)) {
    return { ok: false, code: 'LOCAL_TASK_TYPE_NOT_SMALL', modelId: profile.modelId, taskType: type,
      authorization: { granted: false, decision: 'NOT_GRANTED' } };
  }
  if (complex === true || (Number.isInteger(expectedRepairs) && expectedRepairs > 1)) {
    return { ok: false, code: 'LOCAL_TASK_TOO_COMPLEX', modelId: profile.modelId, taskType: type,
      authorization: { granted: false, decision: 'NOT_GRANTED' } };
  }
  const reqRaw = requestedContext === undefined || requestedContext === null ? profile.defaultContext : Number(requestedContext);
  if (!Number.isFinite(reqRaw) || reqRaw <= 0 || !Number.isInteger(reqRaw)) {
    return { ok: false, code: 'INVALID_CONTEXT', modelId: profile.modelId, requested: requestedContext ?? null,
      authorization: { granted: false, decision: 'NOT_GRANTED' } };
  }
  if (reqRaw > LOCAL_LAST_RESORT_MAX_CONTEXT) {
    return { ok: false, code: 'LOCAL_CONTEXT_ABOVE_8192', modelId: profile.modelId, context: reqRaw,
      maxLocalContext: LOCAL_LAST_RESORT_MAX_CONTEXT, authorization: { granted: false, decision: 'NOT_GRANTED' } };
  }
  const est = Number.isInteger(estimateTokens) ? estimateTokens : NaN;
  if (!Number.isFinite(est) || est < 1) {
    return { ok: false, code: 'ESTIMATE_REQUIRED', modelId: profile.modelId, taskType: type,
      authorization: { granted: false, decision: 'NOT_GRANTED' } };
  }
  const usable = tierUsableBudget(LOCAL_LAST_RESORT_MAX_CONTEXT);
  // WS692 actual-context enforcement: when the caller supplies a measured
  // content size (tokens counted from the real files+diff+request by the
  // dispatch site), it wins over the caller estimate — the larger of the
  // two is safety-factored. An invalid measurement fails closed.
  let measuredRaw = null;
  let measuredIgnored = false;
  if (measuredContentTokens !== null && measuredContentTokens !== undefined) {
    if (measuredProvenance !== 'dispatch-site') {
      // WS693B: a caller-declared measurement without dispatch-site
      // provenance is not evidence — ignore it (estimate path applies).
      measuredIgnored = true;
    } else if (!Number.isInteger(measuredContentTokens) || measuredContentTokens <= 0) {
      return { ok: false, code: 'LOCAL_CONTEXT_UNMEASURED', modelId: profile.modelId, taskType: type,
        authorization: { granted: false, decision: 'NOT_GRANTED' } };
    } else {
      measuredRaw = measuredContentTokens;
    }
  }
  // WS689: caller estimates are not trusted at face value — inflate the
  // content estimate by the estimator safety factor (chars/4 undercounts
  // code/JSON, cf. WS673A) before comparing with the usable budget.
  const effectiveEst = Math.ceil(Math.max(est, measuredRaw ?? 0) * 1.25);
  const total = effectiveEst + SCAFFOLD_TOKENS + OUTPUT_RESERVE_TOKENS;
  if (effectiveEst > usable || total > LOCAL_LAST_RESORT_MAX_CONTEXT) {
    return { ok: false, code: 'LOCAL_TASK_TOO_LARGE', modelId: profile.modelId, taskType: type,
      accounting: { content_estimate: est, measured_content_estimate: measuredRaw, measured_ignored_untrusted: measuredIgnored, effective_estimate: effectiveEst, estimator_safety_factor: 1.25, scaffold: SCAFFOLD_TOKENS, output_reserve: OUTPUT_RESERVE_TOKENS, total_estimate: total, usable_budget: usable },
      authorization: { granted: false, decision: 'NOT_GRANTED' } };
  }
  if (Number.isInteger(fileCount) && fileCount > LOCAL_SMALL_MAX_FILES) {
    return { ok: false, code: 'REQUIRES_SPLIT', modelId: profile.modelId, taskType: type, file_count: fileCount,
      authorization: { granted: false, decision: 'NOT_GRANTED' } };
  }
  if ((type === 'CODING' || type === 'REPAIR') && hasCleanPassForTask !== true) {
    return { ok: false, code: 'INSUFFICIENT_EVIDENCE', modelId: profile.modelId, taskType: type, tier: 'LOCAL-A',
      authorization: { granted: false, decision: 'NOT_GRANTED' } };
  }
  const memory = checkMemoryBudget({ modelId: profile.modelId, context: reqRaw, memAvailableMiB, reserveMiB });
  if (!memory.ok) {
    return { ok: false, code: memory.code, modelId: profile.modelId, taskType: type, memory,
      authorization: { granted: false, decision: 'NOT_GRANTED' } };
  }
  return {
    ok: true, code: 'LOCAL_LAST_RESORT_OK', tier: 'LOCAL-A', task_type: type,
    serving_context: reqRaw, estimate_tokens: total,
    timeout_ms: POLICY.exceptionTasks.includes(type) ? POLICY.exceptionTimeoutMs : POLICY.defaultTimeoutMs,
    measured: {
      modelId: profile.modelId, context: reqRaw, clampedDown: false,
      contextCode: 'LOCAL_LAST_RESORT', tierMeasured: Object.prototype.hasOwnProperty.call(profile.observedRssMiB, reqRaw),
      memory, evidence: profile.evidence,
    },
    accounting: { content_estimate: est, measured_content_estimate: measuredRaw, measured_ignored_untrusted: measuredIgnored, effective_estimate: effectiveEst, estimator_safety_factor: 1.25, scaffold: SCAFFOLD_TOKENS, output_reserve: OUTPUT_RESERVE_TOKENS, total_estimate: total },
    checkpoint_sha256: checkpoint == null ? null : sha256Hex(canonical(checkpoint)),
    authorization: { granted: false, decision: 'NOT_GRANTED' },
  };
}

// WS690 unified dispatch boundary: ONE classification for every model
// invocation that passes through a CAI spawn site (cai-runner executor,
// consultation/diff-only/opencode runners). It never discovers models,
// routes, retries or dispatches — callers use its verdict before spawn:
//   mode 'local'    -> evaluateLocalLastResort (<=8192, small, memory)
//   mode 'hosted'   -> evaluateHostedAssignment (billing taxonomy)
//   mode 'plugin'   -> no ref pinned: the live model-fallback plugin
//                      decides; the repo boundary cannot classify it, so
//                      it is allowed here and enforcement lives in the
//                      plugin candidates (WS673A + WS689 billing guard).
//   mode 'denied'   -> fail-closed with a coded reason; never spawn.
export function evaluateDispatchBoundary({
  taskType = 'CODING', estimateTokens, fileCount = 0, servingContext, hasCleanPassForTask = false,
  model = null, hosting = null, memAvailableMiB, reserveMiB, complex = false, expectedRepairs = 0,
} = {}) {
  const ref = typeof model === 'string' && model.trim() ? model.trim() : null;
  const isLocal = ref !== null && (ref.startsWith('llama-local/') || contextProfileOf(ref) !== null);
  if (!ref || isLocal) {
    if (!ref) return { ok: true, mode: 'plugin', code: 'PLUGIN_DECIDES', model: null,
      authorization: { granted: false, decision: 'NOT_GRANTED' } };
    const local = evaluateLocalLastResort({
      taskType, estimateTokens, fileCount, modelId: ref,
      requestedContext: servingContext, memAvailableMiB, reserveMiB,
      hasCleanPassForTask, complex, expectedRepairs,
    });
    return { ...local, mode: local.ok ? 'local' : 'denied', model: ref };
  }
  const hosted = evaluateHostedAssignment({
    taskType, estimateTokens, fileCount,
    checkpoint: null,
    hosting: hosting || {},
    model: { servingContext, hasCleanPassForTask },
  });
  return { ...hosted, mode: hosted.ok ? 'hosted' : 'denied', model: ref };
}

// WS691: derive a dispatch policy from a verified snapshot entry (the
// CLI's own evidence), so production CLIs build their gate from data
// instead of trusting caller flags. Unknown refs fail closed.
export function deriveRefDispatchPolicy({ ref, entries = [], pins = [], servingContext, hasCleanPassForTask = false, memAvailableMiB, noEscalation = false } = {}) {
  const r = typeof ref === 'string' && ref.trim() ? ref.trim() : null;
  if (!r) return { ok: false, code: 'REF_REQUIRED' };
  const entry = (Array.isArray(entries) ? entries : []).find(e => e && (`${e.provider}/${e.model_id}` === r || e.ref === r)) || null;
  if (!entry) return { ok: false, code: 'REF_NOT_IN_VERIFIED_SNAPSHOT', ref: r };
  const pin = (Array.isArray(pins) ? pins : []).find(p => p && p.ref === r) || null;
  const isLocal = entry.provider === 'llama-local' || r.startsWith('llama-local/');
  if (isLocal) {
    const profile = contextProfileOf(r);
    if (!profile) return { ok: false, code: 'UNKNOWN_MODEL_CONTEXT_PROFILE', ref: r };
    const req = servingContext === undefined || servingContext === null ? LOCAL_LAST_RESORT_MAX_CONTEXT : Number(servingContext);
    if (!Number.isFinite(req) || req <= 0 || !Number.isInteger(req)) return { ok: false, code: 'INVALID_CONTEXT', ref: r };
    if (req > LOCAL_LAST_RESORT_MAX_CONTEXT) return { ok: false, code: 'LOCAL_CONTEXT_ABOVE_8192', ref: r, context: req };
    return { ok: true, kind: 'local', ref: r, policy: { modelId: r, servingContext: req, hasCleanPassForTask: hasCleanPassForTask === true, memAvailableMiB } };
  }
  const hosting = {
    billingTier: typeof entry.cost === 'string' ? entry.cost : null,
    costVerified: Boolean(pin && typeof pin.cost_source === 'string' && pin.cost_source.trim()),
    identityKnown: true,
    capabilityKnown: Array.isArray(entry.capabilities) && entry.capabilities.some(c => c && c.verified === true),
    // WS693B: only genuine meta-router shapes (bare 'auto'/'free'/'router'
    // segments or a trailing '-router') can escalate implicitly; a concrete
    // model id that merely contains 'free' (e.g. meta/muse-ember-1.1:free)
    // is a concrete FREE model, not a router.
    // WS698: OWNER_ATTESTED_FREE (approval_source OWNER, paid_fallback_
    // allowed false) is operator proof of no paid escalation — it wins
    // over the meta-router heuristic. Any other entry keeps the heuristic,
    // or loses the escalation flag via the explicit noEscalation proof.
    mayEscalateToPaid: ownerAttestationStatus(entry).attested
      ? false
      : (noEscalation === true ? false : /(^|[/-])(auto|router|free-router)([/-]|$)/.test(r) || /-router($|[/:])/.test(r)),
  };
  return { ok: true, kind: 'hosted', ref: r, policy: { hostedRef: r, hosting, servingContext: servingContext ?? 16384, hasCleanPassForTask: hasCleanPassForTask === true, memAvailableMiB } };
}

// WS691: wrap an injected executor so every item passes the unified
// boundary before the real executor runs. DENY returns the common
// fail-closed executor shape and never calls the wrapped function.
export function wrapExecutorWithDispatchPolicy(executor, policy = {}) {
  const run = typeof executor === 'function' ? executor : null;
  return async function dispatchGuardedExecutor(item, ctx = {}) {
    if (!run) return { ok: false, unknown: true, reason: 'DISPATCH_POLICY_REQUIRED', evidence: ['NO_EXECUTOR'] };
    const verdict = evaluateDispatchBoundary({
      taskType: policy.taskType || item?.taskType || 'CODING',
      estimateTokens: Number.isInteger(item?.estimateTokens) ? item.estimateTokens : policy.estimateTokens,
      fileCount: Array.isArray(item?.files) ? item.files.length : policy.fileCount,
      servingContext: policy.servingContext,
      hasCleanPassForTask: policy.hasCleanPassForTask === true,
      model: policy.model ?? policy.modelId ?? policy.hostedRef ?? null,
      hosting: policy.hosting || null,
      memAvailableMiB: policy.memAvailableMiB,
      reserveMiB: policy.reserveMiB,
      complex: policy.complex === true,
      expectedRepairs: policy.expectedRepairs,
    });
    if (!verdict.ok) {
      return { ok: false, unknown: true, reason: verdict.code || 'DISPATCH_POLICY_DENIED', evidence: [verdict.code || 'DENIED'] };
    }
    return run(item, ctx);
  };
}

// WS693 actual-context measurement: conservative chars/4 estimate over
// the REAL inputs a dispatch will send (declared file contents, diff,
// request text). No tokenizer ships in this repo, so the estimator stays
// conservative and every input must be a verifiable non-negative count —
// anything else is invalid and the local gate denies (fail-closed).
export function measureContextContent({ fileChars = 0, diffChars = 0, requestChars = 0, extraChars = 0 } = {}) {
  const parts = { fileChars, diffChars, requestChars, extraChars };
  for (const [k, v] of Object.entries(parts)) {
    if (!Number.isInteger(v) || v < 0) return { ok: false, code: 'CONTEXT_MEASURE_INVALID', field: k };
  }
  const totalChars = fileChars + diffChars + requestChars + extraChars;
  return { ok: true, contentTokens: Math.ceil(totalChars / 4), totalChars };
}

// WS698 (Owner FREE provider trust decision): attestation lifecycle.
//   attested: billing_status OWNER_ATTESTED_FREE with approval_source
//             OWNER and paid_fallback_allowed false. The meta-router
//             shape is not a denial reason; every other check (context,
//             quota, capability, availability) still applies normally.
//   revoked:  billing evidence changed, paid escalation was detected or
//             unexpected charges were reported — the entry must not be
//             dispatched to anymore, and the reason is recorded here for
//             the Owner notification path.
export function ownerAttestationStatus(entry = null) {
  const bs = typeof entry?.billing_status === 'string' ? entry.billing_status.trim().toUpperCase() : null;
  if (!bs) return { attested: false, revoked: false, code: 'NO_BILLING_STATUS' };
  if (bs === 'OWNER_ATTESTED_FREE') {
    const complete = entry.approval_source === 'OWNER' && entry.paid_fallback_allowed === false;
    return { attested: complete, revoked: false,
      code: complete ? 'OWNER_ATTESTED_FREE' : 'ATTESTATION_FIELDS_INCOMPLETE' };
  }
  return { attested: false, revoked: true, code: `BILLING_STATUS_${bs}` };
}

// WS693B: derive the verified-FREE ref list from a registry document
// (dynamic — no hardcoded model list in code). Only entries whose
// cost_status is exactly FREE_TIER_VERIFIED qualify.
export function verifiedFreeRefsFromRegistry(registry = null) {
  const models = Array.isArray(registry?.models) ? registry.models : [];
  return models
    .filter(m => m && m.cost_status === 'FREE_TIER_VERIFIED' && typeof m.ref === 'string' && m.ref.trim())
    // WS694 audit: a trial/production-billed condition disqualifies the
    // entry from auto-derived FREE lists (e.g. cohere trial-key entries
    // whose own evidence says production use is billed).
    .filter(m => !/production[^.]*billed|billed[^.]*production/i.test(String(m.cost_evidence?.condition || '')))
    // WS698: Owner revocation — any billing_status present but not a
    // FREE verdict (PAID, UNKNOWN_BILLING, BILLING_CHANGE_DETECTED,
    // PAID_ESCALATION_DETECTED, UNEXPECTED_CHARGES_REPORTED, ...) drops
    // the entry from every derived list, even if cost_status still says
    // FREE_TIER_VERIFIED. Absent billing_status = no attestation claim.
    .filter(m => ownerAttestationStatus(m).revoked !== true)
    // WS694 audit: bare meta-router refs (…/auto, …-router) are never
    // auto-derived into a verified list — operator attestation required.
    // WS698: an OWNER_ATTESTED_FREE entry (approval_source OWNER,
    // paid_fallback_allowed false) IS that attestation and is included;
    // the meta-router shape alone no longer disqualifies it.
    .filter(m => ownerAttestationStatus(m).attested
      || (!/(^|\/)(auto|free-router)$/.test(m.ref.trim()) && !/-router$/.test(m.ref.trim())))
    .map(m => m.ref.trim());
}

// WS693 addendum: dynamic FREE pool. Discovery proposes candidates;
// billing classification decides usability (never auto-trusted by name
// pattern alone — a verified-FREE listing with zero-pricing evidence or
// an operator-verified local provider is required).
export function classifyDiscoveredRef(ref, { verifiedFreeRefs = [], pricing = null, mayEscalateToPaid = null } = {}) {
  const r = typeof ref === 'string' && ref.trim() ? ref.trim() : null;
  if (!r) return { ok: false, code: 'REF_INVALID', category: 'UNKNOWN_BILLING' };
  if (verifiedFreeRefs.includes(r)) {
    return { ok: true, code: 'VERIFIED_FREE_LISTED', category: 'VERIFIED_FREE', ref: r };
  }
  const p = pricing && typeof pricing === 'object' ? pricing : null;
  const zero = p && (p.prompt === '0' || p.prompt === 0) && (p.completion === '0' || p.completion === 0)
    && (p.request === undefined || p.request === '0' || p.request === 0);
  if (zero && mayEscalateToPaid !== true) {
    return { ok: true, code: 'VERIFIED_FREE_PRICING', category: 'VERIFIED_FREE', ref: r };
  }
  if (zero && mayEscalateToPaid === true) {
    return { ok: false, code: 'UNKNOWN_QUOTA_RISK', category: 'UNKNOWN_QUOTA', ref: r };
  }
  return { ok: false, code: 'UNKNOWN_BILLING', category: 'UNKNOWN_BILLING', ref: r };
}

// WS693 addendum: rank a dynamic FREE pool for one task. Pure ordering:
// billing-denied refs are excluded; among usable refs, experience-verified
// performance first (success rate, then recency), cooldown/quota-rest
// excluded, and a per-provider cap spreads load (no single-provider herd).
export function rankFreePool(candidates = [], {
  nowMs = Date.now(), entries = [], maxPerProvider = 2, halfLifeMs = 30 * 24 * 3600 * 1000,
} = {}) {
  const list = (Array.isArray(candidates) ? candidates : []).filter(Boolean);
  const stats = new Map();
  for (const e of Array.isArray(entries) ? entries : []) {
    if (!e || e.quality !== 'VERIFIED') continue;
    const ref = e.modelRef;
    if (typeof ref !== 'string' || !ref.trim()) continue;
    const s = stats.get(ref) || { ok: 0, fail: 0, lastOkMs: 0 };
    if (e.outcome === 'DONE_VERIFIED' || e.metrics?.failureKind === undefined && e.outcome === 'COMPLETED') s.ok += 1; else s.fail += 1;
    const at = e.at ? Date.parse(e.at) : NaN;
    if (Number.isFinite(at)) s.lastOkMs = Math.max(s.lastOkMs, at);
    stats.set(ref, s);
  }
  const usable = [];
  const excluded = [];
  for (const c of list) {
    const ref = c.ref;
    const cls = classifyDiscoveredRef(ref, c);
    if (!cls.ok) { excluded.push({ ref, code: cls.code }); continue; }
    const now = Number(nowMs);
    if (Number.isFinite(Number(c.restUntilMs)) && Number(c.restUntilMs) > now) { excluded.push({ ref, code: 'COOLDOWN' }); continue; }
    if (c.quotaExhausted === true) { excluded.push({ ref, code: 'UNKNOWN_QUOTA_RISK' }); continue; }
    const s = stats.get(ref) || { ok: 0, fail: 0, lastOkMs: 0 };
    const total = s.ok + s.fail;
    const rate = total > 0 ? s.ok / total : 0.5; // unknown capability: neutral prior, never zeroed
    const recency = s.lastOkMs > 0 && Number.isFinite(now) ? Math.pow(0.5, Math.max(0, now - s.lastOkMs) / Math.max(1, halfLifeMs)) : 0.25;
    const score = rate * 0.7 + recency * 0.3;
    usable.push({ ref, provider: c.provider || ref.split('/')[0], score, rate, runs: total, ok: s.ok, fail: s.fail, category: cls.category, code: cls.code });
  }
  usable.sort((a, b) => b.score - a.score || b.ok - a.ok || a.ref.localeCompare(b.ref));
  const perProvider = new Map();
  const ordered = [];
  const deferred = [];
  const cap = Number.isInteger(maxPerProvider) && maxPerProvider >= 1 ? maxPerProvider : 2;
  for (const u of usable) {
    const n = perProvider.get(u.provider) || 0;
    if (n < cap) { ordered.push(u); perProvider.set(u.provider, n + 1); }
    else deferred.push(u);
  }
  return { ordered: [...ordered, ...deferred], excluded, total: list.length };
}

// WS688 outcome recording (pure builder; no store access here). Constructs
// an experience-shaped record from an allowlist of fields only —
// credentials/secrets can never be copied into it by construction.
export function buildOutcomeRecord({
  taskType, provider = null, modelRef = null, outcome, failureKind = null,
  latencyMs = null, servingContext = null, estimateTokens = null,
  evidenceSha256 = null, at = null, source = 'dispatch-outcome',
} = {}) {
  const tt = typeof taskType === 'string' && taskType.trim() ? taskType.trim().toUpperCase().slice(0, 64) : null;
  const oc = typeof outcome === 'string' && outcome.trim() ? outcome.trim().toUpperCase().slice(0, 40) : null;
  if (!tt || !oc) return null;
  const ref = typeof modelRef === 'string' && modelRef.trim() ? modelRef.trim().slice(0, 128) : null;
  const prov = typeof provider === 'string' && provider.trim() ? provider.trim().slice(0, 64) : null;
  const fullRef = ref && prov && !ref.startsWith(`${prov}/`) ? `${prov}/${ref}` : ref;
  const metrics = {};
  if (Number.isFinite(Number(latencyMs)) && Number(latencyMs) >= 0) metrics.latencyMs = Math.round(Number(latencyMs));
  if (Number.isInteger(Number(servingContext)) && Number(servingContext) > 0) metrics.servingContext = Number(servingContext);
  if (Number.isInteger(Number(estimateTokens)) && Number(estimateTokens) > 0) metrics.estimateTokens = Number(estimateTokens);
  if (typeof failureKind === 'string' && failureKind.trim()) metrics.failureKind = failureKind.trim().toUpperCase().slice(0, 40);
  return {
    schema: 'cai-outcome-record-v1',
    taskType: tt,
    modelRef: fullRef,
    outcome: oc,
    failureKind: metrics.failureKind ?? null,
    evidenceSha256: typeof evidenceSha256 === 'string' && /^[a-f0-9]{64}$/i.test(evidenceSha256) ? evidenceSha256.toLowerCase() : null,
    at: typeof at === 'string' && at.trim() ? at.trim() : null,
    source: typeof source === 'string' && source.trim() ? source.trim().slice(0, 64) : 'dispatch-outcome',
    metrics,
  };
}

// Hosted FREE gate (WS655 Phase C criteria): every criterion must be
// independently evidenced; a zero price alone never admits a model.
export function evaluateHostedFreeEligibility({
  priceZeroPublished = false,
  usageLimitsKnown = false,
  toolCallingVerified = false,
  upstreamIdentityKnown = false,
  privacyReviewed = false,
  opencodeCompatible = false,
} = {}) {
  const checks = {
    price_zero_published: priceZeroPublished === true,
    usage_limits_known: usageLimitsKnown === true,
    tool_calling_verified: toolCallingVerified === true,
    upstream_identity_known: upstreamIdentityKnown === true,
    privacy_reviewed: privacyReviewed === true,
    opencode_compatible: opencodeCompatible === true,
  };
  const missing = Object.entries(checks).filter(([, v]) => !v).map(([k]) => k);
  return {
    schema: LOCAL_RESOURCE_POLICY_SCHEMA,
    ok: missing.length === 0,
    checks,
    missing,
    reason: missing.length ? 'HOSTED_FREE_EVIDENCE_INCOMPLETE' : null,
    authorization: { granted: false, decision: 'NOT_GRANTED' },
  };
}

function usage() {
  console.log([
    'Usage: node m0.5/project-control/local-resource-policy.mjs --self-check',
    '  Prints the policy table. Pure data; evaluates nothing live.',
  ].join('\n'));
}
if (typeof process !== 'undefined' && process.argv?.[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  if (process.argv.includes('--self-check')) {
    console.log(JSON.stringify({
      defaultTimeoutMs: POLICY.defaultTimeoutMs,
      exceptionTimeoutMs: POLICY.exceptionTimeoutMs,
      tiers: Object.fromEntries(Object.entries(POLICY.tiers).map(([k, t]) => [k, { minServingContext: t.minServingContext, maxEstimateTokens: t.maxEstimateTokens, tasks: t.tasks }])),
    }, null, 2));
  } else usage();
}
