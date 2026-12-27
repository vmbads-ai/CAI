import { validateDelegationPolicy, evaluateDelegationRequest, isPathTraversal, isProtectedPath, normalizePath, PERM_ORDER, ALLOWED_POLICY_CAPS } from './delegation-policy.mjs';
import { verifyStore, loadRecords } from './delegation-records.mjs';

function isPlainObject(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }
function deny(reason, details = {}) { return { ok: false, decision: 'DENY', reason, ...details }; }
function pass(details = {}) { return { ok: true, decision: 'DELEGATED_ENFORCEMENT_PASS', reason: 'DELEGATED_ENFORCEMENT_PASS_BUT_DISPATCH_NOT_ACTIVATED', ...details }; }

function latestBy(records, field, id, type = null) {
  for (let i = records.length - 1; i >= 0; i--) {
    const r = records[i];
    if (r[field] === id && (type === null || r.type === type)) return r;
  }
  return null;
}

function actionToScope(actionId, params = {}) {
  if (actionId === 'dispatch.task') {
    const taskId = typeof params.task_id === 'string' ? params.task_id : '';
    if (!taskId) return null;
    return { action: 'dispatch.task', target_path: `task:${taskId}`, permission: 'P1' };
  }
  if (actionId === 'dispatch.plan_item') {
    const itemId = typeof params.item_id === 'string' ? params.item_id : '';
    if (!itemId) return null;
    return { action: 'dispatch.plan_item', target_path: `plan:${itemId}`, permission: 'P1' };
  }
  return null;
}

export function evaluateDelegatedDispatch({ policy, request, auditDir, expectedExecutionPermissionId = null, nowMs = Date.now() } = {}) {
  if (!isPlainObject(request)) return deny('REQUEST_NOT_OBJECT');
  if (typeof auditDir !== 'string' || !auditDir.trim()) return deny('AUDIT_DIR_REQUIRED');

  const store = verifyStore(auditDir);
  if (!store.ok) return deny('AUDIT_STORE_NOT_VERIFIED', { verify: store });
  if (store.status === 'OK_EMPTY' || store.record_count < 1) return deny('AUDIT_STORE_EMPTY', { verify: store });
  const loaded = loadRecords(auditDir);
  if (!loaded.ok) return deny('AUDIT_STORE_LOAD_FAILED', { verify: loaded.verify });
  const records = loaded.records;

  const pv = validateDelegationPolicy(policy, { nowMs });
  if (!pv.ok) return deny('POLICY_INVALID', { policy: pv });
  // explicit fail-closed guards (redundant with validator, defense-in-depth)
  if (policy.kill_switch !== false) return deny('KILL_SWITCH_ACTIVE');
  if (!policy.revocation || policy.revocation.revoked !== false) return deny('POLICY_REVOKED');
  if (Date.parse(policy.expiry) <= nowMs) return deny('POLICY_EXPIRED');

  const actionId = request.actionId;
  const params = isPlainObject(request.params) ? request.params : {};
  const scope = actionToScope(actionId, params);
  if (!scope) return deny('UNSUPPORTED_OR_INVALID_DISPATCH_SCOPE');

  // map dispatch request to policy evaluation request (bridge source forbidden by policy evaluator)
  const policyReq = {
    request_id: String(request.requestId || ''),
    source: String(request.source || 'controlled-dispatch'),
    action: scope.action,
    target_path: scope.target_path,
    permission: scope.permission,
    operation_count: 1,
    workspace_root: policy.scope?.workspace_root || '',
  };
  const pr = evaluateDelegationRequest({ policy, request: policyReq, nowMs, usedOperations: 0 });
  if (!pr.ok) return deny('POLICY_EVALUATION_DENIED', { policy: pr });

  // locate records
  const decisionId = request.decision_id;
  const grantId = request.grant_id;
  const permissionId = expectedExecutionPermissionId || request.permission_id;
  if (typeof decisionId !== 'string' || !decisionId) return deny('DECISION_ID_REQUIRED');
  if (typeof grantId !== 'string' || !grantId) return deny('GRANT_ID_REQUIRED');
  if (typeof permissionId !== 'string' || !permissionId) return deny('PERMISSION_ID_REQUIRED');

  const decision = latestBy(records, 'decision_id', decisionId, 'decision_record');
  if (!decision) return deny('DECISION_NOT_FOUND');
  if (decision.decision !== 'ALLOW') return deny('DECISION_NOT_ALLOW', { decision: decision.decision });
  if (decision.policy_id !== policy.policy_id) return deny('DECISION_POLICY_MISMATCH');
  if (decision.source === 'linux-ops-bridge' || decision.source === 'linux_ops_bridge') return deny('UNTRUSTED_BRIDGE_SOURCE');

  const grant = latestBy(records, 'grant_id', grantId, 'grant_record');
  if (!grant) return deny('GRANT_NOT_FOUND');
  if (grant.decision_id !== decisionId) return deny('GRANT_DECISION_MISMATCH');
  if (grant.policy_id !== policy.policy_id) return deny('GRANT_POLICY_MISMATCH');
  if (grant.revocation_status !== 'ACTIVE') return deny('GRANT_REVOKED');
  if (Date.parse(grant.expires_at) <= nowMs) return deny('GRANT_EXPIRED');
  if (!ALLOWED_POLICY_CAPS.has(grant.permission_cap) || !(grant.permission_cap in PERM_ORDER)) return deny('GRANT_PERMISSION_ESCALATION');
  if (PERM_ORDER[scope.permission] > PERM_ORDER[grant.permission_cap]) return deny('PERMISSION_EXCEEDS_CAP');

  const perm = latestBy(records, 'permission_id', permissionId, 'execution_permission_record');
  if (!perm) return deny('EXECUTION_PERMISSION_NOT_FOUND');
  if (perm.grant_id !== grantId) return deny('PERMISSION_GRANT_MISMATCH');
  if (perm.status !== 'ISSUED') return deny('PERMISSION_NOT_ISSUED', { status: perm.status });
  if (perm.action !== scope.action) return deny('PERMISSION_ACTION_MISMATCH');
  if (perm.resource !== scope.target_path) return deny('PERMISSION_RESOURCE_MISMATCH');
  if (!Number.isInteger(perm.operation_count) || perm.operation_count < 1) return deny('INVALID_PERMISSION_OPERATION_COUNT');

  // budget / replay-style check
  const used = records.filter(r => r.type === 'execution_permission_record' && r.grant_id === grantId && ['ISSUED','CONSUMED'].includes(r.status))
    .reduce((n, r) => n + (Number(r.operation_count) || 0), 0);
  if (used > grant.max_operations) return deny('GRANT_OPERATION_BUDGET_EXCEEDED', { used, max: grant.max_operations });

  // exact binding to dispatch request
  if (request.requestId && typeof decision.request_id === 'string' && decision.request_id !== request.requestId) {
    // allow if request carries explicit decision/request binding mismatch
    return deny('REQUEST_DECISION_BINDING_MISMATCH');
  }

  return pass({ policy_id: policy.policy_id, decision_id: decisionId, grant_id: grantId, permission_id: permissionId });
}
