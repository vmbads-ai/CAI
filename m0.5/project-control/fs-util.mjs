// CAI-WORK-700 (WS-A) — shared filesystem helpers.
//
// cai-supervisor already wrote JSON checkpoints crash-safe (fsync of the
// temp file AND the parent directory around rename); cai-runner had a
// weaker inline copy without the directory fsync. Both now use this one
// implementation so a checkpoint can never be left renamed-but-empty.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const nowIso = () => new Date().toISOString();

export function ensureDir(p) { fs.mkdirSync(p, { recursive: true }); }

export function readJson(p, d = null) {
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return d; }
}

export function writeJsonAtomic(p, obj) {
  ensureDir(path.dirname(p));
  const tmp = p + '.tmp.' + process.pid + '.' + Date.now();
  const data = JSON.stringify(obj, null, 2) + '\n';
  // fsync the temp file before rename so an interrupted write cannot leave a
  // renamed-but-empty checkpoint; a crash leaves only an ignored .tmp file.
  const fd = fs.openSync(tmp, 'w');
  try { fs.writeFileSync(fd, data); fs.fsyncSync(fd); } finally { try { fs.closeSync(fd); } catch {} }
  fs.renameSync(tmp, p);
  const dfd = fs.openSync(path.dirname(p), 'r');
  try { fs.fsyncSync(dfd); } finally { try { fs.closeSync(dfd); } catch {} }
}

export function appendLog(logPath, entry) {
  ensureDir(path.dirname(logPath));
  const fd = fs.openSync(logPath, 'a');
  try { fs.appendFileSync(fd, JSON.stringify({ ts: nowIso(), ...entry }) + '\n'); fs.fsyncSync(fd); }
  finally { try { fs.closeSync(fd); } catch {} }
  const dfd = fs.openSync(path.dirname(logPath), 'r');
  try { fs.fsyncSync(dfd); } finally { try { fs.closeSync(dfd); } catch {} }
}

export function sha256File(p) {
  try { return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex'); } catch { return null; }
}
