const ALLOWED_REQ_SOURCES = new Set(['linux-setup']);
const ALLOWED_RES_SOURCES = new Set(['linux-ops']);
const ALLOWED_TARGET_SCOPES = new Set(['linux-ops', 'linux-setup']);
const ALLOWED_TARGET_NODES = new Set(['MacBox', 'TVBox', 'Redbox']);
const ALLOWED_RES_STATUS = new Set(['VERIFIED_OPS', 'PARTIAL_OPS', 'BLOCKED', 'NOT_TESTED']);
const FORBIDDEN_STATUS_MARKERS = ['PASS_VERIFIED', 'DONE_VERIFIED'];
const SENSITIVE_KEY_RE = /secret|token|password|passwd|credential|api.?key|private.?key|cookie|authorization|session.?id|auth\.json/i;

function isPlainObject(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }
function hasOnlyKeys(obj, keys) { return Object.keys(obj).every(k => keys.includes(k)); }
function deny(reason, details = {}) { return { ok: false, decision: 'DENY', reason, ...details }; }
function ok(details = {}) { return { ok: true, decision: 'ACCEPT_PROPOSAL', ...details }; }

function scanForSensitive(obj, seen = new WeakSet()) {
  if (typeof obj === 'string') {
    for (const m of FORBIDDEN_STATUS_MARKERS) if (obj.includes(m)) return `FORBIDDEN_STATUS_MARKER:${m}`;
    if (/auth\.json|BEGIN [A-Z ]+PRIVATE KEY|ghp_[A-Za-z0-9]|sk-[A-Za-z0-9_\-]{10,}/.test(obj)) return 'SENSITIVE_STRING_MARKER';
    return null;
  }
  if (!obj || typeof obj !== 'object') return null;
  if (seen.has(obj)) return null;
  seen.add(obj);
  if (Array.isArray(obj)) { for (const v of obj) { const r = scanForSensitive(v, seen); if (r) return r; } return null; }
  for (const [k, v] of Object.entries(obj)) {
    if (SENSITIVE_KEY_RE.test(k)) return `SENSITIVE_KEY:${k}`;
    const r = scanForSensitive(v, seen); if (r) return r;
  }
  return null;
}

export function validateBridgeRequest(input) {
  if (!isPlainObject(input)) return deny('REQUEST_NOT_OBJECT');
  const keys = ['request_id','source','target_scope','task_id','target_node','reason','constraints','expected_evidence'];
  if (!keys.every(k => k in input) || !hasOnlyKeys(input, keys)) return deny('REQUEST_UNKNOWN_OR_MISSING_FIELDS');
  for (const k of ['request_id','source','target_scope','task_id','target_node','reason']) {
    if (typeof input[k] !== 'string' || !input[k].trim()) return deny(`INVALID_${k.toUpperCase()}`);
  }
  if (!ALLOWED_REQ_SOURCES.has(input.source)) return deny('INVALID_SOURCE');
  if (input.target_scope !== 'linux-ops') return deny('INVALID_TARGET_SCOPE');
  if (!ALLOWED_TARGET_NODES.has(input.target_node)) return deny('INVALID_TARGET_NODE');
  if (!Array.isArray(input.constraints) || input.constraints.some(v => typeof v !== 'string')) return deny('INVALID_CONSTRAINTS');
  if (!Array.isArray(input.expected_evidence) || input.expected_evidence.some(v => typeof v !== 'string')) return deny('INVALID_EXPECTED_EVIDENCE');
  const sensitive = scanForSensitive(input);
  if (sensitive) return deny('SENSITIVE_OR_FORBIDDEN_MARKER', { detail: sensitive });
  // proposal only: bridge request cannot carry grant/permission/allow fields
  const forbidden = ['grant_id','permission_id','decision','allow','ALLOW','execution_permission','policy','delegation'];
  for (const f of forbidden) if (f in input) return deny('AUTHORIZATION_FIELD_FORBIDDEN');
  return ok({ kind: 'request', request_id: input.request_id, task_id: input.task_id });
}

export function validateBridgeResponse(input) {
  if (!isPlainObject(input)) return deny('RESPONSE_NOT_OBJECT');
  const keys = ['request_id','source','target_scope','task_id','honest_status','evidence','sha256_verified','next_step_for_setup'];
  if (!keys.every(k => k in input) || !hasOnlyKeys(input, keys)) return deny('RESPONSE_UNKNOWN_OR_MISSING_FIELDS');
  for (const k of ['request_id','source','target_scope','task_id','honest_status','next_step_for_setup']) {
    if (typeof input[k] !== 'string' || !input[k].trim()) return deny(`INVALID_${k.toUpperCase()}`);
  }
  if (!ALLOWED_RES_SOURCES.has(input.source)) return deny('INVALID_SOURCE');
  if (input.target_scope !== 'linux-setup') return deny('INVALID_TARGET_SCOPE');
  if (!ALLOWED_RES_STATUS.has(input.honest_status)) return deny('INVALID_HONEST_STATUS');
  if (!Array.isArray(input.evidence) || input.evidence.some(v => typeof v !== 'string')) return deny('INVALID_EVIDENCE');
  if (!isPlainObject(input.sha256_verified)) return deny('INVALID_SHA256_VERIFIED');
  const shaKeys = ['lock.js','wal.js','TASK-LEDGER.json','match'];
  if (!hasOnlyKeys(input.sha256_verified, shaKeys) || !shaKeys.every(k => k in input.sha256_verified)) return deny('INVALID_SHA256_VERIFIED_FIELDS');
  for (const k of ['lock.js','wal.js','TASK-LEDGER.json']) {
    if (typeof input.sha256_verified[k] !== 'string' || !/^[a-f0-9]{64}$/.test(input.sha256_verified[k])) return deny('INVALID_SHA256_VALUE');
  }
  if (typeof input.sha256_verified.match !== 'boolean') return deny('INVALID_SHA256_MATCH');
  const sensitive = scanForSensitive(input);
  if (sensitive) return deny('SENSITIVE_OR_FORBIDDEN_MARKER', { detail: sensitive });
  const forbidden = ['grant_id','permission_id','decision','allow','ALLOW','execution_permission','policy','delegation'];
  for (const f of forbidden) if (f in input) return deny('AUTHORIZATION_FIELD_FORBIDDEN');
  return ok({ kind: 'response', request_id: input.request_id, task_id: input.task_id, honest_status: input.honest_status });
}

export function validateBridgeEnvelope(input, { expectedKind = null } = {}) {
  if (!isPlainObject(input)) return deny('ENVELOPE_NOT_OBJECT');
  const kind = expectedKind || (input.source === 'linux-ops' ? 'response' : 'request');
  if (kind === 'request') return validateBridgeRequest(input);
  if (kind === 'response') return validateBridgeResponse(input);
  return deny('INVALID_KIND');
}

// Explicit guard: bridge content can never be used as authorization input.
export function assertBridgeNotAuthorization(input) {
  const r = validateBridgeEnvelope(input);
  if (!r.ok) return r;
  return deny('BRIDGE_IS_PROPOSAL_ONLY', { request_id: input.request_id, kind: r.kind });
}
