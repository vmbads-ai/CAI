import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {
  checkRedboxAuth,
  resolveRedboxTokenPath,
  buildFileBridgeRequest,
  writeAtomicRequest,
  waitForResponse,
  executeFileBridgeCall,
  evaluateRedboxCapability,
  validateRedboxTask,
  createRedboxCollaborationMessage,
  verifyRedboxCollaborationMessage,
  REDBOX_BRIDGE_TYPES,
} from '../redbox-filebridge.mjs';
import { signBoardMessage } from '../board-transport.mjs';

const secret = Buffer.alloc(32, 9);

test('redbox-filebridge: checkRedboxAuth fails when token missing', () => {
  const result = checkRedboxAuth();
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'REDBOX_TOKEN_MISSING');
});

test('redbox-filebridge: resolveRedboxTokenPath returns ~/.config/opencode/redbox.secret (no ~ expansion bug)', () => {
  const p = resolveRedboxTokenPath();
  // tokenPath must point to HOME/.config/opencode/redbox.secret, NOT cwd/~/.config/...
  assert.ok(p.endsWith('.config/opencode/redbox.secret'));
  assert.ok(!p.includes('/~/'));
  assert.ok(!p.includes(process.cwd() + '/~'));
});

test('redbox-filebridge: checkRedboxAuth does not return raw token', () => {
  const result = checkRedboxAuth();
  assert.equal('token' in result, false);
  assert.equal(result.token, undefined);
});

test('redbox-filebridge: buildFileBridgeRequest creates valid structure', () => {
  const req = buildFileBridgeRequest({ bridgeType: 'claude-bridge', op: 'settings_list', args: { category: 'chat' } });
  assert.ok(req.requestId);
  assert.equal(req.bridgeType, 'claude-bridge');
  assert.equal(req.op, 'settings_list');
  assert.deepEqual(req.args, { category: 'chat' });
  assert.ok(req.createdAtMs);
  assert.equal(req.v, 1);
});

test('redbox-filebridge: buildFileBridgeRequest rejects unknown bridge type', () => {
  assert.throws(() => buildFileBridgeRequest({ bridgeType: 'unknown-bridge', op: 'test' }), /UNKNOWN_BRIDGE_TYPE/);
});

test('redbox-filebridge: writeAtomicRequest writes to pending dir', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-bridge-'));
  const req = buildFileBridgeRequest({ bridgeType: 'settings-bridge', op: 'test' });
  const { reqFile, responsesDir } = writeAtomicRequest(d, 'settings-bridge', req);
  assert.ok(fs.existsSync(reqFile));
  assert.ok(fs.existsSync(responsesDir));
  const raw = fs.readFileSync(reqFile, 'utf8');
  const parsed = JSON.parse(raw);
  assert.equal(parsed.requestId, req.requestId);
});

test('redbox-filebridge: waitForResponse returns timeout when no response', async () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-wait-'));
  const responsesDir = path.join(d, 'settings-bridge', 'responses');
  fs.mkdirSync(responsesDir, { recursive: true });
  const r = await waitForResponse(responsesDir, 'non-existent-id', 100, 10);
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'RESPONSE_TIMEOUT');
});

test('redbox-filebridge: executeFileBridgeCall fails without token', async () => {
  const r = await executeFileBridgeCall('/workspace/.and-code', { bridgeType: 'claude-bridge', op: 'settings_list' });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'REDBOX_TOKEN_MISSING');
});

test('redbox-filebridge: evaluateRedboxCapability passes with redbox:adb', () => {
  const task = { task_id: 'T1', required_capabilities: ['read', 'redbox:adb'] };
  const caps = { capabilities: ['read', 'write', 'redbox:adb'] };
  const r = evaluateRedboxCapability(task, caps);
  assert.equal(r.reasons.length, 0);
});

test('redbox-filebridge: evaluateRedboxCapability fails on missing redbox:adb', () => {
  const task = { task_id: 'T1', required_capabilities: ['redbox:adb'] };
  const caps = { capabilities: ['read', 'write'] };
  const r = evaluateRedboxCapability(task, caps);
  assert.ok(r.reasons.some(x => x.includes('MISSING_CAPABILITY:redbox:adb')));
});

