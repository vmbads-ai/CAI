#!/usr/bin/env node
/**
 * WS673/673A: operation recovery reconciliation (pure composition).
 *
 * Reuses the existing semantics instead of adding a scheduler/router/journal
 * engine:
 *  - CHECKPOINT-after-verified-patch: autonomous-coding.mjs CHECKPOINT stage.
 *  - UNKNOWN quarantine, never blind re-execution: cai-supervisor.mjs
 *    crash-orphan handling (RUNNING/CLAIMED -> CRASH_DURING_EXECUTION_UNKNOWN).
 *  - Evidence = sha256, no DONE without evidence (repo-wide invariant).
 *
 * This module only CLASSIFIES recorded operations and plans what may run
 * next. It executes nothing, spawns nothing and mutates nothing:
 *
 *   outcome(op)   : COMPLETED | NOT_STARTED | UNKNOWN
 *   planRecovery(): CONTINUE (run only NOT_STARTED) | RECOVERY_REQUIRED
 *
 * Fail-closed invariants:
 *  - COMPLETED operations are never replayed.
 *  - UNKNOWN operations (started, outcome unproven — including
 *    INTERRUPTED_WITH_SIDE_EFFECTS) are never replayed.
 *  - A workspace diff without a written checkpoint is unattributed ->
 *    RECOVERY_REQUIRED.
 *  - plan.replay is ALWAYS empty: recovery continues, it never re-executes.
 *
 * Context budget (same arithmetic as the candidate plugin patch
 * patches/ws673a-context-budget-guard.patch, mirrored for planning):
 *   needed = ceil(est * (1 + 0.25)) + 2048 + output_reserve <= cap
 * Unknown estimate / unverified cap -> CONTEXT_UNKNOWN, never dispatched.
 */
import crypto from 'node:crypto';

export const OUTCOME = Object.freeze({ COMPLETED: 'COMPLETED', NOT_STARTED: 'NOT_STARTED', UNKNOWN: 'UNKNOWN' });
export const DECISION = Object.freeze({ CONTINUE: 'CONTINUE', RECOVERY_REQUIRED: 'RECOVERY_REQUIRED' });

export const CONTEXT_BUDGET_DEFAULTS = Object.freeze({
  ESTIMATOR_SAFETY_RATIO: 0.25,
  SAFETY_MARGIN_TOKENS: 2048,
  DEFAULT_OUTPUT_RESERVE_TOKENS: 4096,
});

export function sha256Text(s) {
  return crypto.createHash('sha256').update(typeof s === 'string' ? s : JSON.stringify(s)).digest('hex');
}

/**
 * Classify one recorded operation.
 * op: { id, sideEffect?: bool, status: 'pending'|'running'|'interrupted'|'done',
 *       started?: bool, evidence?: { sha256 }, expectedSha256?: string }
 */
export function classifyOperation(op) {
  if (!op || typeof op !== 'object' || typeof op.id !== 'string' || !op.id) {
    return { id: op?.id ?? null, outcome: OUTCOME.UNKNOWN, reason: 'INVALID_OPERATION' };
  }
  const status = String(op.status ?? '').toLowerCase();
  if (status === 'done' || status === 'completed') {
    const got = op.evidence?.sha256 ?? op.evidenceSha256 ?? null;
    if (op.expectedSha256 && got !== op.expectedSha256) {
      return { id: op.id, outcome: OUTCOME.UNKNOWN, reason: 'EVIDENCE_MISMATCH' };
    }
    if (op.sideEffect && !got) {
      // No DONE without evidence: an unverifiable claim is not COMPLETED.
      return { id: op.id, outcome: OUTCOME.UNKNOWN, reason: 'DONE_WITHOUT_EVIDENCE' };
    }
    return { id: op.id, outcome: OUTCOME.COMPLETED, reason: null };
  }
  if (status === 'pending' || status === 'not_started' || status === 'new') {
    if (op.started === true) {
      return { id: op.id, outcome: OUTCOME.UNKNOWN, reason: 'STARTED_WITHOUT_COMPLETION' };
    }
    return { id: op.id, outcome: OUTCOME.NOT_STARTED, reason: null };
  }
  // running / interrupted / anything unrecognized: outcome is unknown.
  if (op.sideEffect) {
    return { id: op.id, outcome: OUTCOME.UNKNOWN, reason: 'INTERRUPTED_WITH_SIDE_EFFECTS' };
  }
  return { id: op.id, outcome: OUTCOME.UNKNOWN, reason: 'INTERRUPTED_OUTCOME_UNKNOWN' };
}

