/**
 * CAI-WORK-390/395D: thin composition module.
 * Composes existing makeOpenCodeExecutor + model-adapter + runCoordinatorCycle.
 * B-395D adds fail-closed sandbox/intent-audit guards around runtime side effect.
 * No new dispatch authority. ApprovalBroker remains sole dispatch authority (coordinator gate).
 */
import { runCoordinatorCycle } from './coordinator.mjs';
import { createModelAdapterExecutor } from './model-adapter.mjs';
import { makeOpenCodeExecutor } from './cai-runner.mjs';
import { appendIntentRecord, appendResultRecord } from './dispatch-intent-audit.mjs';
import { getSurfacePolicy } from './mutation-mediation.mjs';

function isSandboxEnforced(sandbox) {
  return !!(sandbox && typeof sandbox === 'object' && sandbox.enabled === true);
}

export function createCoordinatorModelExecutor(opts = {}) {
  const sandbox = opts.sandbox && typeof opts.sandbox === 'object' ? opts.sandbox : null;
  const intentAuditDir = typeof opts.intentAuditDir === 'string' && opts.intentAuditDir ? opts.intentAuditDir : null;
  const injectedRuntime = typeof opts.runtimeExecutor === 'function';
  // B-396A: coordinator composition rejects missing mandatory guard config before invoking real runtime.
  if (!injectedRuntime) {
    if (!(sandbox?.enabled === true && sandbox?.required === true) || !intentAuditDir) {
      throw new Error('RUNTIME_GUARD_REQUIRED');
    }
  }
  const runtimeExecutor = injectedRuntime
    ? opts.runtimeExecutor
    : makeOpenCodeExecutor({ ...opts, sandbox, intentAuditDir });

  // S4/D6(a): intent context is stashed per task so the RESULT audit can be written
  // by the outer wrapper from the adapter-normalized result (not the raw runtime result).
  const intentCtxByTask = new WeakMap();

  // Guard wraps the runtime executor (actual side effect boundary) — not the adapter mapping.
  const guardedRuntime = async (item, ctx = {}) => {
    const requestId = ctx?.requestId || ctx?.claim?.requestId || `req_${Date.now()}_${Math.random().toString(16).slice(2,8)}`;
    const taskId = item?.id || item?.task_id || ctx?.task?.task_id || 'unknown-task';
    const intentId = `intent_${requestId}_${taskId}`;

    // Mutation mediation: surface 5 (OpenCode runner) policy check (fail-closed).
    const surface = getSurfacePolicy(5);
    if (!surface.ok) return { ok:false, unknown:true, reason:'MUTATION_MEDIATION_DENY', evidence:[surface.reason] };
    if (['DENY_FOR_MVP','DEFERRED_DENY'].includes(surface.policy.classification)) {
      return { ok:false, unknown:true, reason:'MUTATION_MEDIATION_DENY', evidence:[surface.policy.classification] };
    }
    // Surface 5 requires sandbox enforced before side effect.
    if (sandbox && sandbox.required === true && !isSandboxEnforced(sandbox)) {
      return { ok:false, unknown:true, reason:'SANDBOX_NOT_ENFORCED', evidence:['surface:5'] };
    }

    // Durable intent must be verified before side effect.
    if (intentAuditDir) {
      const intent = appendIntentRecord(intentAuditDir, {
        intent_id: intentId,
        request_id: String(requestId),
        task_id: String(taskId),
        action: 'opencode_runtime_spawn',
        meta: { surface: 5, sandboxEnforced: isSandboxEnforced(sandbox) },
      });
      if (!intent.ok) {
        return { ok:false, unknown:true, reason:'INTENT_AUDIT_FAILED', evidence:[intent.reason || 'INTENT_AUDIT_FAILED'] };
      }
      if (ctx?.task && typeof ctx.task === 'object') {
        intentCtxByTask.set(ctx.task, { intentId, requestId: String(requestId), taskId: String(taskId) });
      }
    }

    let result;
    try {
      result = await runtimeExecutor(item, ctx);
    } catch (e) {
      result = { ok:false, unknown:true, reason:'RUNTIME_EXCEPTION', evidence:[String(e?.message || e)] };
    }

    return result;
  };

  const adapterExecutor = createModelAdapterExecutor({ runtimeExecutor: guardedRuntime });
  return async function coordinatorModelExecutor(task, lease, ctx = {}) {
    const normalized = await adapterExecutor(task, lease, ctx);
    if (intentAuditDir && task && typeof task === 'object') {
      const info = intentCtxByTask.get(task);
      if (info) {
        intentCtxByTask.delete(task);
        const status = normalized?.status
          || (normalized?.ok === true ? 'COMPLETED' : normalized?.blocked === true ? 'BLOCKED' : normalized?.unknown === true ? 'UNKNOWN' : 'FAILED');
        const res = appendResultRecord(intentAuditDir, {
          intent_id: info.intentId,
          status,
          meta: { reason: normalized?.reason || null, request_id: info.requestId, task_id: info.taskId },
        });
        if (!res.ok) {
          // Result not durably recorded => ambiguous; never DONE.
          return { ok:false, unknown:true, reason:'RESULT_AUDIT_FAILED', evidence:[res.reason || 'RESULT_AUDIT_FAILED'] };
        }
      }
    }
    return normalized;
  };
}

export async function runCoordinatorCycleWithModelAdapter(args = {}) {
  const {
    runtimeExecutor,
    opencodeCmd,
    opencodeArgs,
    sessionId,
    agent,
    model,
    taskTimeoutMs,
    cwd,
    env,
    logPath,
    continueOnTurnEnd,
    transientRetries,
    backoffMs,
    sandbox,
    intentAuditDir,
    executor: _ignoredExecutor,
    ...cycleArgs
  } = args;

  const executor = createCoordinatorModelExecutor({
    runtimeExecutor,
    opencodeCmd,
    opencodeArgs,
    sessionId,
    agent,
    model,
    taskTimeoutMs,
    cwd,
    env,
    logPath,
    continueOnTurnEnd,
    transientRetries,
    backoffMs,
    sandbox,
    intentAuditDir,
  });

  return runCoordinatorCycle({ ...cycleArgs, executor });
}
