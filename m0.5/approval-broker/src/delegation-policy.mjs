import fs from 'node:fs';
import path from 'node:path';

export const DELEGATION_SCHEMA = 'cai-delegation-policy-v1';
export const PERM_ORDER = { P0: 0, P1: 1, P2: 2, P3: 3, P4: 4, P5: 5, P6: 6, P7: 7, P8: 8, P9: 9, P10: 10 };
export const ALLOWED_POLICY_CAPS = new Set(['P0', 'P1']); // P2+ disabled by default
export const ALLOWED_STATUSES = new Set(['PROPOSED', 'ACTIVE', 'DISABLED', 'REVOKED']);
export const REQUIRED_FIELDS = [
  'policy_id','owner_ref','status','scope','allowed_paths','denied_paths','permission_cap','max_operations','expiry','revocation','kill_switch','audit_requirements'
];

const PROTECTED_PATH_PATTERNS = [
  /(^|\/)lock\.js$/,
  /(^|\/)wal\.js$/,
  /(^|\/)TASK-LEDGER\.json$/,
  /(^|\/)auth\.json$/,
  /(^|\/)\.env($|\.)/,
  /(^|\/)id_rsa($|\.|\/)/,
  /(^|\/)\.ssh\//,
  /(^|\/)secrets?(\/|$)/,
];

function isPlainObject(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }
function hasOnlyKeys(obj, keys) { return Object.keys(obj).every(k => keys.includes(k)); }

export function normalizePath(p) {
  if (typeof p !== 'string') return null;
  if (p.includes('\0')) return null;
  // reject traversal / absolute escapes by normalizing and checking segments
  const normalized = path.posix.normalize(p.replaceAll('\\', '/'));
  if (normalized.startsWith('../') || normalized === '..' || normalized.includes('/../') ) return null;
  return normalized;
}

export function isPathTraversal(p) {
  if (typeof p !== 'string') return true;
  if (p.includes('\0')) return true;
  const raw = p.replaceAll('\\', '/');
  if (raw.split('/').includes('..')) return true;
  const norm = path.posix.normalize(raw);
  return norm === '..' || norm.startsWith('../') || norm.includes('/../');
}

export function isProtectedPath(p) {
  const norm = normalizePath(p);
  if (!norm) return true;
  return PROTECTED_PATH_PATTERNS.some(re => re.test(norm));
}

function deny(reason, details = {}) { return { ok: false, decision: 'DENY', reason, ...details }; }
function allow(details = {}) { return { ok: true, decision: 'ALLOW', reason: 'POLICY_MATCH', ...details }; }

export function validateDelegationPolicy(policy, { nowMs = Date.now() } = {}) {
  if (!isPlainObject(policy)) return deny('POLICY_NOT_OBJECT');
  if (!hasOnlyKeys(policy, REQUIRED_FIELDS)) return deny('POLICY_UNKNOWN_OR_MISSING_FIELDS');

  for (const f of REQUIRED_FIELDS) if (!(f in policy)) return deny(`MISSING_FIELD:${f}`);

  if (typeof policy.policy_id !== 'string' || !policy.policy_id.trim()) return deny('INVALID_POLICY_ID');
  if (typeof policy.owner_ref !== 'string' || !policy.owner_ref.trim()) return deny('INVALID_OWNER_REF');
  if (typeof policy.status !== 'string' || !ALLOWED_STATUSES.has(policy.status)) return deny('INVALID_STATUS');

  if (!isPlainObject(policy.scope) || !hasOnlyKeys(policy.scope, ['workspace_root', 'actions'])) return deny('INVALID_SCOPE');
  if (typeof policy.scope.workspace_root !== 'string' || !policy.scope.workspace_root.trim()) return deny('INVALID_WORKSPACE_ROOT');
  if (!Array.isArray(policy.scope.actions) || policy.scope.actions.length < 1 || policy.scope.actions.some(a => typeof a !== 'string' || !a.trim())) return deny('INVALID_SCOPE_ACTIONS');

  if (!Array.isArray(policy.allowed_paths) || policy.allowed_paths.length < 1 || policy.allowed_paths.some(p => typeof p !== 'string')) return deny('INVALID_ALLOWED_PATHS');
  if (!Array.isArray(policy.denied_paths) || policy.denied_paths.some(p => typeof p !== 'string')) return deny('INVALID_DENIED_PATHS');

  for (const p of [...policy.allowed_paths, ...policy.denied_paths]) {
    if (isPathTraversal(p)) return deny('PATH_TRAVERSAL', { path: p });
    if (isProtectedPath(p)) return deny('PROTECTED_PATH', { path: p });
  }

  if (typeof policy.permission_cap !== 'string' || !(policy.permission_cap in PERM_ORDER)) return deny('INVALID_PERMISSION_CAP');
  if (!ALLOWED_POLICY_CAPS.has(policy.permission_cap)) return deny('PERMISSION_ESCALATION_CAP', { permission_cap: policy.permission_cap });

  if (!Number.isInteger(policy.max_operations) || policy.max_operations < 0) return deny('INVALID_MAX_OPERATIONS');

  if (typeof policy.expiry !== 'string' || !policy.expiry.trim()) return deny('INVALID_EXPIRY');
  const expiryMs = Date.parse(policy.expiry);
  if (!Number.isFinite(expiryMs)) return deny('INVALID_EXPIRY_FORMAT');
  if (expiryMs <= nowMs) return deny('POLICY_EXPIRED');

  if (!isPlainObject(policy.revocation) || !hasOnlyKeys(policy.revocation, ['revoked', 'revoked_at', 'reason'])) return deny('INVALID_REVOCATION');
  if (typeof policy.revocation.revoked !== 'boolean') return deny('INVALID_REVOCATION_FLAG');
  if (!('revoked_at' in policy.revocation) || !('reason' in policy.revocation)) return deny('INVALID_REVOCATION_FIELDS');
  if (policy.revocation.revoked_at !== null && typeof policy.revocation.revoked_at !== 'string') return deny('INVALID_REVOCATION_AT');
  if (policy.revocation.reason !== null && typeof policy.revocation.reason !== 'string') return deny('INVALID_REVOCATION_REASON');
  if (policy.revocation.revoked) return deny('POLICY_REVOKED');

  if (typeof policy.kill_switch !== 'boolean') return deny('INVALID_KILL_SWITCH');
  if (policy.kill_switch) return deny('KILL_SWITCH_ACTIVE');

  if (!isPlainObject(policy.audit_requirements) || !hasOnlyKeys(policy.audit_requirements, ['required', 'mode'])) return deny('INVALID_AUDIT_REQUIREMENTS');
  if (policy.audit_requirements.required !== true) return deny('AUDIT_REQUIRED_MUST_BE_TRUE');
  if (policy.audit_requirements.mode !== 'C06_HASH_CHAIN') return deny('INVALID_AUDIT_MODE');

  if (policy.status !== 'ACTIVE') return deny('POLICY_NOT_ACTIVE', { status: policy.status });

  return allow({ policy_id: policy.policy_id });
}

