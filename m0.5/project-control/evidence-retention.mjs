/**
 * Evidence retention for CAI backlog runner (WS49).
 *
 * Safety model:
 * - Dry-run is the default. Pruning requires apply=true plus an explicit
 *   retention criterion supplied by the operator; this module sets no policy.
 * - Only regular files directly inside a `.cai-backlog-evidence` directory are
 *   eligible. Symlinks, directories, unreadable entries and path escapes are
 *   never pruned and make apply-mode fail closed.
 * - Artifacts referenced by backlog progress, and completion artifacts recorded
 *   in the durable completion manifest, are protected.
 * - Missing or hash-mismatched referenced evidence blocks apply-mode.
 * - Apply-mode appends an intent audit record before deletion and an outcome
 *   record afterwards.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const EVIDENCE_DIRNAME = '.cai-backlog-evidence';
export const COMPLETION_MANIFEST_NAME = 'evidence-manifest.json';
export const RETENTION_MANIFEST_NAME = 'evidence-retention-manifest.json';
export const RETENTION_AUDIT_NAME = 'evidence-retention-audit.jsonl';

const DAY_MS = 24 * 60 * 60 * 1000;

function sha256File(p) {
  return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
}
function isInside(parentReal, candidate) {
  const rel = path.relative(parentReal, candidate);
  return !!rel && rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel);
}
function toPosixRel(rootReal, abs) {
  return path.relative(rootReal, abs).split(path.sep).join('/');
}
function ensureDir(p) { fs.mkdirSync(p, { recursive: true }); }
function atomicWriteJson(p, obj) {
  ensureDir(path.dirname(p));
  const tmp = `${p}.tmp.${process.pid}.${crypto.randomUUID()}`;
  const fd = fs.openSync(tmp, 'w');
  try {
    fs.writeFileSync(fd, JSON.stringify(obj, null, 2) + '\n');
    fs.fsyncSync(fd);
  } finally {
    try { fs.closeSync(fd); } catch {}
  }
  fs.renameSync(tmp, p);
  const dfd = fs.openSync(path.dirname(p), 'r');
  try { fs.fsyncSync(dfd); } finally { try { fs.closeSync(dfd); } catch {} }
}
function appendJsonLine(p, obj) {
  ensureDir(path.dirname(p));
  const fd = fs.openSync(p, 'a');
  try {
    fs.appendFileSync(fd, JSON.stringify(obj) + '\n');
    fs.fsyncSync(fd);
  } finally {
    try { fs.closeSync(fd); } catch {}
  }
  const dfd = fs.openSync(path.dirname(p), 'r');
  try { fs.fsyncSync(dfd); } finally { try { fs.closeSync(dfd); } catch {} }
}
function readJsonStrict(p) {
  if (!fs.existsSync(p)) return { exists: false, value: null, error: null };
  try {
    return { exists: true, value: JSON.parse(fs.readFileSync(p, 'utf8')), error: null };
  } catch (e) {
    return { exists: true, value: null, error: String(e?.message || e) };
  }
}
function codedError(code, message) {
  return Object.assign(new Error(message || code), { code });
}
function normalizeNow(now) {
  if (now === undefined || now === null) return new Date();
  const d = now instanceof Date ? now : new Date(now);
  if (Number.isNaN(d.getTime())) throw codedError('INVALID_NOW', 'now must be a valid date');
  return d;
}

/**
 * Normalize an evidence reference to a POSIX path relative to rootReal.
 * Absolute paths are accepted only when they resolve inside root. Symlink
 * targets are not resolved here; scan/prune revalidate with realpath.
 */
export function normalizeEvidencePath(root, raw) {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  let rootReal;
  try { rootReal = fs.realpathSync(path.resolve(root)); } catch { return null; }
  const value = raw.trim();
  const resolved = path.resolve(rootReal, value);
  const rel = path.relative(rootReal, resolved);
  if (!rel || rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) return null;
  return rel.split(path.sep).join('/');
}

function evidencePathAndHash(entry) {
  if (typeof entry === 'string') return { path: entry, sha256: null };
  if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
    return {
      path: entry.path ?? entry.filename ?? entry.name ?? null,
      sha256: typeof entry.sha256 === 'string' ? entry.sha256 : null,
    };
  }
  return { path: null, sha256: null };
}

function validateManifestShape(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return 'manifest_not_object';
  if (!Array.isArray(value.entries)) return 'manifest_entries_not_array';
  for (const entry of value.entries) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return 'manifest_entry_not_object';
    if (typeof entry.path !== 'string' || !entry.path.trim()) return 'manifest_entry_path_invalid';
    if (!Array.isArray(entry.refs)) return 'manifest_entry_refs_not_array';
    for (const ref of entry.refs) {
      if (!ref || typeof ref !== 'object' || Array.isArray(ref)) return 'manifest_ref_not_object';
      if (typeof ref.item_id !== 'string' || !ref.item_id.trim()) return 'manifest_ref_item_invalid';
      if (typeof ref.status !== 'string' || !ref.status.trim()) return 'manifest_ref_status_invalid';
      if (typeof ref.sha256 !== 'string' || !/^[a-f0-9]{64}$/i.test(ref.sha256)) return 'manifest_ref_sha_invalid';
    }
  }
  return null;
}

