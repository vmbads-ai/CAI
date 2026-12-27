/**
 * CAI-011 Scoped Adapter R72/R77 for Redbox (MacBox-side, safe/rollback).
 * - Reuses existing ownership classification semantics.
 * - NO fake HMAC/signature/lease/fencing.
 * - Fail-closed on missing/invalid/expired/stale/unknown ownership or integrity.
 * - Does NOT change Redbox Worker MVP wire protocol.
 */
import crypto from 'node:crypto';

export const SCOPED_ADAPTER_VERSION = 'cai-r72r77-redbox-scoped-v1';

export function classifyBoundaryEvidence({ ownershipEvidence=null, fencingToken=null, leaseId=null, signatureStatus='NOT_VERIFIED', nowMs=Date.now() } = {}) {
  if (signatureStatus === 'FAILED') return { state:'INVALID', reason:'SIGNATURE_FAILED' };
  if (signatureStatus === 'NOT_VERIFIED' || signatureStatus === 'MISSING') return { state:'MISSING', reason:'SIGNATURE_NOT_VERIFIED' };
  const ev = ownershipEvidence;
  if (!ev) return { state:'MISSING', reason:'OWNERSHIP_EVIDENCE_MISSING' };
  if (ev.state === 'UNKNOWN' || ev.ownership_status === 'UNKNOWN') return { state:'UNKNOWN', reason:'OWNERSHIP_UNKNOWN' };
  if (ev.corrupt === true || ev.missing === true) return { state:'INVALID', reason:'OWNERSHIP_EVIDENCE_INVALID' };
  if (ev.leaseExpired === true || ev.ownership_status === 'EXPIRED') return { state:'EXPIRED', reason:'LEASE_EXPIRED' };
  if (ev.stale === true || ev.ownership_status === 'STALE') return { state:'STALE', reason:'OWNERSHIP_STALE' };
  const exp = ev.leaseExpiresAt || ev.lease_expires_at;
  if (exp) { const ms = Date.parse(exp); if (Number.isFinite(ms) && ms <= nowMs) return { state:'EXPIRED', reason:'LEASE_EXPIRED_AT' }; }
  if (fencingToken != null && ev.fencingToken != null && Number(ev.fencingToken) !== Number(fencingToken)) return { state:'STALE', reason:'FENCING_MISMATCH' };
  if (leaseId != null && ev.leaseId != null && String(ev.leaseId) !== String(leaseId)) return { state:'STALE', reason:'LEASE_MISMATCH' };
  return { state:'VERIFIED', reason:null };
}

export function normalizeRedboxTaskToR72View(task = {}) {
  const errors = [];
  if (!task || typeof task !== 'object') return { ok:false, errors:['BAD_TASK'] };
  if (typeof task.task_id !== 'string' || !/^[A-Za-z0-9_-]+$/.test(task.task_id)) errors.push('BAD_TASK_ID');
  if (task.type !== 'LOCAL_SHELL') errors.push('UNSUPPORTED_TYPE');
  if (typeof task.command !== 'string' || !task.command.trim()) errors.push('MISSING_COMMAND');
  const forbidden = ['auto_approve','autoApprove','root_executor','rootExecutor','ROOT_EXECUTOR','bypass_approval','bypassApproval','sudo','run_as_root','runAsRoot','privileged_escalation'];
  for (const k of forbidden) if (k in task) errors.push('UNSUPPORTED_PRIVILEGED_FIELD:'+k);
  if (errors.length) return { ok:false, errors };
  return {
    ok:true,
    manifest: {
      version: SCOPED_ADAPTER_VERSION,
      taskId: task.task_id,
      type: task.type,
      command: task.command,
      source: task.source || 'redbox',
      approval_ref: task.approval_ref || null,
      approval_status: task.approval_status || null,
      sensitive: task.sensitive === true,
      ownership: {
        owner: task.owner || null,
        worker_identity: task.worker_identity || task.serial || null,
        leaseId: task.leaseId ?? null,
        fencingToken: task.fencingToken ?? null,
        ownershipEvidence: task.ownershipEvidence ?? null,
        signatureStatus: task.signatureStatus || 'NOT_VERIFIED',
      },
    }
  };
}

export function evaluateRedboxScopedResult({ task, pullResult, nowMs=Date.now() } = {}) {
  const norm = normalizeRedboxTaskToR72View(task);
  if (!norm.ok) return { ok:false, status:'REJECTED', reason:norm.errors[0], errors:norm.errors };
  const st = pullResult?.state || {};
  if (!pullResult || typeof pullResult !== 'object') return { ok:false, status:'UNKNOWN', reason:'MISSING_PULL_RESULT' };
  if (st.task_id !== task.task_id) return { ok:false, status:'REJECTED', reason:'TASK_ID_MISMATCH' };
  if (typeof st.state !== 'string') return { ok:false, status:'REJECTED', reason:'BAD_STATE' };
  if (pullResult.verified !== true) return { ok:false, status:'REJECTED', reason:'RESULT_NOT_VERIFIED' };

  const ev = classifyBoundaryEvidence({
    ownershipEvidence: task.ownershipEvidence ?? null,
    fencingToken: task.fencingToken ?? null,
    leaseId: task.leaseId ?? null,
    signatureStatus: task.signatureStatus || 'NOT_VERIFIED',
    nowMs,
  });
  if (ev.state !== 'VERIFIED') {
    return { ok:false, status:'REJECTED', reason: ev.reason || ('OWNERSHIP_EVIDENCE_'+ev.state), detail:ev.reason, evidenceState:ev.state };
  }

  // Redbox MVP boundary: even with verified evidence object, signatureStatus must be VERIFIED for strict acceptance
  if ((task.signatureStatus || 'NOT_VERIFIED') !== 'VERIFIED') {
    return { ok:false, status:'REJECTED', reason:'SIGNATURE_NOT_VERIFIED', evidenceState:ev.state };
  }

  return {
    ok:true,
    status:'ACCEPTED_SCOPED',
    evidenceState:ev.state,
    task_id: task.task_id,
    worker_identity: task.worker_identity || pullResult.serial || null,
    result_state: st.state,
  };
}
