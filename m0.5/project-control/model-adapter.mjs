/**
 * CAI-WORK-381: thin model adapter (CREATE-ONLY).
 * Maps existing cai-runner.makeOpenCodeExecutor() result shape to the
 * coordinator/controlled-executor result contract.
 * No runtime wiring. No authorization. No dispatch. No new engine.
 */
import { RESULT_SCHEMA_VERSION } from './result-schema.mjs';

const ALLOWED_STATUSES = new Set(['COMPLETED', 'BLOCKED', 'UNKNOWN', 'FAILED']);

// DF-3 (CAI-GRANT-P2-WS44-EVD): artifact evidence objects must survive the
// adapter unchanged, otherwise the coordinator can never verify a real artifact.
// Strings are kept as-is (they are rejected fail-closed at the local ingress).
function asEvidenceArray(v) {
  if (!Array.isArray(v)) return [];
  return v.filter(x => (typeof x === 'string' && x.trim().length > 0)
    || (!!x && typeof x === 'object' && !Array.isArray(x)
      && typeof (x.path ?? x.filename ?? x.name) === 'string'));
}

// WS570: runtime models are untrusted text sources. Notes/reasons/string
// outputs must never flow verbatim into TaskBoard history/results where they
// could leak secrets printed by a provider. Evidence objects keep their
// path/sha256 because DF-3 recomputes them from disk downstream.
function redactText(v) {
  if (typeof v !== 'string') return null;
  return v
    .replace(/(sk-[A-Za-z0-9_-]{8,})/g, '[REDACTED_KEY]')
    .replace(/(ghp_[A-Za-z0-9]{8,})/g, '[REDACTED_GH]')
    .replace(/(AIza[0-9A-Za-z_-]{8,})/g, '[REDACTED_GKEY]')
    .replace(/(Bearer\s+[A-Za-z0-9._-]{8,})/gi, 'Bearer [REDACTED]')
    .replace(/(api[_-]?key\s*[:=]\s*["']?)[^"'\s]+/ig, '$1[REDACTED]')
    .replace(/(password\s*[:=]\s*["']?)[^"'\s]+/ig, '$1[REDACTED]');
}
function cleanOutputs(outputs) {
  if (!Array.isArray(outputs)) return [];
  return outputs.map(o => (typeof o === 'string' ? redactText(o) : o));
}

function normalizeStatus(runtimeResult) {
  if (!runtimeResult || typeof runtimeResult !== 'object') return 'UNKNOWN';
  if (runtimeResult.ok === true) return 'COMPLETED';
  if (runtimeResult.unknown === true) return 'UNKNOWN';
  if (runtimeResult.blocked === true) return 'BLOCKED';
  return 'FAILED';
}

function failClosed(reason, taskId, extra = {}) {
  return {
    ok: false,
    status: 'UNKNOWN',
    version: RESULT_SCHEMA_VERSION,
    task_id: typeof taskId === 'string' ? taskId : (extra.task_id ?? null),
    evidence: [],
    outputs: [],
    reason,
    unknown: true,
    blocked: false,
    nextState: 'UNKNOWN',
    note: redactText(extra.note),
    error_class: 'FAIL_CLOSED',
  };
}

export function mapTaskToRuntimeItem(task = {}) {
  if (!task || typeof task !== 'object' || Array.isArray(task)) {
    throw new Error('BAD_TASK');
  }
  const id = task.task_id ?? task.id;
  if (typeof id !== 'string' || !id.trim()) throw new Error('MISSING_TASK_ID');
  return {
    id,
    title: typeof task.title === 'string' ? task.title : id,
    kind: typeof task.kind === 'string' ? task.kind : (typeof task.task_class === 'string' ? task.task_class : 'general'),
    acceptance: task.acceptance_criteria ?? task.acceptance ?? '',
    description: typeof task.description === 'string' ? task.description : '',
    task_id: id,
  };
}

export function adaptModelResult(runtimeResult, { taskId = null } = {}) {
  if (!runtimeResult || typeof runtimeResult !== 'object' || Array.isArray(runtimeResult)) {
    return failClosed('UNPARSEABLE_RESULT', taskId);
  }
  const status = normalizeStatus(runtimeResult);
  if (!ALLOWED_STATUSES.has(status)) return failClosed('INVALID_STATUS', taskId);

  const evidence = asEvidenceArray(runtimeResult.evidence);
  const outputs = cleanOutputs(runtimeResult.outputs);
  const reason = redactText(runtimeResult.reason);
  const note = redactText(runtimeResult.note);

  if (status === 'COMPLETED') {
    // Never fabricate evidence; missing evidence must not become DONE.
    if (evidence.length === 0) {
      return {
        ok: false,
        status: 'UNKNOWN',
        version: RESULT_SCHEMA_VERSION,
        task_id: taskId,
        evidence: [],
        outputs,
        reason: 'MISSING_EVIDENCE',
        unknown: true,
        blocked: false,
        nextState: 'UNKNOWN',
        note,
        error_class: 'INVALID_RESULT',
      };
    }
    return {
      ok: true,
      status: 'COMPLETED',
      version: RESULT_SCHEMA_VERSION,
      task_id: taskId,
      evidence,
      outputs,
      reason: null,
      unknown: false,
      blocked: false,
      nextState: 'DONE_VERIFIED',
      note,
    };
  }

  if (status === 'BLOCKED') {
    return {
      ok: false,
      status: 'BLOCKED',
      version: RESULT_SCHEMA_VERSION,
      task_id: taskId,
      evidence,
      outputs,
      reason: reason || 'BLOCKED',
      unknown: false,
      blocked: true,
      nextState: 'BLOCKED',
      note,
      error_class: typeof runtimeResult.error_class === 'string' ? runtimeResult.error_class : 'BLOCKED',
    };
  }

  if (status === 'UNKNOWN') {
    return {
      ok: false,
      status: 'UNKNOWN',
      version: RESULT_SCHEMA_VERSION,
      task_id: taskId,
      evidence,
      outputs,
      reason: reason || 'UNKNOWN',
      unknown: true,
      blocked: false,
      nextState: 'UNKNOWN',
      note,
      error_class: typeof runtimeResult.error_class === 'string' ? runtimeResult.error_class : 'UNKNOWN',
    };
  }

  // FAILED
  return {
    ok: false,
    status: 'FAILED',
    version: RESULT_SCHEMA_VERSION,
    task_id: taskId,
    evidence,
    outputs,
    reason: reason || 'FAILED',
    unknown: false,
    blocked: false,
    nextState: typeof runtimeResult.nextState === 'string' ? runtimeResult.nextState : 'READY',
    note,
    error_class: typeof runtimeResult.error_class === 'string' ? runtimeResult.error_class : 'FAILED',
  };
}

export function createModelAdapterExecutor({ runtimeExecutor } = {}) {
  if (typeof runtimeExecutor !== 'function') {
    throw new Error('RUNTIME_EXECUTOR_REQUIRED');
  }
  return async function modelAdapterExecutor(task, lease, ctx = {}) {
    let item;
    try {
      item = mapTaskToRuntimeItem(task);
    } catch (e) {
      return failClosed('BAD_TASK_INPUT', task?.task_id ?? task?.id ?? null, { note: String(e?.message || e) });
    }
    try {
      const runtimeResult = await runtimeExecutor(item, { ...ctx, task, lease, item });
      return adaptModelResult(runtimeResult, { taskId: item.id });
    } catch (e) {
      const msg = String(e?.message || e);
      const isTimeout = /timeout|ETIMEDOUT/i.test(msg) || e?.code === 'ETIMEDOUT' || e?.code === 'EXEC_TIMEOUT';
      return failClosed(isTimeout ? 'TIMEOUT' : 'EXECUTOR_EXCEPTION', item.id, { note: msg });
    }
  };
}
