/**
 * Shared handler-parameter validation for the backlog supervisor/executor.
 *
 * WS553 hardening goals:
 * - Handler path parameters (`test_file`, `files`, expected-hash keys) must be
 *   canonical root-relative POSIX paths before any handler reads a file.
 * - Expected hashes must be canonical SHA-256 hex strings.
 * - Misspelled/unknown handler-parameter-like fields fail closed instead of
 *   being silently dropped by plan normalization.
 * - Authorization audit context exposes the canonical handler parameter set
 *   (paths and hashes are workspace references, not secrets) deterministically.
 */
import path from 'node:path';
import crypto from 'node:crypto';

export const HANDLER_PARAM_KEYS = Object.freeze(['test_file', 'files', 'expected_hashes']);

const KNOWN_PLAN_ITEM_KEYS = new Set([
  'id', 'task_id', 'title', 'deps', 'dependencies', 'priority', 'risk', 'risk_level',
  'kind', 'handler', 'task_class', 'required_capabilities', 'required_tools',
  'required_model_capabilities', 'resource_requirements', 'acceptance',
  'acceptance_criteria', 'blocked', 'blocker_reason', 'max_retries', 'capability',
  'source', 'classification', 'description', ...HANDLER_PARAM_KEYS,
]);

function codedError(code, param, id, detail) {
  return Object.assign(new Error(code), { code, param: param || null, id: id || null, detail: detail || null });
}
function malformed(param, id, detail) {
  return codedError('MALFORMED_PLAN_ITEM_PARAM', param, id, detail);
}

export function normalizeRootRelativePath(value, param = 'path', id = null) {
  if (typeof value !== 'string') throw malformed(param, id, 'path must be a string');
  const raw = value.trim();
  if (!raw) throw malformed(param, id, 'path must not be empty');
  if (raw.includes('\0') || raw.includes('\\')) throw malformed(param, id, 'path must be POSIX without backslashes or NUL');
  if (path.posix.isAbsolute(raw) || path.win32.isAbsolute(raw) || /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(raw)) {
    throw malformed(param, id, 'path must be relative to the workspace root');
  }
  const segments = raw.split('/').filter(segment => segment !== '');
  if (raw.endsWith('/')) throw malformed(param, id, 'path must not end with a slash');
  if (segments.some(segment => segment === '..')) {
    throw malformed(param, id, 'path must not contain .. segments');
  }
  const normalized = path.posix.normalize(raw);
  if (!normalized || normalized === '.' || normalized === '..' || normalized.startsWith('../') || path.posix.isAbsolute(normalized)) {
    throw malformed(param, id, 'path escapes the workspace root');
  }
  return normalized;
}

function normalizeFiles(value, id) {
  if (!Array.isArray(value)) throw malformed('files', id, 'files must be an array');
  if (value.length === 0) throw malformed('files', id, 'files must not be empty when provided');
  const seen = new Set();
  const out = [];
  for (const file of value) {
    const normalized = normalizeRootRelativePath(file, 'files', id);
    if (!seen.has(normalized)) {
      seen.add(normalized);
      out.push(normalized);
    }
  }
  return out;
}

function normalizeExpectedHashes(value, id) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw malformed('expected_hashes', id, 'expected_hashes must be a plain object');
  }
  const sorted = {};
  const seen = new Set();
  for (const key of Object.keys(value).sort()) {
    const normalizedKey = normalizeRootRelativePath(key, 'expected_hashes', id);
    if (seen.has(normalizedKey)) throw malformed('expected_hashes', id, `duplicate normalized path: ${normalizedKey}`);
    seen.add(normalizedKey);
    const expected = value[key];
    if (typeof expected !== 'string' || !/^[a-f0-9]{64}$/i.test(expected.trim())) {
      throw malformed('expected_hashes', id, `expected hash for ${normalizedKey} must be 64 hex characters`);
    }
    sorted[normalizedKey] = expected.trim().toLowerCase();
  }
  return sorted;
}

