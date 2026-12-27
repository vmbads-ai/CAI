/**
 * Deterministic recovery decision logic (fail-closed).
 * Used by tests and mirrors TVBox worker recovery policy.
 */
export function decideRecovery({ hasMarker, markerValid, hasOwnership, leaseActive, heartbeatFresh, lockPresent, processIdentityVerified, checkpointValid, checkpointUnfinished, fencingCurrent, taskCompleted }) {
  if (taskCompleted) return { action: 'SKIP', reason: 'ALREADY_COMPLETED' };
  if (!hasMarker || !markerValid) return { action: 'QUARANTINE_UNKNOWN', reason: 'INVALID_OR_MISSING_MARKER' };
  if (!fencingCurrent) return { action: 'QUARANTINE_UNKNOWN', reason: 'STALE_FENCING' };
  if (lockPresent && !processIdentityVerified) return { action: 'QUARANTINE_UNKNOWN', reason: 'LOCK_AMBIGUOUS_IDENTITY' };
  if (lockPresent && processIdentityVerified) return { action: 'SKIP', reason: 'ACTIVE_OWNER_VERIFIED' };
  if (hasOwnership && leaseActive && heartbeatFresh) return { action: 'SKIP', reason: 'ACTIVE_LEASE_FRESH_HEARTBEAT' };
  if (hasOwnership && leaseActive && !heartbeatFresh) return { action: 'QUARANTINE_UNKNOWN', reason: 'ACTIVE_LEASE_STALE_HEARTBEAT' };
  if (!checkpointValid) return { action: 'QUARANTINE_UNKNOWN', reason: 'INVALID_CHECKPOINT' };
  if (checkpointValid && Array.isArray(checkpointUnfinished) && checkpointUnfinished.length > 0 && !hasOwnership) return { action: 'QUARANTINE_UNKNOWN', reason: 'UNFINISHED_NO_OWNERSHIP_PROOF' };
  if (!hasOwnership) return { action: 'QUARANTINE_UNKNOWN', reason: 'NO_OWNERSHIP' };
  return { action: 'QUARANTINE_UNKNOWN', reason: 'AMBIGUOUS_FAIL_CLOSED' };
}