function loadCompletionManifestValues(stateDirAbs) {
  const manifestPath = path.join(stateDirAbs, COMPLETION_MANIFEST_NAME);
  const read = readJsonStrict(manifestPath);
  if (!read.exists) return { exists: false, value: { version: 1, entries: [] }, issues: [], manifestPath };
  if (read.error) {
    return { exists: true, value: null, issues: [{ code: 'EVIDENCE_MANIFEST_CORRUPT', path: manifestPath, detail: read.error }], manifestPath };
  }
  const shapeError = validateManifestShape(read.value);
  if (shapeError) {
    return { exists: true, value: null, issues: [{ code: 'EVIDENCE_MANIFEST_CORRUPT', path: manifestPath, detail: shapeError }], manifestPath };
  }
  return { exists: true, value: read.value, issues: [], manifestPath };
}

export function appendCompletionManifest({ root, stateDir, itemId, evidence = [], status = 'COMPLETED', now = new Date() } = {}) {
  if (!stateDir || typeof stateDir !== 'string' || !stateDir.trim()) throw codedError('EVIDENCE_MANIFEST_STATE_DIR_REQUIRED');
  if (!itemId || typeof itemId !== 'string' || !itemId.trim()) throw codedError('EVIDENCE_MANIFEST_ITEM_REQUIRED');
  if (!Array.isArray(evidence) || evidence.length === 0) throw codedError('EVIDENCE_MANIFEST_EVIDENCE_REQUIRED');
  const stateDirAbs = path.resolve(stateDir);
  const loaded = loadCompletionManifestValues(stateDirAbs);
  if (loaded.issues.length) throw codedError('EVIDENCE_MANIFEST_CORRUPT', loaded.issues[0].detail || 'corrupt completion manifest');
  const when = normalizeNow(now).toISOString();
  const byPath = new Map();
  for (const entry of loaded.value.entries || []) {
    byPath.set(entry.path, { path: entry.path, refs: entry.refs.map(ref => ({ ...ref })) });
  }
  const recorded = [];
  for (const rawEntry of evidence) {
    const { path: rawPath, sha256 } = evidencePathAndHash(rawEntry);
    const rel = normalizeEvidencePath(root, rawPath);
    if (!rel) throw codedError('EVIDENCE_MANIFEST_PATH_OUTSIDE_ROOT', `evidence path outside root: ${String(rawPath)}`);
    if (!sha256 || !/^[a-f0-9]{64}$/i.test(sha256)) throw codedError('EVIDENCE_MANIFEST_SHA_INVALID', `invalid evidence sha256 for ${rel}`);
    const entry = byPath.get(rel) || { path: rel, refs: [] };
    const ref = { item_id: itemId, status: String(status || 'COMPLETED'), sha256: sha256.toLowerCase(), recorded_at: when };
    const existingIndex = entry.refs.findIndex(r => r.item_id === ref.item_id && r.status === ref.status && r.sha256 === ref.sha256);
    if (existingIndex >= 0) entry.refs[existingIndex] = ref;
    else entry.refs.push(ref);
    entry.refs.sort((a, b) => a.item_id.localeCompare(b.item_id) || a.recorded_at.localeCompare(b.recorded_at) || a.sha256.localeCompare(b.sha256));
    byPath.set(rel, entry);
    recorded.push(rel);
  }
  const manifest = {
    version: 1,
    updated_at: when,
    entries: [...byPath.values()].sort((a, b) => a.path.localeCompare(b.path)),
  };
  atomicWriteJson(loaded.manifestPath, manifest);
  return { ok: true, manifestPath: loaded.manifestPath, recorded };
}

function loadProgressValues(stateDirAbs) {
  const progressPath = path.join(stateDirAbs, 'backlog-progress.json');
  const read = readJsonStrict(progressPath);
  if (!read.exists) {
    return { exists: false, value: { version: 1, items: {} }, issues: [{ code: 'PROGRESS_MISSING', path: progressPath }], progressPath };
  }
  if (read.error || !read.value || typeof read.value !== 'object' || Array.isArray(read.value) || !read.value.items || typeof read.value.items !== 'object' || Array.isArray(read.value.items)) {
    return {
      exists: true,
      value: null,
      issues: [{ code: 'PROGRESS_CORRUPT', path: progressPath, detail: read.error || 'invalid progress shape' }],
      progressPath,
    };
  }
  return { exists: true, value: read.value, issues: [], progressPath };
}

