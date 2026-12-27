/**
 * CAI-WORK-395C: dispatch intent/result audit (CREATE-ONLY).
 * D5: durable intent before side effect, durable result after, fail-closed.
 * Reuses broker-audit-bridge patterns (canonical hash chain, fsync, atomic checkpoint, pre/post verify).
 * No runtime wiring. No dispatch authorization.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const GENESIS = 'GENESIS';
const SCHEMA = 'cai-dispatch-intent-audit-v1';

function isPlainObject(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }
function canonicalize(value) {
  if (value === null) return 'null';
  const t = typeof value;
  if (t === 'string') return JSON.stringify(value);
  if (t === 'number') { if (!Number.isFinite(value)) throw new Error('UNSUPPORTED_NUMBER'); return Object.is(value, -0) ? '0' : JSON.stringify(value); }
  if (t === 'boolean') return value ? 'true' : 'false';
  if (Array.isArray(value)) return `[${value.map(canonicalize).join(',')}]`;
  if (isPlainObject(value)) { const keys = Object.keys(value).sort(); return `{${keys.map(k => `${JSON.stringify(k)}:${canonicalize(value[k])}`).join(',')}}`; }
  throw new Error(`UNSUPPORTED_TYPE:${t}`);
}
function sha256(s) { return crypto.createHash('sha256').update(s).digest('hex'); }
function ensureDir(dir) { fs.mkdirSync(dir, { recursive: true }); }
function filesFor(dir) { return { records: path.join(dir, 'dispatch-intent-audit.jsonl'), checkpoint: path.join(dir, 'dispatch-intent-audit.checkpoint.json') }; }
function readJsonlLines(file) {
  if (!fs.existsSync(file)) return [];
  const raw = fs.readFileSync(file, 'utf8');
  if (raw === '') return [];
  const lines = raw.split('\n');
  if (lines.length && lines[lines.length - 1] === '') lines.pop();
  return lines;
}
function atomicWriteJson(file, obj) {
  const dir = path.dirname(file); ensureDir(dir);
  const tmp = `${file}.tmp.${process.pid}.${Date.now()}`;
  const fd = fs.openSync(tmp, 'w', 0o600);
  try { fs.writeFileSync(fd, JSON.stringify(obj, null, 2) + '\n', 'utf8'); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  fs.renameSync(tmp, file);
  const dfd = fs.openSync(dir, 'r'); try { fs.fsyncSync(dfd); } finally { fs.closeSync(dfd); }
}
function appendLineFsync(file, line) {
  const dir = path.dirname(file); ensureDir(dir);
  const fd = fs.openSync(file, 'a', 0o600);
  try { fs.writeFileSync(fd, line + '\n', 'utf8'); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  const dfd = fs.openSync(dir, 'r'); try { fs.fsyncSync(dfd); } finally { fs.closeSync(dfd); }
}

function validateIntentInput(input) {
  if (!isPlainObject(input)) return { ok:false, reason:'INPUT_INVALID' };
  if (typeof input.intent_id !== 'string' || !input.intent_id.trim()) return { ok:false, reason:'INTENT_ID_REQUIRED' };
  if (typeof input.request_id !== 'string' || !input.request_id.trim()) return { ok:false, reason:'REQUEST_ID_REQUIRED' };
  if (typeof input.task_id !== 'string' || !input.task_id.trim()) return { ok:false, reason:'TASK_ID_REQUIRED' };
  return { ok:true };
}
function validateResultInput(input) {
  if (!isPlainObject(input)) return { ok:false, reason:'INPUT_INVALID' };
  if (typeof input.intent_id !== 'string' || !input.intent_id.trim()) return { ok:false, reason:'INTENT_ID_REQUIRED' };
  if (typeof input.status !== 'string' || !input.status.trim()) return { ok:false, reason:'RESULT_STATUS_REQUIRED' };
  // S4/D6: result-audit status is the executor outcome vocabulary only.
  // Board states (DONE/DONE_VERIFIED) are never audit statuses; UNKNOWN never auto-promotes to DONE.
  const AUDIT_RESULT_STATUSES = new Set(['COMPLETED','BLOCKED','UNKNOWN','FAILED','RELEASED']);
  if (!AUDIT_RESULT_STATUSES.has(input.status)) return { ok:false, reason:'RESULT_STATUS_INVALID' };
  return { ok:true };
}

function buildCheckpoint({ last_record_id, last_hash, record_count, recordsPath }) {
  const raw = fs.existsSync(recordsPath) ? fs.readFileSync(recordsPath, 'utf8') : '';
  return { schema: 'cai-dispatch-intent-audit-checkpoint-v1', updated_at: new Date().toISOString(), last_record_id, last_hash, record_count, file_sha256: sha256(raw) };
}

export function verifyIntentAuditStore(dir) {
  const { records, checkpoint } = filesFor(dir);
  const result = { ok: false, status: 'UNKNOWN', reason: null, record_count: 0, last_record_id: null, last_hash: null, checkpoint_present: fs.existsSync(checkpoint), records_present: fs.existsSync(records) };
  let lines;
  try { lines = readJsonlLines(records); } catch { return { ...result, status:'BLOCKED', reason:'RECORDS_READ_ERROR' }; }
  const seenRecordIds = new Set();
  const seenIntentIds = new Set();
  const seenRequestIds = new Set();
  const intentById = new Map();
  let prev = GENESIS; let lastId = null; let lastHash = null;
  for (let i = 0; i < lines.length; i++) {
    let rec;
    try { rec = JSON.parse(lines[i]); } catch { return { ...result, status: 'BLOCKED', reason: 'CORRUPT_JSONL_LINE', corrupt_line: i + 1, record_count: i }; }
    if (!isPlainObject(rec)) return { ...result, status: 'BLOCKED', reason: 'INVALID_RECORD_TYPE', corrupt_line: i + 1, record_count: i };
    const storedHash = rec.record_hash;
    if (typeof storedHash !== 'string' || !/^[a-f0-9]{64}$/.test(storedHash)) return { ...result, status: 'BLOCKED', reason: 'MISSING_OR_INVALID_RECORD_HASH', corrupt_line: i + 1, record_count: i };
    if (rec.prev_hash !== prev) return { ...result, status: 'BLOCKED', reason: 'HASH_CHAIN_MISMATCH', corrupt_line: i + 1, record_count: i };
    const copy = { ...rec }; delete copy.record_hash;
    let computed;
    try { computed = sha256(canonicalize(copy)); } catch (e) { return { ...result, status: 'BLOCKED', reason: `CANONICALIZE_ERROR:${e.message}`, corrupt_line: i + 1, record_count: i }; }
    if (computed !== storedHash) return { ...result, status: 'BLOCKED', reason: 'RECORD_HASH_MISMATCH', corrupt_line: i + 1, record_count: i };
    const rid = rec.record_id;
    if (typeof rid !== 'string' || !rid) return { ...result, status: 'BLOCKED', reason: 'MISSING_RECORD_ID', corrupt_line: i + 1, record_count: i };
    if (seenRecordIds.has(rid)) return { ...result, status: 'BLOCKED', reason: 'DUPLICATE_RECORD_ID', corrupt_line: i + 1, record_id: rid, record_count: i };
    seenRecordIds.add(rid);

    if (rec.kind === 'INTENT') {
      if (typeof rec.intent_id !== 'string' || !rec.intent_id) return { ...result, status:'BLOCKED', reason:'INTENT_ID_MISSING', corrupt_line:i+1, record_count:i };
      if (typeof rec.request_id !== 'string' || !rec.request_id) return { ...result, status:'BLOCKED', reason:'REQUEST_ID_MISSING', corrupt_line:i+1, record_count:i };
      if (seenIntentIds.has(rec.intent_id)) return { ...result, status:'BLOCKED', reason:'DUPLICATE_INTENT_ID', corrupt_line:i+1, record_count:i };
      if (seenRequestIds.has(rec.request_id)) return { ...result, status:'BLOCKED', reason:'DUPLICATE_REQUEST_ID', corrupt_line:i+1, record_count:i };
      seenIntentIds.add(rec.intent_id);
      seenRequestIds.add(rec.request_id);
      intentById.set(rec.intent_id, { intent: rec, result: null });
    } else if (rec.kind === 'RESULT') {
      if (typeof rec.intent_id !== 'string' || !rec.intent_id) return { ...result, status:'BLOCKED', reason:'RESULT_INTENT_ID_MISSING', corrupt_line:i+1, record_count:i };
      const entry = intentById.get(rec.intent_id);
      if (!entry) return { ...result, status:'BLOCKED', reason:'RESULT_WITHOUT_INTENT', corrupt_line:i+1, record_count:i };
      if (entry.result) return { ...result, status:'BLOCKED', reason:'DUPLICATE_RESULT_FOR_INTENT', corrupt_line:i+1, record_count:i };
      entry.result = rec;
    } else {
      return { ...result, status:'BLOCKED', reason:'UNKNOWN_RECORD_KIND', corrupt_line:i+1, record_count:i };
    }

    prev = storedHash; lastId = rid; lastHash = storedHash;
  }
  result.record_count = lines.length; result.last_record_id = lastId; result.last_hash = lastHash;

  if (!fs.existsSync(checkpoint)) {
    if (lines.length === 0) return { ...result, ok: true, status: 'OK_EMPTY', intents: intentById };
    return { ...result, status: 'UNKNOWN', reason: 'CHECKPOINT_MISSING', intents: intentById };
  }
  let cp;
  try { cp = JSON.parse(fs.readFileSync(checkpoint, 'utf8')); } catch { return { ...result, status: 'BLOCKED', reason: 'CHECKPOINT_CORRUPT', intents: intentById }; }
  const raw = fs.existsSync(records) ? fs.readFileSync(records, 'utf8') : '';
  if (cp.record_count !== lines.length) return { ...result, status: 'UNKNOWN', reason: 'CHECKPOINT_COUNT_MISMATCH', checkpoint: cp, intents: intentById };
  if ((cp.last_hash || GENESIS) !== (lastHash || GENESIS)) return { ...result, status: 'BLOCKED', reason: 'CHECKPOINT_LAST_HASH_MISMATCH', checkpoint: cp, intents: intentById };
  if ((cp.last_record_id || null) !== (lastId || null)) return { ...result, status: 'BLOCKED', reason: 'CHECKPOINT_LAST_ID_MISMATCH', checkpoint: cp, intents: intentById };
  if (cp.file_sha256 !== sha256(raw)) return { ...result, status: 'BLOCKED', reason: 'CHECKPOINT_FILE_HASH_MISMATCH', checkpoint: cp, intents: intentById };
  return { ...result, ok: true, status: 'OK', intents: intentById };
}


// WS756 P0-4: khóa liên tiến trình quanh verify->append->checkpoint.
// Không khóa, hai tiến trình cùng đọc head cũ và ghi hai record cùng
// prev_hash (fork chuỗi) hoặc trùng request_id. Lock = thư mục mkdir
// nguyên tử; stale >30s bị thu hồi (crash giữa append không khóa vĩnh viễn).
function withAuditLock(dir, fn) {
  ensureDir(dir);
  const lockPath = path.join(dir, '.append.lock');
  const deadline = Date.now() + 10000;
  for (;;) {
    try { fs.mkdirSync(lockPath); break; } catch (e) {
      if (e.code !== 'EEXIST') return { ok: false, reason: `AUDIT_LOCK_FAILED:${e.code || e.message}` };
      try {
        const st = fs.statSync(lockPath);
        if (Date.now() - st.mtimeMs > 30000) { fs.rmSync(lockPath, { recursive: true, force: true }); continue; }
      } catch { continue; }
      if (Date.now() > deadline) return { ok: false, reason: 'AUDIT_LOCK_TIMEOUT' };
      const end = Date.now() + 15; while (Date.now() < end) { /* spin ngắn, append là sync */ }
    }
  }
  try { return fn(); } finally { try { fs.rmSync(lockPath, { recursive: true, force: true }); } catch {} }
}

