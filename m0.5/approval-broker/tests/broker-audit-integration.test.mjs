import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ApprovalBroker, loadAllowlist } from '../src/broker.js';
import { verifyDispatchAuditStore, appendDispatchAuditRecord } from '../src/broker-audit-bridge.mjs';

const NOW = Date.parse('2026-12-06T00:00:00Z');
function tmpDir() { return fs.mkdtempSync(path.join(os.tmpdir(), 'cai-ws113b-')); }
async function makeBroker(tmp, opts = {}) {
  const allowlist = await loadAllowlist(new URL('../config/allowlist.json', import.meta.url));
  return ApprovalBroker.create({
    allowlist,
    logDir: path.join(tmp, 'log'),
    stateFile: path.join(tmp, 'state.json'),
    lockFile: path.join(tmp, 'lock'),
    walFile: path.join(tmp, 'wal.jsonl'),
    now: () => NOW,
    ...opts,
  });
}

async function denyDispatch(tmp, opts = {}) {
  const broker = await makeBroker(tmp, opts);
  const r = await broker.authorizeDispatch({ actionId: 'dispatch.task', params: { task_id: 'CAI-1' }, reason: 'test' });
  return { broker, r };
}

test('B21 missing store (uninitialized) is verifiable-empty and first append is integrity-recorded', async () => {
  const tmp = tmpDir();
  const dir = path.join(tmp, 'log', 'dispatch-audit');
  const v = verifyDispatchAuditStore(dir);
  assert.equal(v.ok, true);
  assert.equal(v.status, 'OK_EMPTY');
  const { r } = await denyDispatch(tmp);
  assert.equal(r.decision, 'DENY');
  assert.equal(r.reason, 'OWNER_APPROVAL_REQUIRED');
  assert.equal(r.auditIntegrityOk, true);
  const v2 = verifyDispatchAuditStore(dir);
  assert.equal(v2.ok, true);
  assert.equal(v2.record_count, 1);
});

test('B22 corrupt audit record fails closed on append/verify', async () => {
  const tmp = tmpDir();
  const dir = path.join(tmp, 'log', 'dispatch-audit');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'dispatch-audit.jsonl'), '{"bad"\n');
  const v = verifyDispatchAuditStore(dir);
  assert.equal(v.ok, false);
  assert.match(v.reason, /CORRUPT_JSONL_LINE/);
  const { r } = await denyDispatch(tmp);
  assert.equal(r.decision, 'DENY');
  assert.equal(r.auditIntegrityOk, false);
  assert.match(String(r.auditIntegrityError), /VERIFY_BEFORE_APPEND_FAILED|CORRUPT_JSONL_LINE/);
});

test('B23 tampered hash chain fails closed', async () => {
  const tmp = tmpDir();
  const dir = path.join(tmp, 'log', 'dispatch-audit');
  const first = appendDispatchAuditRecord(dir, { record_id: 'r1', event: 'TEST', action_id: 'dispatch.task' });
  assert.equal(first.ok, true);
  const recPath = path.join(dir, 'dispatch-audit.jsonl');
  const line = JSON.parse(fs.readFileSync(recPath, 'utf8').trim());
  line.record_hash = '0'.repeat(64);
  fs.writeFileSync(recPath, JSON.stringify(line) + '\n');
  const v = verifyDispatchAuditStore(dir);
  assert.equal(v.ok, false);
  const { r } = await denyDispatch(tmp);
  assert.equal(r.decision, 'DENY');
  assert.equal(r.auditIntegrityOk, false);
});

test('B24 invalid previous hash fails closed', async () => {
  const tmp = tmpDir();
  const dir = path.join(tmp, 'log', 'dispatch-audit');
  appendDispatchAuditRecord(dir, { record_id: 'r1', event: 'TEST', action_id: 'dispatch.task' });
  const recPath = path.join(dir, 'dispatch-audit.jsonl');
  const line = JSON.parse(fs.readFileSync(recPath, 'utf8').trim());
  line.prev_hash = 'f'.repeat(64);
  fs.writeFileSync(recPath, JSON.stringify(line) + '\n');
  const v = verifyDispatchAuditStore(dir);
  assert.equal(v.ok, false);
  assert.match(v.reason, /HASH_CHAIN_MISMATCH|RECORD_HASH_MISMATCH/);
  const { r } = await denyDispatch(tmp);
  assert.equal(r.decision, 'DENY');
  assert.equal(r.auditIntegrityOk, false);
});

