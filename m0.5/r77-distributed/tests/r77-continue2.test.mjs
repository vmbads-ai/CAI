import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const R72 = path.resolve(__dirname, '../../r72-distributed/src');
const { collectAndVerify } = await import(path.join(R72, 'collector/collector.js'));
const { OwnershipStore } = await import('../src/ownership.js');
const { ReplayLedger } = await import('../src/replay-ledger.js');
const { signEnvelope, verifyEnvelope } = await import('../src/sign.js');
const { checkSecretFile, verifyIngressEnvelope, commitIngress } = await import('../src/ingress.js');
const { buildHandoffManifest, verifyHandoffManifest } = await import('../src/handoff.js');
const { classifyLiveness } = await import('../src/monitor.js');
const { reconcileDispatch } = await import('../../r76-distributed/src/reconcile.js');

function mk() { return fs.mkdtempSync(path.join(os.tmpdir(), 'r77c2-')); }
function mkSecret(dir, mode=0o600, bytes=32) { const p=path.join(dir,'hmac.key'); fs.writeFileSync(p, crypto.randomBytes(bytes)); fs.chmodSync(p, mode); return p; }
function mkEnv(taskId, secret, taskType='fixture') { const task={taskId,taskType,baseRevision:'HEAD'}; return signEnvelope({taskId,task,taskScriptB64:Buffer.from('#!/bin/bash\necho ok\n').toString('base64'),secret}); }
function baseTask(over={}) { return { taskId:'t1', baseRevision:'rev1', taskHash:'h1', fileOwnership:['f.txt'], expectedOutputs:['result.json','PATCH.diff','TEST-RESULTS.md','changed-files.txt','manifest.json','SHA256SUMS'], ...over }; }
function makeGoodPkg(dir, task=baseTask()) {
  fs.mkdirSync(dir,{recursive:true});
  fs.writeFileSync(path.join(dir,'result.json'), JSON.stringify({taskId:task.taskId,baseRevision:task.baseRevision,taskHash:task.taskHash,status:'COMPLETED',exitCode:0,tests:{ran:true,passed:1,failed:0,skipped:0,status:'PASS'},changedFiles:['f.txt']},null,2));
  fs.writeFileSync(path.join(dir,'PATCH.diff'),'diff\n'); fs.writeFileSync(path.join(dir,'TEST-RESULTS.md'),'# PASS\n'); fs.writeFileSync(path.join(dir,'changed-files.txt'),'f.txt\n');
  fs.mkdirSync(path.join(dir,'logs'),{recursive:true}); fs.writeFileSync(path.join(dir,'logs/task.log'),'ok\n');
  const files=['result.json','PATCH.diff','TEST-RESULTS.md','changed-files.txt','logs/task.log'];
  const manifest={taskId:task.taskId, files: files.map(p=>{ const b=fs.readFileSync(path.join(dir,p)); return {path:p,size:b.length,sha256:crypto.createHash('sha256').update(b).digest('hex')}; })};
  fs.writeFileSync(path.join(dir,'manifest.json'), JSON.stringify(manifest,null,2));
  fs.writeFileSync(path.join(dir,'SHA256SUMS'), manifest.files.map(e=>`${e.sha256}  ${e.path}`).join('\n')+'\n');
}

// WP-A ownership/fencing
test('A1 lease blocks concurrent owner while active', () => {
  const d=mk(); const s=new OwnershipStore(path.join(d,'own'));
  const a=s.acquire({taskId:'t1',ownerId:'tvbox',leaseMs:60000});
  assert.equal(a.ok,true);
  const b=s.acquire({taskId:'t1',ownerId:'macbox',leaseMs:60000});
  assert.equal(b.ok,false); assert.equal(b.reason,'LEASE_ACTIVE');
});