/**
 * WS756 P0-8: neo head hash độc lập. Anchor ghi ngoài audit store
 * (operator/workspace anchor file) để phát hiện truncation/rollback:
 * chuỗi tự verify vẫn xanh khi bị cắt đuôi + rollback checkpoint cùng lúc,
 * nhưng anchor cũ (record_count/last_hash) sẽ lệch.
 */
export function auditAnchor(dir) {
  const v = verifyIntentAuditStore(dir);
  return { schema: 'cai-audit-anchor-v1', store: path.basename(dir), ok: v.ok,
    record_count: v.record_count, last_hash: v.last_hash, last_record_id: v.last_record_id,
    at: new Date().toISOString() };
}
export function verifyAgainstAnchor(dir, anchor) {
  if (!anchor || typeof anchor !== 'object' || !Number.isInteger(anchor.record_count) || anchor.record_count < 0) {
    return { ok: false, reason: 'ANCHOR_INVALID' };
  }
  const v = verifyIntentAuditStore(dir);
  if (!v.ok) return { ok: false, reason: `STORE_INVALID:${v.reason}` };
  if (v.record_count < anchor.record_count) return { ok: false, reason: 'AUDIT_TRUNCATED_VS_ANCHOR', record_count: v.record_count, anchor_count: anchor.record_count };
  const { records } = filesFor(dir);
  const lines = readJsonlLines(records);
  if (anchor.record_count > 0) {
    let rec; try { rec = JSON.parse(lines[anchor.record_count - 1]); } catch { return { ok: false, reason: 'ANCHOR_LINE_CORRUPT' }; }
    if (rec.record_hash !== anchor.last_hash) return { ok: false, reason: 'AUDIT_ROLLBACK_VS_ANCHOR' };
  }
  return { ok: true, record_count: v.record_count, last_hash: v.last_hash, anchor_count: anchor.record_count };
}

