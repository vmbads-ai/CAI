import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { canonical } from '../lib/canonical-hmac.mjs';
import { verifyOwnershipForAcceptance } from './ownership-adapter.mjs';
import { validateTaskResult, RESULT_SCHEMA_VERSION } from './result-schema.mjs';

export const BOARD_MSG_VERSION = 'p0-board-msg-v1';

export function signBoardMessage({ type, taskId, payload, secret }) {
  if (!['CLAIM_REQUEST','CLAIM_ACK','CLAIM_GRANT','CLAIM_REJECT','CANDIDATE_LIST','HEARTBEAT','REPORT','RELEASE','REJECT','STOP_REQUEST','STOP_ACK'].includes(type)) throw new Error('BAD_TYPE');
  if (typeof taskId !== 'string' || !taskId) throw new Error('BAD_TASK_ID');
  const body = { version: BOARD_MSG_VERSION, type, taskId, payload: payload || {}, ts: new Date().toISOString() };
  const msg = canonical(body);
  const mac = crypto.createHmac('sha256', Buffer.isBuffer(secret)?secret:Buffer.from(secret)).update(msg).digest('hex');
  return { ...body, mac };
}

const BOARD_MSG_FIELDS = Object.freeze(['version','type','taskId','payload','ts','mac']);

export function verifyBoardMessage(env, secret, opts={}) {
  if (!env || env.version !== BOARD_MSG_VERSION) return { ok:false, reason:'BAD_VERSION' };
  // Strict envelope: unknown top-level fields are rejected so every signer/verifier
  // canonicalizes exactly the same bytes (K07 authentication parity).
  for (const k of Object.keys(env)) { if (!BOARD_MSG_FIELDS.includes(k)) return { ok:false, reason:'UNEXPECTED_FIELD', field:k }; }
  if (!['CLAIM_REQUEST','CLAIM_ACK','CLAIM_GRANT','CLAIM_REJECT','CANDIDATE_LIST','HEARTBEAT','REPORT','RELEASE','REJECT','STOP_REQUEST','STOP_ACK'].includes(env.type)) return { ok:false, reason:'BAD_TYPE' };
  if (typeof env.taskId !== 'string' || !env.taskId) return { ok:false, reason:'BAD_TASK_ID' };
  if (typeof env.mac !== 'string' || !/^[a-f0-9]{64}$/.test(env.mac)) return { ok:false, reason:'BAD_MAC' };
  const body = { version: env.version, type: env.type, taskId: env.taskId, payload: env.payload || {}, ts: env.ts };
  const msg = canonical(body);
  const expected = crypto.createHmac('sha256', Buffer.isBuffer(secret)?secret:Buffer.from(secret)).update(msg).digest('hex');
  const a=Buffer.from(expected,'hex'), b=Buffer.from(env.mac,'hex');
  if (a.length!==b.length || !crypto.timingSafeEqual(a,b)) return { ok:false, reason:'MAC_MISMATCH' };
  // D2 (Owner ACCEPT): default freshness 900000ms for CLAIM_REQUEST/REPORT/HEARTBEAT.
  // Explicit maxAgeMs: 0 keeps opt-out. Operational precondition: MacBox+TVBox NTP sync.
  const maxAgeMs = (opts.maxAgeMs === undefined) ? 900000 : Number(opts.maxAgeMs || 0);
  if (maxAgeMs > 0) {
    const ts = Date.parse(env.ts || '');
    if (!Number.isFinite(ts)) return { ok:false, reason:'BAD_TS' };
    const age = Date.now() - ts;
    if (age < -60000 || age > maxAgeMs) return { ok:false, reason:'REPLAY_WINDOW_EXPIRED' };
  }
  const replayStore = opts.replayStore;
  if (replayStore) {
    const nonce = env.nonce || env.mac;
    if (typeof replayStore.checkAndAdd === 'function') {
      const rr = replayStore.checkAndAdd(nonce);
      if (!rr.ok) return { ok:false, reason: rr.reason === 'REPLAY_DETECTED' ? 'REPLAY_DETECTED' : (rr.reason || 'REPLAY_REJECTED') };
    } else if (typeof replayStore.has === 'function' && typeof replayStore.add === 'function') {
      if (replayStore.has(nonce)) return { ok:false, reason:'REPLAY_DETECTED' };
      replayStore.add(nonce);
    }
  }
  return { ok:true, type: env.type, taskId: env.taskId, payload: env.payload, ts: env.ts };
}