function compactKey(key) {
  return String(key).toLowerCase().replace(/[^a-z0-9]/g, '');
}
function isUnknownHandlerParamKey(key) {
  if (KNOWN_PLAN_ITEM_KEYS.has(key)) return false;
  const compact = compactKey(key);
  if (!compact) return true;
  return compact === 'file'
    || compact === 'filepath'
    || compact === 'path'
    || compact === 'params'
    || compact === 'parameters'
    || compact === 'args'
    || compact === 'arguments'
    || compact.includes('handlerparam')
    || compact.includes('expectedhash')
    || compact.includes('testfile')
    || compact.includes('testpath')
    || compact.includes('fileslist')
    || compact === 'hash'
    || compact === 'hashes';
}

export function assertNoUnknownHandlerParams(item) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return;
  for (const key of Object.keys(item)) {
    if (isUnknownHandlerParamKey(key)) {
      throw codedError('UNKNOWN_PLAN_ITEM_PARAM', key, item.id || item.task_id || null, `unknown handler parameter: ${key}`);
    }
  }
}

export function normalizeHandlerParams(item = {}) {
  const id = item.id || item.task_id || null;
  assertNoUnknownHandlerParams({ ...item, id });
  const out = {};
  for (const key of HANDLER_PARAM_KEYS) {
    const value = item[key];
    if (value === undefined || value === null) continue;
    if (key === 'test_file') out.test_file = normalizeRootRelativePath(value, 'test_file', id);
    else if (key === 'files') out.files = normalizeFiles(value, id);
    else if (key === 'expected_hashes') out.expected_hashes = normalizeExpectedHashes(value, id);
  }
  return out;
}

function legacyCanonicalHandlerParams(item) {
  const p = {};
  if (typeof item.test_file === 'string') p.test_file = item.test_file;
  if (Array.isArray(item.files)) p.files = item.files.map(String);
  if (item.expected_hashes && typeof item.expected_hashes === 'object' && !Array.isArray(item.expected_hashes)) {
    const sorted = {};
    for (const k of Object.keys(item.expected_hashes).sort()) sorted[k] = String(item.expected_hashes[k]);
    p.expected_hashes = sorted;
  }
  return p;
}

export function canonicalHandlerParams(item = {}) {
  try {
    return normalizeHandlerParams(item);
  } catch {
    // Fingerprint/stableItem operate on already-normalized items in the
    // supervisor loop. For legacy snapshot values that no longer validate,
    // retain a deterministic legacy form so identity comparisons still fail
    // closed against a newly normalized plan instead of silently matching.
    return legacyCanonicalHandlerParams(item);
  }
}

/**
 * Executor-side validation. Only parameters relevant to the selected handler
 * are validated here; supervisor plan load applies normalizeHandlerParams to
 * all supported parameters before dispatch.
 */
export function validateExecutorHandlerParams(item = {}) {
  const handler = String(item.handler || '');
  try {
    assertNoUnknownHandlerParams(item);
    if (handler === 'hashes.verify') {
      const params = {};
      if (item.files !== undefined && item.files !== null) params.files = normalizeFiles(item.files, item.id || null);
      if (item.expected_hashes !== undefined && item.expected_hashes !== null) {
        params.expected_hashes = normalizeExpectedHashes(item.expected_hashes, item.id || null);
      }
      return { ok: true, params };
    }
    if (handler === 'node.test.file') {
      const params = {};
      if (item.test_file !== undefined && item.test_file !== null) {
        params.test_file = normalizeRootRelativePath(item.test_file, 'test_file', item.id || null);
      }
      return { ok: true, params };
    }
    return { ok: true, params: {} };
  } catch (e) {
    const reason = handler === 'node.test.file' && e?.param === 'test_file' ? 'INVALID_TEST_FILE' : 'INVALID_HANDLER_PARAM';
    return {
      ok: false,
      reason,
      param: e?.param || null,
      code: e?.code || 'MALFORMED_PLAN_ITEM_PARAM',
      detail: e?.detail || String(e?.message || e),
    };
  }
}

export function handlerParamAuditContext(item = {}) {
  const params = canonicalHandlerParams(item);
  const context = {
    handler: item.handler || null,
    param_keys: Object.keys(params),
    handler_params: params,
  };
  if (params.test_file) context.test_file = params.test_file;
  if (Array.isArray(params.files)) context.files_count = params.files.length;
  if (params.expected_hashes) {
    context.expected_hashes_count = Object.keys(params.expected_hashes).length;
    context.expected_hashes_fingerprint = crypto.createHash('sha256').update(JSON.stringify(params.expected_hashes)).digest('hex');
  }
  return context;
}
