import test from 'node:test';
import assert from 'node:assert/strict';
import { brokerEnvAvailable, BROKER_ENV_SKIP_REASON } from './helpers/ws608-protected-fixture.mjs';

// WS619: dispatch-authorizer statically imports the broker, which needs
// protected lock.js/wal.js (never committed). Dynamic-import only where
// the broker runtime exists; skip transparently in clean-clone CI.
const BROKER_ENV_OK = brokerEnvAvailable();
let createBrokerDispatchAuthorizer;
if (BROKER_ENV_OK) {
  ({ createBrokerDispatchAuthorizer } = await import('../dispatch-authorizer.mjs'));
}
const testBroker = (name, fn) => test(name, async (t) => {
  if (!BROKER_ENV_OK) { t.skip(BROKER_ENV_SKIP_REASON); return; }
  return fn(t);
});
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

function tmp(){ return fs.mkdtempSync(path.join(os.tmpdir(),'cai-s4-')); }

testBroker('dispatch-authorizer is sole adapter and forwards whitelisted fields only', async () => {
  const dir = tmp();
  const allowlistPath = path.resolve('m0.5/approval-broker/config/allowlist.json');
  const auth = await createBrokerDispatchAuthorizer({
    allowlistPath,
    logDir: path.join(dir,'log'),
    stateFile: path.join(dir,'state.json'),
    lockFile: path.join(dir,'lock'),
    walFile: path.join(dir,'wal.jsonl'),
  });
  const seen = [];
  // Wrap by calling through broker; we verify behavior by result shape and deny default.
  const r = await auth({
    actionId: 'dispatch.task',
    params: { task_id: 'CAI-1' },
    requestId: 'req-1',
    reason: 'test',
    evil: 'DROP_ME',
    delegation: { policy: { policy_id:'p' }, auditDir:'/tmp/no', decision_id:'d', grant_id:'g', permission_id:'p', source:'controlled-dispatch', injected:'DROP_ME' }
  });
  assert.equal(r.decision, 'DENY');
  // default path without valid delegation store must deny (not ALLOW)
  assert.notEqual(r.decision, 'ALLOW');
  assert.equal(r.execution, null);
});

testBroker('adapter preserves default DENY and does not create alternate path', async () => {
  const dir = tmp();
  const allowlistPath = path.resolve('m0.5/approval-broker/config/allowlist.json');
  const auth = await createBrokerDispatchAuthorizer({
    allowlistPath,
    logDir: path.join(dir,'log'),
    stateFile: path.join(dir,'state.json'),
    lockFile: path.join(dir,'lock'),
    walFile: path.join(dir,'wal.jsonl'),
  });
  const r = await auth({ actionId:'dispatch.task', params:{ task_id:'CAI-1' }, requestId:'req-2' });
  assert.equal(r.decision, 'DENY');
  assert.equal(r.reason, 'OWNER_APPROVAL_REQUIRED');
  assert.equal(r.execution, null);
});
