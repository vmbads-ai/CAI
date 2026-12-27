import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyLiveness } from '../src/monitor.js';
import { signEnvelope, verifyEnvelope, loadSecret, canonical } from '../src/sign.js';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';

test('monitor classifies fresh running as PROGRESSING', () => {
  const r = classifyLiveness({state:'RUNNING', timestamp:new Date().toISOString()});
  assert.equal(r.state,'PROGRESSING');
});
test('monitor classifies stale heartbeat as UNKNOWN', () => {
  const r = classifyLiveness({state:'RUNNING', timestamp:new Date(Date.now()-200000).toISOString()});
  assert.equal(r.state,'UNKNOWN');
});
test('monitor classifies old heartbeat as STALLED', () => {
  const r = classifyLiveness({state:'RUNNING', timestamp:new Date(Date.now()-60000).toISOString()});
  assert.equal(r.state,'STALLED');
});
test('monitor completed stays COMPLETED', () => {
  const r = classifyLiveness({state:'COMPLETED', timestamp:new Date(Date.now()-600000).toISOString()});
  assert.equal(r.state,'COMPLETED');
});
test('HMAC replay same envelope verifies but taskId uniqueness is app concern', () => {
  const d=fs.mkdtempSync(path.join(os.tmpdir(),'r77-')); const sp=path.join(d,'k'); fs.writeFileSync(sp,Buffer.alloc(32,7)); fs.chmodSync(sp,0o600);
  const secret=loadSecret(sp);
  const env=signEnvelope({taskId:'t1',task:{taskId:'t1',taskType:'fixture'},taskScriptB64:Buffer.from('echo ok').toString('base64'),secret});
  assert.equal(verifyEnvelope(env,secret).ok,true);
  assert.equal(verifyEnvelope({...env,task:{...env.task,taskType:'evil'}},secret).ok,false);
});