export function evaluateDelegationRequest({ policy, request, nowMs = Date.now(), usedOperations = 0 } = {}) {
  const pv = validateDelegationPolicy(policy, { nowMs });
  if (!pv.ok) return pv;

  if (!isPlainObject(request)) return deny('REQUEST_NOT_OBJECT');
  // exact keys allowed for request
  const reqKeys = ['request_id','source','action','target_path','permission','operation_count','workspace_root'];
  if (!hasOnlyKeys(request, reqKeys)) return deny('REQUEST_UNKNOWN_FIELDS');
  for (const k of ['request_id','source','action','target_path','permission']) {
    if (typeof request[k] !== 'string' || !request[k].trim()) return deny(`INVALID_REQUEST_${k.toUpperCase()}`);
  }
  if (typeof request.workspace_root !== 'string' || !request.workspace_root.trim()) return deny('INVALID_REQUEST_WORKSPACE_ROOT');
  if (!Number.isInteger(request.operation_count) || request.operation_count < 1) return deny('INVALID_REQUEST_OPERATION_COUNT');

  // no automatic grant from linux-ops bridge content
  if (request.source === 'linux-ops-bridge' || request.source === 'linux_ops_bridge') return deny('UNTRUSTED_BRIDGE_SOURCE');

  if (request.workspace_root !== policy.scope.workspace_root) return deny('WORKSPACE_MISMATCH');
  if (!policy.scope.actions.includes(request.action)) return deny('ACTION_NOT_ALLOWED');

  if (!(request.permission in PERM_ORDER)) return deny('INVALID_REQUEST_PERMISSION');
  if (!ALLOWED_POLICY_CAPS.has(request.permission)) return deny('PERMISSION_ESCALATION_REQUEST');
  if (PERM_ORDER[request.permission] > PERM_ORDER[policy.permission_cap]) return deny('PERMISSION_EXCEEDS_CAP');

  const target = normalizePath(request.target_path);
  if (!target || isPathTraversal(request.target_path)) return deny('PATH_TRAVERSAL');
  if (isProtectedPath(target)) return deny('PROTECTED_PATH');

  const allowedNorm = policy.allowed_paths.map(normalizePath);
  const deniedNorm = policy.denied_paths.map(normalizePath);
  if (!allowedNorm.includes(target)) return deny('PATH_NOT_ALLOWED');
  if (deniedNorm.includes(target)) return deny('PATH_DENIED');

  const totalOps = usedOperations + request.operation_count;
  if (totalOps > policy.max_operations) return deny('MAX_OPERATIONS_EXCEEDED', { usedOperations, requested: request.operation_count, max: policy.max_operations });

  return allow({ policy_id: policy.policy_id, request_id: request.request_id, action: request.action, target_path: target });
}
