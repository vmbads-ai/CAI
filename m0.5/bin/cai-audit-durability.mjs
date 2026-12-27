#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { redact } from '../approval-broker/src/audit.js';

const SCHEMA = 'cai-audit-record-v1';
const GENESIS = 'GENESIS';

function usage() {
  return [
    'Usage:',
    '  node m0.5/bin/cai-audit-durability.mjs append --dir <dir> --actor <a> --action <a> --subject-type <t> --subject-id <id> --decision <d> --reason <r> [--request-id <id>] [--evidence <ref>] [--record-id <id>] [--ts <iso>]',
    '  node m0.5/bin/cai-audit-durability.mjs verify --dir <dir>',
    '  node m0.5/bin/cai-audit-durability.mjs status --dir <dir>',
    '',
    'Notes: append-only evidence records only. No dispatch capture. No secrets. Fail-closed on integrity mismatch.'
  ].join('\n');
}

function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const k = a.slice(2);
      const v = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : 'true';
      out[k] = v;
    } else out._.push(a);
  }
  return out;
}

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function canonicalize(value) {
  if (value === null) return 'null';
  const t = typeof value;
  if (t === 'string') return JSON.stringify(value);
  if (t === 'number') {
    if (!Number.isFinite(value)) throw new Error('UNSUPPORTED_NUMBER');
    return Object.is(value, -0) ? '0' : JSON.stringify(value);
  }
  if (t === 'boolean') return value ? 'true' : 'false';
  if (Array.isArray(value)) return `[${value.map(canonicalize).join(',')}]`;
  if (isPlainObject(value)) {
    const keys = Object.keys(value).sort();
    return `{${keys.map(k => `${JSON.stringify(k)}:${canonicalize(value[k])}`).join(',')}}`;
  }
  throw new Error(`UNSUPPORTED_TYPE:${t}`);
}

function sha256(s) {
  return crypto.createHash('sha256').update(s).digest('hex');
}

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function filesFor(dir) {
  return {
    records: path.join(dir, 'audit-records.jsonl'),
    checkpoint: path.join(dir, 'audit-records.checkpoint.json'),
  };
}

function readJsonlLines(file) {
  if (!fs.existsSync(file)) return [];
  const raw = fs.readFileSync(file, 'utf8');
  if (raw === '') return [];
  const lines = raw.split('\n');
  // allow trailing newline
  if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
  return lines;
}

function atomicWriteJson(file, obj) {
  const dir = path.dirname(file);
  ensureDir(dir);
  const tmp = `${file}.tmp.${process.pid}.${Date.now()}`;
  const fd = fs.openSync(tmp, 'w', 0o600);
  try {
    fs.writeFileSync(fd, JSON.stringify(obj, null, 2) + '\n', 'utf8');
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmp, file);
  const dfd = fs.openSync(dir, 'r');
  try { fs.fsyncSync(dfd); } finally { fs.closeSync(dfd); }
}

