import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { canonical, hmacSha256Hex, safeEqualHex } from '../lib/canonical-hmac.mjs';

export const REDBOX_INTAKE_VERSION = 'redbox-intake-v1';
export const REDBOX_REQUEST_TYPE = 'REDBOX_TASK_REQUEST';
export const ALLOWED_TASK_CLASSES = new Set(['LIGHT','VERY_LIGHT','MEDIUM','HEAVY','UNKNOWN']);
export const SAFE_DEFAULT_TASK_CLASSES = new Set(['LIGHT','VERY_LIGHT']);

function nowIso() { return new Date().toISOString(); }
function isObj(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }
function isNonEmptyString(v, max = 512) { return typeof v === 'string' && v.trim().length > 0 && v.length <= max; }

export function redactSecrets(value, seen = new WeakSet()) {
  if (typeof value === 'string') {
    return value
      .replace(/(sk-[A-Za-z0-9_\-]{10,})/g, '<REDACTED>')
      .replace(/(gsk_[A-Za-z0-9_\-]{10,})/g, '<REDACTED>')
      .replace(/(Bearer\s+)[A-Za-z0-9._\-]{10,}/gi, '$1<REDACTED>')
      .replace(/(ghp_[A-Za-z0-9]{20,})/g, '<REDACTED>');
  }
  if (value && typeof value === 'object') {
    if (seen.has(value)) return '<CIRCULAR>';
    seen.add(value);
    if (Array.isArray(value)) return value.map(v => redactSecrets(v, seen));
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (/secret|token|password|passwd|credential|api.?key|private.?key|cookie|authorization/i.test(k)) out[k] = '<REDACTED>';
      else out[k] = redactSecrets(v, seen);
    }
    return out;
  }
  return value;
}

export function signRedboxRequest(body, secret) {
  if (!isObj(body)) throw new Error('BAD_BODY');
  const { signature, ...unsigned } = body;
  const msg = canonical(unsigned);
  const mac = hmacSha256Hex(secret, msg);
  return { ...unsigned, signature: mac };
}

export function verifyRedboxRequest(env, secret) {
  if (!isObj(env)) return { ok: false, reason: 'BAD_ENVELOPE' };
  const { signature, ...unsigned } = env;
  if (typeof signature !== 'string' || !/^[a-f0-9]{64}$/i.test(signature)) return { ok: false, reason: 'BAD_SIGNATURE' };
  const msg = canonical(unsigned);
  const expected = hmacSha256Hex(secret, msg);
  if (!safeEqualHex(expected, signature)) return { ok: false, reason: 'SIGNATURE_MISMATCH' };
  return { ok: true, unsigned };
}

export function validateRedboxIntake(env, {
  now = () => Date.now(),
  maxClockSkewMs = 5 * 60 * 1000,
  maxTtlMs = 30 * 60 * 1000,
  allowedTaskClasses = SAFE_DEFAULT_TASK_CLASSES,
  requireWorkspaceHint = false,
} = {}) {
  const errors = [];
  if (!isObj(env)) return { ok: false, status: 'REJECTED', reason: 'BAD_ENVELOPE', errors: ['BAD_ENVELOPE'] };

  const { signature, ...u } = env;
  if (u.v !== 1) errors.push('BAD_VERSION');
  if (u.type !== REDBOX_REQUEST_TYPE) errors.push('BAD_TYPE');
  if (!isNonEmptyString(u.request_id, 128)) errors.push('BAD_REQUEST_ID');
  if (!isNonEmptyString(u.ts, 64)) errors.push('BAD_TS');
  if (!isNonEmptyString(u.expires_at, 64)) errors.push('BAD_EXPIRES_AT');

  if (!isObj(u.source)) errors.push('BAD_SOURCE');
  else {
    if (u.source.device !== 'redbox') errors.push('SOURCE_DEVICE_NOT_REDBOX');
    if (!isNonEmptyString(u.source.app, 64)) errors.push('BAD_SOURCE_APP');
    if (!isNonEmptyString(u.source.version, 64)) errors.push('BAD_SOURCE_VERSION');
    if (!isNonEmptyString(u.source.instance, 128)) errors.push('BAD_SOURCE_INSTANCE');
  }

  if (!isObj(u.requester)) errors.push('BAD_REQUESTER');
  else {
    if (!isNonEmptyString(u.requester.operator_id, 128)) errors.push('BAD_OPERATOR_ID');
    if (!isNonEmptyString(u.requester.session_id, 128)) errors.push('BAD_SESSION_ID');
  }

  if (!isObj(u.task)) errors.push('BAD_TASK');
  else {
    if (!isNonEmptyString(u.task.title, 200)) errors.push('BAD_TASK_TITLE');
    if (!isNonEmptyString(u.task.description, 4000)) errors.push('BAD_TASK_DESCRIPTION');
    if (!isNonEmptyString(u.task.acceptance_criteria, 4000)) errors.push('BAD_ACCEPTANCE_CRITERIA');
    const tc = String(u.task.task_class || 'UNKNOWN').toUpperCase();
    if (!ALLOWED_TASK_CLASSES.has(tc)) errors.push('BAD_TASK_CLASS');
    else if (!allowedTaskClasses.has(tc)) errors.push('TASK_CLASS_NOT_ALLOWED');
    if (requireWorkspaceHint && !isNonEmptyString(u.task.workspace_hint || '', 512)) errors.push('MISSING_WORKSPACE_HINT');
    if (u.task.workspace_hint && !isNonEmptyString(u.task.workspace_hint, 512)) errors.push('BAD_WORKSPACE_HINT');
  }

  if (typeof u.sensitive !== 'boolean') errors.push('BAD_SENSITIVE_FLAG');

  const tsMs = Date.parse(u.ts);
  const expMs = Date.parse(u.expires_at);
  if (!Number.isFinite(tsMs)) errors.push('BAD_TS_PARSE');
  if (!Number.isFinite(expMs)) errors.push('BAD_EXPIRES_PARSE');
  const n = now();
  if (Number.isFinite(expMs) && expMs < n - maxClockSkewMs) errors.push('EXPIRED');
  if (Number.isFinite(tsMs) && tsMs > n + maxClockSkewMs) errors.push('TS_IN_FUTURE');
  if (Number.isFinite(tsMs) && Number.isFinite(expMs) && expMs - tsMs > maxTtlMs) errors.push('TTL_TOO_LONG');
  if (Number.isFinite(tsMs) && Number.isFinite(expMs) && expMs < tsMs) errors.push('EXPIRES_BEFORE_TS');

  if (errors.length > 0) {
    const status = errors.includes('EXPIRED') ? 'REJECTED' : 'REJECTED';
    return { ok: false, status, reason: errors[0], errors };
  }
  return { ok: true, status: 'VALID', errors: [] };
}

