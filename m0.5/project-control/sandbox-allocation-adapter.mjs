#!/usr/bin/env node
/**
 * CAI-WORK-724 — Sandbox Dispatch Integration adapter.
 *
 * Minimal SANDBOX-ONLY wiring of the existing pipeline:
 *   classify -> allocate (WS718) -> reliableAllocate (WS721, hardened by
 *   WS723) -> authorizeDispatch (existing gate) -> isAuthorized ->
 *   freshness re-check -> executor seam.
 *
 * It does NOT modify the production coordinator or authorizer, creates no
 * router/scheduler/manager/ledger, and dispatches nothing by itself: the
 * executor is a caller-supplied seam (in tests, a recording stub).
 *
 * Authority rules (WS719/WS722 invariants, preserved):
 * - The authorizer is the ONLY granting gate. The authorizer request
 *   carries task+workerId only — no allocation fields — so its decision
 *   is independent of allocation.
 * - Allocation (always NOT_GRANTED) happens before authorization as a
 *   pure recommendation; it can never satisfy isAuthorized.
 * - The executor receives only a FRESHLY re-evaluated allocation: the
 *   adapter re-runs reliableAllocate at dispatch time and refuses to
 *   execute with a stale primary (STALE_REPLAN). Every retry/recovery
 *   is a fresh call, so freshness is re-checked on every attempt.
 * - workerId is REQUIRED and explicit (non-empty string). Unlike the
 *   module-level normalization (WS723), the adapter does not coerce:
 *   a missing/wrong-type workerId blocks dispatch (INVALID_WORKER_ID).
 * - Executor failures surface as structured results (EXECUTOR_ERROR /
 *   EXECUTOR_FAILED); the adapter never retries internally.
 */
import { reliableAllocate } from './allocation-reliability.mjs';
import { isAuthorized } from './controlled-executor.mjs';
import { checkAllocationRecognition, PLUGIN_REF_ALIASES, resolvePluginRef, splitRefIdentity, checkCandidateCompatibility } from './provider-ref-contract.mjs';

export const SANDBOX_ADAPTER_SCHEMA = 'cai-sandbox-dispatch-adapter-v1';

// WS727 candidate recovery window: a fallback may substitute for an
// unrecognized primary only within this reliability epsilon (same band
// discipline as WS721), with identical model identity and full
// capability fit. Recovery is triggered by recognition failure only —
// never chosen for provider diversity on its own.
const RECOVERY_RELIABILITY_EPSILON = 0.05;

function findRecoveryCandidate({ freshAllocation, catalog, task, recognizedRefs, aliases, contractVersion }) {
  const primary = freshAllocation?.primary;
  const pId = splitRefIdentity(primary?.ref);
  if (!pId) return null;
  const required = Array.isArray(task?.required_capabilities)
    ? task.required_capabilities.filter((c) => typeof c === 'string')
    : [];
  const rows = new Map(
    (Array.isArray(catalog?.models) ? catalog.models : [])
      .filter((m) => m && typeof m === 'object')
      .map((m) => [m.ref, m]),
  );
  const pRel = typeof primary.reliability === 'number' ? primary.reliability : -1;
  for (const cand of freshAllocation.fallbacks || []) {
    const id = splitRefIdentity(cand.ref);
    if (!id || id.modelId !== pId.modelId) continue;
    const row = rows.get(cand.ref);
    if (!row) continue;
    const caps = Array.isArray(row.verified_capabilities) ? row.verified_capabilities : [];
    if (!required.every((c) => caps.includes(c))) continue;
    const cRel = typeof cand.reliability === 'number' ? cand.reliability : -1;
    if (cRel < pRel - RECOVERY_RELIABILITY_EPSILON) continue;
    if (!checkCandidateCompatibility(row).ok) continue;
    const resolution = resolvePluginRef(cand.ref, { recognizedRefs, aliases, contractVersion });
    if (!resolution.recognized) continue;
    return { candidate: cand, resolution };
  }
  return null;
}