/**
 * Plan recovery from a journal + optional workspace-diff verification.
 * Pure: inputs are never mutated.
 *
 * @param operations recorded operations in execution order
 * @param workspaceDiff { hasDiff, checkpointWritten } — unattributed diff
 *        (changes present but no checkpoint written) forces RECOVERY_REQUIRED
 * @returns { decision, reasons, outcomes, completed, runNext, replay, blocked, checkpoint }
 */
export function planRecovery({ operations = [], workspaceDiff = null, checkpoint = null } = {}) {
  if (!Array.isArray(operations)) {
    return { decision: DECISION.RECOVERY_REQUIRED, reasons: ['INVALID_JOURNAL'], outcomes: [],
      completed: [], runNext: [], replay: [], blocked: [], checkpoint };
  }
  const outcomes = operations.map((op) => classifyOperation(op));
  const reasons = [];
  for (const o of outcomes) {
    if (o.outcome === OUTCOME.UNKNOWN) reasons.push(`${o.id}:${o.reason}`);
  }
  if (workspaceDiff && workspaceDiff.hasDiff === true && workspaceDiff.checkpointWritten !== true) {
    reasons.push('DIFF_WITHOUT_CHECKPOINT');
  }
  const blocked = outcomes.filter((o) => o.outcome === OUTCOME.UNKNOWN);
  const completed = outcomes.filter((o) => o.outcome === OUTCOME.COMPLETED);
  const notStarted = outcomes.filter((o) => o.outcome === OUTCOME.NOT_STARTED);
  const decision = reasons.length > 0 ? DECISION.RECOVERY_REQUIRED : DECISION.CONTINUE;
  return {
    decision,
    reasons,
    outcomes,
    completed: completed.map((o) => o.id),
    // Only never-started operations may continue, and only when nothing is
    // unproven; otherwise everything stops for RECOVERY_REQUIRED.
    runNext: decision === DECISION.CONTINUE ? notStarted.map((o) => o.id) : [],
    // Invariant: recovery NEVER replays anything (COMPLETED and UNKNOWN are
    // excluded by construction — this array exists to be provably empty).
    replay: [],
    blocked: blocked.map((o) => ({ id: o.id, reason: o.reason })),
    checkpoint,
  };
}

/** Verify a workspace diff against an expected sha256 (read-only helper). */
export function verifyWorkspaceDiff({ expectedSha256 = null, actualSha256 = null } = {}) {
  if (!expectedSha256 || !actualSha256) {
    return { ok: false, code: 'CONTEXT_UNKNOWN', reason: 'diff sha missing (expected/actual)' };
  }
  if (expectedSha256 !== actualSha256) {
    return { ok: false, code: 'DIFF_MISMATCH', reason: 'workspace diff does not match recorded evidence' };
  }
  return { ok: true, code: null, reason: null };
}

/**
 * Checkpoint may only advance across the leading run of COMPLETED
 * (evidence-backed) operations — "save checkpoint after each verified patch".
 */
