#!/usr/bin/env node
// WS755: offline contract validator for a future small-device/TV-box worker.
// Preparation only: no transport, no network, no credential handling. Core
// Runtime remains the decision maker; this only checks that a result envelope
// a small worker would submit is well-formed and fail-closed before any D2
// transport is ever authorized. Reuses WS747 lease/fencing, WS748 heartbeat
// seq + idempotent execution_request_id, WS749 telemetry allowlist/ZERO-PAYMENT.
import fs from 'node:fs';
import crypto from 'node:crypto';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const WORKER_ENVELOPE_SCHEMA = 'cai-small-device-worker-envelope-v1';
export const WORKER_LIMITS = Object.freeze({
  maxEvidenceFiles: 32,
  maxEvidenceBytes: 8 * 1024 * 1024,
  maxTimeoutMs: 15 * 60 * 1000,
  taskClasses: ['LIGHT'],
});
const ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const SHA256 = /^[a-f0-9]{64}$/;
const SECRET_KEY = /(secret|token|password|passwd|credential|api[_-]?key|authorization|cookie|private[_-]?key)/i;
const NON_SECRET_KEYS = new Set(["fencing_token", "tokens_in", "tokens_out"]);

function scanSecrets(value, trail, reasons, depth = 0) {
  // WS759: envelope lồng sâu/khổng lồ không được làm tràn stack validator.
  if (depth > 16) { reasons.push('ENVELOPE_TOO_DEEP'); return; }
  if (Array.isArray(value)) {
    if (value.length > 512) reasons.push('ENVELOPE_ARRAY_TOO_LARGE');
    value.slice(0, 512).forEach((v, i) => scanSecrets(v, `${trail}[${i}]`, reasons, depth + 1));
    return;
  }
  if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      // fencing_token is a lease counter, not a credential.
      if (!NON_SECRET_KEYS.has(k) && SECRET_KEY.test(k)) reasons.push(`SECRET_FIELD:${trail}.${k}`);
      scanSecrets(v, `${trail}.${k}`, reasons, depth + 1);
    }
  }
}