function appendRecordLocked(dir, record) {
  ensureDir(dir);
  const v = verifyIntentAuditStore(dir);
  if (!v.ok) return { ok: false, reason: 'VERIFY_BEFORE_APPEND_FAILED', verify: v };
  const prev_hash = v.last_hash || GENESIS;
  const base = { schema: SCHEMA, ...record, prev_hash };
  let record_hash;
  try { record_hash = sha256(canonicalize(base)); } catch (e) { return { ok:false, reason:`CANONICALIZE_ERROR:${e.message}` }; }
  const full = { ...base, record_hash };
  const { records, checkpoint } = filesFor(dir);
  try {
    appendLineFsync(records, JSON.stringify(full));
    atomicWriteJson(checkpoint, buildCheckpoint({ last_record_id: full.record_id, last_hash: record_hash, record_count: v.record_count + 1, recordsPath: records }));
  } catch (e) {
    return { ok:false, reason:`DURABLE_WRITE_FAILED:${e.message}` };
  }
  const post = verifyIntentAuditStore(dir);
  if (!post.ok) return { ok: false, reason: 'POST_APPEND_VERIFY_FAILED', verify: post, record: full };
  return { ok: true, record: full, verify: post };
}

function appendIntentRecordLocked(dir, input) {
  const valid = validateIntentInput(input);
  if (!valid.ok) return { ok:false, reason:valid.reason };
  const v = verifyIntentAuditStore(dir);
  if (!v.ok) return { ok:false, reason:'VERIFY_BEFORE_APPEND_FAILED', verify:v };
  // duplicate intent_id/request_id rejection (fail-closed)
  for (const [intentId, entry] of v.intents.entries()) {
    if (intentId === input.intent_id) return { ok:false, reason:'DUPLICATE_INTENT_ID' };
    if (entry.intent?.request_id === input.request_id) return { ok:false, reason:'DUPLICATE_REQUEST_ID' };
  }
  const record = {
    record_id: `air_${crypto.randomUUID()}`,
    kind: 'INTENT',
    intent_id: input.intent_id,
    request_id: input.request_id,
    task_id: input.task_id,
    action: input.action ?? null,
    ts: input.ts || new Date().toISOString(),
    meta: isPlainObject(input.meta) ? input.meta : null,
  };
  return appendRecordLocked(dir, record);
}

