import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { signRedboxRequest, REDBOX_REQUEST_TYPE } from './adapter.mjs';
import { intakeToStagingBoard } from './bridge.mjs';

const SECRET = Buffer.from('0123456789abcdef0123456789abcdef');
const NOW = Date.parse('2026-12-01T12:00:00.000Z');

function mkBoard(dir) {
  const p = path.join(dir, 'staging-board.json');
  fs.writeFileSync(p, JSON.stringify({ schema: 'cai-task-board-v2', version: '2.0.0', updatedAt: new Date().toISOString(), tasks: [] }, null, 2));
  return p;
}
function req(overrides = {}) {
  const base = {
    v: 1, type: REDBOX_REQUEST_TYPE, request_id: 'rbrx_bridge_001', ts: '2026-12-01T11:59:30.000Z', expires_at: '2026-12-01T12:10:00.000Z',
    source: { device: 'redbox', app: 'andcode', version: '1.2.31', instance: 'redmi-note-8-pro-01' },
    requester: { operator_id: 'op1', session_id: 'sess1' },
    task: { title: 'Bridge test', description: 'Safe test', task_class: 'LIGHT', acceptance_criteria: 'ok', workspace_hint: '/tmp/opencode/ws' },
    sensitive: false,
  };
  const merged = { ...base, ...overrides };
  if (overrides.source) merged.source = { ...base.source, ...overrides.source };
  if (overrides.task) merged.task = { ...base.task, ...overrides.task };
  if (overrides.requester) merged.requester = { ...base.requester, ...overrides.requester };
  return signRedboxRequest(merged, SECRET);
}

test('valid request staged to temp board', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rbrx-bridge-'));
  const board = mkBoard(dir);
  const r = intakeToStagingBoard({ requestEnv: req(), secret: SECRET, boardPath: board, now: () => NOW });
  assert.equal(r.ok, true);
  assert.equal(r.status, 'STAGED_FOR_COORDINATOR');
  const ledger = JSON.parse(fs.readFileSync(board, 'utf8'));
  assert.equal(ledger.tasks.length, 1);
  assert.equal(ledger.tasks[0].state, 'READY');
  assert.equal(ledger.tasks[0].source.device, 'redbox');
});

test('duplicate request rejected', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rbrx-bridge-'));
  const board = mkBoard(dir);
  const env = req();
  const r1 = intakeToStagingBoard({ requestEnv: env, secret: SECRET, boardPath: board, now: () => NOW });
  assert.equal(r1.ok, true);
  const r2 = intakeToStagingBoard({ requestEnv: env, secret: SECRET, boardPath: board, now: () => NOW });
  assert.equal(r2.ok, false);
  assert.equal(r2.reason, 'DUPLICATE_REQUEST');
});

test('sensitive request blocked for approval', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rbrx-bridge-'));
  const board = mkBoard(dir);
  const r = intakeToStagingBoard({ requestEnv: req({ sensitive: true }), secret: SECRET, boardPath: board, now: () => NOW });
  assert.equal(r.ok, false);
  assert.equal(r.status, 'BLOCKED_APPROVAL_REQUIRED');
  const ledger = JSON.parse(fs.readFileSync(board, 'utf8'));
  assert.equal(ledger.tasks.length, 0);
});

test('bad signature rejected and no board write', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rbrx-bridge-'));
  const board = mkBoard(dir);
  const env = req();
  env.signature = '0'.repeat(64);
  const r = intakeToStagingBoard({ requestEnv: env, secret: SECRET, boardPath: board, now: () => NOW });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'SIGNATURE_MISMATCH');
  const ledger = JSON.parse(fs.readFileSync(board, 'utf8'));
  assert.equal(ledger.tasks.length, 0);
});

test('canonical ledger path denied', () => {
  const env = req();
  assert.throws(() => intakeToStagingBoard({ requestEnv: env, secret: SECRET, boardPath: 'm0.5/project-control/TASK-LEDGER.json', now: () => NOW }), /CANONICAL_LEDGER_WRITE_DENIED/);
});

test('missing board path rejected', () => {
  const r = intakeToStagingBoard({ requestEnv: req(), secret: SECRET, boardPath: '', now: () => NOW });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'MISSING_BOARD_PATH');
});
