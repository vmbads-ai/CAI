/**
 * CAI Multi-Worker Foundation - capability/resource report (static, no daemon/engine).
 * Unknown fields remain UNKNOWN; never infer healthy/running.
 */
export function buildCapabilityReport(input = {}) {
  const r = {
    worker_id: input.worker_id || null,
    worker_type: input.worker_type || 'unknown',
    transport: input.transport || 'unknown',
    capabilities: Array.isArray(input.capabilities) ? input.capabilities : [],
    resources: {
      cpu: input.resources?.cpu ?? 'UNKNOWN',
      ram_mb: input.resources?.ram_mb ?? 'UNKNOWN',
      storage_mb: input.resources?.storage_mb ?? 'UNKNOWN',
    },
    status: input.status || 'UNKNOWN',
    heartbeat_ts: input.heartbeat_ts || null,
    lease_support: input.lease_support || 'UNKNOWN',
    ownership_support: input.ownership_support || 'UNKNOWN',
    evidence: input.evidence || null,
  };
  const errors = [];
  if (!r.worker_id) errors.push('MISSING:worker_id');
  if (!['UNKNOWN','IDLE','BUSY','OFFLINE'].includes(r.status)) errors.push('INVALID:status');
  if (r.heartbeat_ts === null && r.status !== 'UNKNOWN' && r.status !== 'OFFLINE') {
    // no heartbeat evidence; do not infer live
    r.status = 'UNKNOWN';
    errors.push('MISSING:heartbeat_ts');
  }
  return { ok: errors.length===0, errors, report: r };
}
