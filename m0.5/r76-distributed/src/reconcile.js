export function reconcileDispatch({ sshExitCode, sshError, remoteState }) {
  const rs = remoteState || {};
  const found = !!(rs.accepted || rs.running || rs.completed || rs.failed || rs.unknown || rs.taskIdFound || rs.artifactExists);
  if (rs.completed && rs.artifactExists) return { status:'COMPLETED', action:'PULL', reason:'remote_completed_with_artifact' };
  if (rs.completed) return { status:'COMPLETED', action:'PULL_OR_VERIFY', reason:'remote_completed' };
  if (rs.failed) return { status:'FAILED', action:'COLLECT_LOGS', reason:'remote_failed' };
  if (rs.running || rs.accepted) return { status:'RUNNING', action:'WAIT_AND_POLL', reason:'remote_in_progress' };
  if (rs.unknown) return { status:'UNKNOWN', action:'MANUAL_OR_SAFE_RECONCILE', reason:'remote_unknown' };
  if (!found && (sshExitCode === 255 || sshExitCode === null || sshError)) {
    return { status:'UNKNOWN', action:'QUERY_REMOTE_BEFORE_RETRY', reason:'ssh_uncertain_no_remote_evidence' };
  }
  if (!found) return { status:'NOT_ACCEPTED', action:'SAFE_TO_RETRY_IF_IDEMPOTENT', reason:'no_remote_evidence' };
  return { status:'UNKNOWN', action:'MANUAL_OR_SAFE_RECONCILE', reason:'ambiguous' };
}