function appendResultRecordLocked(dir, input) {
  const valid = validateResultInput(input);
  if (!valid.ok) return { ok:false, reason:valid.reason };
  if (input.status === 'UNKNOWN' && input.promoted_to_done === true) {
    return { ok:false, reason:'UNKNOWN_TO_DONE_FORBIDDEN' };
  }
  const v = verifyIntentAuditStore(dir);
  if (!v.ok) return { ok:false, reason:'VERIFY_BEFORE_APPEND_FAILED', verify:v };
  const entry = v.intents.get(input.intent_id);
  if (!entry) return { ok:false, reason:'INTENT_NOT_FOUND' };
  if (entry.result) return { ok:false, reason:'DUPLICATE_RESULT_FOR_INTENT' };
  const record = {
    record_id: `arr_${crypto.randomUUID()}`,
    kind: 'RESULT',
    intent_id: input.intent_id,
    status: input.status,
    ts: input.ts || new Date().toISOString(),
    meta: isPlainObject(input.meta) ? input.meta : null,
  };
  return appendRecordLocked(dir, record);
}

export function reconcileIntentAuditStore(dir) {
  const v = verifyIntentAuditStore(dir);
  if (!v.ok) return { ok:false, reason:'VERIFY_FAILED', verify:v, unknown_needs_reconcile:[] };
  const unknown_needs_reconcile = [];
  for (const [intent_id, entry] of v.intents.entries()) {
    if (!entry.result) {
      unknown_needs_reconcile.push({
        intent_id,
        request_id: entry.intent.request_id,
        task_id: entry.intent.task_id,
        status: 'UNKNOWN_NEEDS_RECONCILE',
        reason: 'MISSING_RESULT',
      });
    } else if (entry.result.status === 'UNKNOWN' || entry.result.status === 'UNKNOWN_NEEDS_RECONCILE') {
      unknown_needs_reconcile.push({
        intent_id,
        request_id: entry.intent.request_id,
        task_id: entry.intent.task_id,
        status: 'UNKNOWN_NEEDS_RECONCILE',
        reason: 'AMBIGUOUS_OR_UNKNOWN_RESULT',
      });
    } else if (entry.result.meta && entry.result.meta.board_ok === false) {
      // S4/D6: audit recorded a non-completion outcome; board must not be DONE_VERIFIED for this intent.
      unknown_needs_reconcile.push({
        intent_id,
        request_id: entry.intent.request_id,
        task_id: entry.intent.task_id,
        status: 'UNKNOWN_NEEDS_RECONCILE',
        reason: 'BOARD_NOT_COMPLETED',
      });
    }
  }
  return { ok:true, status: v.status, unknown_needs_reconcile, record_count: v.record_count };
}

export function appendIntentRecord(dir, input) { return withAuditLock(dir, () => appendIntentRecordLocked(dir, input)); }
export function appendResultRecord(dir, input) { return withAuditLock(dir, () => appendResultRecordLocked(dir, input)); }