export function validateWorkerEnvelope(env, { now = Date.now() } = {}) {
  const reasons = [];
  if (!env || typeof env !== 'object' || Array.isArray(env)) {
    return { ok: false, reasons: ['ENVELOPE_NOT_OBJECT'] };
  }
  scanSecrets(env, '$', reasons);
  if (env.schema !== WORKER_ENVELOPE_SCHEMA) reasons.push('SCHEMA_MISMATCH');
  for (const f of ['worker_id', 'task_id', 'lease_id', 'execution_request_id', 'trace_id']) {
    if (typeof env[f] !== 'string' || !ID.test(env[f])) reasons.push(`INVALID_${f.toUpperCase()}`);
  }
  if (!Number.isInteger(env.fencing_token) || env.fencing_token < 1) reasons.push('INVALID_FENCING_TOKEN');
  if (!Number.isInteger(env.heartbeat_seq) || env.heartbeat_seq < 0 || env.heartbeat_seq > 1_000_000) reasons.push('INVALID_HEARTBEAT_SEQ');
  if (!WORKER_LIMITS.taskClasses.includes(env.task_class)) reasons.push('TASK_CLASS_NOT_ALLOWED_FOR_SMALL_DEVICE');
  const leaseExp = Date.parse(env.lease_expires_at || '');
  if (!Number.isFinite(leaseExp)) reasons.push('INVALID_LEASE_EXPIRY');
  else if (leaseExp <= now) reasons.push('LEASE_EXPIRED');
  // WS759 clock skew/poisoned lease: expiry xa hơn trần timeout + dung
  // sai đồng hồ là không đáng tin.
  else if (leaseExp - now > WORKER_LIMITS.maxTimeoutMs + 60 * 1000) reasons.push('LEASE_EXPIRY_IMPLAUSIBLE');
  if (!Number.isFinite(env.timeout_ms) || env.timeout_ms <= 0 || env.timeout_ms > WORKER_LIMITS.maxTimeoutMs) {
    reasons.push('TIMEOUT_OUT_OF_LIMITS');
  }
  const evidence = Array.isArray(env.evidence) ? env.evidence : null;
  if (!evidence || evidence.length === 0) reasons.push('EVIDENCE_REQUIRED');
  else {
    if (evidence.length > WORKER_LIMITS.maxEvidenceFiles) reasons.push('TOO_MANY_EVIDENCE_FILES');
    let total = 0; const seen = new Set();
    for (const e of evidence) {
      const p = e && typeof e.path === 'string' ? e.path : '';
      if (!p || path.isAbsolute(p) || p.split('/').includes('..') || p.includes('\\') || p.includes('\0')) {
        reasons.push(`EVIDENCE_PATH_ESCAPE:${p || '<empty>'}`);
      }
      if (seen.has(p)) reasons.push(`EVIDENCE_DUPLICATE:${p}`);
      seen.add(p);
      if (!SHA256.test(e?.sha256 || '')) reasons.push(`EVIDENCE_HASH_INVALID:${p || '<empty>'}`);
      if (!Number.isInteger(e?.bytes) || e.bytes < 1) reasons.push(`EVIDENCE_BYTES_INVALID:${p || '<empty>'}`);
      else total += e.bytes;
      if (e?.symlink === true) reasons.push(`EVIDENCE_SYMLINK:${p}`);
    }
    if (total > WORKER_LIMITS.maxEvidenceBytes) reasons.push('EVIDENCE_TOO_LARGE');
  }
  const tel = env.telemetry;
  if (!tel || typeof tel !== 'object') reasons.push('TELEMETRY_REQUIRED');
  else {
    if (tel.cost_class !== 'FREE') reasons.push('NON_FREE_COST_CLASS');
    for (const f of ['provider', 'model_id', 'stage']) {
      if (typeof tel[f] !== 'string' || !tel[f]) reasons.push(`TELEMETRY_${f.toUpperCase()}_REQUIRED`);
    }
    for (const f of ['tokens_in', 'tokens_out', 'retry_count']) {
      const max = f === 'retry_count' ? 1000 : 100_000_000;
      if (tel[f] != null && (!Number.isInteger(tel[f]) || tel[f] < 0 || tel[f] > max)) reasons.push(`TELEMETRY_${f.toUpperCase()}_INVALID`);
    }
    for (const f of ['provider', 'model_id', 'stage']) {
      if (typeof tel[f] === 'string' && !ID.test(tel[f])) reasons.push(`TELEMETRY_${f.toUpperCase()}_INVALID`);
    }
  }
  if (env.status !== 'COMPLETED' && env.status !== 'FAILED' && env.status !== 'UNKNOWN') {
    reasons.push('INVALID_STATUS');
  }
  return reasons.length
    ? { ok: false, reasons }
    : { ok: true, reasons: [], envelope: { schema: WORKER_ENVELOPE_SCHEMA, worker_id: env.worker_id, task_id: env.task_id, status: env.status, evidence_files: evidence.length } };
}

// WS793: light-task runner for a small device (TV box). EXTEND of the WS755
// contract, no new module/transport: the same file runs standalone on the
// device (node small-device-worker-contract.mjs --run --file task.json
// [--state state.json]) with an allowlist of tiny, side-effect-free kinds.
// No network, no credential, no shell. Core still verifies the envelope
// offline (validateWorkerEnvelope) and recomputes the result hash.
export const LIGHT_TASK_KINDS = Object.freeze(['sha256_text', 'manifest_digest', 'syntax_check_js']);
export const LIGHT_LIMITS = Object.freeze({ maxInputBytes: 64 * 1024, maxManifestEntries: 128, maxTimeoutMs: 60 * 1000 });
const sha256hex = (data) => crypto.createHash('sha256').update(data).digest('hex');
const canonical = (v) => Array.isArray(v) ? '[' + v.map(canonical).join(',') + ']'
  : (v && typeof v === 'object')
    ? '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + canonical(v[k])).join(',') + '}'
    : JSON.stringify(v);