function collectProgressReferences(progress, rootReal) {
  const refs = new Map();
  const invalid = [];
  for (const [itemId, item] of Object.entries(progress?.items || {})) {
    if (!item || typeof item !== 'object' || !Array.isArray(item.evidence)) continue;
    for (const rawEntry of item.evidence) {
      const { path: rawPath, sha256 } = evidencePathAndHash(rawEntry);
      const rel = normalizeEvidencePath(rootReal, rawPath);
      if (!rel) {
        invalid.push({ code: 'INVALID_EVIDENCE_REFERENCE', item_id: itemId, path: typeof rawPath === 'string' ? rawPath : null });
        continue;
      }
      const list = refs.get(rel) || [];
      list.push({
        item_id: itemId,
        status: typeof item.status === 'string' ? item.status : null,
        declared_sha256: sha256,
      });
      refs.set(rel, list);
    }
  }
  return { refs, invalid };
}

function manifestRefsByPath(manifestValue) {
  const byPath = new Map();
  for (const entry of manifestValue?.entries || []) {
    byPath.set(entry.path, entry.refs.map(ref => ({
      item_id: ref.item_id,
      status: ref.status,
      declared_sha256: ref.sha256,
      recorded_at: ref.recorded_at || null,
    })));
  }
  return byPath;
}

function isInEvidenceDir(rel) {
  return typeof rel === 'string' && rel.split('/').includes(EVIDENCE_DIRNAME);
}

