import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

function sha256(file) { return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'); }

export function buildHandoffManifest({ taskId, baseRevision, fromOwner, toOwner, fencingToken, files, checkpoint }) {
  const entries = files.map(f => ({ path: f.rel, sha256: sha256(f.abs), size: fs.statSync(f.abs).size }));
  return {
    version: 'r77-handoff-v1',
    taskId, baseRevision, fromOwner, toOwner, fencingToken,
    createdAt: new Date().toISOString(),
    checkpoint: checkpoint || null,
    files: entries
  };
}

export function verifyHandoffManifest(pkgDir, manifest) {
  const errors = [];
  if (!manifest || manifest.version !== 'r77-handoff-v1') errors.push('BAD_VERSION');
  if (!manifest?.taskId) errors.push('MISSING_TASK_ID');
  for (const f of (manifest?.files || [])) {
    const abs = path.join(pkgDir, f.path);
    if (!fs.existsSync(abs)) { errors.push(`MISSING:${f.path}`); continue; }
    const b = fs.readFileSync(abs);
    const h = crypto.createHash('sha256').update(b).digest('hex');
    if (h !== f.sha256) errors.push(`HASH_MISMATCH:${f.path}`);
    if (b.length !== f.size) errors.push(`SIZE_MISMATCH:${f.path}`);
    if (path.isAbsolute(f.path) || f.path.split('/').includes('..')) errors.push(`BAD_PATH:${f.path}`);
  }
  return { ok: errors.length===0, errors };
}