export function runLightTask(task, { now = Date.now(), state = null } = {}) {
  const reasons = [];
  if (!task || typeof task !== 'object' || Array.isArray(task)) return { ok: false, reasons: ['TASK_NOT_OBJECT'] };
  scanSecrets(task, '$', reasons);
  for (const f of ['worker_id', 'task_id', 'lease_id', 'execution_request_id', 'trace_id']) {
    if (typeof task[f] !== 'string' || !ID.test(task[f])) reasons.push(`INVALID_${f.toUpperCase()}`);
  }
  if (!Number.isInteger(task.fencing_token) || task.fencing_token < 1) reasons.push('INVALID_FENCING_TOKEN');
  if (!Number.isInteger(task.heartbeat_seq) || task.heartbeat_seq < 0) reasons.push('INVALID_HEARTBEAT_SEQ');
  const leaseExp = Date.parse(task.lease_expires_at || '');
  if (!Number.isFinite(leaseExp)) reasons.push('INVALID_LEASE_EXPIRY');
  else if (leaseExp <= now) reasons.push('LEASE_EXPIRED');
  else if (leaseExp - now > LIGHT_LIMITS.maxTimeoutMs + 60 * 1000) reasons.push('LEASE_EXPIRY_IMPLAUSIBLE');
  if (!Number.isFinite(task.timeout_ms) || task.timeout_ms <= 0 || task.timeout_ms > LIGHT_LIMITS.maxTimeoutMs) {
    reasons.push('TIMEOUT_OUT_OF_LIMITS');
  }
  if (!LIGHT_TASK_KINDS.includes(task.kind)) reasons.push(`KIND_NOT_ALLOWLISTED:${String(task.kind)}`);
  if (reasons.length) return { ok: false, reasons };
  // Idempotent replay: same execution_request_id returns the stored result
  // without re-running; heartbeat regression for a new execution fails closed.
  if (state && state.executions && state.executions[task.execution_request_id]) {
    const prev = state.executions[task.execution_request_id];
    return { ok: true, idempotent: true, reasons: [], envelope: prev.envelope, result: prev.result };
  }
  if (state && Number.isInteger(state.last_heartbeat_seq) && task.heartbeat_seq < state.last_heartbeat_seq) {
    return { ok: false, reasons: ['HEARTBEAT_SEQ_REGRESSION'] };
  }
  const input = task.input;
  let output = null;
  if (task.kind === 'sha256_text') {
    if (typeof input?.text !== 'string') return { ok: false, reasons: ['INPUT_TEXT_REQUIRED'] };
    const bytes = Buffer.byteLength(input.text, 'utf8');
    if (bytes > LIGHT_LIMITS.maxInputBytes) return { ok: false, reasons: ['INPUT_TOO_LARGE'] };
    output = { sha256: sha256hex(input.text), bytes };
  } else if (task.kind === 'manifest_digest') {
    const entries = input?.entries;
    if (!Array.isArray(entries) || entries.length === 0) return { ok: false, reasons: ['MANIFEST_ENTRIES_REQUIRED'] };
    if (entries.length > LIGHT_LIMITS.maxManifestEntries) return { ok: false, reasons: ['MANIFEST_TOO_LARGE'] };
    for (const e of entries) {
      const pth = e && typeof e.path === 'string' ? e.path : '';
      if (!pth || path.isAbsolute(pth) || pth.split('/').includes('..') || pth.includes('\\')) {
        return { ok: false, reasons: [`MANIFEST_PATH_ESCAPE:${pth || '<empty>'}`] };
      }
      if (!SHA256.test(e?.sha256 || '')) return { ok: false, reasons: [`MANIFEST_HASH_INVALID:${pth}`] };
    }
    const sorted = [...entries].sort((a, b) => a.path.localeCompare(b.path))
      .map((e) => ({ path: e.path, sha256: e.sha256 }));
    output = { entries: sorted.length, manifest_sha256: sha256hex(canonical(sorted)) };
  } else if (task.kind === 'syntax_check_js') {
    if (typeof input?.source !== 'string') return { ok: false, reasons: ['INPUT_SOURCE_REQUIRED'] };
    const bytes = Buffer.byteLength(input.source, 'utf8');
    if (bytes > LIGHT_LIMITS.maxInputBytes) return { ok: false, reasons: ['INPUT_TOO_LARGE'] };
    try { new vm.Script(input.source); output = { syntax_ok: true, bytes }; }
    catch (e) { output = { syntax_ok: false, bytes, error: String(e.message).slice(0, 200) }; }
  }
  const result = {
    task_id: task.task_id, execution_request_id: task.execution_request_id,
    kind: task.kind, output,
  };
  result.result_sha256 = sha256hex(canonical(result));
  const resultJson = canonical(result);
  const envelope = {
    schema: WORKER_ENVELOPE_SCHEMA, worker_id: task.worker_id, task_id: task.task_id,
    lease_id: task.lease_id, execution_request_id: task.execution_request_id,
    trace_id: task.trace_id, fencing_token: task.fencing_token,
    heartbeat_seq: task.heartbeat_seq, task_class: 'LIGHT',
    lease_expires_at: task.lease_expires_at, timeout_ms: task.timeout_ms,
    status: 'COMPLETED',
    evidence: [{ path: 'result.json', sha256: sha256hex(resultJson), bytes: Buffer.byteLength(resultJson, 'utf8') }],
    telemetry: { provider: 'local', model_id: 'none', stage: 'execute', cost_class: 'FREE', tokens_in: 0, tokens_out: 0, retry_count: 0 },
  };
  const check = validateWorkerEnvelope(envelope, { now });
  if (!check.ok) return { ok: false, reasons: check.reasons };
  if (state) {
    state.executions = state.executions || {};
    state.executions[task.execution_request_id] = { envelope, result };
    state.last_heartbeat_seq = Math.max(state.last_heartbeat_seq || 0, task.heartbeat_seq);
  }
  return { ok: true, idempotent: false, reasons: [], envelope, result };
}

