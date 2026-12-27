import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { runLightTask, validateWorkerEnvelope, LIGHT_TASK_KINDS } from '../small-device-worker-contract.mjs';

const NOW = Date.parse('2026-12-24T06:00:00Z');
const base = (over = {}) => ({
  worker_id: 'tvbox-1', task_id: 'WS793-T1', lease_id: 'lease-1',
  execution_request_id: 'exec-1', trace_id: 'trace-1', fencing_token: 1,
  heartbeat_seq: 1, lease_expires_at: new Date(NOW + 60_000).toISOString(),
  timeout_ms: 30_000, kind: 'sha256_text', input: { text: 'cai-tvbox' }, ...over,
});

test('WS793 allowlist kinds run and envelope passes Core validation', () => {
  assert.deepEqual([...LIGHT_TASK_KINDS], ['sha256_text', 'manifest_digest', 'syntax_check_js']);
  const state = { executions: {}, last_heartbeat_seq: 0 };
  const r1 = runLightTask(base(), { now: NOW, state });
  assert.equal(r1.ok, true);
  assert.match(r1.result.output.sha256, /^[a-f0-9]{64}$/);
  assert.equal(validateWorkerEnvelope(r1.envelope, { now: NOW }).ok, true);
  const r2 = runLightTask(base({
    execution_request_id: 'exec-2', heartbeat_seq: 2, kind: 'manifest_digest',
    input: { entries: [{ path: 'b.txt', sha256: 'b'.repeat(64) }, { path: 'a.txt', sha256: 'a'.repeat(64) }] },
  }), { now: NOW, state });
  assert.equal(r2.ok, true);
  assert.equal(r2.result.output.entries, 2);
  const r3 = runLightTask(base({
    execution_request_id: 'exec-3', heartbeat_seq: 3, kind: 'syntax_check_js',
    input: { source: 'const x = 1;' },
  }), { now: NOW, state });
  assert.equal(r3.result.output.syntax_ok, true);
  const bad = runLightTask(base({
    execution_request_id: 'exec-4', heartbeat_seq: 4, kind: 'syntax_check_js',
    input: { source: 'const =' },
  }), { now: NOW, state });
  assert.equal(bad.result.output.syntax_ok, false);
});

test('WS793 fail-closed: kind, lease, heartbeat regression, oversize, path escape', () => {
  assert.equal(runLightTask(base({ kind: 'shell' }), { now: NOW }).ok, false);
  assert.ok(runLightTask(base({ lease_expires_at: new Date(NOW - 1).toISOString() }), { now: NOW })
    .reasons.includes('LEASE_EXPIRED'));
  const state = { executions: {}, last_heartbeat_seq: 5 };
  assert.ok(runLightTask(base({ heartbeat_seq: 4 }), { now: NOW, state })
    .reasons.includes('HEARTBEAT_SEQ_REGRESSION'));
  assert.equal(runLightTask(base({ input: { text: 'x'.repeat(70_000) } }), { now: NOW }).ok, false);
  assert.equal(runLightTask(base({
    kind: 'manifest_digest', input: { entries: [{ path: '../etc/passwd', sha256: 'a'.repeat(64) }] },
  }), { now: NOW }).ok, false);
  assert.equal(runLightTask(base({ timeout_ms: 10 * 60 * 1000 }), { now: NOW }).ok, false);
});

test('WS793 idempotent replay returns stored result without re-running', () => {
  const state = { executions: {}, last_heartbeat_seq: 0 };
  const first = runLightTask(base(), { now: NOW, state });
  const again = runLightTask(base({ input: { text: 'different' } }), { now: NOW, state });
  assert.equal(again.idempotent, true);
  assert.equal(again.result.result_sha256, first.result.result_sha256);
});

test('WS793 CLI --run standalone with state file (TV box shape)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws793-'));
  const task = base({ lease_expires_at: new Date(Date.now() + 60_000).toISOString() });
  fs.writeFileSync(path.join(dir, 'task.json'), JSON.stringify(task));
  const cli = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'small-device-worker-contract.mjs');
  const run = () => spawnSync(process.execPath,
    [cli, '--run', '--file', path.join(dir, 'task.json'), '--state', path.join(dir, 'state.json')],
    { encoding: 'utf8', timeout: 30_000 });
  const a = run();
  assert.equal(a.status, 0, a.stderr);
  const out = JSON.parse(a.stdout);
  assert.equal(out.ok, true);
  assert.equal(typeof out.duration_ms, 'number');
  const b = run();
  assert.equal(JSON.parse(b.stdout).idempotent, true);
  fs.rmSync(dir, { recursive: true, force: true });
});
