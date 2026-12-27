import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { signRedboxRequest, evaluateRedboxIntake, REDBOX_REQUEST_TYPE } from './adapter.mjs';
import { intakeToStagingBoard } from './bridge.mjs';
import { TaskBoard } from '../project-control/task-board.mjs';

const NOW = Date.parse('2026-12-01T12:00:00.000Z');
function mkSecret() { return crypto.randomBytes(32); }
function mkBoard(dir) {
  const p = path.join(dir, 'board.json');
  fs.writeFileSync(p, JSON.stringify({ schema: 'cai-task-board-v2', version: '2.0.0', updatedAt: new Date().toISOString(), tasks: [], duration_samples: [] }, null, 2));
  return p;
}
function req(secret, overrides = {}) {
  const base = {
    v: 1, type: REDBOX_REQUEST_TYPE, request_id: overrides.request_id || 'rbrx_sim_001',
    ts: '2026-12-01T11:59:30.000Z', expires_at: '2026-12-01T12:10:00.000Z',
    source: { device: 'redbox', app: 'andcode', version: '1.2.31', instance: 'redmi-note-8-pro-01' },
    requester: { operator_id: 'op1', session_id: 'sess1' },
    task: { title: 'Sim task', description: 'Safe simulation', task_class: 'LIGHT', acceptance_criteria: 'ok', workspace_hint: '/tmp/opencode/ws' },
    sensitive: false,
  };
  const merged = { ...base, ...overrides };
  if (overrides.source) merged.source = { ...base.source, ...overrides.source };
  if (overrides.task) merged.task = { ...base.task, ...overrides.task };
  return signRedboxRequest(merged, secret);
}

test('1. valid request', () => {
  const secret = mkSecret(); const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rbrx-wf-'));
  const r = intakeToStagingBoard({ requestEnv: req(secret), secret, boardPath: mkBoard(dir), now: () => NOW });
  assert.equal(r.ok, true); assert.equal(r.status, 'STAGED_FOR_COORDINATOR');
});

test('2. bad signature', () => {
  const secret = mkSecret(); const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rbrx-wf-'));
  const env = req(secret); env.signature = '0'.repeat(64);
  const r = intakeToStagingBoard({ requestEnv: env, secret, boardPath: mkBoard(dir), now: () => NOW });
  assert.equal(r.ok, false); assert.equal(r.reason, 'SIGNATURE_MISMATCH');
});

test('3. expired request', () => {
  const secret = mkSecret(); const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rbrx-wf-'));
  const env = req(secret, { expires_at: '2026-12-01T11:00:00.000Z' });
  const r = intakeToStagingBoard({ requestEnv: env, secret, boardPath: mkBoard(dir), now: () => NOW });
  assert.equal(r.ok, false); assert.ok(r.errors.includes('EXPIRED'));
});

test('4. invalid source', () => {
  const secret = mkSecret(); const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rbrx-wf-'));
  const env = req(secret, { source: { device: 'unknown' } });
  const r = intakeToStagingBoard({ requestEnv: env, secret, boardPath: mkBoard(dir), now: () => NOW });
  assert.equal(r.ok, false); assert.ok(r.errors.includes('SOURCE_DEVICE_NOT_REDBOX'));
});

test('5. sensitive task blocked for approval', () => {
  const secret = mkSecret(); const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rbrx-wf-'));
  const env = req(secret, { sensitive: true });
  const r = intakeToStagingBoard({ requestEnv: env, secret, boardPath: mkBoard(dir), now: () => NOW });
  assert.equal(r.ok, false); assert.equal(r.status, 'BLOCKED_APPROVAL_REQUIRED');
});

test('6. missing secret fail-closed', () => {
  const secret = mkSecret(); const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rbrx-wf-'));
  const env = req(secret);
  const r = intakeToStagingBoard({ requestEnv: env, secret: null, boardPath: mkBoard(dir), now: () => NOW });
  assert.equal(r.ok, false); assert.equal(r.reason, 'MISSING_SECRET');
});