test('A2 old owner cannot write after takeover fencing token increments', () => {
  const d=mk(); const s=new OwnershipStore(path.join(d,'own'));
  const a=s.acquire({taskId:'t1',ownerId:'tvbox',leaseMs:1});
  assert.equal(a.ok,true);
  // expire lease
  const st=s.load('t1'); st.leaseExpiresAt=Date.now()-1000; s.save(st);
  const t=s.revokeForTakeover({taskId:'t1',newOwnerId:'macbox',leaseMs:60000});
  assert.equal(t.ok,true); assert.equal(t.state.fencingToken, a.state.fencingToken+1);
  const oldWrite=s.assertCanWrite({taskId:'t1',ownerId:'tvbox',leaseId:a.state.leaseId,fencingToken:a.state.fencingToken});
  assert.equal(oldWrite.ok,false); assert.equal(oldWrite.reason,'FENCING_MISMATCH');
  const newWrite=s.assertCanWrite({taskId:'t1',ownerId:'macbox',leaseId:t.state.leaseId,fencingToken:t.state.fencingToken});
  assert.equal(newWrite.ok,true);
});

test('A3 takeover denied while lease active', () => {
  const d=mk(); const s=new OwnershipStore(path.join(d,'own'));
  s.acquire({taskId:'t1',ownerId:'tvbox',leaseMs:60000});
  const t=s.revokeForTakeover({taskId:'t1',newOwnerId:'macbox',leaseMs:60000});
  assert.equal(t.ok,false); assert.equal(t.reason,'LEASE_STILL_ACTIVE');
});

test('A4 renew requires matching owner+lease+fencing', () => {
  const d=mk(); const s=new OwnershipStore(path.join(d,'own'));
  const a=s.acquire({taskId:'t1',ownerId:'tvbox',leaseMs:60000});
  const bad=s.renew({taskId:'t1',ownerId:'tvbox',leaseId:a.state.leaseId,fencingToken:a.state.fencingToken+99,leaseMs:60000});
  assert.equal(bad.ok,false); assert.equal(bad.reason,'FENCING_MISMATCH');
});

// WP-D ingress/replay/secret
test('D1 missing secret fail-closed', () => {
  const d=mk(); const env=mkEnv('t1', crypto.randomBytes(32));
  const r=verifyIngressEnvelope({env, secretPath:path.join(d,'no.key'), ledgerPath:path.join(d,'ledger.json'), queueDirs:[]});
  assert.equal(r.ok,false); assert.equal(r.reason,'SECRET_MISSING');
});

test('D2 unsafe secret perms fail-closed', () => {
  const d=mk(); const sp=mkSecret(d,0o644); const secret=fs.readFileSync(sp);
  const env=mkEnv('t1', secret);
  const r=verifyIngressEnvelope({env, secretPath:sp, ledgerPath:path.join(d,'ledger.json'), queueDirs:[]});
  assert.equal(r.ok,false); assert.equal(r.reason,'SECRET_PERMS_UNSAFE');
});

test('D3 tampered payload rejected', () => {
  const d=mk(); const sp=mkSecret(d,0o600); const secret=fs.readFileSync(sp);
  const env=mkEnv('t1', secret); env.task.baseRevision='evil';
  const r=verifyIngressEnvelope({env, secretPath:sp, ledgerPath:path.join(d,'ledger.json'), queueDirs:[]});
  assert.equal(r.ok,false); assert.equal(r.reason,'MAC_MISMATCH');
});

test('D4 replay after completed/recorded rejected', () => {
  const d=mk(); const sp=mkSecret(d,0o600); const secret=fs.readFileSync(sp);
  const env=mkEnv('t1', secret);
  const pending=path.join(d,'pending'); const done=path.join(d,'done');
  fs.mkdirSync(pending,{recursive:true}); fs.mkdirSync(done,{recursive:true});
  const a=commitIngress({env, secretPath:sp, ledgerPath:path.join(d,'ledger.json'), queueDirs:[pending,done], pendingDir:pending});
  assert.equal(a.ok,true);
  // simulate completion recorded in ledger
  const led=path.join(d,'ledger.json');
  const st=JSON.parse(fs.readFileSync(led,'utf8')); st.entries['t1'].status='COMPLETED'; fs.writeFileSync(led, JSON.stringify(st));
  const b=verifyIngressEnvelope({env, secretPath:sp, ledgerPath:led, queueDirs:[pending,done]});
  assert.equal(b.ok,false); assert.ok(['REPLAY_OR_DUPLICATE','DUPLICATE_TASK_ID'].includes(b.reason));
});

