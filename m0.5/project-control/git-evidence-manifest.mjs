#!/usr/bin/env node
// WS762: offline Git/PR/CI evidence manifest (schema
// cai-git-evidence-manifest-v1). Reads only local git state (no network, no
// credential, no env dump): head SHA, branch (fallback GITHUB_HEAD_REF when
// detached, as in CI pull_request checkouts), clean/dirty + changed file
// names only (secret-like names redacted), divergence vs origin/master when
// that ref exists locally, tracked-file census, Protected Trio sha256 hashes
// only. PR/CI fields are operator-supplied and enum-validated; this tool does
// not query GitHub, so it never invents PR/CI state. manifest_sha256 is the
// sha256 of the canonical JSON of the manifest without that field itself.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const MANIFEST_SCHEMA = 'cai-git-evidence-manifest-v1';
export const CI_STATUSES = Object.freeze(['pass', 'fail', 'pending', 'unknown']);
export const PROTECTED_TRIO = Object.freeze([
  'm0.5/project-control/TASK-LEDGER.json',
  'm0.5/approval-broker/src/lock.js',
  'm0.5/approval-broker/src/wal.js',
]);
const MAX_MANIFEST_BYTES = 1024 * 1024;
const MAX_CHANGED_FILES = 500;
const SHA_RE = /^[a-f0-9]{40}([a-f0-9]{24})?$/;
const SHA256_RE = /^[a-f0-9]{64}$/;
const BRANCH_RE = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,199}$/;
const SECRET_NAME = /(^|\/)(\.env(\..*)?|id_(rsa|ed25519|ecdsa)(\..*)?|.*(secret|token|credential|passwd|password|api[_-]?key|private[_-]?key).*)(\.(pem|key|p12|pfx))?$/i;

export function isSecretLikePath(p) {
  return typeof p === 'string' && (SECRET_NAME.test(p) || /\.(pem|key|p12|pfx)$/i.test(p));
}
export function redactPath(p) {
  return isSecretLikePath(p) ? '[redacted]' : p;
}