export function reconcileCheckpoint({ checkpoint = null, operations = [] } = {}) {
  const prevStep = Number.isFinite(checkpoint?.step) ? checkpoint.step : 0;
  let contiguous = 0;
  for (const op of operations) {
    if (classifyOperation(op).outcome === OUTCOME.COMPLETED) contiguous += 1;
    else break;
  }
  return {
    step: Math.max(prevStep, contiguous),
    advanced: contiguous > prevStep,
    verifiedThrough: contiguous,
    prevStep,
  };
}

/**
 * Context budget for planning (mirrors the plugin candidate patch).
 * Dispatch is allowed only when the condition is proven; otherwise the
 * coded reason blocks it (CONTEXT_UNKNOWN / CONTEXT_BUDGET_EXCEEDED).
 */
export function contextBudget(estimate, {
  cap = null,
  capVerified = true,
  measured = true,
  outputReserve = CONTEXT_BUDGET_DEFAULTS.DEFAULT_OUTPUT_RESERVE_TOKENS,
} = {}) {
  const est = Number(estimate);
  if (measured !== true || !Number.isFinite(est) || est <= 0) {
    return { ok: false, code: 'CONTEXT_UNKNOWN',
      reason: 'context estimate missing/unknown - outbound messages were never measured',
      needed: null, cap };
  }
  if (capVerified !== true || !Number.isFinite(Number(cap)) || Number(cap) <= 0) {
    return { ok: false, code: 'CONTEXT_UNKNOWN', reason: 'context cap unverified', needed: null, cap };
  }
  const needed = Math.ceil(est * (1 + CONTEXT_BUDGET_DEFAULTS.ESTIMATOR_SAFETY_RATIO))
    + CONTEXT_BUDGET_DEFAULTS.SAFETY_MARGIN_TOKENS
    + Math.max(0, Math.floor(Number(outputReserve)));
  if (needed > Number(cap)) {
    return { ok: false, code: 'CONTEXT_BUDGET_EXCEEDED',
      reason: `context ${needed}>${cap} (est ${Math.floor(est)} + margin + reserve)`, needed, cap: Number(cap) };
  }
  return { ok: true, code: null, reason: null, needed, cap: Number(cap) };
}

/**
 * Split work by FILE SCOPE so each chunk can fit the model budget
 * ("chia nhỏ task theo phạm vi file"). A chunk that still cannot fit the
 * budget is returned blocked with its coded reason — never dispatched.
 */
export function planScopedChunks({
  files = [],
  estimatePerFile = {},
  defaultEstimatePerFile = 8000,
  maxFilesPerChunk = 4,
  cap = null,
  capVerified = true,
  outputReserve = CONTEXT_BUDGET_DEFAULTS.DEFAULT_OUTPUT_RESERVE_TOKENS,
} = {}) {
  if (!Array.isArray(files) || files.length === 0) {
    return { ok: false, code: 'CONTEXT_UNKNOWN', reason: 'no files to plan', chunks: [] };
  }
  if (!Number.isFinite(Number(maxFilesPerChunk)) || Number(maxFilesPerChunk) < 1) {
    return { ok: false, code: 'CONTEXT_UNKNOWN', reason: 'invalid maxFilesPerChunk', chunks: [] };
  }
  const chunks = [];
  for (let i = 0; i < files.length; i += Number(maxFilesPerChunk)) {
    const slice = files.slice(i, i + Number(maxFilesPerChunk));
    const est = slice.reduce((n, f) => n + (Number(estimatePerFile[f]) || defaultEstimatePerFile), 0);
    const budget = contextBudget(est, { cap, capVerified, measured: true, outputReserve });
    chunks.push({ files: slice, estimate: est, budget, dispatch: budget.ok });
  }
  const blocked = chunks.filter((c) => !c.budget.ok);
  return {
    ok: blocked.length === 0,
    code: blocked.length > 0 ? blocked[0].budget.code : null,
    reason: blocked.length > 0 ? blocked[0].budget.reason : null,
    chunks,
    blocked: blocked.map((c) => ({ files: c.files, code: c.budget.code })),
  };
}
