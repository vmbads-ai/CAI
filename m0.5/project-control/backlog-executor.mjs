/**
 * Controlled backlog executor (WP02).
 * - Accepts only validated plan items with explicit handler ids.
 * - Rejects unknown handlers / unknown task types.
 * - No arbitrary shell commands from plan JSON.
 * - Records evidence and returns accurate outcomes.
 * - Does not bypass Gateway/TaskBoard/R76/R77.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { validateCapabilityProfile } from './capability-profile.mjs';
import { RESULT_SCHEMA_VERSION } from './result-schema.mjs';
import { normalizeRootRelativePath, validateExecutorHandlerParams } from './handler-params.mjs';

function sha256File(p){ try { return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex'); } catch { return null; } }

// WS47 (CAI-GRANT-P2-WS47-SUPERVISOR-PLAN): prefer the supervisor state dir for
// runtime evidence so the repo tree stays clean and one .gitignore rule covers
// every state dir. The DF-3 checker only accepts artifacts inside `root`, so an
// out-of-root state dir falls back to the approved <root>/.cai-backlog-evidence
// path. Returns the real directory, or null when no in-root dir can be used.
function evidenceDirInsideRoot(root, stateDir){
  const rootReal = fs.realpathSync(root);
  const insideRoot = (p) => {
    try {
      const rel = path.relative(rootReal, p);
      return !!rel && rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel);
    } catch { return false; }
  };
  const candidates = [];
  if (typeof stateDir === 'string' && stateDir.trim()) {
    const c = path.join(path.resolve(stateDir), '.cai-backlog-evidence');
    if (insideRoot(c)) candidates.push(c);
  }
  const fallback = path.join(root, '.cai-backlog-evidence');
  if (!candidates.includes(fallback)) candidates.push(fallback);
  for (const dir of candidates) {
    try {
      fs.mkdirSync(dir, { recursive: true });
      const real = fs.realpathSync(dir);
      if (insideRoot(real)) return real;
    } catch {}
  }
  return null;
}

const HANDLERS = Object.freeze({
  'report.only': async (item, ctx) => {
    // DF-5 option 2 (Owner-confirmed CAI-WORK-542): no self-attested evidence — fail-closed UNKNOWN.
    return { ok:false, unknown:true, reason:'REPORT_ONLY_NO_ARTIFACT', evidence:[] };
  },
  'hashes.verify': async (item, ctx) => {
    const root = ctx.root || process.cwd();
    // WS553: validate/canonicalize handler params and prove realpath
    // containment before reading any file. Absolute or escaping paths never
    // reach sha256File.
    const validated = validateExecutorHandlerParams(item);
    if (!validated.ok) return { ok:false, version:RESULT_SCHEMA_VERSION, reason:validated.reason, param:validated.param, evidence:[] };
    const expected = validated.params.expected_hashes || null;
    const files = validated.params.files || ['m0.5/approval-broker/src/lock.js','m0.5/approval-broker/src/wal.js'];
    let rootReal = null;
    try { rootReal = fs.realpathSync(root); } catch {}
    const actual = {};
    for (const f of files) {
      const abs = path.resolve(root, f);
      let digest = null;
      try {
        const real = fs.realpathSync(abs);
        if (rootReal && !(real === rootReal || real.startsWith(rootReal + path.sep))) {
          return { ok:false, version:RESULT_SCHEMA_VERSION, reason:'PATH_ESCAPE', param:'files', evidence:[] };
        }
        digest = sha256File(real);
      } catch { digest = null; }
      actual[f]=digest;
    }
    if (expected) {
      for (const [f,h] of Object.entries(expected)) { if (actual[f] !== h) return { ok:false, version:RESULT_SCHEMA_VERSION, reason:'HASH_MISMATCH', evidence:[JSON.stringify({f,expected:h,actual:actual[f]})] }; }
    }
    // WS46 (CAI-GRANT-P2-WS46-EVD): emit real artifacts — one {path, sha256} per
    // verified file. The DF-3 checker (U3) recomputes the digest from disk, so a
    // file changed after this handler runs will fail closed at the supervisor.
    // A null digest (unreadable file) never becomes an artifact.
    const evidence = files.filter(f => typeof actual[f] === 'string')
      .map(f => ({ path: f, sha256: actual[f] }));
    return { ok:true, version:RESULT_SCHEMA_VERSION, evidence, outputs:[JSON.stringify(actual)] };
  },
  'node.test.file': async (item, ctx) => {
    const root = ctx.root || process.cwd();
    if (typeof item.test_file !== 'string') return { ok:false, reason:'INVALID_TEST_FILE' };
    let rel;
    try {
      // WS553: canonical root-relative POSIX path; absolute, backslash,
      // empty and `..` segment forms fail here before allowed-root checks.
      rel = normalizeRootRelativePath(item.test_file, 'test_file', item.id || null);
    } catch { return { ok:false, reason:'INVALID_TEST_FILE' }; }
    const allowedRoots = ['m0.5/project-control/tests/', 'm0.5/cpea-v2/', 'm0.5/cpea/', 'm0.5/cpea-v3/', 'm0.5/cpea-v3.1/', 'm0.5/redbox-adapter/', 'm0.5/r77-distributed/tests/', 'm0.5/r72-distributed/tests/', 'm0.5/r76-distributed/tests/'];
    if (!allowedRoots.some(ar => rel.startsWith(ar))) return { ok:false, reason:'TEST_FILE_NOT_ALLOWED' };
    const abs = path.resolve(root, rel);
    if (!fs.existsSync(abs)) return { ok:false, reason:'TEST_FILE_MISSING' };
    const real = fs.realpathSync(abs);
    const realRoot = fs.realpathSync(root);
    if (!real.startsWith(realRoot + path.sep)) return { ok:false, reason:'PATH_ESCAPE' };
    const relReal = path.relative(realRoot, real).replace(/\\/g,'/');
    if (!allowedRoots.some(ar => relReal.startsWith(ar))) return { ok:false, reason:'TEST_FILE_NOT_ALLOWED' };
    const r = spawnSync(process.execPath, ['--test', relReal], { cwd: root, encoding:'utf8', timeout: 120000 });
    const out = (r.stdout||'') + '\n' + (r.stderr||'');
    const ok = r.status === 0;
    // WS46 (CAI-GRANT-P2-WS46-EVD): persist the test output as a real artifact
    // under the repo root so the DF-3 checker can verify {path, sha256} from disk.
    // Fail closed if the artifact cannot be written — a passing test run without
    // a verifiable artifact must not become COMPLETED.
    const safeId = String(item.id || 'item').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 60) || 'item';
    const evidenceDir = evidenceDirInsideRoot(root, ctx.stateDir);
    if (!evidenceDir) return { ok:false, version:RESULT_SCHEMA_VERSION, reason:'EVIDENCE_WRITE_FAILED', evidence:[] };
    // WS49: random suffix + exclusive create prevents same-millisecond or
    // concurrent direct calls from overwriting another run's evidence log.
    let logAbs = null;
    for (let attempt = 0; attempt < 3 && !logAbs; attempt++) {
      const candidate = path.join(evidenceDir, `${safeId}-${Date.now()}-${crypto.randomUUID()}.log`);
      try {
        fs.writeFileSync(candidate, out, { flag: 'wx' });
        logAbs = candidate;
      } catch (e) {
        if (e?.code !== 'EEXIST') return { ok:false, version:RESULT_SCHEMA_VERSION, reason:'EVIDENCE_WRITE_FAILED', evidence:[] };
      }
    }
    if (!logAbs) return { ok:false, version:RESULT_SCHEMA_VERSION, reason:'EVIDENCE_WRITE_FAILED', evidence:[] };
    const logRel = path.relative(fs.realpathSync(root), fs.realpathSync(logAbs)).split(path.sep).join('/');
    const sha256 = crypto.createHash('sha256').update(fs.readFileSync(logAbs)).digest('hex');
    return { ok, version:RESULT_SCHEMA_VERSION, reason: ok?null:'TEST_FAILED', evidence:[{ path: logRel, sha256 }] };
  },
});

export function listHandlers(){ return Object.keys(HANDLERS); }

export async function executeItem(item, ctx = {}) {
  if (!item || typeof item !== 'object') return { ok:false, reason:'INVALID_ITEM' };
  if (item.command || item.shell || item.cmd) return { ok:false, reason:'ARBITRARY_SHELL_REJECTED' };
  const handler = String(item.handler || '');
  if (!handler) return { ok:false, blocked:true, reason:'HANDLER_REQUIRED' };
  if (!Object.prototype.hasOwnProperty.call(HANDLERS, handler)) return { ok:false, reason:'UNKNOWN_HANDLER', evidence:[handler] };
  // WS553: shared handler-parameter validation is defense-in-depth for direct
  // executeItem calls that bypass supervisor plan normalization.
  const paramCheck = validateExecutorHandlerParams(item);
  if (!paramCheck.ok) return { ok:false, version:RESULT_SCHEMA_VERSION, reason:paramCheck.reason, param:paramCheck.param, evidence:[] };
  const capCheck = validateCapabilityProfile(item, { capabilities: ctx.capabilities||[], tools: ctx.tools||[] });
  if (!capCheck.ok) return { ok:false, reason:'CAPABILITY_DENIED', reasons:capCheck.reasons };
  try {
    const result = await HANDLERS[handler](item, ctx);
    if (result && typeof result === 'object') return result;
    return { ok:false, reason:'INVALID_HANDLER_RESULT' };
  } catch (e) {
    return { ok:false, reason:'HANDLER_EXCEPTION', evidence:[String(e?.message||e)] };
  }
}

export default executeItem;
