import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { redact } from './audit.js';
import { evaluateDelegationRequest, isProtectedPath, isPathTraversal, normalizePath, PERM_ORDER, ALLOWED_POLICY_CAPS } from './delegation-policy.mjs';

export const RECORD_SCHEMA = 'cai-delegation-record-v1';
const GENESIS = 'GENESIS';
const RECORD_TYPES = new Set(['decision_record', 'grant_record', 'execution_permission_record']);

function isPlainObject(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }
function deny(reason, details = {}) { return { ok: false, decision: 'DENY', reason, ...details }; }
function ok(result = {}) { return { ok: true, ...result }; }

function canonicalize(value) {
  if (value === null) return 'null';
  const t = typeof value;
  if (t === 'string') return JSON.stringify(value);
  if (t === 'number') {
    if (!Number.isFinite(value)) throw new Error('UNSUPPORTED_NUMBER');
    return Object.is(value, -0) ? '0' : JSON.stringify(value);
  }
  if (t === 'boolean') return value ? 'true' : 'false';
  if (Array.isArray(value)) return `[${value.map(canonicalize).join(',')}]`;
  if (isPlainObject(value)) {
    const keys = Object.keys(value).sort();
    return `{${keys.map(k => `${JSON.stringify(k)}:${canonicalize(value[k])}`).join(',')}}`;
  }
  throw new Error(`UNSUPPORTED_TYPE:${t}`);
}
function sha256(s) { return crypto.createHash('sha256').update(s).digest('hex'); }
function ensureDir(dir) { fs.mkdirSync(dir, { recursive: true }); }
function filesFor(dir) {
  return { records: path.join(dir, 'delegation-records.jsonl'), checkpoint: path.join(dir, 'delegation-records.checkpoint.json') };
}
function readJsonlLines(file) {
  if (!fs.existsSync(file)) return [];
  const raw = fs.readFileSync(file, 'utf8');
  if (raw === '') return [];
  const lines = raw.split('\n');
  if (lines.length && lines[lines.length - 1] === '') lines.pop();
  return lines;
}
function atomicWriteJson(file, obj) {
  const dir = path.dirname(file); ensureDir(dir);
  const tmp = `${file}.tmp.${process.pid}.${Date.now()}`;
  const fd = fs.openSync(tmp, 'w', 0o600);
  try { fs.writeFileSync(fd, JSON.stringify(obj, null, 2) + '\n', 'utf8'); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  fs.renameSync(tmp, file);
  const dfd = fs.openSync(dir, 'r');
  try { fs.fsyncSync(dfd); } finally { fs.closeSync(dfd); }
}
function appendLineFsync(file, line) {
  const dir = path.dirname(file); ensureDir(dir);
  const fd = fs.openSync(file, 'a', 0o600);
  try { fs.writeFileSync(fd, line + '\n', 'utf8'); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  const dfd = fs.openSync(dir, 'r');
  try { fs.fsyncSync(dfd); } finally { fs.closeSync(dfd); }
}
function looksSensitiveKey(key) {
  return /secret|token|password|passwd|credential|api.?key|private.?key|cookie|authorization|session.?id/i.test(String(key));
}
function containsSensitiveMarker(value, seen = new WeakSet()) {
  if (typeof value === 'string') return false;
  if (value && typeof value === 'object') {
    if (seen.has(value)) return false;
    seen.add(value);
    if (Array.isArray(value)) return value.some(v => containsSensitiveMarker(v, seen));
    for (const [k, v] of Object.entries(value)) {
      if (looksSensitiveKey(k) && v !== '<REDACTED>' && v !== null && v !== undefined) return true;
      if (containsSensitiveMarker(v, seen)) return true;
    }
  }
  return false;
}

export function verifyStore(dir) {
  const { records, checkpoint } = filesFor(dir);
  const result = { ok: false, status: 'UNKNOWN', reason: null, record_count: 0, last_record_id: null, last_hash: null, checkpoint_present: fs.existsSync(checkpoint), records_present: fs.existsSync(records) };
  const lines = readJsonlLines(records);
  const seenIds = new Set();
  let prev = GENESIS; let lastId = null; let lastHash = null;
  for (let i = 0; i < lines.length; i++) {
    let rec;
    try { rec = JSON.parse(lines[i]); } catch { return { ...result, status: 'BLOCKED', reason: 'CORRUPT_JSONL_LINE', corrupt_line: i + 1, record_count: i }; }
    if (!isPlainObject(rec)) return { ...result, status: 'BLOCKED', reason: 'INVALID_RECORD_TYPE', corrupt_line: i + 1, record_count: i };
    const storedHash = rec.record_hash;
    if (typeof storedHash !== 'string' || !/^[a-f0-9]{64}$/.test(storedHash)) return { ...result, status: 'BLOCKED', reason: 'MISSING_OR_INVALID_RECORD_HASH', corrupt_line: i + 1, record_count: i };
    if (rec.prev_hash !== prev) return { ...result, status: 'BLOCKED', reason: 'HASH_CHAIN_MISMATCH', corrupt_line: i + 1, record_count: i, expected_prev: prev, actual_prev: rec.prev_hash };
    const copy = { ...rec }; delete copy.record_hash;
    let computed;
    try { computed = sha256(canonicalize(copy)); } catch (e) { return { ...result, status: 'BLOCKED', reason: `CANONICALIZE_ERROR:${e.message}`, corrupt_line: i + 1, record_count: i }; }
    if (computed !== storedHash) return { ...result, status: 'BLOCKED', reason: 'RECORD_HASH_MISMATCH', corrupt_line: i + 1, record_count: i };
    const rid = rec.record_id;
    if (typeof rid !== 'string' || !rid) return { ...result, status: 'BLOCKED', reason: 'MISSING_RECORD_ID', corrupt_line: i + 1, record_count: i };
    if (seenIds.has(rid)) return { ...result, status: 'BLOCKED', reason: 'DUPLICATE_RECORD_ID', corrupt_line: i + 1, record_id: rid, record_count: i };
    seenIds.add(rid);
    prev = storedHash; lastId = rid; lastHash = storedHash;
  }
  result.record_count = lines.length; result.last_record_id = lastId; result.last_hash = lastHash;
  if (!fs.existsSync(checkpoint)) {
    if (lines.length === 0) return { ...result, ok: true, status: 'OK_EMPTY' };
    return { ...result, status: 'UNKNOWN', reason: 'CHECKPOINT_MISSING' };
  }
  let cp;
  try { cp = JSON.parse(fs.readFileSync(checkpoint, 'utf8')); } catch { return { ...result, status: 'BLOCKED', reason: 'CHECKPOINT_CORRUPT' }; }
  const raw = fs.existsSync(records) ? fs.readFileSync(records, 'utf8') : '';
  if (cp.record_count !== lines.length) return { ...result, status: 'UNKNOWN', reason: 'CHECKPOINT_COUNT_MISMATCH', checkpoint: cp };
  if ((cp.last_hash || GENESIS) !== (lastHash || GENESIS)) return { ...result, status: 'BLOCKED', reason: 'CHECKPOINT_LAST_HASH_MISMATCH', checkpoint: cp };
  if ((cp.last_record_id || null) !== (lastId || null)) return { ...result, status: 'BLOCKED', reason: 'CHECKPOINT_LAST_ID_MISMATCH', checkpoint: cp };
  if (cp.file_sha256 !== sha256(raw)) return { ...result, status: 'BLOCKED', reason: 'CHECKPOINT_FILE_HASH_MISMATCH', checkpoint: cp };
  return { ...result, ok: true, status: 'OK' };
}

export function loadRecords(dir) {
  const v = verifyStore(dir);
  if (!v.ok) return { ok: false, error: 'STORE_NOT_VERIFIED', verify: v, records: [] };
  const { records } = filesFor(dir);
  const lines = readJsonlLines(records);
  return { ok: true, verify: v, records: lines.map(l => JSON.parse(l)) };
}

function buildCheckpoint({ last_record_id, last_hash, record_count, recordsPath }) {
  const raw = fs.existsSync(recordsPath) ? fs.readFileSync(recordsPath, 'utf8') : '';
  return { schema: 'cai-delegation-checkpoint-v1', updated_at: new Date().toISOString(), last_record_id, last_hash, record_count, file_sha256: sha256(raw) };
}

function appendVerifiedRecord(dir, record) {
  ensureDir(dir);
  const v = verifyStore(dir);
  if (!v.ok) return deny('VERIFY_BEFORE_APPEND_FAILED', { verify: v });
  // duplicate ID check
  if (v.record_count > 0) {
    const loaded = loadRecords(dir);
    if (!loaded.ok) return deny('LOAD_BEFORE_APPEND_FAILED', { verify: loaded.verify });
    if (loaded.records.some(r => r.record_id === record.record_id)) return deny('DUPLICATE_RECORD_ID', { record_id: record.record_id });
  }
  const safe = redact(record);
  if (containsSensitiveMarker(safe)) return deny('SENSITIVE_VALUE_DETECTED_AFTER_REDACT');
  const prev_hash = v.last_hash || GENESIS;
  const base = { ...safe, prev_hash };
  const record_hash = sha256(canonicalize(base));
  const full = { ...base, record_hash };
  const { records, checkpoint } = filesFor(dir);
  appendLineFsync(records, JSON.stringify(full));
  atomicWriteJson(checkpoint, buildCheckpoint({ last_record_id: full.record_id, last_hash: record_hash, record_count: v.record_count + 1, recordsPath: records }));
  const post = verifyStore(dir);
  if (!post.ok) return deny('POST_APPEND_VERIFY_FAILED', { verify: post });
  return ok({ record: full, verify: post });
}

function requireString(obj, field) {
  if (typeof obj[field] !== 'string' || !obj[field].trim()) return `INVALID_${field.toUpperCase()}`;
  return null;
}

function validateScope(scope) {
  if (!isPlainObject(scope)) return 'INVALID_SCOPE';
  const keys = ['workspace_root','action','target_path','permission'];
  if (!Object.keys(scope).every(k => keys.includes(k)) || !keys.every(k => k in scope)) return 'INVALID_SCOPE_FIELDS';
  for (const k of keys) if (typeof scope[k] !== 'string' || !scope[k].trim()) return `INVALID_SCOPE_${k.toUpperCase()}`;
  if (isPathTraversal(scope.target_path) || isProtectedPath(scope.target_path)) return 'INVALID_SCOPE_TARGET_PATH';
  if (!(scope.permission in PERM_ORDER) || !ALLOWED_POLICY_CAPS.has(scope.permission)) return 'INVALID_SCOPE_PERMISSION';
  return null;
}

export function validateDecisionRecord(input) {
  if (!isPlainObject(input)) return deny('DECISION_NOT_OBJECT');
  const keys = ['decision_id','request_id','policy_id','decision','reason','scope','timestamp','source'];
  if (!Object.keys(input).every(k => keys.includes(k)) || !keys.every(k => k in input)) return deny('DECISION_UNKNOWN_OR_MISSING_FIELDS');
  for (const f of ['decision_id','request_id','policy_id','decision','reason','timestamp','source']) { const e = requireString(input, f); if (e) return deny(e); }
  if (!['ALLOW','DENY','PENDING_AUTH'].includes(input.decision)) return deny('INVALID_DECISION_VALUE');
  const se = validateScope(input.scope); if (se) return deny(se);
  if (Number.isNaN(Date.parse(input.timestamp))) return deny('INVALID_TIMESTAMP');
  return ok();
}

export function validateGrantRecord(input) {
  if (!isPlainObject(input)) return deny('GRANT_NOT_OBJECT');
  const keys = ['grant_id','decision_id','policy_id','permission_cap','allowed_paths','max_operations','issued_at','expires_at','revocation_status','revoked_at','revocation_reason'];
  if (!Object.keys(input).every(k => keys.includes(k)) || !keys.every(k => k in input)) return deny('GRANT_UNKNOWN_OR_MISSING_FIELDS');
  for (const f of ['grant_id','decision_id','policy_id','permission_cap','issued_at','expires_at','revocation_status']) { const e = requireString(input, f); if (e) return deny(e); }
  if (!(input.permission_cap in PERM_ORDER) || !ALLOWED_POLICY_CAPS.has(input.permission_cap)) return deny('GRANT_PERMISSION_ESCALATION');
  if (!Array.isArray(input.allowed_paths) || input.allowed_paths.length < 1 || input.allowed_paths.some(p => typeof p !== 'string')) return deny('INVALID_GRANTED_PATHS');
  for (const p of input.allowed_paths) { if (isPathTraversal(p) || isProtectedPath(p)) return deny('GRANT_PROTECTED_OR_TRAVERSAL_PATH', { path: p }); }
  if (!Number.isInteger(input.max_operations) || input.max_operations < 0) return deny('INVALID_MAX_OPERATIONS');
  if (Number.isNaN(Date.parse(input.issued_at))) return deny('INVALID_ISSUED_AT');
  if (Number.isNaN(Date.parse(input.expires_at))) return deny('INVALID_EXPIRES_AT');
  if (Date.parse(input.expires_at) <= Date.parse(input.issued_at)) return deny('INVALID_EXPIRY_WINDOW');
  if (!['ACTIVE','REVOKED'].includes(input.revocation_status)) return deny('INVALID_REVOCATION_STATUS');
  if (input.revoked_at !== null && (typeof input.revoked_at !== 'string' || Number.isNaN(Date.parse(input.revoked_at)))) return deny('INVALID_REVOKED_AT');
  if (input.revocation_reason !== null && typeof input.revocation_reason !== 'string') return deny('INVALID_REVOCATION_REASON');
  return ok();
}

export function validateExecutionPermissionRecord(input) {
  if (!isPlainObject(input)) return deny('PERMISSION_NOT_OBJECT');
  const keys = ['permission_id','grant_id','action','resource','operation_count','status','timestamp'];
  if (!Object.keys(input).every(k => keys.includes(k)) || !keys.every(k => k in input)) return deny('PERMISSION_UNKNOWN_OR_MISSING_FIELDS');
  for (const f of ['permission_id','grant_id','action','resource','status','timestamp']) { const e = requireString(input, f); if (e) return deny(e); }
  if (isPathTraversal(input.resource) || isProtectedPath(input.resource)) return deny('PROTECTED_OR_TRAVERSAL_RESOURCE');
  if (!Number.isInteger(input.operation_count) || input.operation_count < 1) return deny('INVALID_OPERATION_COUNT');
  if (!['ISSUED','DENIED','CONSUMED','REVOKED','EXPIRED'].includes(input.status)) return deny('INVALID_PERMISSION_STATUS');
  if (Number.isNaN(Date.parse(input.timestamp))) return deny('INVALID_TIMESTAMP');
  return ok();
}

function findById(records, field, id) { return records.find(r => r[field] === id) || null; }
function findLatestBy(records, field, id, type = null) {
  for (let i = records.length - 1; i >= 0; i--) {
    const r = records[i];
    if (r[field] === id && (type === null || r.type === type)) return r;
  }
  return null;
}

export function appendDecisionRecord(dir, input) {
  const v = validateDecisionRecord(input); if (!v.ok) return v;
  const rec = { schema: RECORD_SCHEMA, record_id: `rec:${input.decision_id}`, type: 'decision_record', ...input };
  return appendVerifiedRecord(dir, rec);
}

export function issueGrantRecord(dir, input, { nowMs = Date.now() } = {}) {
  const v = validateGrantRecord(input); if (!v.ok) return v;
  const loaded = loadRecords(dir);
  if (!loaded.ok) return deny('STORE_NOT_VERIFIED', { verify: loaded.verify });
  const records = loaded.records;
  if (records.some(r => r.grant_id === input.grant_id || r.record_id === `rec:${input.grant_id}`)) return deny('DUPLICATE_GRANT_ID', { grant_id: input.grant_id });
  const decision = findById(records, 'decision_id', input.decision_id);
  if (!decision || decision.type !== 'decision_record') return deny('DECISION_NOT_FOUND', { decision_id: input.decision_id });
  if (decision.policy_id !== input.policy_id) return deny('DECISION_POLICY_MISMATCH');
  if (decision.decision !== 'ALLOW') return deny('DECISION_NOT_ALLOW', { decision: decision.decision });
  if (decision.source === 'linux-ops-bridge' || decision.source === 'linux_ops_bridge') return deny('UNTRUSTED_BRIDGE_SOURCE');
  const scope = decision.scope;
  if (isPathTraversal(scope.target_path) || isProtectedPath(scope.target_path)) return deny('PROTECTED_OR_TRAVERSAL_SCOPE_PATH');
  if (!(input.permission_cap in PERM_ORDER) || !ALLOWED_POLICY_CAPS.has(input.permission_cap)) return deny('GRANT_PERMISSION_ESCALATION');
  if (PERM_ORDER[scope.permission] > PERM_ORDER[input.permission_cap]) return deny('SCOPE_EXCEEDS_GRANT_CAP');
  const normTarget = normalizePath(scope.target_path);
  const allowedNorm = input.allowed_paths.map(normalizePath);
  if (!normTarget || !allowedNorm.includes(normTarget)) return deny('SCOPE_PATH_NOT_IN_GRANT');
  if (Number.isNaN(Date.parse(input.expires_at)) || Date.parse(input.expires_at) <= nowMs) return deny('GRANT_EXPIRED');
  if (input.revocation_status !== 'ACTIVE') return deny('GRANT_NOT_ACTIVE');
  const rec = { schema: RECORD_SCHEMA, record_id: `rec:${input.grant_id}`, type: 'grant_record', ...input };
  return appendVerifiedRecord(dir, rec);
}

export function issueExecutionPermissionRecord(dir, input, { nowMs = Date.now() } = {}) {
  const v = validateExecutionPermissionRecord(input); if (!v.ok) return v;
  const loaded = loadRecords(dir);
  if (!loaded.ok) return deny('STORE_NOT_VERIFIED', { verify: loaded.verify });
  const records = loaded.records;
  if (records.some(r => r.permission_id === input.permission_id || r.record_id === `rec:${input.permission_id}`)) return deny('DUPLICATE_PERMISSION_ID', { permission_id: input.permission_id });
  const grant = findLatestBy(records, 'grant_id', input.grant_id, 'grant_record');
  if (!grant || grant.type !== 'grant_record') return deny('GRANT_NOT_FOUND', { grant_id: input.grant_id });
  if (grant.revocation_status !== 'ACTIVE') return deny('GRANT_REVOKED');
  if (Date.parse(grant.expires_at) <= nowMs) return deny('GRANT_EXPIRED');
  const normResource = normalizePath(input.resource);
  const allowedNorm = grant.allowed_paths.map(normalizePath);
  if (!normResource || !allowedNorm.includes(normResource)) return deny('RESOURCE_NOT_IN_GRANT');
  if (isProtectedPath(normResource) || isPathTraversal(input.resource)) return deny('PROTECTED_OR_TRAVERSAL_RESOURCE');
  const used = records.filter(r => r.type === 'execution_permission_record' && r.grant_id === input.grant_id && ['ISSUED','CONSUMED'].includes(r.status))
    .reduce((n, r) => n + (Number(r.operation_count) || 0), 0);
  if (used + input.operation_count > grant.max_operations) return deny('GRANT_OPERATION_BUDGET_EXCEEDED', { used, requested: input.operation_count, max: grant.max_operations });
  if (input.status !== 'ISSUED') return deny('PERMISSION_STATUS_MUST_BE_ISSUED');
  const rec = { schema: RECORD_SCHEMA, record_id: `rec:${input.permission_id}`, type: 'execution_permission_record', ...input };
  return appendVerifiedRecord(dir, rec);
}

export function revokeGrantRecord(dir, { record_id, grant_id, revoked_at, reason }) {
  const loaded = loadRecords(dir);
  if (!loaded.ok) return deny('STORE_NOT_VERIFIED', { verify: loaded.verify });
  const grant = findLatestBy(loaded.records, 'grant_id', grant_id, 'grant_record');
  if (!grant || grant.type !== 'grant_record') return deny('GRANT_NOT_FOUND', { grant_id });
  if (grant.revocation_status === 'REVOKED') return deny('GRANT_ALREADY_REVOKED');
  if (typeof record_id !== 'string' || !record_id) return deny('INVALID_RECORD_ID');
  if (typeof revoked_at !== 'string' || Number.isNaN(Date.parse(revoked_at))) return deny('INVALID_REVOKED_AT');
  if (typeof reason !== 'string' || !reason) return deny('INVALID_REASON');
  const base = { ...grant };
  delete base.prev_hash; delete base.record_hash; delete base.record_id;
  const rec = { ...base, schema: RECORD_SCHEMA, record_id, type: 'grant_record', revocation_status: 'REVOKED', revoked_at, revocation_reason: reason };
  return appendVerifiedRecord(dir, rec);
}

export function getRecordById(dir, recordId) {
  const loaded = loadRecords(dir);
  if (!loaded.ok) return { ok: false, error: 'STORE_NOT_VERIFIED', verify: loaded.verify };
  return { ok: true, record: loaded.records.find(r => r.record_id === recordId) || null };
}
