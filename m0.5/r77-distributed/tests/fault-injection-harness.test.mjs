import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { executeTakeover, HandoffReplayStore } from '../src/handoff-takeover.js';
import { buildHandoffManifest } from '../src/handoff.js';
import { OwnershipStore } from '../src/ownership.js';
import { decideRecovery } from '../src/recovery-decision.js';

function mk() { return fs.mkdtempSync(path.join(os.tmpdir(),'fi-')); }
function writeArtifact(dir, rel, content) {
  const p = path.join(dir, rel); fs.mkdirSync(path.dirname(p), { recursive:true }); fs.writeFileSync(p, content); return p;
}
function setupPkg(taskId='t-fi') {
  const root = mk();
  const pkg = path.join(root, 'pkg'); fs.mkdirSync(pkg,{recursive:true});
  writeArtifact(pkg, 'out/result.json', '{"ok":true,"step":"s1"}\n');
  const manifest = buildHandoffManifest({
    taskId, baseRevision:'HEAD', fromOwner:'tvbox', toOwner:'macbox-coordinator', fencingToken:2,
    files:[{ rel:'out/result.json', abs:path.join(pkg,'out/result.json') }],
    checkpoint:{ lastCompletedStep:'s1', nextStep:'s2', unfinished:['s2'], resumeToken:'rt1' }
  });
  fs.writeFileSync(path.join(pkg,'manifest.json'), JSON.stringify(manifest, null, 2));
  return { root, pkg, manifest };
}
const secret = () => crypto.randomBytes(32);
const ok = async()=>({ok:true});
const cont = async({unfinished})=>({ok:true,unfinished});

test('FI-01 disconnect before transfer -> missing artifact fails closed', async () => {
  const { pkg, manifest } = setupPkg();
  fs.rmSync(path.join(pkg,'out/result.json'));
  let fenced=false;
  const r = await executeTakeover({
    taskId:'t-fi', handoffId:'h-fi-01', expectedDestination:'macbox-coordinator', pkgDir:pkg, manifest, secret:secret(),
    previousFencingToken:1, nextFencingToken:2, leaseState:{},
    replayStore:new HandoffReplayStore(path.join(pkg,'.replay.json')),
    fenceOldOwner: async ()=>{ fenced=true; return {ok:true}; },
    acquireNewOwnership: ok, continueUnfinishedWork: cont,
  });
  assert.equal(r.ok, false);
  assert.equal(fenced, false);
});

test('FI-02 partial artifact transfer / checksum mismatch fails closed', async () => {
  const { pkg, manifest } = setupPkg();
  fs.writeFileSync(path.join(pkg,'out/result.json'), '{"ok":true'); // partial/tampered
  let fenced=false;
  const r = await executeTakeover({
    taskId:'t-fi', handoffId:'h-fi-02', expectedDestination:'macbox-coordinator', pkgDir:pkg, manifest, secret:secret(),
    previousFencingToken:1, nextFencingToken:2, leaseState:{},
    replayStore:new HandoffReplayStore(path.join(pkg,'.replay2.json')),
    fenceOldOwner: async ()=>{ fenced=true; return {ok:true}; },
    acquireNewOwnership: ok, continueUnfinishedWork: cont,
  });
  assert.equal(r.ok, false);
  assert.equal(fenced, false);
});

test('FI-03 MacBox interruption before ownership transfer (fence fails) -> UNKNOWN', async () => {
  const { pkg, manifest } = setupPkg();
  const r = await executeTakeover({
    taskId:'t-fi', handoffId:'h-fi-03', expectedDestination:'macbox-coordinator', pkgDir:pkg, manifest, secret:secret(),
    previousFencingToken:1, nextFencingToken:2, leaseState:{},
    replayStore:new HandoffReplayStore(path.join(pkg,'.replay3.json')),
    fenceOldOwner: async ()=>({ ok:false, reason:'SSH_DISCONNECT' }),
    acquireNewOwnership: ok, continueUnfinishedWork: cont,
  });
  assert.equal(r.ok, false);
  assert.equal(r.state, 'UNKNOWN');
  assert.equal(r.reason, 'FENCE_FAILED');
});

test('FI-04 MacBox interruption after fence but acquire fails -> UNKNOWN', async () => {
  const { pkg, manifest } = setupPkg();
  const r = await executeTakeover({
    taskId:'t-fi', handoffId:'h-fi-04', expectedDestination:'macbox-coordinator', pkgDir:pkg, manifest, secret:secret(),
    previousFencingToken:1, nextFencingToken:2, leaseState:{},
    replayStore:new HandoffReplayStore(path.join(pkg,'.replay4.json')),
    fenceOldOwner: ok,
    acquireNewOwnership: async ()=>({ ok:false, reason:'INTERRUPTED' }),
    continueUnfinishedWork: cont,
  });
  assert.equal(r.ok, false);
  assert.equal(r.state, 'UNKNOWN');
});

test('FI-05 TVBox worker interruption mid-task -> recovery decision fail-closed', () => {
  const d = decideRecovery({ hasMarker:true, markerValid:true, hasOwnership:true, leaseActive:true, heartbeatFresh:false, lockPresent:false, processIdentityVerified:false, checkpointValid:true, checkpointUnfinished:['s2'], fencingCurrent:true, taskCompleted:false });
  assert.equal(d.action, 'QUARANTINE_UNKNOWN');
});