function scanEvidenceDir({ rootReal, dirAbs, issues }) {
  const files = [];
  let stat;
  try {
    stat = fs.lstatSync(dirAbs);
  } catch (e) {
    if (e?.code === 'ENOENT') return files;
    issues.push({ code: 'EVIDENCE_DIR_UNREADABLE', path: dirAbs, detail: String(e?.message || e) });
    return files;
  }
  if (stat.isSymbolicLink()) {
    issues.push({ code: 'EVIDENCE_DIR_SYMLINK', path: dirAbs });
    return files;
  }
  if (!stat.isDirectory()) {
    issues.push({ code: 'EVIDENCE_DIR_NOT_DIRECTORY', path: dirAbs });
    return files;
  }
  let dirReal;
  try {
    dirReal = fs.realpathSync(dirAbs);
  } catch (e) {
    issues.push({ code: 'EVIDENCE_DIR_UNREADABLE', path: dirAbs, detail: String(e?.message || e) });
    return files;
  }
  if (!isInside(rootReal, dirReal)) {
    issues.push({ code: 'EVIDENCE_DIR_OUTSIDE_ROOT', path: dirAbs, detail: dirReal });
    return files;
  }
  let dirents;
  try {
    dirents = fs.readdirSync(dirReal, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  } catch (e) {
    issues.push({ code: 'EVIDENCE_DIR_UNREADABLE', path: dirAbs, detail: String(e?.message || e) });
    return files;
  }
  for (const dirent of dirents) {
    const abs = path.join(dirReal, dirent.name);
    const rel = toPosixRel(rootReal, abs);
    try {
      const st = fs.lstatSync(abs);
      if (st.isSymbolicLink() || dirent.isSymbolicLink()) {
        issues.push({ code: 'EVIDENCE_FILE_SYMLINK', path: rel });
        continue;
      }
      if (!st.isFile()) {
        issues.push({ code: 'EVIDENCE_ENTRY_NOT_FILE', path: rel });
        continue;
      }
      const real = fs.realpathSync(abs);
      if (path.dirname(real) !== dirReal || !isInside(rootReal, real)) {
        issues.push({ code: 'EVIDENCE_PATH_ESCAPE', path: rel, detail: real });
        continue;
      }
      files.push({
        path: rel,
        sha256: sha256File(real),
        size: st.size,
        modified_at: new Date(st.mtimeMs).toISOString(),
        _mtimeMs: st.mtimeMs,
      });
    } catch (e) {
      issues.push({ code: 'EVIDENCE_FILE_UNREADABLE', path: rel, detail: String(e?.message || e) });
    }
  }
  return files;
}

export function buildEvidenceManifest({ root, stateDir, now = new Date() } = {}) {
  if (!root || typeof root !== 'string' || !root.trim()) throw codedError('EVIDENCE_ROOT_REQUIRED');
  if (!stateDir || typeof stateDir !== 'string' || !stateDir.trim()) throw codedError('EVIDENCE_STATE_DIR_REQUIRED');
  const rootAbs = path.resolve(root);
  const rootReal = fs.realpathSync(rootAbs);
  const stateDirAbs = path.resolve(stateDir);
  const when = normalizeNow(now);
  const issues = [];

  const progressLoad = loadProgressValues(stateDirAbs);
  issues.push(...progressLoad.issues);
  const manifestLoad = loadCompletionManifestValues(stateDirAbs);
  issues.push(...manifestLoad.issues);

  const { refs: progressRefs, invalid } = collectProgressReferences(progressLoad.value || { items: {} }, rootReal);
  issues.push(...invalid);
  const manifestRefs = manifestRefsByPath(manifestLoad.value);

  const candidateDirAbsList = [];
  candidateDirAbsList.push(path.join(stateDirAbs, EVIDENCE_DIRNAME));
  candidateDirAbsList.push(path.join(rootAbs, EVIDENCE_DIRNAME));
  const uniqueDirs = [...new Set(candidateDirAbsList.map(p => path.resolve(p)))];
  const scanned = [];
  const scannedByPath = new Map();
  for (const dirAbs of uniqueDirs) {
    for (const file of scanEvidenceDir({ rootReal, dirAbs, issues })) {
      if (scannedByPath.has(file.path)) continue;
      scannedByPath.set(file.path, file);
      scanned.push(file);
    }
  }

  const allPaths = new Set([...scannedByPath.keys(), ...progressRefs.keys(), ...manifestRefs.keys()]);
  const entries = [];
  for (const rel of [...allPaths].sort()) {
    const references = progressRefs.get(rel) || [];
    const mRefs = manifestRefs.get(rel) || [];
    const inEvidenceDir = isInEvidenceDir(rel);
    const scannedFile = scannedByPath.get(rel) || null;
    const completionProtected = references.some(r => r.status === 'COMPLETED') || mRefs.some(r => r.status === 'COMPLETED');
    const referenced = references.length > 0 || mRefs.length > 0;
    const declared = [...new Set([
      ...references.map(r => r.declared_sha256).filter(Boolean),
      ...mRefs.map(r => r.declared_sha256).filter(Boolean),
    ].map(s => String(s).toLowerCase()))];
    let hashStatus = 'UNDECLARED';
    if (!scannedFile) {
      hashStatus = 'MISSING';
      if (inEvidenceDir) issues.push({ code: completionProtected ? 'MISSING_COMPLETION_ARTIFACT' : 'MISSING_REFERENCED_ARTIFACT', path: rel });
    } else if (declared.length) {
      hashStatus = declared.includes(scannedFile.sha256) && declared.every(s => s === scannedFile.sha256) ? 'OK' : 'MISMATCH';
      if (hashStatus === 'MISMATCH') issues.push({ code: 'EVIDENCE_SHA256_MISMATCH', path: rel, detail: { declared, actual: scannedFile.sha256 } });
    }
    const { _mtimeMs, ...publicFile } = scannedFile || {};
    entries.push({
      ...publicFile,
      path: rel,
      exists: scannedFile ? true : (inEvidenceDir ? false : null),
      in_evidence_dir: inEvidenceDir,
      referenced,
      protected: referenced,
      completion_protected: completionProtected,
      references,
      manifest_refs: mRefs,
      declared_sha256: declared,
      hash_status: hashStatus,
      ...(scannedFile ? { _mtimeMs } : {}),
    });
  }

  const manifest = {
    version: 1,
    generated_at: when.toISOString(),
    root: rootAbs,
    state_dir: stateDirAbs,
    entries,
    issues,
    summary: {
      scanned_files: scanned.length,
      referenced_files: entries.filter(e => e.referenced).length,
      unreferenced_files: entries.filter(e => e.exists && e.in_evidence_dir && !e.referenced).length,
      protected_files: entries.filter(e => e.protected).length,
      missing_referenced: entries.filter(e => e.exists === false).length,
      external_references: entries.filter(e => e.exists === null).length,
      issues: issues.length,
    },
  };
  return manifest;
}

function publicManifest(manifest) {
  return {
    ...manifest,
    entries: manifest.entries.map(({ _mtimeMs, ...entry }) => entry),
  };
}

export const RETENTION_POLICY_FILENAME = 'evidence-retention-policy.json';
export const DEFAULT_RETENTION_POLICY = Object.freeze({
  version: 1,
  enabled: false,
  applyRequiresExplicitCriteria: true,
  olderThanDays: null,
  maxUnreferencedBytes: null,
  maxEvidenceBytes: null,
});
const CRITERIA_FIELDS = ['olderThanMs', 'maxUnreferencedBytes', 'maxEvidenceBytes'];

function policyError(message) {
  return codedError('INVALID_RETENTION_POLICY', message);
}
function nonNegativeFiniteNumber(value, field) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) throw policyError(`${field} must be a finite number >= 0`);
  return n;
}
function nonNegativeInteger(value, field) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0) throw policyError(`${field} must be an integer >= 0`);
  return n;
}
function normalizePolicyObject(raw, source) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw policyError(`${source} policy must be an object`);
  if (raw.version !== undefined && raw.version !== 1) throw policyError(`${source} policy version must be 1`);
  const allowed = new Set(['version', 'enabled', 'applyRequiresExplicitCriteria', 'olderThanMs', 'olderThanDays', 'maxUnreferencedBytes', 'maxEvidenceBytes']);
  for (const key of Object.keys(raw)) {
    if (!allowed.has(key)) throw policyError(`${source} policy has unknown field: ${key}`);
  }
  let olderThanMs = null;
  if (raw.olderThanMs !== undefined && raw.olderThanMs !== null) olderThanMs = nonNegativeFiniteNumber(raw.olderThanMs, 'olderThanMs');
  if (raw.olderThanDays !== undefined && raw.olderThanDays !== null) {
    const daysMs = Math.round(nonNegativeFiniteNumber(raw.olderThanDays, 'olderThanDays') * DAY_MS);
    if (olderThanMs !== null && olderThanMs !== daysMs) throw policyError('olderThanMs and olderThanDays disagree');
    olderThanMs = daysMs;
  }
  return {
    version: 1,
    enabled: raw.enabled === true,
    applyRequiresExplicitCriteria: raw.applyRequiresExplicitCriteria === undefined ? true : raw.applyRequiresExplicitCriteria === true,
    olderThanMs,
    maxUnreferencedBytes: raw.maxUnreferencedBytes === undefined || raw.maxUnreferencedBytes === null
      ? null : nonNegativeInteger(raw.maxUnreferencedBytes, 'maxUnreferencedBytes'),
    maxEvidenceBytes: raw.maxEvidenceBytes === undefined || raw.maxEvidenceBytes === null
      ? null : nonNegativeInteger(raw.maxEvidenceBytes, 'maxEvidenceBytes'),
  };
}