export function evaluateRedboxIntake(env, secret, opts = {}) {
  const audit = {
    at: nowIso(),
    type: 'REDBOX_INTAKE',
    request_id: env?.request_id || null,
    source: env?.source ? redactSecrets(env.source) : null,
    status: 'UNKNOWN',
    reason: null,
    errors: [],
  };

  if (!secret) {
    audit.status = 'REJECTED'; audit.reason = 'MISSING_SECRET'; audit.errors = ['MISSING_SECRET'];
    return { ok: false, status: 'REJECTED', reason: 'MISSING_SECRET', errors: ['MISSING_SECRET'], audit };
  }

  const v = verifyRedboxRequest(env, secret);
  if (!v.ok) {
    audit.status = 'REJECTED'; audit.reason = v.reason; audit.errors = [v.reason];
    return { ok: false, status: 'REJECTED', reason: v.reason, errors: [v.reason], audit };
  }

  const val = validateRedboxIntake(env, opts);
  if (!val.ok) {
    audit.status = val.status; audit.reason = val.reason; audit.errors = val.errors;
    return { ok: false, status: val.status, reason: val.reason, errors: val.errors, audit };
  }

  const sensitive = env.sensitive === true;
  const tc = String(env.task.task_class || 'UNKNOWN').toUpperCase();
  if (tc === 'UNKNOWN') {
    audit.status = 'REJECTED'; audit.reason = 'TASK_CLASS_UNKNOWN'; audit.errors = ['TASK_CLASS_UNKNOWN'];
    return { ok: false, status: 'REJECTED', reason: 'TASK_CLASS_UNKNOWN', errors: ['TASK_CLASS_UNKNOWN'], audit };
  }

  const intake = {
    version: REDBOX_INTAKE_VERSION,
    request_id: env.request_id,
    received_at: nowIso(),
    source: redactSecrets(env.source),
    requester: redactSecrets(env.requester),
    task: {
      title: env.task.title,
      description: env.task.description,
      task_class: tc,
      acceptance_criteria: env.task.acceptance_criteria,
      workspace_hint: env.task.workspace_hint || null,
    },
    sensitive,
    decision: sensitive ? 'BLOCKED_APPROVAL_REQUIRED' : 'ACCEPTED_FOR_REVIEW',
    next_step: sensitive
      ? 'CREATE_APPROVAL_REQUEST_BEFORE_EXECUTION'
      : 'COORDINATOR_REVIEW_AND_TASKBOARD_INTAKE',
    guardrails: {
      canonical_ledger_write: 'DENIED',
      auto_approve: 'DENIED',
      root_executor: 'DENIED',
      bypass_quota_lock_wal_audit: 'DENIED',
    },
  };

  audit.status = intake.decision;
  audit.reason = null;
  audit.errors = [];
  return { ok: true, status: intake.decision, intake, audit };
}

export function appendAuditJsonl(auditPath, record) {
  fs.mkdirSync(path.dirname(auditPath), { recursive: true });
  const safe = redactSecrets(record);
  fs.appendFileSync(auditPath, JSON.stringify(safe) + '\n', 'utf8');
  return safe;
}

export function loadSecret(secretPath) {
  const buf = fs.readFileSync(secretPath);
  if (buf.length < 32) throw new Error('SECRET_TOO_SHORT');
  return buf;
}

// CLI
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  const args = process.argv.slice(2);
  const get = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
  const inPath = get('--in');
  const secretPath = get('--secret');
  const outPath = get('--out');
  const auditPath = get('--audit');
  if (!inPath || !secretPath) {
    console.error('Usage: node adapter.mjs --in <request.json> --secret <secret-file> [--out <result.json>] [--audit <audit.jsonl>]');
    process.exit(2);
  }
  try {
    const env = JSON.parse(fs.readFileSync(inPath, 'utf8'));
    const secret = loadSecret(secretPath);
    const result = evaluateRedboxIntake(env, secret);
    if (auditPath) appendAuditJsonl(auditPath, result.audit);
    const safe = redactSecrets(result);
    const text = JSON.stringify(safe, null, 2);
    if (outPath) fs.writeFileSync(outPath, text);
    else console.log(text);
    process.exit(result.ok ? 0 : 1);
  } catch (e) {
    console.error(JSON.stringify({ ok: false, status: 'UNKNOWN', reason: 'CLI_ERROR', error: String(e?.message || e) }));
    process.exit(1);
  }
}
