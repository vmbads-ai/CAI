import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { signEnvelope, loadSecret } from '../src/sign.js';
import { preDispatchGuard, verifyMarkerAndEnvelope } from '../src/worker-ingress-guard.js';

function mk() { return fs.mkdtempSync(path.join(os.tmpdir(), 'wig-')); }
function setup(taskId='t1') {
  const d=mk(); const pending=path.join(d,'pending'); fs.mkdirSync(pending,{recursive:true});
  const secret=crypto.randomBytes(32);
  const task={taskId,taskType:'fixture',baseRevision:'HEAD'};
  const script='#!/usr/bin/env bash\necho ok\n';
  const env=signEnvelope({taskId,task,taskScriptB64:Buffer.from(script).toString('base64'),secret});
  fs.writeFileSync(path.join(pending,`${taskId}.task`), script);
  fs.writeFileSync(path.join(pending,`${taskId}.envelope.json`), JSON.stringify(env));
  const marker={taskId,version:'r76-hmac-v1',alg:'HMAC-SHA256',mac:env.mac,scriptSha256:crypto.createHash('sha256').update(script).digest('hex'),payloadHash:crypto.createHash('sha256').update(JSON.stringify({}) ).digest('hex')};
  // compute real payloadHash
  const canonical=(obj)=>{ if(Array.isArray(obj)) return '['+obj.map(canonical).join(',')+']'; if(obj&&typeof obj==='object'){const ks=Object.keys(obj).sort(); return '{'+ks.map(k=>JSON.stringify(k)+':'+canonical(obj[k])).join(',')+'}';} return JSON.stringify(obj); };
  const payload=canonical({version:'r76-hmac-v1',taskId,task,taskScriptB64:env.taskScriptB64});
  marker.payloadHash=crypto.createHash('sha256').update(payload).digest('hex');
  fs.writeFileSync(path.join(pending,`${taskId}.verified.json`), JSON.stringify(marker));
  return {d,pending,secret,taskId,script,env,marker};
}

test('preDispatchGuard accepts valid signed task', () => {
  const {pending,secret,taskId}=setup();
  const r=preDispatchGuard({taskId,pendingDir:pending,secret});
  assert.equal(r.ok,true);
});

test('preDispatchGuard rejects tampered script (hash mismatch)', () => {
  const {pending,secret,taskId}=setup();
  fs.writeFileSync(path.join(pending,`${taskId}.task`),'#!/usr/bin/env bash\necho EVIL\n');
  const r=preDispatchGuard({taskId,pendingDir:pending,secret});
  assert.equal(r.ok,false);
  assert.match(r.reason,/SCRIPT_HASH_MISMATCH|TOCTOU_SCRIPT_CHANGED/);
});

test('preDispatchGuard rejects symlink task', () => {
  const {d,pending,secret,taskId,script}=setup();
  const real=path.join(d,'real.sh'); fs.writeFileSync(real,script);
  fs.rmSync(path.join(pending,`${taskId}.task`));
  fs.symlinkSync(real, path.join(pending,`${taskId}.task`));
  const r=preDispatchGuard({taskId,pendingDir:pending,secret});
  assert.equal(r.ok,false);
});

test('preDispatchGuard rejects missing envelope', () => {
  const {pending,secret,taskId}=setup();
  fs.rmSync(path.join(pending,`${taskId}.envelope.json`));
  const r=preDispatchGuard({taskId,pendingDir:pending,secret});
  assert.equal(r.ok,false);
  assert.equal(r.reason,'MISSING_ENVELOPE');
});