test('redbox-filebridge: evaluateRedboxCapability fails on unknown capability', () => {
  const task = { task_id: 'T1', required_capabilities: ['unknown:cap'] };
  const caps = { capabilities: ['read', 'write'] };
  const r = evaluateRedboxCapability(task, caps);
  assert.ok(r.reasons.some(x => x.includes('UNKNOWN_CAPABILITY:unknown:cap')));
});

test('redbox-filebridge: validateRedboxTask passes valid task', () => {
  const task = { task_id: 'T1', task_class: 'LIGHT', required_capabilities: ['read', 'redbox:adb'] };
  const r = validateRedboxTask(task);
  assert.equal(r.ok, true);
});

test('redbox-filebridge: validateRedboxTask fails missing fields', () => {
  const r = validateRedboxTask({});
  assert.equal(r.ok, false);
  assert.ok(r.reasons.includes('MISSING_TASK_ID'));
  assert.ok(r.reasons.includes('MISSING_TASK_CLASS'));
  assert.ok(r.reasons.includes('MISSING_REQUIRED_CAPABILITIES'));
});

test('redbox-filebridge: validateRedboxTask fails unknown capability', () => {
  const task = { task_id: 'T1', task_class: 'LIGHT', required_capabilities: ['magic:power'] };
  const r = validateRedboxTask(task);
  assert.equal(r.ok, false);
  assert.ok(r.reasons.some(x => x.includes('UNKNOWN_CAPABILITY:magic:power')));
});

test('redbox-filebridge: createRedboxCollaborationMessage creates signed message', () => {
  const msg = createRedboxCollaborationMessage({ from: 'redbox', to: 'macbox', taskId: 'T1', kind: 'RESEARCH', payload: { finding: 'x' }, secret });
  assert.ok(msg.mac);
  assert.equal(msg.type, 'REPORT');
  assert.equal(msg.taskId, 'T1');
  assert.equal(msg.payload.collaboration, true);
  assert.equal(msg.payload.kind, 'RESEARCH');
  assert.equal(msg.payload.from, 'redbox');
  assert.equal(msg.payload.to, 'macbox');
  assert.equal(msg.payload.transport, 'redbox-filebridge');
});

test('redbox-filebridge: verifyRedboxCollaborationMessage passes valid message', () => {
  const msg = createRedboxCollaborationMessage({ from: 'redbox', to: 'macbox', taskId: 'T1', kind: 'RESEARCH', payload: { finding: 'x' }, secret });
  const v = verifyRedboxCollaborationMessage(msg, secret, { expectedTo: 'macbox', requireReplayStore: false });
  assert.equal(v.ok, true);
  assert.equal(v.kind, 'RESEARCH');
  assert.equal(v.from, 'redbox');
  assert.equal(v.to, 'macbox');
});

test('redbox-filebridge: verifyRedboxCollaborationMessage fails transport mismatch', () => {
  const msg = signBoardMessage({ type: 'REPORT', taskId: 'T1', payload: { collaboration: true, kind: 'RESEARCH', from: 'redbox', to: 'macbox', body: {}, status: 'COLLABORATION', transport: 'ssh' }, secret });
  const v = verifyRedboxCollaborationMessage(msg, secret, { requireReplayStore: false });
  assert.equal(v.ok, false);
  assert.equal(v.reason, 'TRANSPORT_MISMATCH');
});

test('redbox-filebridge: verifyRedboxCollaborationMessage fails wrong recipient', () => {
  const msg = createRedboxCollaborationMessage({ from: 'redbox', to: 'tvbox', taskId: 'T1', kind: 'RESEARCH', payload: { finding: 'x' }, secret });
  const v = verifyRedboxCollaborationMessage(msg, secret, { expectedTo: 'macbox', requireReplayStore: false });
  assert.equal(v.ok, false);
  assert.equal(v.reason, 'TO_MISMATCH');
});

test('redbox-filebridge: REDBOX_BRIDGE_TYPES includes expected bridges', () => {
  assert.deepEqual(REDBOX_BRIDGE_TYPES.sort(), ['claude-bridge', 'schedule-bridge', 'settings-bridge']);
});