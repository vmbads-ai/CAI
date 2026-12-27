import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { redact } from './audit.js';

const GENESIS = 'GENESIS';
const SCHEMA = 'cai-broker-dispatch-audit-v1';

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
function filesFor(dir) { return { records: path.join(dir, 'dispatch-audit.jsonl'), checkpoint: path.join(dir, 'dispatch-audit.checkpoint.json') }; }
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

export function verifyDispatchAuditStore(dir) {
  const { records, checkpoint } = filesFor(dir);
  const result = { ok: false, status: 'UNKNOWN', reason: null, record_count: 0, last_record_id: null, last_hash: null, checkpoint_present: fs.existsSync(checkpoint), records_present: fs.existsSync(records) };
  const lines = readJsonlLines(records);
  const seenIds = new Set();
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
    if (seenIds.has(rid)) return { ...result, status: 'BLOCKED', reason: 'DUPLICATE_RECORD_ID', corrupt_line: i + 1, record_id: rid, record_count: i };
    seenIds.add(rid);
    prev = storedHash; lastId = rid; lastHash = storedHash;
  }
  result.record_count = lines.length; result.last_record_id = lastId; result.last_hash = lastHash;
  if (!fs.existsSync(checkpoint)) {
    if (lines.length === 0) return { ...result, ok: true, status: 'OK_EMPTY' };
    return { ...result, status: 'UNKNOWN', reason: 'CHECKPOINT_MISSING' };
  }
  let cp;
  try { cp = JSON.parse(fs.readFileSync(checkpoint, 'utf8')); } catch { return { ...result, status: 'BLOCKED', reason: 'CHECKPOINT_CORRUPT' }; }
  const raw = fs.existsSync(records) ? fs.readFileSync(records, 'utf8') : '';
  if (cp.record_count !== lines.length) return { ...result, status: 'UNKNOWN', reason: 'CHECKPOINT_COUNT_MISMATCH', checkpoint: cp };
  if ((cp.last_hash || GENESIS) !== (lastHash || GENESIS)) return { ...result, status: 'BLOCKED', reason: 'CHECKPOINT_LAST_HASH_MISMATCH', checkpoint: cp };
  if ((cp.last_record_id || null) !== (lastId || null)) return { ...result, status: 'BLOCKED', reason: 'CHECKPOINT_LAST_ID_MISMATCH', checkpoint: cp };
  if (cp.file_sha256 !== sha256(raw)) return { ...result, status: 'BLOCKED', reason: 'CHECKPOINT_FILE_HASH_MISMATCH', checkpoint: cp };
  return { ...result, ok: true, status: 'OK' };
}

function buildCheckpoint({ last_record_id, last_hash, record_count, recordsPath }) {
  const raw = fs.existsSync(recordsPath) ? fs.readFileSync(recordsPath, 'utf8') : '';
  return { schema: 'cai-broker-dispatch-audit-checkpoint-v1', updated_at: new Date().toISOString(), last_record_id, last_hash, record_count, file_sha256: sha256(raw) };
}

export function appendDispatchAuditRecord(dir, input) {
  ensureDir(dir);
  const v = verifyDispatchAuditStore(dir);
  if (!v.ok) return { ok: false, reason: 'VERIFY_BEFORE_APPEND_FAILED', verify: v };
  const safe = redact(input);
  const prev_hash = v.last_hash || GENESIS;
  const base = { schema: SCHEMA, ...safe, prev_hash };
  const record_hash = sha256(canonicalize(base));
  const full = { ...base, record_hash };
  const { records, checkpoint } = filesFor(dir);
  appendLineFsync(records, JSON.stringify(full));
  atomicWriteJson(checkpoint, buildCheckpoint({ last_record_id: full.record_id, last_hash: record_hash, record_count: v.record_count + 1, recordsPath: records }));
  const post = verifyDispatchAuditStore(dir);
  if (!post.ok) return { ok: false, reason: 'POST_APPEND_VERIFY_FAILED', verify: post, record: full };
  return { ok: true, record: full, verify: post };
}
