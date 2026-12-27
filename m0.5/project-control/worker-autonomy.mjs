/**
 * Worker autonomy helpers (MacBox-safe). Reuses TaskBoard + capability report.
 * No queue/scheduler/state engine/daemon. In-invocation only.
 */
import { buildCapabilityReport } from '../redbox-adapter/worker-capability-report.mjs';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { validateTaskResult, validateLocalEvidenceArtifacts, validateCompletionResult, RESULT_SCHEMA_VERSION } from './result-schema.mjs';
import { defaultAuthorizeDispatch, isAuthorized } from './controlled-executor.mjs';

export function validateWorkerResult(result, { expectedTaskId=null, expectedWorkerId=null, expectedLeaseId=null, expectedFencingToken=null } = {}) {
  const errors = [];
  if (!result || typeof result !== 'object' || Array.isArray(result)) return { ok:false, terminal:'INVALID', errors:['RESULT_NOT_OBJECT'] };
  if (result.version !== RESULT_SCHEMA_VERSION) errors.push(result.version ? 'BAD_RESULT_VERSION' : 'MISSING_VERSION');
  if (typeof result.ok !== 'boolean') errors.push('MISSING_OK_BOOLEAN');
  if (expectedTaskId != null && result.task_id != null && String(result.task_id) !== String(expectedTaskId)) errors.push('TASK_ID_MISMATCH');
  if (expectedWorkerId != null && result.worker_id != null && String(result.worker_id) !== String(expectedWorkerId)) errors.push('WORKER_ID_MISMATCH');
  if (expectedLeaseId != null && result.leaseId != null && String(result.leaseId) !== String(expectedLeaseId)) errors.push('LEASE_MISMATCH');
  if (expectedFencingToken != null && result.fencingToken != null && Number(result.fencingToken) !== Number(expectedFencingToken)) errors.push('FENCING_MISMATCH');
  if (result.ts != null && !Number.isFinite(Date.parse(result.ts))) errors.push('BAD_TIMESTAMP');
  if (result.result_id != null && (typeof result.result_id !== 'string' || !result.result_id.trim())) errors.push('BAD_RESULT_ID');
  const terminal = result.ok === true ? 'SUCCESS' : (result.unknown === true ? 'UNKNOWN' : 'FAILURE');
  if (result.ok === true) {
    if (!Array.isArray(result.evidence)) errors.push('MISSING_EVIDENCE_ARRAY');
    else if (result.evidence.some(e => !(
      (typeof e === 'string' && e.trim().length > 0)
      || (!!e && typeof e === 'object' && !Array.isArray(e)
        && typeof (e.path||e.filename||e.name) === 'string' && String(e.path||e.filename||e.name).trim().length > 0
        && typeof e.sha256 === 'string' && /^[a-f0-9]{64}$/i.test(e.sha256))
    ))) errors.push('INVALID_EVIDENCE_ENTRY');
  } else {
    if (result.unknown === true && typeof result.reason !== 'string') errors.push('UNKNOWN_MISSING_REASON');
    if (result.unknown !== true && typeof result.reason !== 'string') errors.push('FAILURE_MISSING_REASON');
  }
  if (result.duplicate === true) errors.push('DUPLICATE_RESULT');
  if (result.stale === true) errors.push('STALE_RESULT');
  return { ok: errors.length === 0, terminal, errors };
}