export function normalizeRetentionPolicy(policy = {}, { source = 'inline' } = {}) {
  if (policy === null || policy === undefined) return { ...DEFAULT_RETENTION_POLICY };
  return normalizePolicyObject(policy, source);
}

export function loadRetentionPolicy({ stateDir, root, policyPath = null, now = new Date(), requireExplicitCriteria = null } = {}) {
  const stateDirAbs = stateDir ? path.resolve(stateDir) : null;
  const resolvedPolicyPath = policyPath
    ? path.resolve(policyPath)
    : (stateDirAbs ? path.join(stateDirAbs, RETENTION_POLICY_FILENAME) : null);
  const base = { ...DEFAULT_RETENTION_POLICY, policy_path: resolvedPolicyPath, policy_source: 'default-disabled' };
  if (!resolvedPolicyPath || !fs.existsSync(resolvedPolicyPath)) return { ok: true, policy: base, issues: [] };
  const read = readJsonStrict(resolvedPolicyPath);
  if (read.error) return { ok: false, policy: base, issues: [{ code: 'RETENTION_POLICY_CORRUPT', path: resolvedPolicyPath, detail: read.error }] };
  try {
    const policy = normalizePolicyObject(read.value, 'file');
    return {
      ok: true,
      policy: {
        ...policy,
        policy_path: resolvedPolicyPath,
        policy_source: 'stateDir',
        ...(requireExplicitCriteria ? { applyRequiresExplicitCriteria: true } : {}),
      },
      issues: [],
    };
  } catch (e) {
    return { ok: false, policy: base, issues: [{ code: 'RETENTION_POLICY_INVALID', path: resolvedPolicyPath, detail: String(e?.message || e) }] };
  }
}

function validateCriteria(criteria) {
  const errors = [];
  if (criteria.olderThanMs !== null && criteria.olderThanMs !== undefined) {
    if (!Number.isFinite(Number(criteria.olderThanMs)) || Number(criteria.olderThanMs) < 0) errors.push('olderThanMs must be a finite number >= 0');
  }
  for (const field of ['maxUnreferencedBytes', 'maxEvidenceBytes']) {
    if (criteria[field] !== null && criteria[field] !== undefined) {
      if (!Number.isInteger(Number(criteria[field])) || Number(criteria[field]) < 0) errors.push(`${field} must be an integer >= 0`);
    }
  }
  return errors;
}
function normalizeCriteriaInput(criteria = {}) {
  const out = { olderThanMs: null, maxUnreferencedBytes: null, maxEvidenceBytes: null };
  for (const field of CRITERIA_FIELDS) {
    if (criteria[field] !== undefined && criteria[field] !== null) out[field] = Number(criteria[field]);
  }
  return out;
}
function criteriaProvided(criteria) {
  return CRITERIA_FIELDS.some(field => criteria[field] !== null && criteria[field] !== undefined);
}
function criteriaEqual(a, b) {
  return CRITERIA_FIELDS.every(field => (a[field] ?? null) === (b[field] ?? null));
}
function resolveRetentionCriteria({ policy, explicitCriteria }) {
  const explicit = normalizeCriteriaInput(explicitCriteria || {});
  const ifProvided = {};
  const fromPolicy = {};
  for (const field of CRITERIA_FIELDS) {
    if (explicit[field] !== null) ifProvided[field] = explicit[field];
    if (policy?.[field] !== null && policy?.[field] !== undefined) fromPolicy[field] = policy[field];
  }
  const effective = { olderThanMs: null, maxUnreferencedBytes: null, maxEvidenceBytes: null, ...fromPolicy, ...ifProvided };
  return {
    effective,
    explicit,
    fromPolicy,
    explicitProvided: criteriaProvided(explicit),
    policyProvided: criteriaProvided(fromPolicy),
  };
}