test('B25 checkpoint mismatch / interrupted append evidence fails closed', async () => {
  const tmp = tmpDir();
  const dir = path.join(tmp, 'log', 'dispatch-audit');
  appendDispatchAuditRecord(dir, { record_id: 'r1', event: 'TEST', action_id: 'dispatch.task' });
  fs.writeFileSync(path.join(dir, 'dispatch-audit.checkpoint.json'), '{"schema":"bad"}\n');
  const v = verifyDispatchAuditStore(dir);
  assert.equal(v.ok, false);
  const { r } = await denyDispatch(tmp);
  assert.equal(r.decision, 'DENY');
  assert.equal(r.auditIntegrityOk, false);
});

test('B26 duplicate event record_id fails closed', async () => {
  const tmp = tmpDir();
  const dir = path.join(tmp, 'log', 'dispatch-audit');
  const a = appendDispatchAuditRecord(dir, { record_id: 'dup-1', event: 'TEST', action_id: 'dispatch.task' });
  assert.equal(a.ok, true);
  const recPath = path.join(dir, 'dispatch-audit.jsonl');
  const lines = fs.readFileSync(recPath, 'utf8').trim().split('\n');
  const first = JSON.parse(lines[0]);
  const second = { ...first, prev_hash: first.record_hash, record_id: 'dup-1' };
  const crypto = await import('node:crypto');
  const copy = { ...second }; delete copy.record_hash;
  const canonical = (value) => {
    if (value === null) return 'null';
    const t = typeof value;
    if (t === 'string') return JSON.stringify(value);
    if (t === 'number') return JSON.stringify(value);
    if (t === 'boolean') return value ? 'true' : 'false';
    if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
    const keys = Object.keys(value).sort();
    return `{${keys.map(k => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`;
  };
  second.record_hash = crypto.createHash('sha256').update(canonical(copy)).digest('hex');
  fs.appendFileSync(recPath, JSON.stringify(second) + '\n');
  const v = verifyDispatchAuditStore(dir);
  assert.equal(v.ok, false);
  assert.match(v.reason, /DUPLICATE_RECORD_ID|CHECKPOINT_/);
});

test('B27 invalid schema/record type fails closed', async () => {
  const tmp = tmpDir();
  const dir = path.join(tmp, 'log', 'dispatch-audit');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'dispatch-audit.jsonl'), JSON.stringify(['not-object']) + '\n');
  const v = verifyDispatchAuditStore(dir);
  assert.equal(v.ok, false);
  assert.match(v.reason, /INVALID_RECORD_TYPE/);
});

test('B28 broker dispatch audit failure surfaces and still denies (no allow)', async () => {
  const tmp = tmpDir();
  const dir = path.join(tmp, 'log', 'dispatch-audit');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'dispatch-audit.jsonl'), '{"broken"\n');
  const { r } = await denyDispatch(tmp);
  assert.equal(r.decision, 'DENY');
  assert.equal(r.execution, null);
  assert.equal(r.auditIntegrityOk, false);
  assert.ok(r.auditIntegrityError);
});

test('B29 delegation/default dispatch path remains denied and does not execute', async () => {
  const tmp = tmpDir();
  const { r } = await denyDispatch(tmp);
  assert.equal(r.decision, 'DENY');
  assert.equal(r.reason, 'OWNER_APPROVAL_REQUIRED');
  assert.equal(r.execution, null);
});

test('B30 verify-before-append failure blocks audit append (fail closed)', async () => {
  const tmp = tmpDir();
  const dir = path.join(tmp, 'log', 'dispatch-audit');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'dispatch-audit.jsonl'), '{"broken"\n');
  const res = appendDispatchAuditRecord(dir, { record_id: 'x', event: 'TEST' });
  assert.equal(res.ok, false);
  assert.equal(res.reason, 'VERIFY_BEFORE_APPEND_FAILED');
});

test('B42 no executor side effects on audit-integrity failure', async () => {
  const tmp = tmpDir();
  const dir = path.join(tmp, 'log', 'dispatch-audit');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'dispatch-audit.jsonl'), '{"broken"\n');
  const broker = await makeBroker(tmp);
  let sideEffect = 0;
  const r = await broker.authorizeDispatch({ actionId: 'dispatch.task', params: { task_id: 'CAI-1' }, reason: 'test', executor: () => { sideEffect++; } });
  assert.equal(r.decision, 'DENY');
  assert.equal(sideEffect, 0);
  assert.equal(r.auditIntegrityOk, false);
});
