import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { normalizePath } from '../protocol/task.js';

export function sha256File(file) {
  const h = crypto.createHash('sha256');
  h.update(fs.readFileSync(file));
  return h.digest('hex');
}

export function buildManifest(rootDir, files) {
  const entries = [];
  for (const rel of files) {
    const n = normalizePath(rel);
    if (!n) throw new Error(`INVALID_PATH:${rel}`);
    const abs = path.join(rootDir, n);
    const st = fs.statSync(abs);
    if (!st.isFile()) throw new Error(`NOT_FILE:${n}`);
    entries.push({ path: n, size: st.size, sha256: sha256File(abs) });
  }
  entries.sort((a,b)=>a.path.localeCompare(b.path));
  return { version: 1, files: entries };
}

export function writeManifest(rootDir, files, manifestName='manifest.json', sumsName='SHA256SUMS') {
  const manifest = buildManifest(rootDir, files);
  fs.writeFileSync(path.join(rootDir, manifestName), JSON.stringify(manifest, null, 2) + '\n');
  const sums = manifest.files.map(e => `${e.sha256}  ${e.path}`).join('\n') + '\n';
  fs.writeFileSync(path.join(rootDir, sumsName), sums);
  return manifest;
}

export function verifyManifest(rootDir, manifestName='manifest.json') {
  const manifest = JSON.parse(fs.readFileSync(path.join(rootDir, manifestName), 'utf8'));
  const errors = [];
  for (const e of manifest.files || []) {
    const n = normalizePath(e.path);
    if (!n) { errors.push(`BAD_PATH:${e.path}`); continue; }
    const abs = path.join(rootDir, n);
    if (!fs.existsSync(abs)) { errors.push(`MISSING:${n}`); continue; }
    const actual = sha256File(abs);
    if (actual !== e.sha256) errors.push(`HASH_MISMATCH:${n}`);
    const size = fs.statSync(abs).size;
    if (size !== e.size) errors.push(`SIZE_MISMATCH:${n}`);
  }
  return { ok: errors.length === 0, errors, manifest };
}

export function ensureTaskWorkspace(baseDir, taskId) {
  if (!/^[A-Za-z0-9._-]{1,128}$/.test(taskId)) throw new Error('INVALID_TASK_ID');
  const root = path.join(baseDir, taskId);
  const dirs = ['in','out','work','tmp','logs'];
  for (const d of dirs) fs.mkdirSync(path.join(root,d), { recursive: true });
  return { root, dirs: Object.fromEntries(dirs.map(d => [d, path.join(root,d)])) };
}
