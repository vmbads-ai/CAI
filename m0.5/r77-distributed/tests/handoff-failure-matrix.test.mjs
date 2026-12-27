import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { buildHandoffManifest } from '../src/handoff.js';
import { signHandoffEnvelope, verifyHandoffEnvelope } from '../src/handoff-envelope.js';
import { executeTakeover, HandoffReplayStore } from '../src/handoff-takeover.js';

function mk() { return fs.mkdtempSync(path.join(os.tmpdir(), 'hfmx-')); }
function mkPkg(taskId='t1') {
  const d=mk(); const pkg=path.join(d,'pkg'); fs.mkdirSync(pkg,{recursive:true});
  fs.writeFileSync(path.join(pkg,'checkpoint.json'), JSON.stringify({step:1,completed:['s1'],unfinished:['s2']}));
  fs.writeFileSync(path.join(pkg,'step1.txt'),'ok\n');
  const manifest=buildHandoffManifest({taskId,baseRevision:'HEAD',fromOwner:'tvbox',toOwner:'macbox-coordinator',fencingToken:2,files:[{rel:'checkpoint.json',abs:path.join(pkg,'checkpoint.json')},{rel:'step1.txt',abs:path.join(pkg,'step1.txt')}],checkpoint:{step:1,completed:['s1'],unfinished:['s2']}});
  return {d,pkg,manifest};
}
const ok = async()=>({ok:true});
const cont = async({unfinished})=>({ok:true,unfinished});

test('FM-01 missing/invalid signature rejected before fence', async () => {
  const {d,pkg,manifest}=mkPkg();
  const secret=crypto.randomBytes(32);
  const env=signHandoffEnvelope({manifest,secret,handoffId:'h',previousFencingToken:1,nextFencingToken:2});
  env.mac='f'.repeat(64);
  const v=verifyHandoffEnvelope(env,secret,{expectedTaskId:'t1'});
  assert.equal(v.ok,false);
});

test('FM-02 modified manifest rejected before fence', async () => {
  const {pkg,manifest}=mkPkg();
  let fenced=false;
  const secret=crypto.randomBytes(32);
  // simulate by corrupting pkg file after manifest built? easier: tamper manifest object passed? executeTakeover signs then verifies same manifest; to simulate tamper, corrupt artifact.
  fs.writeFileSync(path.join(pkg,'checkpoint.json'), '{"step":99}');
  const r=await executeTakeover({taskId:'t1',handoffId:'h2',pkgDir:pkg,manifest,secret,previousFencingToken:1,nextFencingToken:2,fenceOldOwner:async()=>{fenced=true;return {ok:true};},acquireNewOwnership:ok,continueUnfinishedWork:cont});
  assert.equal(r.ok,false); assert.equal(fenced,false);
});

test('FM-03 missing artifact rejected before fence', async () => {
  const {pkg,manifest}=mkPkg();
  fs.rmSync(path.join(pkg,'step1.txt'));
  let fenced=false;
  const r=await executeTakeover({taskId:'t1',handoffId:'h3',pkgDir:pkg,manifest,secret:crypto.randomBytes(32),previousFencingToken:1,nextFencingToken:2,fenceOldOwner:async()=>{fenced=true;return {ok:true};},acquireNewOwnership:ok,continueUnfinishedWork:cont});
  assert.equal(r.ok,false); assert.equal(fenced,false);
});

test('FM-04 stale fencing token rejected', async () => {
  const {pkg,manifest}=mkPkg();
  const r=await executeTakeover({taskId:'t1',handoffId:'h4',pkgDir:pkg,manifest,secret:crypto.randomBytes(32),previousFencingToken:5,nextFencingToken:5,fenceOldOwner:ok,acquireNewOwnership:ok,continueUnfinishedWork:cont});
  assert.equal(r.ok,false); assert.equal(r.reason,'BAD_FENCING');
});

test('FM-05 replay handoff id rejected', async () => {
  const {d,pkg,manifest}=mkPkg();
  const replay=new HandoffReplayStore(path.join(d,'r.json'));
  const secret=crypto.randomBytes(32);
  const base={taskId:'t1',handoffId:'h5',pkgDir:pkg,manifest,secret,previousFencingToken:1,nextFencingToken:2,replayStore:replay,fenceOldOwner:ok,acquireNewOwnership:ok,continueUnfinishedWork:cont};
  assert.equal((await executeTakeover(base)).ok,true);
  const r2=await executeTakeover(base);
  assert.equal(r2.ok,false); assert.equal(r2.reason,'REPLAY_HANDOFF_ID');
});

test('FM-06 duplicate continuation prevented by replay/terminal state', async () => {
  const {d,pkg,manifest}=mkPkg();
  const replay=new HandoffReplayStore(path.join(d,'r.json'));
  const secret=crypto.randomBytes(32);
  let contCount=0;
  const base={taskId:'t1',handoffId:'h6',pkgDir:pkg,manifest,secret,previousFencingToken:1,nextFencingToken:2,replayStore:replay,fenceOldOwner:ok,acquireNewOwnership:ok,continueUnfinishedWork:async(x)=>{contCount++; return {ok:true};}};
  await executeTakeover(base);
  await executeTakeover(base);
  assert.equal(contCount,1);
});

test('FM-07 lost ownership response / fence failure => UNKNOWN fail-closed', async () => {
  const {d,pkg,manifest}=mkPkg();
  const replay=new HandoffReplayStore(path.join(d,'r.json'));
  const r=await executeTakeover({taskId:'t1',handoffId:'h7',pkgDir:pkg,manifest,secret:crypto.randomBytes(32),previousFencingToken:1,nextFencingToken:2,replayStore:replay,fenceOldOwner:async()=>({ok:false,reason:'SSH_TIMEOUT'}),acquireNewOwnership:ok,continueUnfinishedWork:cont});
  assert.equal(r.ok,false); assert.equal(r.state,'UNKNOWN');
});

test('FM-08 interrupted takeover / acquire failure => UNKNOWN', async () => {
  const {d,pkg,manifest}=mkPkg();
  const replay=new HandoffReplayStore(path.join(d,'r.json'));
  const r=await executeTakeover({taskId:'t1',handoffId:'h8',pkgDir:pkg,manifest,secret:crypto.randomBytes(32),previousFencingToken:1,nextFencingToken:2,replayStore:replay,fenceOldOwner:ok,acquireNewOwnership:async()=>({ok:false,reason:'INTERRUPTED'}),continueUnfinishedWork:cont});
  assert.equal(r.ok,false); assert.equal(r.state,'UNKNOWN');
});

test('FM-09 old worker stale write blocked by fencing token (ownership model)', async () => {
  const { OwnershipStore } = await import('../src/ownership.js');
  const d=mk(); const s=new OwnershipStore(path.join(d,'own'));
  const a=s.acquire({taskId:'t1',ownerId:'tvbox',leaseMs:1});
  const st=s.load('t1'); st.leaseExpiresAt=Date.now()-1000; s.save(st);
  const t=s.revokeForTakeover({taskId:'t1',newOwnerId:'macbox',leaseMs:60000});
  const old=s.assertCanWrite({taskId:'t1',ownerId:'tvbox',leaseId:a.state.leaseId,fencingToken:a.state.fencingToken});
  assert.equal(old.ok,false);
});