function evidenceTotals(manifest) {
  const inDir = manifest.entries.filter(e => e.exists === true && e.in_evidence_dir);
  const unreferenced = inDir.filter(e => !e.referenced && !e.protected);
  return {
    totalEvidenceBytes: inDir.reduce((sum, e) => sum + (e.size || 0), 0),
    totalUnreferencedBytes: unreferenced.reduce((sum, e) => sum + (e.size || 0), 0),
    unreferencedOldestFirst: [...unreferenced].sort((a, b) => (a._mtimeMs - b._mtimeMs) || a.path.localeCompare(b.path)),
  };
}

function selectPruneCandidates(manifest, { nowMs, olderThanMs, maxUnreferencedBytes, maxEvidenceBytes }) {
  let eligible = manifest.entries.filter(e => e.exists === true && e.in_evidence_dir && !e.referenced && !e.protected);
  if (olderThanMs !== null && olderThanMs !== undefined) {
    eligible = eligible.filter(e => Number.isFinite(e._mtimeMs) && (nowMs - e._mtimeMs) >= Number(olderThanMs));
  }
  eligible.sort((a, b) => (a._mtimeMs - b._mtimeMs) || a.path.localeCompare(b.path));
  const hasUnreferencedCap = maxUnreferencedBytes !== null && maxUnreferencedBytes !== undefined;
  const hasEvidenceCap = maxEvidenceBytes !== null && maxEvidenceBytes !== undefined;
  // Age-only selection keeps every age-eligible entry (historic WS49
  // behaviour). Size caps narrow that set oldest-first.
  const selected = new Set(!hasUnreferencedCap && !hasEvidenceCap ? eligible : []);
  const pickOldestUntil = (pool, total, cap) => {
    let remaining = total;
    for (const entry of pool) {
      if (remaining <= cap) break;
      if (selected.has(entry)) continue;
      selected.add(entry);
      remaining -= entry.size || 0;
    }
    return remaining;
  };
  if (maxUnreferencedBytes !== null && maxUnreferencedBytes !== undefined) {
    pickOldestUntil(eligible, eligible.reduce((sum, e) => sum + (e.size || 0), 0), Number(maxUnreferencedBytes));
  }
  if (maxEvidenceBytes !== null && maxEvidenceBytes !== undefined) {
    const cap = Number(maxEvidenceBytes);
    const totalAfterUnreferenced = manifest.entries
      .filter(e => e.exists === true && e.in_evidence_dir)
      .reduce((sum, e) => sum + (e.size || 0), 0) - [...selected].reduce((sum, e) => sum + (e.size || 0), 0);
    pickOldestUntil(eligible, totalAfterUnreferenced, cap);
  }
  // Preserve oldest-first order in the returned candidate list.
  return eligible.filter(e => selected.has(e));
}

function candidatePublic(entry) {
  const { _mtimeMs, ...rest } = entry;
  return rest;
}