test('D5 duplicate task ID while running/pending rejected', () => {
  const d=mk(); const sp=mkSecret(d,0o600); const secret=fs.readFileSync(sp);
  const env=mkEnv('t1', secret);
  const pending=path.join(d,'pending'); fs.mkdirSync(pending,{recursive:true});
  fs.writeFileSync(path.join(pending,'t1.task'),'#!/bin/bash\nexit 0\n');
  const r=verifyIngressEnvelope({env, secretPath:sp, ledgerPath:path.join(d,'ledger.json'), queueDirs:[pending]});
  assert.equal(r.ok,false); assert.equal(r.reason,'DUPLICATE_TASK_ID');
});

// WP-C handoff
test('C1 handoff manifest verifies valid package', () => {
  const d=mk(); const pkg=path.join(d,'pkg'); fs.mkdirSync(pkg,{recursive:true});
  fs.writeFileSync(path.join(pkg,'checkpoint.json'), JSON.stringify({step:3}));
  fs.writeFileSync(path.join(pkg,'diff.patch'),'diff\n');
  const manifest=buildHandoffManifest({taskId:'t1',baseRevision:'rev1',fromOwner:'tvbox',toOwner:'macbox',fencingToken:2,files:[{rel:'checkpoint.json',abs:path.join(pkg,'checkpoint.json')},{rel:'diff.patch',abs:path.join(pkg,'diff.patch')}],checkpoint:{step:3}});
  const v=verifyHandoffManifest(pkg, manifest);
  assert.equal(v.ok,true);
});

test('C2 handoff manifest detects tamper', () => {
  const d=mk(); const pkg=path.join(d,'pkg'); fs.mkdirSync(pkg,{recursive:true});
  fs.writeFileSync(path.join(pkg,'checkpoint.json'), JSON.stringify({step:3}));
  const manifest=buildHandoffManifest({taskId:'t1',baseRevision:'rev1',fromOwner:'tvbox',toOwner:'macbox',fencingToken:2,files:[{rel:'checkpoint.json',abs:path.join(pkg,'checkpoint.json')}]});
  fs.writeFileSync(path.join(pkg,'checkpoint.json'), JSON.stringify({step:999}));
  const v=verifyHandoffManifest(pkg, manifest);
  assert.equal(v.ok,false); assert.ok(v.errors.some(e=>e.includes('HASH_MISMATCH')));
});

// WP-E monitor/reconcile
test('E1 stale heartbeat becomes UNKNOWN, old becomes STALLED', () => {
  const stale=classifyLiveness({state:'RUNNING',timestamp:new Date(Date.now()-200000).toISOString()});
  const old=classifyLiveness({state:'RUNNING',timestamp:new Date(Date.now()-45000).toISOString()});
  assert.equal(stale.state,'UNKNOWN'); assert.equal(old.state,'STALLED');
});

test('E2 reconcile ssh 255 with no remote evidence is UNKNOWN', () => {
  const r=reconcileDispatch({sshExitCode:255, sshError:'timeout', remoteState:{}});
  assert.equal(r.status,'UNKNOWN'); assert.equal(r.action,'QUERY_REMOTE_BEFORE_RETRY');
});

// WP-F artifact integrity
test('F1 interrupted/partial artifact missing manifest file rejected', () => {
  const d=mk(), pkg=path.join(d,'pkg'); makeGoodPkg(pkg);
  fs.rmSync(path.join(pkg,'PATCH.diff'));
  const r=collectAndVerify({task:baseTask(), packageDir:pkg, preserveDir:path.join(d,'p')});
  assert.equal(r.ok,false); assert.ok(r.errors.some(e=>e.includes('MISSING')));
});

test('F2 checksum mismatch rejected', () => {
  const d=mk(), pkg=path.join(d,'pkg'); makeGoodPkg(pkg);
  fs.appendFileSync(path.join(pkg,'logs/task.log'), 'tamper\n');
  const r=collectAndVerify({task:baseTask(), packageDir:pkg, preserveDir:path.join(d,'p')});
  assert.equal(r.ok,false);
});