export function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(',')}}`;
}
export function manifestHash(manifest) {
  const { manifest_sha256, ...rest } = manifest;
  return crypto.createHash('sha256').update(canonicalJson(rest)).digest('hex');
}

function invalid(field, value) {
  const e = new Error(`INVALID_OPERATOR_FIELD:${field}=${String(value).slice(0, 64)}`);
  e.code = 'INVALID_OPERATOR_FIELD';
  return e;
}
export function validateOperator({ pr = null, ciRun = null, ciNode18 = null, ciNode26 = null } = {}) {
  const out = { pr: null, ci_run: null, ci_node18: null, ci_node26: null };
  if (pr !== null && pr !== undefined && pr !== '') {
    const n = Number(pr);
    if (!Number.isInteger(n) || n < 1 || n > 999999999 || String(pr).trim() !== String(n)) throw invalid('pr', pr);
    out.pr = n;
  }
  if (ciRun !== null && ciRun !== undefined && ciRun !== '') {
    const s = String(ciRun).trim();
    if (!/^[0-9]{1,20}$/.test(s)) throw invalid('ci-run', ciRun);
    out.ci_run = s;
  }
  for (const [field, value, key] of [['ci-node18', ciNode18, 'ci_node18'], ['ci-node26', ciNode26, 'ci_node26']]) {
    if (value === null || value === undefined || value === '') continue;
    if (!CI_STATUSES.includes(value)) throw invalid(field, value);
    out[key] = value;
  }
  return out;
}

function git(repoRoot, args, { allowFail = false } = {}) {
  try {
    return execFileSync('git', ['-C', repoRoot, ...args], {
      encoding: 'utf8',
      maxBuffer: 32 * 1024 * 1024,
      env: { PATH: process.env.PATH || '/usr/bin:/bin', HOME: process.env.HOME || '', GIT_TERMINAL_PROMPT: '0' },
    });
  } catch (e) {
    if (allowFail) return null;
    const err = new Error(`GIT_FAILED:${args[0]}:${String(e.stderr || e.message).slice(0, 200)}`);
    err.code = 'GIT_FAILED';
    throw err;
  }
}

function hashFileSync(file) {
  const hash = crypto.createHash('sha256');
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.alloc(64 * 1024);
    let n;
    while ((n = fs.readSync(fd, buf, 0, buf.length, null)) > 0) hash.update(buf.subarray(0, n));
  } finally { fs.closeSync(fd); }
  return hash.digest('hex');
}

export function buildManifest({ repoRoot, pr, ciRun, ciNode18, ciNode26, env = process.env, now = new Date() } = {}) {
  const root = path.resolve(repoRoot || process.cwd());
  const operator = validateOperator({ pr, ciRun, ciNode18, ciNode26 });
  const head = git(root, ['rev-parse', 'HEAD']).trim();
  if (!SHA_RE.test(head)) throw invalid('head', head);
  let branch = (git(root, ['symbolic-ref', '--short', '-q', 'HEAD'], { allowFail: true }) || '').trim() || null;
  let branchSource = branch ? 'git' : null;
  if (!branch && env && typeof env.GITHUB_HEAD_REF === 'string' && BRANCH_RE.test(env.GITHUB_HEAD_REF)) {
    branch = env.GITHUB_HEAD_REF;
    branchSource = 'GITHUB_HEAD_REF';
  }
  const statusRaw = git(root, ['status', '--porcelain=v1', '-z', '--untracked-files=all']);
  const entries = statusRaw.split('\0').filter(Boolean);
  const changed = [];
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    const code = entry.slice(0, 2);
    const name = entry.slice(3);
    if (name) changed.push(redactPath(name));
    if (code.includes('R') || code.includes('C')) i++; // rename/copy: next NUL field is the source path
  }
  changed.sort();
  let divergence = null;
  const counts = git(root, ['rev-list', '--left-right', '--count', 'HEAD...origin/master'], { allowFail: true });
  if (counts) {
    const [ahead, behind] = counts.trim().split(/\s+/).map(Number);
    if (Number.isInteger(ahead) && Number.isInteger(behind)) {
      divergence = { base: 'origin/master', ahead, behind };
    }
  }
  const census = git(root, ['ls-files', '-z']).split('\0').filter(Boolean).length;
  const protectedTrio = PROTECTED_TRIO.map((rel) => {
    const abs = path.join(root, rel);
    let st = null;
    try { st = fs.lstatSync(abs); } catch { st = null; }
    if (!st) return { path: rel, present: false, sha256: null };
    if (st.isSymbolicLink() || !st.isFile()) return { path: rel, present: false, sha256: null, symlink_or_nonfile: true };
    return { path: rel, present: true, sha256: hashFileSync(abs) };
  });
  const manifest = {
    schema: MANIFEST_SCHEMA,
    generated_at: now.toISOString(),
    head,
    branch,
    branch_source: branchSource,
    detached: branchSource !== 'git',
    clean: changed.length === 0,
    changed_files: changed.slice(0, MAX_CHANGED_FILES),
    changed_files_truncated: changed.length > MAX_CHANGED_FILES,
    divergence,
    tracked_files: census,
    protected_trio: protectedTrio,
    operator,
  };
  manifest.manifest_sha256 = manifestHash(manifest);
  return manifest;
}

export function verifyManifest(manifest, { repoRoot } = {}) {
  const reasons = [];
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    return { ok: false, reasons: ['MANIFEST_NOT_OBJECT'] };
  }
  if (manifest.schema !== MANIFEST_SCHEMA) reasons.push('SCHEMA_MISMATCH');
  if (!SHA_RE.test(manifest.head || '')) reasons.push('INVALID_HEAD');
  if (!SHA256_RE.test(manifest.manifest_sha256 || '')) reasons.push('INVALID_MANIFEST_SHA256');
  else if (manifestHash(manifest) !== manifest.manifest_sha256) reasons.push('MANIFEST_HASH_MISMATCH');
  try {
    validateOperator({
      pr: manifest.operator?.pr ?? null,
      ciRun: manifest.operator?.ci_run ?? null,
      ciNode18: manifest.operator?.ci_node18 ?? null,
      ciNode26: manifest.operator?.ci_node26 ?? null,
    });
  } catch { reasons.push('INVALID_OPERATOR_FIELD'); }
  if (!Array.isArray(manifest.changed_files)) reasons.push('INVALID_CHANGED_FILES');
  else if (manifest.changed_files.some((p) => isSecretLikePath(p))) reasons.push('SECRET_LIKE_PATH_NOT_REDACTED');
  if (repoRoot) {
    let current = null;
    try { current = git(path.resolve(repoRoot), ['rev-parse', 'HEAD']).trim(); } catch { reasons.push('GIT_HEAD_UNREADABLE'); }
    if (current && current !== manifest.head) reasons.push('HEAD_MISMATCH');
  }
  return reasons.length ? { ok: false, reasons } : { ok: true, reasons: [], head: manifest.head };
}

export function readManifestFile(file) {
  const st = fs.lstatSync(file);
  if (st.isSymbolicLink()) { const e = new Error('MANIFEST_SYMLINK_BLOCKED'); e.code = 'MANIFEST_SYMLINK_BLOCKED'; throw e; }
  if (!st.isFile()) { const e = new Error('MANIFEST_NOT_FILE'); e.code = 'MANIFEST_NOT_FILE'; throw e; }
  if (st.size > MAX_MANIFEST_BYTES) { const e = new Error('MANIFEST_OVERSIZE'); e.code = 'MANIFEST_OVERSIZE'; throw e; }
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function main(argv = process.argv.slice(2)) {
  const get = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : null; };
  const repoRoot = get('--repo') || process.cwd();
  try {
    const verifyFile = get('--verify');
    if (verifyFile) {
      const r = verifyManifest(readManifestFile(verifyFile), { repoRoot });
      console.log(JSON.stringify(r, null, 2));
      process.exit(r.ok ? 0 : 1);
    }
    const manifest = buildManifest({
      repoRoot,
      pr: get('--pr'), ciRun: get('--ci-run'),
      ciNode18: get('--ci-node18'), ciNode26: get('--ci-node26'),
    });
    const out = get('--out');
    if (out) {
      let st = null;
      try { st = fs.lstatSync(out); } catch { st = null; }
      if (st && st.isSymbolicLink()) throw Object.assign(new Error('OUT_SYMLINK_BLOCKED'), { code: 'OUT_SYMLINK_BLOCKED' });
      fs.writeFileSync(out, `${JSON.stringify(manifest, null, 2)}\n`);
    }
    console.log(JSON.stringify(manifest, null, 2));
    process.exit(0);
  } catch (e) {
    console.log(JSON.stringify({ ok: false, error: { code: e.code || 'MANIFEST_FAILED', message: e.message } }));
    process.exit(1);
  }
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