export function runEvidenceRetention({
  root,
  stateDir,
  apply = false,
  olderThanMs = null,
  maxUnreferencedBytes = null,
  maxEvidenceBytes = null,
  policy = null,
  policyPath = null,
  requireExplicitCriteria = null,
  now = new Date(),
  writeManifest = false,
} = {}) {
  let rootAbs;
  let stateDirAbs;
  let manifest;
  try {
    rootAbs = path.resolve(root);
    stateDirAbs = path.resolve(stateDir);
    manifest = buildEvidenceManifest({ root: rootAbs, stateDir: stateDirAbs, now });
  } catch (e) {
    return {
      ok: false,
      reason: 'EVIDENCE_RETENTION_SCAN_FAILED',
      error: String(e?.message || e),
      mode: apply ? 'apply' : 'dry-run',
      policy: null,
      criteria: null,
      candidates: [],
      deleted: [],
      skipped: [],
      issues: [{ code: e?.code || 'EVIDENCE_RETENTION_SCAN_FAILED', detail: String(e?.message || e) }],
    };
  }

  const when = normalizeNow(now);
  let policyLoad;
  if (policy !== null && policy !== undefined) {
    try {
      const normalized = normalizePolicyObject(policy, 'inline');
      policyLoad = {
        ok: true,
        policy: {
          ...normalized,
          policy_path: null,
          policy_source: 'inline',
          ...(requireExplicitCriteria ? { applyRequiresExplicitCriteria: true } : {}),
        },
        issues: [],
      };
    } catch (e) {
      policyLoad = {
        ok: false,
        policy: { ...DEFAULT_RETENTION_POLICY, policy_path: null, policy_source: 'inline-invalid' },
        issues: [{ code: 'RETENTION_POLICY_INVALID', detail: String(e?.message || e) }],
      };
    }
  } else {
    policyLoad = loadRetentionPolicy({ stateDir: stateDirAbs, root: rootAbs, policyPath, requireExplicitCriteria });
  }
  const effectivePolicy = policyLoad.policy;
  const explicitCriteria = normalizeCriteriaInput({ olderThanMs, maxUnreferencedBytes, maxEvidenceBytes });
  const resolved = resolveRetentionCriteria({ policy: effectivePolicy, explicitCriteria });
  const criteria = resolved.effective;
  const criteriaErrors = validateCriteria(criteria);
  const totals = evidenceTotals(manifest);
  const candidatesInternal = criteriaErrors.length || !policyLoad.ok ? [] : selectPruneCandidates(manifest, { nowMs: when.getTime(), ...criteria });
  const policyAuditSummary = {
    enabled: effectivePolicy.enabled === true,
    applyRequiresExplicitCriteria: effectivePolicy.applyRequiresExplicitCriteria === true,
    policy_source: effectivePolicy.policy_source || 'default-disabled',
    policy_path: effectivePolicy.policy_path || null,
    olderThanMs: effectivePolicy.olderThanMs ?? null,
    maxUnreferencedBytes: effectivePolicy.maxUnreferencedBytes ?? null,
    maxEvidenceBytes: effectivePolicy.maxEvidenceBytes ?? null,
  };
  const result = {
    ok: manifest.issues.length === 0 && policyLoad.ok && criteriaErrors.length === 0,
    reason: null,
    mode: apply ? 'apply' : 'dry-run',
    root: rootAbs,
    stateDir: stateDirAbs,
    policy: effectivePolicy,
    policy_load_ok: policyLoad.ok,
    criteria,
    criteria_explicit: resolved.explicit,
    criteria_from_policy: resolved.fromPolicy,
    criteria_provided_explicit: resolved.explicitProvided,
    criteria_provided_policy: resolved.policyProvided,
    totals: {
      total_evidence_bytes: totals.totalEvidenceBytes,
      total_unreferenced_bytes: totals.totalUnreferencedBytes,
      unreferenced_oldest_first: totals.unreferencedOldestFirst.map(e => e.path),
    },
    manifest: publicManifest(manifest),
    candidates: candidatesInternal.map(candidatePublic),
    deleted: [],
    skipped: [],
    issues: [...manifest.issues, ...policyLoad.issues],
    auditPath: path.join(stateDirAbs, RETENTION_AUDIT_NAME),
    auditRecorded: false,
    retentionManifestPath: path.join(stateDirAbs, RETENTION_MANIFEST_NAME),
  };

  if (criteriaErrors.length) {
    result.reason = 'INVALID_RETENTION_CRITERIA';
    result.criteriaErrors = criteriaErrors;
    return result;
  }
  if (!apply) {
    if (writeManifest) {
      atomicWriteJson(result.retentionManifestPath, result.manifest);
      result.retentionManifestWritten = true;
    }
    if (!policyLoad.ok) result.reason = 'RETENTION_POLICY_INVALID';
    else if (manifest.issues.length) result.reason = 'EVIDENCE_INTEGRITY_ISSUES';
    return result;
  }

  // WS555: prune is disabled unless a policy file/inline policy explicitly
  // enables it. Explicit-criteria requirement is checked first so the historic
  // WS49 CLI behaviour (apply without criteria => RETENTION_CRITERIA_REQUIRED)
  // is preserved; the default disabled policy then blocks criteria-only apply.
  if (effectivePolicy.applyRequiresExplicitCriteria && !resolved.explicitProvided) {
    result.ok = false;
    result.reason = 'RETENTION_CRITERIA_REQUIRED';
    return result;
  }
  if (effectivePolicy.enabled !== true) {
    result.ok = false;
    result.reason = 'RETENTION_POLICY_DISABLED';
    return result;
  }
  if (!criteriaProvided(criteria)) {
    result.ok = false;
    result.reason = 'RETENTION_CRITERIA_REQUIRED';
    return result;
  }
  if (!policyLoad.ok) {
    result.ok = false;
    result.reason = 'RETENTION_POLICY_INVALID';
    return result;
  }
  if (manifest.issues.length) {
    result.ok = false;
    result.reason = 'EVIDENCE_INTEGRITY_ISSUES';
    return result;
  }

  const auditPath = result.auditPath;
  try {
    atomicWriteJson(result.retentionManifestPath, result.manifest);
    result.retentionManifestWritten = true;
    appendJsonLine(auditPath, {
      ts: when.toISOString(),
      event: 'EVIDENCE_RETENTION_PRUNE_INTENT',
      mode: 'apply',
      criteria,
      criteria_explicit: resolved.explicit,
      criteria_from_policy: resolved.fromPolicy,
      policy: policyAuditSummary,
      totals_before: result.totals,
      candidates: candidatesInternal.map(e => ({ path: e.path, sha256: e.sha256, size: e.size, modified_at: e.modified_at })),
    });
    result.auditRecorded = true;
  } catch (e) {
    result.ok = false;
    result.reason = 'EVIDENCE_RETENTION_AUDIT_FAILED';
    result.skipped = candidatesInternal.map(e => ({ path: e.path, reason: 'AUDIT_WRITE_FAILED' }));
    result.issues = [...manifest.issues, { code: 'EVIDENCE_RETENTION_AUDIT_FAILED', detail: String(e?.message || e) }];
    return result;
  }

  for (const candidate of candidatesInternal) {
    const rel = candidate.path;
    try {
      const fresh = buildEvidenceManifest({ root: rootAbs, stateDir: stateDirAbs, now: when });
      if (fresh.issues.length) {
        result.skipped.push({ path: rel, reason: 'EVIDENCE_INTEGRITY_CHANGED' });
        for (const remaining of candidatesInternal.slice(candidatesInternal.indexOf(candidate) + 1)) {
          result.skipped.push({ path: remaining.path, reason: 'EVIDENCE_INTEGRITY_CHANGED' });
        }
        break;
      }
      const freshEntry = fresh.entries.find(e => e.path === rel);
      if (!freshEntry || freshEntry.exists !== true || freshEntry.referenced || freshEntry.protected) {
        result.skipped.push({ path: rel, reason: 'REFERENCED_OR_NOT_FOUND' });
        continue;
      }
      if (criteria.olderThanMs !== null && criteria.olderThanMs !== undefined) {
        if (!Number.isFinite(freshEntry._mtimeMs) || (when.getTime() - freshEntry._mtimeMs) < criteria.olderThanMs) {
          result.skipped.push({ path: rel, reason: 'CRITERIA_NOT_MET' });
          continue;
        }
      }
      const abs = path.resolve(rootAbs, ...rel.split('/'));
      const st = fs.lstatSync(abs);
      if (st.isSymbolicLink() || !st.isFile()) {
        result.skipped.push({ path: rel, reason: 'NOT_REGULAR_FILE' });
        continue;
      }
      const real = fs.realpathSync(abs);
      const rootReal = fs.realpathSync(rootAbs);
      if (!isInside(rootReal, real) || !isInEvidenceDir(toPosixRel(rootReal, real)) || path.basename(path.dirname(real)) !== EVIDENCE_DIRNAME) {
        result.skipped.push({ path: rel, reason: 'PATH_ESCAPE' });
        continue;
      }
      if (sha256File(real) !== candidate.sha256) {
        result.skipped.push({ path: rel, reason: 'HASH_CHANGED' });
        continue;
      }
      fs.unlinkSync(abs);
      const dfd = fs.openSync(path.dirname(abs), 'r');
      try { fs.fsyncSync(dfd); } finally { try { fs.closeSync(dfd); } catch {} }
      result.deleted.push(rel);
    } catch (e) {
      result.skipped.push({ path: rel, reason: `PRUNE_FAILED:${e?.code || 'ERROR'}` });
    }
  }

  try {
    appendJsonLine(auditPath, {
      ts: new Date().toISOString(),
      event: 'EVIDENCE_RETENTION_PRUNE_RESULT',
      mode: 'apply',
      criteria,
      criteria_explicit: resolved.explicit,
      criteria_from_policy: resolved.fromPolicy,
      policy: policyAuditSummary,
      totals_before: result.totals,
      deleted: result.deleted,
      skipped: result.skipped,
    });
    result.auditRecorded = true;
  } catch (e) {
    result.ok = false;
    result.reason = 'EVIDENCE_RETENTION_AUDIT_FAILED';
    result.issues = [...manifest.issues, { code: 'EVIDENCE_RETENTION_AUDIT_FAILED', detail: String(e?.message || e) }];
    return result;
  }
  result.ok = result.skipped.length === 0;
  result.reason = result.ok ? null : 'PRUNE_SKIPPED';
  return result;
}

export function olderThanDaysToMs(days) {
  const n = Number(days);
  if (!Number.isFinite(n) || n < 0) throw codedError('INVALID_RETENTION_CRITERIA', 'days must be finite >= 0');
  return Math.round(n * DAY_MS);
}