function isSha256Hex(x){ return typeof x === 'string' && /^[a-f0-9]{64}$/i.test(x); }
function isArtifactLikeObject(it) {
  if (!it || typeof it !== 'object' || Array.isArray(it)) return false;
  return ['sha256','checksum','bytes_b64','path','filename','name','artifact','uri','file','checksum_required','require_checksum']
    .some(k => Object.prototype.hasOwnProperty.call(it, k));
}
export function verifyArtifactChecksums(items, { stagingDir=null, strictObjects=true } = {}) {
  const errs = [];
  const seen = new Set();
  const seenValues = new Map();
  for (let i=0;i<(items||[]).length;i++) {
    const it = items[i];
    if (typeof it === 'string') continue; // legacy string evidence
    if (!it || typeof it !== 'object' || Array.isArray(it)) continue;
    const artifactLike = isArtifactLikeObject(it);
    if (!artifactLike && !strictObjects) continue;
    if (!artifactLike) continue;

    const hasDeclared = ('sha256' in it) || ('checksum' in it);
    const declared = it.sha256 ?? it.checksum;
    if (!hasDeclared) {
      errs.push({i,reason:'MISSING_CHECKSUM'});
      continue;
    }
    if (declared === '' || declared === null || declared === undefined) { errs.push({i,reason:'MISSING_CHECKSUM'}); continue; }
    if (!isSha256Hex(declared)) { errs.push({i,reason:'BAD_CHECKSUM_FORMAT'}); continue; }

    let bytes = null;
    let bytesSource = null;
    if (typeof it.bytes_b64 === 'string') {
      try { bytes = Buffer.from(it.bytes_b64, 'base64'); bytesSource = 'bytes_b64'; }
      catch { errs.push({i,reason:'BAD_BYTES_B64'}); continue; }
    } else if (typeof it.path === 'string' && stagingDir) {
      const base = path.basename(it.path);
      const safe = path.resolve(stagingDir, base);
      if (!fs.existsSync(safe)) { errs.push({i,reason:'ARTIFACT_MISSING',path:base}); continue; }
      try { bytes = fs.readFileSync(safe); bytesSource = 'file'; }
      catch { errs.push({i,reason:'ARTIFACT_READ_FAIL'}); continue; }
    } else if (typeof it.path === 'string' && !stagingDir) {
      errs.push({i,reason:'CHECKSUM_UNVERIFIABLE'});
      continue;
    }

    if (bytes) {
      const actual = crypto.createHash('sha256').update(bytes).digest('hex');
      if (actual.toLowerCase() !== String(declared).toLowerCase()) {
        errs.push({i,reason:'CHECKSUM_MISMATCH',actual});
        continue;
      }
      const identity = `${path.basename(String(it.path||it.filename||it.name||'inline'))}::${actual.toLowerCase()}`;
      if (seen.has(identity)) {
        // duplicate same identity is idempotent-ok; conflicting same name handled below
      }
      seen.add(identity);
    } else if (it.checksum_required === true || it.require_checksum === true) {
      errs.push({i,reason:'CHECKSUM_UNVERIFIABLE'});
      continue;
    }

    // conflicting duplicate filename/path with different declared checksum
    const nameKey = path.basename(String(it.path||it.filename||it.name||''));
    if (nameKey) {
      const dupKey = `name:${nameKey}`;
      const prev = seenValues.get(dupKey);
      if (prev && prev !== String(declared).toLowerCase()) {
        errs.push({i,reason:'CONFLICTING_DUPLICATE_ARTIFACT',name:nameKey});
      } else {
        seenValues.set(dupKey, String(declared).toLowerCase());
      }
    }
  }
  return { ok: errs.length===0, errors: errs };
}