test('FI-06 duplicate ack/replay handoff rejected', async () => {
  const { pkg, manifest } = setupPkg();
  const store = new HandoffReplayStore(path.join(pkg,'.replay6.json'));
  const sec = secret();
  const common = { taskId:'t-fi', handoffId:'h-fi-06', expectedDestination:'macbox-coordinator', pkgDir:pkg, manifest, secret:sec, previousFencingToken:1, nextFencingToken:2, leaseState:{}, replayStore:store, fenceOldOwner: ok, acquireNewOwnership: ok, continueUnfinishedWork: cont };
  const a = await executeTakeover(common);
  assert.equal(a.ok, true);
  const b = await executeTakeover(common);
  assert.equal(b.ok, false);
  assert.equal(b.reason, 'REPLAY_HANDOFF_ID');
});

test('FI-07 concurrent recovery / duplicate continuation prevented by replay store', async () => {
  const { pkg, manifest } = setupPkg();
  const store = new HandoffReplayStore(path.join(pkg,'.replay7.json'));
  const sec = secret();
  const mkCall = () => executeTakeover({ taskId:'t-fi', handoffId:'h-fi-07', expectedDestination:'macbox-coordinator', pkgDir:pkg, manifest, secret:sec, previousFencingToken:1, nextFencingToken:2, leaseState:{}, replayStore:store, fenceOldOwner: ok, acquireNewOwnership: ok, continueUnfinishedWork: cont });
  const [r1,r2] = await Promise.all([mkCall(), mkCall()]);
  const oks = [r1,r2].filter(r=>r.ok).length;
  assert.equal(oks, 1);
  assert.ok([r1,r2].some(r=>r.reason === 'REPLAY_HANDOFF_ID' || r.reason === 'REPLAY_DETECTED'));
});

test('FI-08 lease expiration / stale fencing blocks old owner', () => {
  const osStore = new OwnershipStore(mk());
  const acq = osStore.acquire({ taskId:'t1', ownerId:'w1', leaseMs:1 });
  assert.equal(acq.ok, true);
  const st = osStore.load('t1'); st.leaseExpiresAt = Date.now() - 1000; osStore.save(st);
  const w = osStore.assertCanWrite({ taskId:'t1', ownerId:'w1', leaseId:acq.state.leaseId, fencingToken:acq.state.fencingToken });
  assert.equal(w.ok, false);
  assert.equal(w.reason, 'LEASE_EXPIRED');
});

test('FI-09 stale fencing generation rejected on write', () => {
  const osStore = new OwnershipStore(mk());
  const a1 = osStore.acquire({ taskId:'t1', ownerId:'w1', leaseMs:60000 });
  const st = osStore.load('t1'); st.leaseExpiresAt = Date.now()-1000; st.status='EXPIRED'; osStore.save(st);
  const a2 = osStore.revokeForTakeover({ taskId:'t1', newOwnerId:'macbox', reason:'takeover' });
  assert.equal(a2.ok, true);
  const oldWrite = osStore.assertCanWrite({ taskId:'t1', ownerId:'w1', leaseId:a1.state.leaseId, fencingToken:a1.state.fencingToken });
  assert.equal(oldWrite.ok, false);
});

test('FI-10 timeout with unclear execution -> UNKNOWN, no blind retry', () => {
  const d = decideRecovery({ hasMarker:true, markerValid:true, hasOwnership:true, leaseActive:true, heartbeatFresh:false, lockPresent:true, processIdentityVerified:false, checkpointValid:true, checkpointUnfinished:['s2'], fencingCurrent:true, taskCompleted:false });
  assert.equal(d.action, 'QUARANTINE_UNKNOWN');
  assert.equal(d.reason, 'LOCK_AMBIGUOUS_IDENTITY');
});

test('FI-11 unfinished checkpoint resume only with ownership proof', () => {
  const noOwner = decideRecovery({ hasMarker:true, markerValid:true, hasOwnership:false, leaseActive:false, heartbeatFresh:false, lockPresent:false, processIdentityVerified:false, checkpointValid:true, checkpointUnfinished:['s2'], fencingCurrent:true, taskCompleted:false });
  assert.equal(noOwner.action, 'QUARANTINE_UNKNOWN');
});

test('FI-12 old owner write after takeover blocked', async () => {
  const osStore = new OwnershipStore(mk());
  const a1 = osStore.acquire({ taskId:'t1', ownerId:'tvbox', leaseMs:60000 });
  const st = osStore.load('t1'); st.leaseExpiresAt = Date.now()-1000; st.status='EXPIRED'; osStore.save(st);
  const tk = osStore.revokeForTakeover({ taskId:'t1', newOwnerId:'macbox', reason:'takeover' });
  assert.equal(tk.ok, true);
  const old = osStore.assertCanWrite({ taskId:'t1', ownerId:'tvbox', leaseId:a1.state.leaseId, fencingToken:a1.state.fencingToken });
  assert.equal(old.ok, false);
  assert.match(old.reason, /FENCING_MISMATCH|NOT_ACTIVE|LEASE_EXPIRED/);
});
