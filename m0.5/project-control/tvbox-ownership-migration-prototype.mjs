/**
 * CAI Cycle 11 - TVBox ownershipEvidence migration prototype (INDEPENDENT, NO LIVE WORKER CHANGE).
 * Normalizes TVBox REPORT payload into ownership evidence contract shape.
 * Never infers/fakes missing evidence. Missing fields => MISSING/UNKNOWN.
 */
export function buildTvboxOwnershipEvidence(payload = {}, reportEnv = {}) {
  const p = payload || {};
  const now = new Date().toISOString();
  const evidence = {
    task_id: reportEnv.taskId || p.task_id || null,
    owner: p.owner || null,
    worker_identity: p.worker || p.worker_identity || null,
    leaseId: p.leaseId || null,
    fencingToken: (p.fencingToken ?? null),
    ownership_status: p.ownership_status || p.ownershipStatus || null, // missing in current TVBox worker
    recovery_takeover_decision: p.recoveryDecision || p.takeoverState || null,
    result_identity: p.result_id || p.resultIdentity || null,
    checksum: p.checksum || (Array.isArray(p.evidence) && p.evidence[0]?.sha256) || null,
    timestamps: { report_ts: reportEnv.ts || p.ts || null, observed_at: now },
    signature_hmac_verification_status: reportEnv.mac ? 'PRESENT_UNVERIFIED_HERE' : 'MISSING',
  };
  const missing = [];
  for (const k of ['task_id','owner','worker_identity','leaseId','fencingToken','ownership_status','result_identity','checksum','timestamps','signature_hmac_verification_status']) {
    const v = evidence[k];
    if (v === null || v === undefined || v === '') missing.push(k);
    if (k === 'timestamps' && (!v?.report_ts)) missing.push('timestamps.report_ts');
  }
  evidence._missing = [...new Set(missing)];
  evidence._state = evidence._missing.length ? 'MISSING' : 'PRESENT';
  return evidence;
}

export function validateTvboxOwnershipEvidence(ev = {}) {
  const errors = [];
  const req = ['task_id','owner','worker_identity','leaseId','fencingToken','ownership_status','result_identity','checksum','timestamps','signature_hmac_verification_status'];
  for (const k of req) if (ev[k] === null || ev[k] === undefined || ev[k] === '') errors.push('MISSING:'+k);
  if (ev.fencingToken != null && !Number.isInteger(ev.fencingToken)) errors.push('INVALID:fencingToken');
  if (ev.signature_hmac_verification_status === 'FAILED') errors.push('INVALID:signature_hmac');
  if (ev.ownership_status === 'UNKNOWN') errors.push('UNKNOWN:ownership_status');
  if (ev.ownership_status === 'EXPIRED') errors.push('EXPIRED:ownership_status');
  if (ev.ownership_status === 'STALE') errors.push('STALE:ownership_status');
  if (ev._state === 'MISSING' || (ev._missing||[]).length) errors.push('MISSING:required_fields');
  return { ok: errors.length===0, errors, state: errors.some(e=>e.startsWith('UNKNOWN'))?'UNKNOWN': errors.some(e=>e.startsWith('EXPIRED'))?'EXPIRED': errors.some(e=>e.startsWith('STALE'))?'STALE': errors.length?'INVALID':'VERIFIED' };
}