export function canWorkerClaimTask({ capabilityReport, task, nowMs = Date.now() }) {
  const cap = buildCapabilityReport(capabilityReport || {});
  if (!cap.ok) return { ok:false, reason:'CAPABILITY_NOT_READY', errors: cap.errors };
  if (cap.report.status !== 'IDLE') return { ok:false, reason:'WORKER_NOT_IDLE', status: cap.report.status };
  if (!cap.report.heartbeat_ts) return { ok:false, reason:'MISSING_HEARTBEAT' };
  const hb = Date.parse(cap.report.heartbeat_ts);
  if (!Number.isFinite(hb) || nowMs - hb > 5*60*1000) return { ok:false, reason:'STALE_HEARTBEAT' };
  const tc = String(task?.task_class || 'UNKNOWN').toUpperCase();
  if (tc === 'UNKNOWN') return { ok:false, reason:'TASK_CLASS_UNKNOWN' };
  if (Array.isArray(cap.report.capabilities) && cap.report.capabilities.length > 0 && !cap.report.capabilities.includes(tc) && !cap.report.capabilities.includes('*')) {
    return { ok:false, reason:'CAPABILITY_MISMATCH' };
  }
  return { ok:true, worker_id: cap.report.worker_id };
}

export async function runAutonomousWorkerCycle({
  board,
  workerId,
  machine='MACBOX',
  capabilityReport,
  ctx={},
  leaseMs=15*60*1000,
  maxTasks=1,
  executor=async()=>({ok:false,unknown:true,reason:'NO_EXECUTOR_CONFIGURED',outputs:[],note:'fail-closed-default'}),
  nowMs=()=>Date.now(),
  authorizeDispatch=defaultAuthorizeDispatch,
  evidenceRoot=process.cwd(),
}) {
  const results = [];
  for (let i=0; i<maxTasks; i++) {
    const ready = board.listReady({ machine, ctx });
    if (!ready.length) { results.push({action:'IDLE_NO_READY'}); break; }
    const task = ready[0];
    const pre = canWorkerClaimTask({ capabilityReport: { ...capabilityReport, worker_id: workerId, heartbeat_ts: capabilityReport?.heartbeat_ts || new Date(nowMs()).toISOString() }, task, nowMs: nowMs() });
    if (!pre.ok) { results.push({task_id:task.task_id, action:'SKIP', reason:pre.reason}); break; }
    const claim = board.claim(task.task_id, { owner: workerId, machine, ctx, leaseMs });
    if (!claim.ok) { results.push({task_id:task.task_id, action:'CLAIM_FAILED', reason:claim.reason}); continue; }
    // F: single authorization gate immediately before the side effect.
    const authRequestId = 'wkr-' + crypto.randomUUID();
    let authResult;
    try {
      authResult = await authorizeDispatch({
        kind: 'task', actionId: 'dispatch.task', resource: task.task_id,
        params: { task_id: task.task_id, worker_id: workerId, machine },
        requestId: authRequestId, taskId: task.task_id, workerId, machine,
        sessionId: ctx?.sessionId ?? null, workspaceId: ctx?.workspaceId ?? null,
        requesterId: ctx?.requesterId ?? workerId, policyVersion: ctx?.policyVersion ?? null,
      });
    } catch (e) {
      authResult = { decision: 'DENY', reason: 'AUTHORIZATION_ERROR', error: String(e?.message || e) };
    }
    if (!isAuthorized(authResult)) {
      const reason = authResult?.reason || 'AUTHORIZATION_DENIED';
      board.recordEvent(task.task_id,{event:'DISPATCH_DENIED_AUTH',actor:workerId,leaseId:claim.lease.leaseId,fencingToken:claim.lease.fencingToken,details:{requestId:authRequestId,reason}});
      try { const rel = board.release(task.task_id,{owner:workerId,leaseId:claim.lease.leaseId,fencingToken:claim.lease.fencingToken,reason:'AUTHORIZATION_DENIED',nextState:'READY'}); if (!rel.ok) { try { board.recordEvent(task.task_id,{event:'UNKNOWN',actor:workerId,leaseId:claim.lease.leaseId,fencingToken:claim.lease.fencingToken,details:{requestId:authRequestId,reason:'RELEASE_FAILED',detail:rel.reason||null}}); } catch {} } } catch {}
      results.push({task_id:task.task_id, action:'DENY', reason, decision:'DENY'});
      break;
    }
    board.recordEvent(task.task_id,{event:'STARTED',actor:workerId,leaseId:claim.lease.leaseId,fencingToken:claim.lease.fencingToken});
    board.heartbeat(task.task_id,{owner:workerId,leaseId:claim.lease.leaseId,fencingToken:claim.lease.fencingToken,leaseMs,status:'RUNNING'});
    let ex;
    try { ex = await executor(claim.task, claim.lease); }
    catch (e) { ex = { ok:false, unknown:true, reason:String(e?.message||e) }; }
    // Stamp the canonical schema version for legacy executors; an explicit wrong
    // version is preserved so the validator rejects it.
    const candidate = (ex && typeof ex === 'object' && !Array.isArray(ex)) ? { ...ex } : ex;
    const vr = validateWorkerResult(candidate, { expectedTaskId: task.task_id, expectedWorkerId: workerId, expectedLeaseId: claim.lease.leaseId, expectedFencingToken: claim.lease.fencingToken });
    if (!vr.ok) {
      board.recordEvent(task.task_id,{event:'UNKNOWN',actor:workerId,leaseId:claim.lease.leaseId,fencingToken:claim.lease.fencingToken,details:{reason:'INVALID_RESULT_SCHEMA',errors:vr.errors}});
      results.push({task_id:task.task_id, action:'UNKNOWN', reason:'INVALID_RESULT_SCHEMA', errors:vr.errors});
      break;
    }
    if (candidate.ok === true) {
      const evidence = Array.isArray(candidate.evidence) ? candidate.evidence : [];
      const outputs = Array.isArray(candidate.outputs) ? candidate.outputs : [];
      const shapeReasons = validateCompletionResult({
        version: candidate.version || candidate.result_schema_version,
        evidence, outputs, taskId: task.task_id,
        evidenceRoot, readFile: (abs)=>fs.readFileSync(abs),
      }).reasons;
      if (shapeReasons.length) {
        board.recordEvent(task.task_id,{event:'UNKNOWN',actor:workerId,leaseId:claim.lease.leaseId,fencingToken:claim.lease.fencingToken,details:{reason:'INVALID_RESULT_SHAPE',reasons:shapeReasons}});
        results.push({task_id:task.task_id, action:'UNKNOWN', reason:'INVALID_RESULT_SHAPE', errors:shapeReasons});
        break;
      }
      const done = board.complete(task.task_id,{owner:workerId,leaseId:claim.lease.leaseId,fencingToken:claim.lease.fencingToken,evidence,outputs,note:candidate.note||'autonomous'});
      results.push({task_id:task.task_id, action:'DONE', ok:!!done.ok, result_id: candidate.result_id || null});
    } else if (candidate.unknown === true) {
      board.recordEvent(task.task_id,{event:'UNKNOWN',actor:workerId,leaseId:claim.lease.leaseId,fencingToken:claim.lease.fencingToken,details:{reason:candidate.reason}});
      results.push({task_id:task.task_id, action:'UNKNOWN', reason:candidate.reason});
      break;
    } else {
      const rel = board.release(task.task_id,{owner:workerId,leaseId:claim.lease.leaseId,fencingToken:claim.lease.fencingToken,reason:candidate.reason||'FAILED',nextState:candidate.nextState||'READY'});
      if (!rel.ok) {
        try { board.recordEvent(task.task_id,{event:'UNKNOWN',actor:workerId,leaseId:claim.lease.leaseId,fencingToken:claim.lease.fencingToken,details:{requestId:authRequestId,reason:'RELEASE_FAILED',detail:rel.reason||null}}); } catch {}
        results.push({task_id:task.task_id, action:'UNKNOWN', reason:'RELEASE_FAILED'});
        break;
      }
      results.push({task_id:task.task_id, action:'RELEASED', reason:candidate.reason||'FAILED'});
    }
  }
  return { ok:true, results };
}