function main(argv = process.argv.slice(2)) {
  if (argv.includes('--run')) {
    const i = argv.indexOf('--file');
    if (i < 0 || !argv[i + 1]) { console.error('Usage: --run --file <task.json> [--state <state.json>]'); process.exit(2); }
    let task;
    try {
      if (fs.statSync(argv[i + 1]).size > 1024 * 1024) throw new Error('task exceeds 1MB');
      task = JSON.parse(fs.readFileSync(argv[i + 1], 'utf8'));
    } catch (e) { console.log(JSON.stringify({ ok: false, reasons: [`UNREADABLE_TASK:${e.message}`] })); process.exit(1); }
    const si = argv.indexOf('--state');
    let state = { executions: {}, last_heartbeat_seq: 0 };
    if (si >= 0 && argv[si + 1] && fs.existsSync(argv[si + 1])) {
      try { state = JSON.parse(fs.readFileSync(argv[si + 1], 'utf8')); }
      catch { console.log(JSON.stringify({ ok: false, reasons: ['STATE_UNREADABLE'] })); process.exit(1); }
    }
    const started = Date.now();
    const r = runLightTask(task, { state });
    r.duration_ms = Date.now() - started;
    r.mem_available_mb = (() => { try { const m = fs.readFileSync('/proc/meminfo', 'utf8').match(/MemAvailable:\s+(\d+)\s+kB/); return m ? Math.floor(+m[1] / 1024) : null; } catch { return null; } })();
    if (si >= 0 && argv[si + 1] && r.ok) {
      const tmp = argv[si + 1] + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(state));
      fs.renameSync(tmp, argv[si + 1]);
    }
    console.log(JSON.stringify(r));
    process.exit(r.ok ? 0 : 1);
  }
  const i = argv.indexOf('--file');
  if (i < 0 || !argv[i + 1]) {
    console.error('Usage: npm run mvp:worker-check -- --file <envelope.json>');
    console.error('Offline validation only: no transport, no network, no credential.');
    process.exit(2);
  }
  let env;
  try {
    if (fs.statSync(argv[i + 1]).size > 1024 * 1024) throw new Error('envelope exceeds 1MB');
    env = JSON.parse(fs.readFileSync(argv[i + 1], 'utf8'));
  }
  catch (e) { console.log(JSON.stringify({ ok: false, reasons: [`UNREADABLE_ENVELOPE:${e.message}`] })); process.exit(1); }
  const r = validateWorkerEnvelope(env);
  console.log(JSON.stringify(r, null, 2));
  process.exit(r.ok ? 0 : 1);
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
