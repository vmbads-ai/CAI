import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { normalizePath, PROTECTED_PATHS } from '../protocol/task.js';
import { verifyManifest } from '../workspace/layout.js';

const SECRET_PATTERNS = [
  /sk-[A-Za-z0-9_-]{10,}/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /AKIA[0-9A-Z]{16}/,
  /password\s*[:=]\s*\S+/i,
  /api[_-]?key\s*[:=]\s*\S+/i
];

function sha256File(file) {
  const h = crypto.createHash('sha256');
  h.update(fs.readFileSync(file));
  return h.digest('hex');
}

function scanFileForSecrets(file) {
  const buf = fs.readFileSync(file);
  if (buf.includes(0)) return { binary: true, secrets: [] }; // binary
  const text = buf.toString('utf8');
  const hits = SECRET_PATTERNS.filter(p => p.test(text)).map(p => String(p));
  return { binary: false, secrets: hits };
}

export function collectAndVerify({ task, packageDir, preserveDir }) {
  const errors = [];
  const warnings = [];
  if (!task || typeof task !== 'object') return { ok:false, status:'REJECTED', errors:['INVALID_TASK'] };
  if (!fs.existsSync(packageDir)) return { ok:false, status:'REJECTED', errors:['PACKAGE_MISSING'] };

  // Preserve original package
  if (preserveDir) {
    fs.mkdirSync(path.dirname(preserveDir), { recursive: true });
    fs.cpSync(packageDir, preserveDir, { recursive: true });
  }

  // Manifest/checksums
  const manifestPath = path.join(packageDir, 'manifest.json');
  if (!fs.existsSync(manifestPath)) errors.push('MANIFEST_MISSING');
  let manifest = null;
  if (fs.existsSync(manifestPath)) {
    const v = verifyManifest(packageDir, 'manifest.json');
    if (!v.ok) errors.push(...v.errors.map(e=>'MANIFEST:'+e));
    manifest = v.manifest;
  }

  // Result metadata
  const resultPath = path.join(packageDir, 'result.json');
  if (!fs.existsSync(resultPath)) errors.push('RESULT_MISSING');
  let result = null;
  if (fs.existsSync(resultPath)) {
    try { result = JSON.parse(fs.readFileSync(resultPath,'utf8')); } catch { errors.push('RESULT_INVALID_JSON'); }
  }

  if (result) {
    if (result.taskId !== task.taskId) errors.push('TASK_ID_MISMATCH');
    if (result.baseRevision !== task.baseRevision) errors.push('BASE_REVISION_MISMATCH');
    if (result.taskHash && result.taskHash !== task.taskHash) errors.push('TASK_HASH_MISMATCH');
  }

  // Scope / protected paths / secret scan
  const allowed = new Set((task.fileOwnership || []).map(normalizePath).filter(Boolean));
  for (const e of (manifest?.files || [])) {
    const n = normalizePath(e.path);
    if (!n) { errors.push(`BAD_PATH:${e.path}`); continue; }
    if (PROTECTED_PATHS.includes(n)) errors.push(`PROTECTED_PATH:${n}`);
    // scope check: allow result metadata/logs and declared outputs/ownership
    const inOwnership = allowed.has(n);
    const inExpected = (task.expectedOutputs||[]).map(normalizePath).includes(n);
    const isMeta = ['manifest.json','SHA256SUMS','result.json'].includes(n) || n.startsWith('logs/') || n.startsWith('patch/');
    if (!inOwnership && !inExpected && !isMeta) errors.push(`OUT_OF_SCOPE:${n}`);
    const abs = path.join(packageDir, n);
    if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
      const scan = scanFileForSecrets(abs);
      if (scan.binary && !n.match(/\.(png|jpg|jpeg|gif|pdf|zip|gz|tar|bin)$/i)) warnings.push(`UNEXPECTED_BINARY:${n}`);
      if (scan.secrets.length) errors.push(`SECRET_PATTERN:${n}`);
    }
  }

  // Test status
  let testStatus = 'NOT_RUN';
  if (result?.tests) {
    const t = result.tests;
    if (t.ran === true) {
      if (t.failed > 0) testStatus = 'FAIL';
      else if (t.passed > 0) testStatus = 'PASS';
      else if (t.skipped > 0) testStatus = 'SKIPPED';
      else testStatus = 'NOT_RUN';
    } else {
      testStatus = t.status === 'SKIPPED' ? 'SKIPPED' : 'NOT_RUN';
    }
  }

  const ok = errors.length === 0;
  return { ok, status: ok ? 'COLLECTED' : 'REJECTED', errors, warnings, testStatus, result, manifest };
}
