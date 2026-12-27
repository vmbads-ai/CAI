// WS755: offline small-device worker envelope contract (no transport/D2).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { validateWorkerEnvelope, WORKER_ENVELOPE_SCHEMA, WORKER_LIMITS } from '../small-device-worker-contract.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const NOW = Date.parse('2026-12-24T01:10:00+07:00');
const good = (over = {}) => ({
  schema: WORKER_ENVELOPE_SCHEMA,
  worker_id: 'tvbox-01', task_id: 'OC-REAL-6', lease_id: 'lease-1',
  fencing_token: 1, heartbeat_seq: 3, execution_request_id: 'exec-1',
  trace_id: 'trace_1', task_class: 'LIGHT',
  lease_expires_at: new Date(NOW + 600000).toISOString(), timeout_ms: 120000,
  status: 'COMPLETED',
  evidence: [{ path: 'artifacts/result.txt', sha256: 'a'.repeat(64), bytes: 128 }],
  telemetry: { provider: 'opencode', model_id: 'nemotron-3.5-lightning-free', stage: 'execute', cost_class: 'FREE', tokens_in: 100, tokens_out: 10, retry_count: 0 },
  ...over,
});
const check = (over) => validateWorkerEnvelope(good(over), { now: NOW });

test('WS755 envelope hợp lệ qua được, chỉ là kiểm chứng offline', () => {
  const r = check();
  assert.equal(r.ok, true, JSON.stringify(r.reasons));
  assert.equal(r.envelope.evidence_files, 1);
});

test('WS755 lease hết hạn / fencing sai / task nặng -> fail-closed', () => {
  assert.ok(check({ lease_expires_at: new Date(NOW - 1).toISOString() }).reasons.includes('LEASE_EXPIRED'));
  assert.ok(check({ fencing_token: 0 }).reasons.includes('INVALID_FENCING_TOKEN'));
  assert.ok(check({ heartbeat_seq: -1 }).reasons.includes('INVALID_HEARTBEAT_SEQ'));
  assert.ok(check({ task_class: 'HEAVY' }).reasons.includes('TASK_CLASS_NOT_ALLOWED_FOR_SMALL_DEVICE'));
  assert.ok(check({ timeout_ms: WORKER_LIMITS.maxTimeoutMs + 1 }).reasons.includes('TIMEOUT_OUT_OF_LIMITS'));
});

test('WS755 evidence escape/symlink/hash sai/trùng/quá lớn -> fail-closed', () => {
  const ev = (e) => check({ evidence: [e] }).reasons;
  assert.ok(ev({ path: '../escape.txt', sha256: 'a'.repeat(64), bytes: 1 }).some(r => r.startsWith('EVIDENCE_PATH_ESCAPE')));
  assert.ok(ev({ path: '/etc/passwd', sha256: 'a'.repeat(64), bytes: 1 }).some(r => r.startsWith('EVIDENCE_PATH_ESCAPE')));
  assert.ok(ev({ path: 'a.txt', sha256: 'xyz', bytes: 1 }).some(r => r.startsWith('EVIDENCE_HASH_INVALID')));
  assert.ok(ev({ path: 'a.txt', sha256: 'a'.repeat(64), bytes: 1, symlink: true }).some(r => r.startsWith('EVIDENCE_SYMLINK')));
  const dup = check({ evidence: [
    { path: 'a.txt', sha256: 'a'.repeat(64), bytes: 1 },
    { path: 'a.txt', sha256: 'b'.repeat(64), bytes: 1 },
  ] });
  assert.ok(dup.reasons.some(r => r.startsWith('EVIDENCE_DUPLICATE')));
  assert.ok(ev({ path: 'big.bin', sha256: 'a'.repeat(64), bytes: WORKER_LIMITS.maxEvidenceBytes + 1 }).includes('EVIDENCE_TOO_LARGE'));
  assert.ok(check({ evidence: [] }).reasons.includes('EVIDENCE_REQUIRED'));
});

test('WS755 PAID/UNKNOWN telemetry và trường secret bị chặn, fencing_token không bị nhầm', () => {
  for (const cost of ['PAID', 'UNKNOWN', 'GIFTED', 'TRIAL']) {
    const r = check({ telemetry: { ...good().telemetry, cost_class: cost } });
    assert.ok(r.reasons.includes('NON_FREE_COST_CLASS'), cost);
  }
  const s = validateWorkerEnvelope({ ...good(), api_key: 'nope' }, { now: NOW });
  assert.ok(s.reasons.some(r => r.startsWith('SECRET_FIELD')));
  assert.equal(check().ok, true); // fencing_token + tokens_in/out không phải secret
});

test('WS755 CLI mvp:worker-check đọc file, exit đúng, không mạng', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cai-ws755-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'env.json');
  const env = good({ lease_expires_at: new Date(Date.now() + 600000).toISOString() });
  fs.writeFileSync(file, JSON.stringify(env));
  const cli = path.join(ROOT, 'm0.5/project-control/small-device-worker-contract.mjs');
  const okRun = spawnSync(process.execPath, [cli, '--file', file], { encoding: 'utf8' });
  assert.equal(okRun.status, 0, okRun.stderr);
  assert.equal(JSON.parse(okRun.stdout).ok, true);
  fs.writeFileSync(file, JSON.stringify({ ...env, status: 'DONE' }));
  const badRun = spawnSync(process.execPath, [cli, '--file', file], { encoding: 'utf8' });
  assert.equal(badRun.status, 1);
  assert.ok(JSON.parse(badRun.stdout).reasons.includes('INVALID_STATUS'));
});