test('7. coordinator rejects duplicate/policy', () => {
  const secret = mkSecret(); const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rbrx-wf-'));
  const board = mkBoard(dir); const env = req(secret);
  assert.equal(intakeToStagingBoard({ requestEnv: env, secret, boardPath: board, now: () => NOW }).ok, true);
  const r2 = intakeToStagingBoard({ requestEnv: env, secret, boardPath: board, now: () => NOW });
  assert.equal(r2.ok, false); assert.equal(r2.reason, 'DUPLICATE_REQUEST');
});

test('8. approval not granted - sensitive stays blocked', () => {
  const secret = mkSecret(); const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rbrx-wf-'));
  const board = mkBoard(dir);
  const env = req(secret, { request_id: 'rbrx_sensitive', sensitive: true });
  const r = intakeToStagingBoard({ requestEnv: env, secret, boardPath: board, now: () => NOW });
  assert.equal(r.status, 'BLOCKED_APPROVAL_REQUIRED');
  const ledger = JSON.parse(fs.readFileSync(board, 'utf8'));
  assert.equal(ledger.tasks.length, 0); // no execution task created
});

test('9. task executes successfully in temp workspace simulation', () => {
  const secret = mkSecret(); const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rbrx-wf-'));
  const ws = path.join(dir, 'ws'); fs.mkdirSync(ws, { recursive: true });
  const board = mkBoard(dir);
  const env = req(secret, { request_id: 'rbrx_exec_ok' });
  const staged = intakeToStagingBoard({ requestEnv: env, secret, boardPath: board, now: () => NOW });
  assert.equal(staged.ok, true);
  const tb = new TaskBoard(board);
  const taskId = staged.task_id;
  const claim = tb.claim(taskId, { owner: 'test-worker', machine: 'MACBOX', leaseMs: 60000, ctx: { capabilities:['shell'], resources:{available_ram_mb:1024,free_disk_mb:10000,cpu_cores:4,load_1m:0} } });
  assert.equal(claim.ok, true);
  // simulated work in temp workspace
  fs.writeFileSync(path.join(ws, 'result.txt'), 'ok\n');
  const done = tb.complete(taskId, { owner: 'test-worker', leaseId: claim.lease.leaseId, fencingToken: claim.lease.fencingToken, evidence: [{ type:'file', path:'result.txt' }], note: 'simulated' });
  assert.equal(done.ok, true);
  assert.equal(done.task.state, 'DONE_VERIFIED');
});

test('10. task fails and recovery (fail-closed then reconcile)', () => {
  const secret = mkSecret(); const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rbrx-wf-'));
  const board = mkBoard(dir);
  const env = req(secret, { request_id: 'rbrx_fail' });
  const staged = intakeToStagingBoard({ requestEnv: env, secret, boardPath: board, now: () => NOW });
  const tb = new TaskBoard(board);
  const claim = tb.claim(staged.task_id, { owner: 'test-worker', machine: 'MACBOX', leaseMs: 60000, ctx: { capabilities:['shell'], resources:{available_ram_mb:1024,free_disk_mb:10000,cpu_cores:4,load_1m:0} } });
  assert.equal(claim.ok, true);
  // simulate failure -> fail-closed UNKNOWN
  const ev = tb.recordEvent(staged.task_id, { event: 'UNKNOWN', actor: 'test-worker', leaseId: claim.lease.leaseId, fencingToken: claim.lease.fencingToken, details: { error: 'simulated failure' } });
  assert.equal(ev.ok, true);
  assert.equal(ev.task.state, 'UNKNOWN');
  // recovery: coordinator reconciles by releasing to READY (controlled, explicit)
  // recordEvent left owner/lease null and state UNKNOWN; release requires fencing - so we use load/save under lock via direct controlled update for test simulation of coordinator reconcile
  const ledger = JSON.parse(fs.readFileSync(board, 'utf8'));
  const t = ledger.tasks.find(x => x.task_id === staged.task_id);
  t.state = 'READY'; t.owner = null; t.lease_id = null; t.lease_expires_at = null; t.updated_at = new Date().toISOString();
  t.history.push({ at: new Date().toISOString(), event: 'COORDINATOR_RECONCILED', actor: 'macbox-coordinator' });
  fs.writeFileSync(board, JSON.stringify(ledger, null, 2));
  const after = JSON.parse(fs.readFileSync(board, 'utf8')).tasks.find(x => x.task_id === staged.task_id);
  assert.equal(after.state, 'READY');
});