export function applyVerifiedReport(board, reportEnv, { secret, actor='tvbox-report', stagingDir=null, ownershipOpts=null, replayStore=null, maxAgeMs=undefined, requireReplayStore=null } = {}) {
  const sourceKind = ownershipOpts?.sourceKind;
  const mustReplay = requireReplayStore === true || (requireReplayStore !== false && sourceKind === 'remote-untrusted');
  if (mustReplay && !replayStore) return { ok:false, reason:'REPLAY_STORE_REQUIRED' };
  const v = verifyBoardMessage(reportEnv, secret, { replayStore, maxAgeMs });
  if (!v.ok) return { ok:false, reason:'VERIFY_FAILED', detail:v.reason };
  if (v.type !== 'REPORT') return { ok:false, reason:'BAD_TYPE' };
  const p = v.payload || {};
  // J01: result schema version required for all report statuses.
  if (!p.result_schema_version) return { ok:false, reason:'MISSING_VERSION' };
  if (p.result_schema_version !== RESULT_SCHEMA_VERSION) return { ok:false, reason:'BAD_RESULT_VERSION', detail:p.result_schema_version };
  const evCheck = verifyArtifactChecksums(p.evidence, { stagingDir });
  if (!evCheck.ok) return { ok:false, reason:'ARTIFACT_CHECKSUM_INVALID', errors:evCheck.errors };
  const outCheck = verifyArtifactChecksums(p.outputs, { stagingDir });
  if (!outCheck.ok) return { ok:false, reason:'ARTIFACT_CHECKSUM_INVALID', errors:outCheck.errors };
  // CAI-005: fail-closed ownership/takeover/recovery checks when evidence present or required
  const ownOpts = { ...(ownershipOpts || {}) };
  // A truthful non-completion report may carry EXPIRED ownership (e.g. lease expired before exec / during exec).
  // Never allow expired ownership for DONE/completion.
  if (p.status !== 'DONE') ownOpts.allowExpiredNonCompletion = true;
  const ownCheck = verifyOwnershipForAcceptance(p, ownOpts);
  if (!ownCheck.ok) return { ok:false, reason: ownCheck.reason, detail: ownCheck.detail };
  if (p.status === 'DONE') {
    const evidence = Array.isArray(p.evidence) ? p.evidence : [];
    const outputs = Array.isArray(p.outputs) ? p.outputs : [];
    const shape = validateTaskResult({version:p.result_schema_version || RESULT_SCHEMA_VERSION, status:'COMPLETED', evidence, outputs, task_id:v.taskId});
    if (!shape.ok) return { ok:false, reason:'INVALID_RESULT_SHAPE', reasons:shape.reasons };
    return board.complete(v.taskId, {
      owner: p.owner || actor,
      leaseId: p.leaseId,
      fencingToken: p.fencingToken,
      evidence,
      outputs,
      note: p.note || 'tvbox report',
    });
  }
  if (p.status === 'STOPPED') {
    return board.recordEvent(v.taskId, { event:'STOPPED_ACK', actor, leaseId:p.leaseId, fencingToken:p.fencingToken, details:p });
  }
  if (p.status === 'UNKNOWN') {
    return board.recordEvent(v.taskId, { event:'UNKNOWN', actor, leaseId:p.leaseId, fencingToken:p.fencingToken, details:p });
  }
  if (p.status === 'REJECTED') {
    return board.release(v.taskId, {
      owner: p.owner || actor,
      leaseId: p.leaseId,
      fencingToken: p.fencingToken,
      reason: p.reason || p.note || 'TVBOX_REJECTED',
      nextState: 'READY',
    });
  }
  return board.recordEvent(v.taskId, { event:'TVBOX_REPORT', actor, leaseId:p.leaseId, fencingToken:p.fencingToken, details:p });
}

export function applyVerifiedHeartbeat(board, hbEnv, { secret, actor='tvbox-heartbeat', replayStore=null, maxAgeMs=undefined, requireReplayStore=null, sourceKind=null } = {}) {
  const mustReplay = requireReplayStore === true || (requireReplayStore !== false && sourceKind === 'remote-untrusted');
  if (mustReplay && !replayStore) return { ok:false, reason:'REPLAY_STORE_REQUIRED' };
  const v = verifyBoardMessage(hbEnv, secret, { replayStore, maxAgeMs });
  if (!v.ok) return { ok:false, reason:'VERIFY_FAILED', detail:v.reason };
  if (v.type !== 'HEARTBEAT') return { ok:false, reason:'BAD_TYPE' };
  const p = v.payload || {};
  return board.heartbeat(v.taskId, {
    owner: p.owner || actor,
    leaseId: p.leaseId,
    fencingToken: p.fencingToken,
    leaseMs: Number(p.leaseMs || 15*60*1000),
    seq: p.seq,
    status: p.status,
    worker: p.worker || actor,
  });
}
