/**
 * CAI-WORK-395B: mutation mediation policy (CREATE-ONLY).
 * D4: deny-before-side-effect surface policy. No runtime wiring.
 * ApprovalBroker remains the sole dispatch authority; this module never grants ALLOW.
 */
import path from 'node:path';

export const APPROVED_WRITABLE_DIR = '/tmp/cai-mvp-sandbox-test';

export const SURFACE_POLICY = Object.freeze({
  1:  { id: 1,  name: 'coordinator_dispatch', classification: 'ALLOWED_FOR_MVP', requiresBrokerAllow: true, requiresSandbox: false },
  2:  { id: 2,  name: 'controlled_executor',   classification: 'ALLOWED_FOR_MVP', requiresBrokerAllow: true, requiresSandbox: false },
  3:  { id: 3,  name: 'worker_autonomy',      classification: 'ALLOWED_FOR_MVP', requiresBrokerAllow: true, requiresSandbox: false },
  4:  { id: 4,  name: 'supervisor_backlog',   classification: 'ALLOWED_FOR_MVP', requiresBrokerAllow: true, requiresSandbox: false },
  5:  { id: 5,  name: 'opencode_runner',      classification: 'ALLOWED_FOR_MVP_GATED', requiresBrokerAllow: true, requiresSandbox: true },
  6:  { id: 6,  name: 'generic_shell_child',  classification: 'DENY_FOR_MVP', requiresBrokerAllow: false, requiresSandbox: false },
  7:  { id: 7,  name: 'plugin_mcp_side_effect', classification: 'DENY_FOR_MVP', requiresBrokerAllow: false, requiresSandbox: false },
  8:  { id: 8,  name: 'planner_callback',     classification: 'DENY_FOR_MVP', requiresBrokerAllow: false, requiresSandbox: false },
  9:  { id: 9,  name: 'state_audit_writes',   classification: 'ALLOWED_FOR_MVP_LIMITED', requiresBrokerAllow: false, requiresSandbox: false },
  10: { id: 10, name: 'tvbox_redbox',         classification: 'DEFERRED_DENY', requiresBrokerAllow: false, requiresSandbox: false },
});

function isBrokerAllow(brokerDecision) {
  if (!brokerDecision || typeof brokerDecision !== 'object' || Array.isArray(brokerDecision)) return false;
  return brokerDecision.decision === 'ALLOW';
}

function isBrokerDecisionWellFormed(brokerDecision) {
  return !!brokerDecision && typeof brokerDecision === 'object' && !Array.isArray(brokerDecision)
    && typeof brokerDecision.decision === 'string';
}

function isPathWithinApprovedWritable(targetPath) {
  if (typeof targetPath !== 'string' || !targetPath.trim()) return false;
  const resolved = path.resolve(targetPath);
  const base = path.resolve(APPROVED_WRITABLE_DIR);
  return resolved === base || resolved.startsWith(base + path.sep);
}

export function getSurfacePolicy(surfaceId) {
  const key = Number(surfaceId);
  if (!Number.isInteger(key) || !Object.prototype.hasOwnProperty.call(SURFACE_POLICY, key)) {
    return { ok: false, decision: 'DENY', reason: 'UNKNOWN_SURFACE', surfaceId };
  }
  return { ok: true, policy: SURFACE_POLICY[key] };
}

export function authorizeSurfaceSideEffect({ surfaceId, brokerDecision, sandboxEnforced, context } = {}) {
  const pol = getSurfacePolicy(surfaceId);
  if (!pol.ok) {
    return { ok: false, decision: 'DENY', reason: 'UNKNOWN_SURFACE', surfaceId };
  }
  const policy = pol.policy;

  // Denied surfaces
  if ([6, 7, 8, 10].includes(policy.id)) {
    return { ok: false, decision: 'DENY', reason: 'SURFACE_DENIED_FOR_MVP', surfaceId: policy.id, classification: policy.classification };
  }

  // Surface 9: limited to approved writable directory only
  if (policy.id === 9) {
    const targetPath = context && typeof context === 'object' ? context.targetPath : undefined;
    if (!isPathWithinApprovedWritable(targetPath)) {
      return { ok: false, decision: 'DENY', reason: 'WRITABLE_PATH_NOT_APPROVED', surfaceId: 9, classification: policy.classification };
    }
    return { ok: true, decision: 'ALLOW', reason: 'LIMITED_WRITABLE_PATH_ALLOWED', surfaceId: 9, classification: policy.classification };
  }

  // Surfaces 1-5 require broker ALLOW
  if (policy.requiresBrokerAllow) {
    if (!isBrokerDecisionWellFormed(brokerDecision)) {
      return { ok: false, decision: 'DENY', reason: 'BROKER_DECISION_MISSING_OR_INVALID', surfaceId: policy.id, classification: policy.classification };
    }
    if (!isBrokerAllow(brokerDecision)) {
      return { ok: false, decision: 'DENY', reason: 'BROKER_DENY_OR_NOT_ALLOW', surfaceId: policy.id, classification: policy.classification };
    }
  }

  // Surface 5 requires sandbox enforced
  if (policy.requiresSandbox && sandboxEnforced !== true) {
    return { ok: false, decision: 'DENY', reason: 'SANDBOX_NOT_ENFORCED', surfaceId: policy.id, classification: policy.classification };
  }

  // Surface 1-4: broker allow is enough
  return { ok: true, decision: 'ALLOW', reason: 'BROKER_ALLOW_REQUIRED_AND_PRESENT', surfaceId: policy.id, classification: policy.classification };
}
