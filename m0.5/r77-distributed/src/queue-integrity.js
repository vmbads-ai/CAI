import fs from 'node:fs';
import path from 'node:path';

export function scanQueueDir(dir, { allowedExtensions = ['.task','.json','.verified.json','.envelope.json'] } = {}) {
  const findings = [];
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return { ok: false, reason: 'READ_FAILED', error: String(e) }; }
  for (const ent of entries) {
    const full = path.join(dir, ent.name);
    const rel = ent.name;
    if (ent.isSymbolicLink()) { findings.push({ type: 'SYMLINK', path: rel, severity: 'HIGH' }); continue; }
    if (ent.isDirectory()) { if (!rel.endsWith('.lock')) findings.push({ type: 'UNEXPECTED_DIR', path: rel, severity: 'MEDIUM' }); continue; }
    if (!ent.isFile()) { findings.push({ type: 'UNEXPECTED_TYPE', path: rel, severity: 'MEDIUM' }); continue; }
    const ok = allowedExtensions.some(ext => rel.endsWith(ext)) || rel.endsWith('.lock');
    if (!ok) findings.push({ type: 'UNEXPECTED_FILE', path: rel, severity: 'MEDIUM' });
    if (rel.includes('..') || rel.includes('/') || rel.includes('\\')) findings.push({ type: 'BAD_NAME', path: rel, severity: 'HIGH' });
  }
  return { ok: findings.length === 0, findings };
}

export function quarantineFile(src, quarantineDir, reason) {
  fs.mkdirSync(quarantineDir, { recursive: true });
  const base = path.basename(src);
  const dest = path.join(quarantineDir, `${base}.quarantine.${Date.now()}`);
  fs.renameSync(src, dest);
  const meta = dest + '.meta.json';
  fs.writeFileSync(meta, JSON.stringify({ src, dest, reason, at: new Date().toISOString() }, null, 2));
  return { dest, meta };
}