function appendLineFsync(file, line) {
  const dir = path.dirname(file);
  ensureDir(dir);
  const fd = fs.openSync(file, 'a', 0o600);
  try {
    fs.writeFileSync(fd, line + '\n', 'utf8');
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  const dfd = fs.openSync(dir, 'r');
  try { fs.fsyncSync(dfd); } finally { fs.closeSync(dfd); }
}

function looksSensitiveKey(key) {
  return /secret|token|password|passwd|credential|api.?key|private.?key|cookie|authorization|session.?id/i.test(String(key));
}

function containsSensitiveMarker(value, seen = new WeakSet()) {
  if (typeof value === 'string') return false;
  if (value && typeof value === 'object') {
    if (seen.has(value)) return false;
    seen.add(value);
    if (Array.isArray(value)) return value.some(v => containsSensitiveMarker(v, seen));
    for (const [k, v] of Object.entries(value)) {
      if (looksSensitiveKey(k) && v !== '<REDACTED>' && v !== null && v !== undefined) return true;
      if (containsSensitiveMarker(v, seen)) return true;
    }
  }
  return false;
}

function redactRecord(input) {
  const redacted = redact(input);
  return redacted;
}

function computeRecordHash(recordWithoutHash) {
  return sha256(canonicalize(recordWithoutHash));
}

function loadCheckpoint(file) {
  if (!fs.existsSync(file)) return null;
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function buildCheckpoint({ last_record_id, last_hash, record_count, recordsPath }) {
  const raw = fs.existsSync(recordsPath) ? fs.readFileSync(recordsPath, 'utf8') : '';
  return {
    schema: 'cai-audit-checkpoint-v1',
    updated_at: new Date().toISOString(),
    last_record_id,
    last_hash,
    record_count,
    file_sha256: sha256(raw),
  };
}

function verifyDir(dir) {
  const { records, checkpoint } = filesFor(dir);
  const result = {
    ok: false,
    status: 'UNKNOWN',
    reason: null,
    record_count: 0,
    last_record_id: null,
    last_hash: null,
    checkpoint_present: fs.existsSync(checkpoint),
    records_present: fs.existsSync(records),
  };

  const lines = readJsonlLines(records);
  const seenIds = new Set();
  let prev = GENESIS;
  let lastId = null;
  let lastHash = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    let rec;
    try { rec = JSON.parse(line); } catch {
      return { ...result, status: 'BLOCKED', reason: 'CORRUPT_JSONL_LINE', corrupt_line: i + 1, record_count: i };
    }
    if (!isPlainObject(rec)) return { ...result, status: 'BLOCKED', reason: 'INVALID_RECORD_TYPE', corrupt_line: i + 1, record_count: i };
    const expectedPrev = rec.prev_hash;
    const storedHash = rec.record_hash;
    if (typeof storedHash !== 'string' || !/^[a-f0-9]{64}$/.test(storedHash)) {
      return { ...result, status: 'BLOCKED', reason: 'MISSING_OR_INVALID_RECORD_HASH', corrupt_line: i + 1, record_count: i };
    }
    if (expectedPrev !== prev) {
      return { ...result, status: 'BLOCKED', reason: 'HASH_CHAIN_MISMATCH', corrupt_line: i + 1, record_count: i, expected_prev: prev, actual_prev: expectedPrev };
    }
    const copy = { ...rec };
    delete copy.record_hash;
    let computed;
    try { computed = computeRecordHash(copy); } catch (e) {
      return { ...result, status: 'BLOCKED', reason: `CANONICALIZE_ERROR:${e.message}`, corrupt_line: i + 1, record_count: i };
    }
    if (computed !== storedHash) {
      return { ...result, status: 'BLOCKED', reason: 'RECORD_HASH_MISMATCH', corrupt_line: i + 1, record_count: i };
    }
    const rid = rec.record_id;
    if (typeof rid !== 'string' || !rid) return { ...result, status: 'BLOCKED', reason: 'MISSING_RECORD_ID', corrupt_line: i + 1, record_count: i };
    if (seenIds.has(rid)) return { ...result, status: 'BLOCKED', reason: 'DUPLICATE_RECORD_ID', corrupt_line: i + 1, record_id: rid, record_count: i };
    seenIds.add(rid);
    prev = storedHash;
    lastId = rid;
    lastHash = storedHash;
  }

  result.record_count = lines.length;
  result.last_record_id = lastId;
  result.last_hash = lastHash;

  if (!fs.existsSync(checkpoint)) {
    if (lines.length === 0) {
      return { ...result, ok: true, status: 'OK_EMPTY', reason: null };
    }
    return { ...result, status: 'UNKNOWN', reason: 'CHECKPOINT_MISSING' };
  }

  let cp;
  try { cp = loadCheckpoint(checkpoint); } catch {
    return { ...result, status: 'BLOCKED', reason: 'CHECKPOINT_CORRUPT' };
  }
  const raw = fs.existsSync(records) ? fs.readFileSync(records, 'utf8') : '';
  const expectedFileHash = sha256(raw);
  if (cp.record_count !== lines.length) return { ...result, status: 'UNKNOWN', reason: 'CHECKPOINT_COUNT_MISMATCH', checkpoint: cp };
  if (cp.last_hash !== (lastHash || GENESIS) && !(lastHash === null && cp.last_hash === GENESIS)) {
    return { ...result, status: 'BLOCKED', reason: 'CHECKPOINT_LAST_HASH_MISMATCH', checkpoint: cp };
  }
  if (cp.last_record_id !== lastId) return { ...result, status: 'BLOCKED', reason: 'CHECKPOINT_LAST_ID_MISMATCH', checkpoint: cp };
  if (cp.file_sha256 !== expectedFileHash) return { ...result, status: 'BLOCKED', reason: 'CHECKPOINT_FILE_HASH_MISMATCH', checkpoint: cp };

  return { ...result, ok: true, status: 'OK', reason: null };
}

function cmdAppend(args) {
  const dir = args.dir;
  if (!dir) throw new Error('MISSING_--dir');
  const actor = args.actor || 'unknown';
  const action = args.action || 'unknown';
  const subjectType = args['subject-type'] || 'unknown';
  const subjectId = args['subject-id'] || 'unknown';
  const decision = args.decision || 'INFO';
  const reason = args.reason || '';
  const requestId = args['request-id'] || null;
  const evidenceRefs = args.evidence ? [args.evidence] : [];
  const recordId = args['record-id'] || `ar_${crypto.randomUUID()}`;
  const ts = args.ts || new Date().toISOString();

  const { records, checkpoint } = filesFor(dir);
  ensureDir(dir);

  const current = verifyDir(dir);
  if (!current.ok) {
    // Fail-closed: do not append to broken/unknown chain
    const msg = { ok: false, status: 'BLOCKED', reason: 'VERIFY_BEFORE_APPEND_FAILED', verify: current };
    console.log(JSON.stringify(msg));
    process.exit(2);
  }

  // duplicate id check (verify already checked existing, but be explicit)
  if (current.record_count > 0) {
    const lines = readJsonlLines(records);
    for (const line of lines) {
      try { const r = JSON.parse(line); if (r && r.record_id === recordId) {
        console.log(JSON.stringify({ ok: false, status: 'BLOCKED', reason: 'DUPLICATE_RECORD_ID', record_id: recordId }));
        process.exit(2);
      } } catch { /* verify would have caught */ }
    }
  }

  const base = {
    schema: SCHEMA,
    record_id: recordId,
    ts,
    prev_hash: current.last_hash || GENESIS,
    actor,
    action,
    subject: { type: subjectType, id: subjectId },
    decision,
    reason,
    request_id: requestId,
    binding: null,
    evidence_refs: evidenceRefs,
    redacted: true,
  };

  const safe = redactRecord(base);
  if (containsSensitiveMarker(safe)) {
    console.log(JSON.stringify({ ok: false, status: 'BLOCKED', reason: 'SENSITIVE_VALUE_DETECTED_AFTER_REDACT' }));
    process.exit(2);
  }
  const recordHash = computeRecordHash(safe);
  const record = { ...safe, record_hash: recordHash };
  // final canonical sanity
  computeRecordHash(safe);

  const line = JSON.stringify(record);
  appendLineFsync(records, line);

  const cp = buildCheckpoint({ last_record_id: recordId, last_hash: recordHash, record_count: current.record_count + 1, recordsPath: records });
  atomicWriteJson(checkpoint, cp);

  const post = verifyDir(dir);
  if (!post.ok) {
    console.log(JSON.stringify({ ok: false, status: 'BLOCKED', reason: 'POST_APPEND_VERIFY_FAILED', verify: post }));
    process.exit(2);
  }

  console.log(JSON.stringify({ ok: true, status: 'APPENDED', record_id: recordId, record_hash: recordHash, prev_hash: record.prev_hash, dir }));
}

function cmdVerify(args) {
  const dir = args.dir;
  if (!dir) throw new Error('MISSING_--dir');
  const res = verifyDir(dir);
  console.log(JSON.stringify(res));
  process.exit(res.ok ? 0 : 2);
}

function cmdStatus(args) {
  const dir = args.dir;
  if (!dir) throw new Error('MISSING_--dir');
  const res = verifyDir(dir);
  console.log(JSON.stringify({ ...res, files: filesFor(dir) }));
  process.exit(res.ok ? 0 : 2);
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const cmd = args._[0];
  if (!cmd || args.help || args.h) {
    console.log(usage());
    process.exit(cmd ? 0 : 1);
  }
  try {
    if (cmd === 'append') return cmdAppend(args);
    if (cmd === 'verify') return cmdVerify(args);
    if (cmd === 'status') return cmdStatus(args);
    console.error(`UNKNOWN_COMMAND:${cmd}`);
    console.log(usage());
    process.exit(1);
  } catch (e) {
    console.log(JSON.stringify({ ok: false, status: 'BLOCKED', reason: `ERROR:${e?.message || String(e)}` }));
    process.exit(2);
  }
}

main();