/**
 * Run one sandbox dispatch attempt.
 *
 * @param {object} opts
 * @param {object} opts.catalog        unified catalog (WS705 shape)
 * @param {object} opts.task           task object (validated downstream)
 * @param {string} opts.workerId       REQUIRED explicit worker id
 * @param {object} [opts.health]       plan-time health (WS705 shape)
 * @param {object} [opts.healthAtDispatch] if given, freshness re-evaluation uses this
 * @param {object} [opts.perfSummary]  WS716 perf summary (advisory)
 * @param {Function} opts.authorizer   async ({task, workerId}) => ({decision, auditIntegrityOk})
 * @param {Function} opts.executor     async ({task, allocation}) => result
 * @param {string} [opts.nowIso]
 * @returns {Promise<{stage:string, executorInvoked:boolean, allocation:object,
 *           freshAllocation?:object, executorResult?:object, error?:string,
 *           authorization:{granted:false, decision:string}}>}
 */
export async function runSandboxDispatch({
  catalog, task, workerId,
  health = null, healthAtDispatch = null,
  perfSummary = null,
  authorizer = null, executor = null,
  integrationEnabled = true, leaseCheck = null,
  recognizedRefs = null, refAliases = null,
  recoverUnrecognized = true, contractVersion = null,
  nowIso = null,
} = {}) {
  const base = { executorInvoked: false, authorization: { granted: false, decision: 'NOT_GRANTED', note: 'sandbox adapter grants nothing; only the supplied authorizer can authorize, via isAuthorized' } };

  // WS725 rollback gate (contract): when integration is disabled the
  // adapter is fully inert — no allocation computed, executor untouched,
  // exactly like the legacy path that never knew allocation existed.
  // (Production wiring must default this gate OFF; sandbox callers opt in.)
  if (integrationEnabled !== true) {
    return { ...base, stage: 'INTEGRATION_DISABLED', allocation: null };
  }

  // Adapter-level strictness (WS724 §B): workerId must be explicit.
  // No coercion, no task-class fallback at this layer.
  if (typeof workerId !== 'string' || workerId.trim().length === 0) {
    return { ...base, stage: 'INVALID_WORKER_ID', allocation: null };
  }

  // Points 1+2 (WS722): allocation before authorizer, purely advisory.
  const allocation = reliableAllocate({ catalog, health, task, workerId, perfSummary, nowIso });

  if (typeof authorizer !== 'function') {
    return { ...base, stage: 'NO_AUTHORIZER', allocation };
  }
  // Authorizer independence: request carries NO allocation fields.
  // Mirror coordinator semantics (coordinator.mjs catch -> DENY): a
  // throwing authorizer (e.g. broker audit IO failure) blocks dispatch
  // with the error recorded — never propagates into execution.
  let authResult;
  try {
    authResult = await authorizer({ task, workerId });
  } catch (err) {
    return { ...base, stage: 'AUTHORIZATION_DENIED', allocation, error: String(err?.message || err) };
  }
  if (!isAuthorized(authResult)) {
    return { ...base, stage: 'AUTHORIZATION_DENIED', allocation };
  }
  if (allocation.decision !== 'ALLOCATED' || !allocation.primary) {
    return { ...base, stage: 'UNAVAILABLE', allocation };
  }

  // Freshness re-check immediately before executor invocation: re-plan
  // with dispatch-time health; a changed primary means STALE_REPLAN.
  let freshAllocation = reliableAllocate({
    catalog, health: healthAtDispatch ?? health, task, workerId, perfSummary, nowIso,
  });
  if (freshAllocation.primary?.ref !== allocation.primary.ref) {
    return { ...base, stage: 'STALE_REPLAN', allocation, freshAllocation };
  }

  // WS726 plugin-recognition gate (B-725-1): when a recognized-ref set
  // is supplied (activation MUST supply it from the plugin chain), the
  // fresh primary must resolve by exact identity or an approved
  // same-provider alias. No fuzzy matching; quota/billing scopes are
  // never rewritten by resolution. Unrecognized => blocked here.
  let recognition = { checked: false, recognized: false, via: 'NONE', pluginRef: null, allocationRef: freshAllocation.primary.ref, reason: 'NO_RECOGNITION_SET_SUPPLIED' };
  let recovery = null;
  if (recognizedRefs != null) {
    const aliases = refAliases ?? PLUGIN_REF_ALIASES;
    recognition = checkAllocationRecognition(freshAllocation, { recognizedRefs, aliases, contractVersion });
    if (!recognition.recognized) {
      if (recoverUnrecognized) {
        const rec = findRecoveryCandidate({ freshAllocation, catalog, task, recognizedRefs, aliases, contractVersion });
        if (rec) {
          recovery = { attempted: true, recovered: true, fromRef: freshAllocation.primary.ref, toRef: rec.candidate.ref, via: rec.resolution.via };
          recognition = { ...recognition, recognized: true, via: rec.resolution.via, pluginRef: rec.resolution.pluginRef, recoveredFrom: freshAllocation.primary.ref };
          freshAllocation = {
            ...freshAllocation,
            primary: rec.candidate,
            fallbacks: freshAllocation.fallbacks.filter((f) => f.ref !== rec.candidate.ref),
          };
        } else {
          recovery = { attempted: true, recovered: false, fromRef: freshAllocation.primary.ref, reason: 'NO_RECOGNIZED_RECOVERY_CANDIDATE' };
        }
      }
      if (!recognition.recognized) {
        return { ...base, stage: 'UNRECOGNIZED_REF', allocation, freshAllocation, recognition, recovery };
      }
    } else {
      // Primary recognized: its scopes must belong to its own route.
      const row = (Array.isArray(catalog?.models) ? catalog.models : []).find((m) => m.ref === freshAllocation.primary.ref);
      const compat = checkCandidateCompatibility(row);
      if (!compat.ok) {
        return { ...base, stage: 'INCOMPATIBLE_REF', allocation, freshAllocation, recognition, compatibility: compat, recovery };
      }
    }
  }
  // Lease validity is a coordinator-owned precondition (batch lease +
  // fencing). When a leaseCheck predicate is supplied it must return
  // true at invocation time; false/throw/non-function blocks fail-closed.
  if (leaseCheck != null) {
    if (typeof leaseCheck !== 'function') {
      return { ...base, stage: 'LEASE_BLOCKED', allocation, freshAllocation, recognition, recovery, error: 'leaseCheck is not a function' };
    }
    let leaseOk = false;
    let leaseError = null;
    try { leaseOk = (await leaseCheck()) === true; } catch (err) { leaseError = String(err?.message || err); }
    if (!leaseOk) {
      return { ...base, stage: 'LEASE_BLOCKED', allocation, freshAllocation, recognition, recovery, ...(leaseError ? { error: leaseError } : {}) };
    }
  }
  if (typeof executor !== 'function') {
    return { ...base, stage: 'NO_EXECUTOR', allocation, freshAllocation, recognition, recovery };
  }

  try {
    const executorResult = await executor({ task, allocation: freshAllocation, pluginRef: recognition.pluginRef ?? freshAllocation.primary.ref });
    if (executorResult && executorResult.ok === false) {
      return { ...base, stage: 'EXECUTOR_FAILED', executorInvoked: true, allocation, freshAllocation, recognition, recovery, executorResult };
    }
    return { ...base, stage: 'EXECUTED', executorInvoked: true, allocation, freshAllocation, recognition, recovery, executorResult };
  } catch (err) {
    // Executor errors surface structured; never swallowed, never retried here.
    return { ...base, stage: 'EXECUTOR_ERROR', executorInvoked: true, allocation, freshAllocation, recognition, recovery, error: String(err?.message || err) };
  }
}
