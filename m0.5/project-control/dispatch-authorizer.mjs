/**
 * Narrow adapter: the ONLY project-control module allowed to import the
 * ApprovalBroker. It wires the broker as the dispatch authorizer. It makes no
 * decisions and contains no policy.
 */
import { ApprovalBroker, loadAllowlist } from '../approval-broker/src/broker.js';

export async function createBrokerDispatchAuthorizer({
  allowlistPath,
  logDir,
  stateFile = null,
  lockFile = null,
  walFile = null,
  ttlMs,
  now,
  currentPolicyVersion = null,
  requireBindings = false,
} = {}) {
  if (!allowlistPath) throw new Error('DISPATCH_AUTHORIZER_ALLOWLIST_REQUIRED');
  const allowlist = await loadAllowlist(allowlistPath);
  const broker = await ApprovalBroker.create({
    allowlist,
    logDir: logDir || '/tmp/opencode/approval-broker-audit',
    stateFile,
    lockFile,
    walFile,
    ttlMs,
    now,
    currentPolicyVersion,
    requireBindings,
  });
  // Return the broker method bound to the instance. No local decision.
  // Forward only validated/whitelisted fields; delegation context is passed through
  // as an opaque payload for broker-side enforcement (broker remains sole authority).
  return (request = {}) => {
    const base = {
      actionId: request.actionId,
      params: request.params,
      requestId: request.requestId,
      reason: request.reason,
      sessionId: request.sessionId,
      workspaceId: request.workspaceId,
      requesterId: request.requesterId,
      policyVersion: request.policyVersion,
      kind: request.kind,
    };
    if (request.delegation && typeof request.delegation === 'object') {
      const d = request.delegation;
      base.delegation = {
        policy: d.policy,
        auditDir: d.auditDir,
        decision_id: d.decision_id,
        grant_id: d.grant_id,
        permission_id: d.permission_id,
        source: d.source,
      };
    }
    return broker.authorizeDispatch(base);
  };
}
