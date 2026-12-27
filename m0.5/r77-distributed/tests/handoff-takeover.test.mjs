import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { buildHandoffManifest } from '../src/handoff.js';
import { executeTakeover, HandoffReplayStore } from '../src/handoff-takeover.js';

function mk() { return fs.mkdtempSync(path.join(os.tmpdir(), 'takeover-')); }
function mkPkg(taskId='t1') {
  const d = mk(); const pkg = path.join(d,'pkg'); fs.mkdirSync(pkg,{recursive:true});
  fs.writeFileSync(path.join(pkg,'checkpoint.json'), JSON.stringify({step:1,completed:['s1'],unfinished:['s2']}));
  fs.writeFileSync(path.join(pkg,'step1.txt'),'ok\n');
  const manifest = buildHandoffManifest({taskId,baseRevision:'HEAD',fromOwner:'tvbox',toOwner:'macbox-coordinator',fencingToken:2,files:[{rel:'checkpoint.json',abs:path.join(pkg,'checkpoint.json')},{rel:'step1.txt',abs:path.join(pkg,'step1.txt')}],checkpoint:{step:1,completed:['s1'],unfinished:['s2']}});
  return {d,pkg,manifest};
}

test('takeover happy path fences old owner, acquires, continues unfinished only', async () => {
  const {d,pkg,manifest}=mkPkg();
  const replay=new HandoffReplayStore(path.join(d,'replay.json'));
  const calls=[];
  const r=await executeTakeover({
    taskId:'t1', handoffId:'h1', pkgDir:pkg, manifest, secret:crypto.randomBytes(32),
    previousFencingToken:1, nextFencingToken:2, leaseState:{leaseId:'l1'},
    replayStore:replay,
    fenceOldOwner: async (x)=>{ calls.push(['fence',x]); return {ok:true}; },
    acquireNewOwnership: async (x)=>{ calls.push(['acq',x]); return {ok:true}; },
    continueUnfinishedWork: async (x)=>{ calls.push(['cont',x.unfinished]); return {ok:true, completed:['s2']}; },
  });
  assert.equal(r.ok,true);
  assert.equal(r.state,'DONE');
  assert.deepEqual(calls[2][1], ['s2']);
});

test('takeover rejects replayed handoff id', async () => {
  const {d,pkg,manifest}=mkPkg();
  const replay=new HandoffReplayStore(path.join(d,'replay.json'));
  const secret=crypto.randomBytes(32);
  const common={taskId:'t1',pkgDir:pkg,manifest,secret,previousFencingToken:1,nextFencingToken:2,replayStore:replay,fenceOldOwner:async()=>({ok:true}),acquireNewOwnership:async()=>({ok:true}),continueUnfinishedWork:async()=>({ok:true})};
  const a=await executeTakeover({...common,handoffId:'h1'});
  assert.equal(a.ok,true);
  const b=await executeTakeover({...common,handoffId:'h1'});
  assert.equal(b.ok,false);
  assert.equal(b.reason,'REPLAY_HANDOFF_ID');
});

test('takeover rejects stale fencing', async () => {
  const {pkg,manifest}=mkPkg();
  const r=await executeTakeover({taskId:'t1',handoffId:'h2',pkgDir:pkg,manifest,secret:crypto.randomBytes(32),previousFencingToken:2,nextFencingToken:2,fenceOldOwner:async()=>({ok:true}),acquireNewOwnership:async()=>({ok:true}),continueUnfinishedWork:async()=>({ok:true})});
  assert.equal(r.ok,false);
  assert.equal(r.reason,'BAD_FENCING');
});

test('takeover fence failure becomes UNKNOWN (fail-closed)', async () => {
  const {d,pkg,manifest}=mkPkg();
  const replay=new HandoffReplayStore(path.join(d,'replay.json'));
  const r=await executeTakeover({taskId:'t1',handoffId:'h3',pkgDir:pkg,manifest,secret:crypto.randomBytes(32),previousFencingToken:1,nextFencingToken:2,replayStore:replay,fenceOldOwner:async()=>({ok:false,reason:'ssh lost'}),acquireNewOwnership:async()=>({ok:true}),continueUnfinishedWork:async()=>({ok:true})});
  assert.equal(r.ok,false);
  assert.equal(r.reason,'FENCE_FAILED');
  assert.equal(r.state,'UNKNOWN');
});

test('takeover artifact mismatch rejected before fencing', async () => {
  const {pkg,manifest}=mkPkg();
  fs.appendFileSync(path.join(pkg,'step1.txt'),'tampered\n');
  let fenced=false;
  const r=await executeTakeover({taskId:'t1',handoffId:'h4',pkgDir:pkg,manifest,secret:crypto.randomBytes(32),previousFencingToken:1,nextFencingToken:2,fenceOldOwner:async()=>{fenced=true;return {ok:true};},acquireNewOwnership:async()=>({ok:true}),continueUnfinishedWork:async()=>({ok:true})});
  assert.equal(r.ok,false);
  assert.equal(fenced,false);
  assert.equal(r.reason,'ARTIFACT_VERIFY_FAILED');
});
