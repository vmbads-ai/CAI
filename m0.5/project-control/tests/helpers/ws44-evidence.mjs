// WS44/DF-3 test support: produce a real, checksum-verifiable artifact.
// Writes a small disposable file under the current working directory (the
// DF-3 default evidence root) and removes the directory at process exit.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

let dir = null;
let seq = 0;

function ensureDir() {
  if (!dir) {
    dir = fs.mkdtempSync(path.join(process.cwd(), '.ws44-test-evidence-'));
    process.on('exit', () => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} });
  }
  return dir;
}

export function makeEvidence(label = 'evidence') {
  const d = ensureDir();
  const safe = String(label).replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 40) || 'evidence';
  const abs = path.join(d, `${++seq}-${safe}.txt`);
  fs.writeFileSync(abs, `ws44-evidence:${label}:${seq}\n`);
  const sha256 = crypto.createHash('sha256').update(fs.readFileSync(abs)).digest('hex');
  // Absolute path: DF-3 accepts any path that resolves inside the caller's root,
  // regardless of which directory the test process was started from.
  return { path: abs, sha256 };
}
