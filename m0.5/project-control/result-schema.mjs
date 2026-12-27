/** Minimal canonical task result schema (J01). No new engine. */
import crypto from 'node:crypto';
import path from 'node:path';
export const RESULT_SCHEMA_VERSION = 'cai-result-v1';
export const RESULT_STATUSES = Object.freeze(['COMPLETED','FAILED','BLOCKED','UNKNOWN','SKIPPED']);
export function validateTaskResult(r={}){
  const reasons=[];
  if (!r || typeof r !== 'object') return {ok:false,reasons:['BAD_RESULT']};
  // Versioning: every canonical result must declare the current schema version.
  if (r.version !== RESULT_SCHEMA_VERSION) reasons.push(r.version ? 'BAD_VERSION' : 'MISSING_VERSION');
  if (!RESULT_STATUSES.includes(r.status)) reasons.push('BAD_STATUS');
  if (r.status === 'COMPLETED') {
    if (!Array.isArray(r.evidence) || r.evidence.length===0) reasons.push('MISSING_EVIDENCE');
  }
  // D2 (CAI-WORK-531): evidence entries must be meaningful — non-empty string (local executor)
  // or artifact object {path|filename|name, sha256} (signed transport reports, board-transport contract).
  const validEvidenceEntry = (e) => (typeof e==='string' && e.trim().length>0)
    || (!!e && typeof e==='object' && !Array.isArray(e)
      && typeof (e.path||e.filename||e.name)==='string' && String(e.path||e.filename||e.name).trim().length>0
      && typeof e.sha256==='string' && /^[a-f0-9]{64}$/i.test(e.sha256));
  if (Array.isArray(r.evidence) && r.evidence.some(e=>!validEvidenceEntry(e))) reasons.push('BAD_EVIDENCE_ENTRY');
  if ('evidence' in r && !Array.isArray(r.evidence)) reasons.push('BAD_EVIDENCE');
  if ('outputs' in r && !Array.isArray(r.outputs)) reasons.push('BAD_OUTPUTS');
  if ('task_id' in r && typeof r.task_id !== 'string') reasons.push('BAD_TASK_ID');
  return {ok:reasons.length===0,reasons};
}

/**
 * DF-3 (CAI-GRANT-P2-WS44-EVD) — local evidence artifact checker.
 *
 * Pure helper: it never reads the filesystem itself. The caller supplies the
 * approved `root` and a `readFile(absPath) => string|Buffer` function. The
 * declared `sha256` is treated only as an expectation; the digest is always
 * recomputed from the real content (U3). Every COMPLETED result on a local path
 * must contain at least one verified artifact (U1). Paths escaping `root` fail.
 *
 * Returns { ok, reasons, artifacts } — no side effects, no throws.
 */
export function validateLocalEvidenceArtifacts({ root, evidence = [], readFile = null } = {}) {
  if (typeof root !== 'string' || !root.trim()) return { ok:false, reasons:['EVIDENCE_ROOT_REQUIRED'], artifacts:0 };
  if (typeof readFile !== 'function') return { ok:false, reasons:['EVIDENCE_READER_REQUIRED'], artifacts:0 };
  if (!Array.isArray(evidence) || evidence.length === 0) return { ok:false, reasons:['MISSING_EVIDENCE'], artifacts:0 };
  const reasons = [];
  const rootResolved = path.resolve(root);
  let artifacts = 0;
  for (const e of evidence) {
    if (!e || typeof e !== 'object' || Array.isArray(e)) { reasons.push('EVIDENCE_ARTIFACT_REQUIRED'); continue; }
    const rawPath = e.path ?? e.filename ?? e.name;
    if (typeof rawPath !== 'string' || !rawPath.trim()) { reasons.push('BAD_EVIDENCE_PATH'); continue; }
    if (typeof e.sha256 !== 'string' || !/^[a-f0-9]{64}$/i.test(e.sha256)) { reasons.push('BAD_EVIDENCE_SHA256'); continue; }
    let resolved;
    try { resolved = path.resolve(rootResolved, rawPath); } catch { reasons.push('BAD_EVIDENCE_PATH'); continue; }
    const rel = path.relative(rootResolved, resolved);
    if (!rel || rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) { reasons.push('EVIDENCE_PATH_OUTSIDE_ROOT'); continue; }
    let content;
    try { content = readFile(resolved); } catch { reasons.push('EVIDENCE_ARTIFACT_MISSING'); continue; }
    if (content == null) { reasons.push('EVIDENCE_ARTIFACT_MISSING'); continue; }
    const buf = Buffer.isBuffer(content) ? content : Buffer.from(String(content), 'utf8');
    const actual = crypto.createHash('sha256').update(buf).digest('hex');
    if (actual.toLowerCase() !== e.sha256.toLowerCase()) { reasons.push('EVIDENCE_SHA256_MISMATCH'); continue; }
    artifacts++;
  }
  if (artifacts === 0 && reasons.length === 0) reasons.push('EVIDENCE_ARTIFACT_REQUIRED');
  return { ok: reasons.length === 0, reasons, artifacts };
}

/**
 * CAI-WORK-700 (WS-A) — the single completion validator shared by the four
 * dispatch paths that previously inlined the same two-step check
 * (coordinator, cai-supervisor backlog loop, controlled-executor,
 * worker-autonomy).
 *
 * Behaviour is intentionally identical to the inline code it replaces:
 * validateTaskResult first, DF-3 artifact verification only when the schema
 * shape already passed. version/evidence/outputs are passed through
 * unchanged so each call site keeps its own coercion of the executor result.
 */
export function validateCompletionResult({
  version = null, evidence = [], outputs = [], taskId = null,
  evidenceRoot = null, readFile = null,
} = {}) {
  const shape = validateTaskResult({
    version: version ?? null, status: 'COMPLETED', evidence, outputs, task_id: taskId,
  });
  // DF-3 (CAI-GRANT-P2-WS44-EVD): local completions must carry a real,
  // checksum-verified artifact inside the approved root. Bare strings fail.
  const evd = (shape.ok && evidenceRoot && typeof readFile === 'function')
    ? validateLocalEvidenceArtifacts({ root: evidenceRoot, evidence, readFile })
    : null;
  const reasons = [...(shape.reasons || []), ...(evd?.reasons || [])];
  return { ok: !!shape.ok && (!evd || !!evd.ok), reasons };
}
