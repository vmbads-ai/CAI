import test from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { spawnSync, spawn } from 'node:child_process';
import { FileReplayStore } from '../replay-store.mjs';
import { signBoardMessage, applyVerifiedReport } from '../board-transport.mjs';
import { TaskBoard } from '../task-board.mjs';

test('WP03: concurrent identical messages - second checkAndAdd rejected', () => {
  const d=fs.mkdtempSync(path.join(os.tmpdir(),'wp03ci-'));
  const f=path.join(d,'r.json');
  const a=new FileReplayStore(f);
  const b=new FileReplayStore(f);
  const r1=a.checkAndAdd('n1');
  const r2=b.checkAndAdd('n1');
  assert.equal(r1.ok,true);
  assert.equal(r2.ok,false);
  assert.equal(r2.reason,'REPLAY_DETECTED');
});

test('WP03: concurrent distinct messages both accepted', () => {
  const d=fs.mkdtempSync(path.join(os.tmpdir(),'wp03cd-'));
  const f=path.join(d,'r.json');
  const a=new FileReplayStore(f);
  const b=new FileReplayStore(f);
  assert.equal(a.checkAndAdd('n1').ok,true);
  assert.equal(b.checkAndAdd('n2').ok,true);
  const c=new FileReplayStore(f);
  assert.equal(c.has('n1'),true);
  assert.equal(c.has('n2'),true);
});

test('WP03: TTL expiration allows reuse after expiry', async () => {
  const d=fs.mkdtempSync(path.join(os.tmpdir(),'wp03ttl-'));
  const f=path.join(d,'r.json');
  const s=new FileReplayStore(f,{ttlMs:10});
  assert.equal(s.checkAndAdd('n1').ok,true);
  await new Promise(r=>setTimeout(r,25));
  const s2=new FileReplayStore(f,{ttlMs:10});
  const r=s2.checkAndAdd('n1');
  assert.equal(r.ok,true); // expired, can be accepted again
});

test('WP03: retention/capacity prunes oldest', () => {
  const d=fs.mkdtempSync(path.join(os.tmpdir(),'wp03cap-'));
  const f=path.join(d,'r.json');
  const s=new FileReplayStore(f,{maxEntries:2,ttlMs:60000});
  assert.equal(s.checkAndAdd('n1').ok,true);
  assert.equal(s.checkAndAdd('n2').ok,true);
  assert.equal(s.checkAndAdd('n3').ok,true);
  const s2=new FileReplayStore(f,{maxEntries:2,ttlMs:60000});
  assert.equal(s2.has('n1'),false); // pruned
  assert.equal(s2.has('n3'),true);
});

test('WP03: remote-untrusted without replayStore fails closed', () => {
  const d=fs.mkdtempSync(path.join(os.tmpdir(),'wp03ru-'));
  const p=path.join(d,'TASK-LEDGER.json'); const now=new Date().toISOString();
  fs.writeFileSync(p, JSON.stringify({schema:'cai-task-board-v2',version:'2.0.0',updatedAt:now,tasks:[{task_id:'T1',description:'t',work_package:'WP',priority:'P1',estimated_duration_min:5,estimated_duration_max:10,actual_duration:null,dependencies:[],assigned_to:'AUTO',owner:null,required_capabilities:[],required_tools:[],required_model_capabilities:[],resource_requirements:{ram_mb:64,cpu_cores:1,disk_mb:16},task_class:'LIGHT',lease_id:null,lease_expires_at:null,heartbeat_at:null,attempt_count:0,checkpoint:null,acceptance_criteria:'a',outputs:[],evidence:[],tests:[],created_at:now,updated_at:now,completed_at:null,state:'READY',legacy_state:'READY',history:[]}]},null,2));
  const b=new TaskBoard(p);
  const c=b.claim('T1',{owner:'w1',machine:'MACBOX',leaseMs:60000,ctx:{}});
  const secret=Buffer.from('0123456789abcdef0123456789abcdef');
  const report=signBoardMessage({type:'REPORT',taskId:'T1',payload:{result_schema_version:'cai-result-v1',status:'DONE',owner:'w1',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,evidence:['e1']},secret});
  const r=applyVerifiedReport(b, report, {secret, actor:'w1', ownershipOpts:{mode:'strict',sourceKind:'remote-untrusted',expectedOwner:'w1',expectedLeaseId:c.lease.leaseId,expectedFencingToken:c.lease.fencingToken}});
  assert.equal(r.ok,false);
  assert.equal(r.reason,'REPLAY_STORE_REQUIRED');
});

test('WP03-H/T1: slow-holder lock (live pid+start, old mtime) is NOT broken; contender times out fail-closed', () => {
  const d=fs.mkdtempSync(path.join(os.tmpdir(),'wp03-slow-'));
  const f=path.join(d,'r.json');
  const lock=f + '.lock';
  // Live holder identity (this process) => must not be broken despite old mtime.
  const meta={token:'holder-token', pid:process.pid, pid_start: (()=>{
    try{ const stat=fs.readFileSync(`/proc/${process.pid}/stat`,'utf8'); const rp=stat.lastIndexOf(')'); return stat.slice(rp+2).trim().split(/\s+/)[19]||null; }catch{return null;}
  })(), acquired_at:new Date().toISOString()};
  fs.writeFileSync(lock, JSON.stringify(meta));
  const old=new Date(Date.now() - 60_000);
  fs.utimesSync(lock, old, old);
  const contender=new FileReplayStore(f,{lockTimeoutMs:150});
  const r=contender.checkAndAdd('n1');
  assert.equal(r.ok,false);
  assert.equal(r.reason,'REPLAY_LOCK_TIMEOUT');
  // lock untouched
  const cur=JSON.parse(fs.readFileSync(lock,'utf8'));
  assert.equal(cur.token,'holder-token');
});

test('WP03-H/T3: pid reuse detected by pid_start mismatch allows safe takeover', () => {
  const d=fs.mkdtempSync(path.join(os.tmpdir(),'wp03-reuse-'));
  const f=path.join(d,'r.json');
  const lock=f + '.lock';
  // Same pid as us (alive) but wrong start time => stale-proven (reused pid identity)
  fs.writeFileSync(lock, JSON.stringify({token:'stale', pid:process.pid, pid_start:'0', acquired_at:new Date().toISOString()}));
  const s=new FileReplayStore(f,{lockTimeoutMs:500});
  const r=s.checkAndAdd('n-after-reuse');
  assert.equal(r.ok,true);
});

test('WP03-H/T1b: two contenders race a provably-stale lock; exactly one wins, no corruption', () => {
  const d=fs.mkdtempSync(path.join(os.tmpdir(),'wp03-race-'));
  const f=path.join(d,'r.json');
  // Provably stale: dead pid metadata lock
  fs.writeFileSync(f + '.lock', JSON.stringify({token:'dead', pid:999999999, pid_start:'1', acquired_at:new Date().toISOString()}));
  const storePath = path.resolve('m0.5/project-control/replay-store.mjs');
  const code = `
    import { FileReplayStore } from ${JSON.stringify(storePath)};
    const s=new FileReplayStore(process.argv[1],{lockTimeoutMs:1000});
    const r=s.checkAndAdd('race-nonce');
    process.stdout.write(JSON.stringify(r));
  `;
  const a = spawnSync(process.execPath, ['--input-type=module','-e', code, f], { encoding:'utf8', timeout: 5000 });
  const b = spawnSync(process.execPath, ['--input-type=module','-e', code, f], { encoding:'utf8', timeout: 5000 });
  const ra = JSON.parse((a.stdout||'').trim()||'{"ok":false,"reason":"NO_OUT"}');
  const rb = JSON.parse((b.stdout||'').trim()||'{"ok":false,"reason":"NO_OUT"}');
  // Exactly one should add, the other must see REPLAY_DETECTED (or in rare timing LOCK_TIMEOUT) but never corrupt store.
  const oks = [ra,rb].filter(r=>r.ok===true).length;
  const detected = [ra,rb].filter(r=>r.reason==='REPLAY_DETECTED').length;
  assert.equal(oks, 1);
  assert.equal(detected, 1);
  const s=new FileReplayStore(f,{lockTimeoutMs:500});
  assert.equal(s.has('race-nonce'), true);
  const st=s.status();
  assert.equal(st.ok, true);
});

test('WP03-C/T-C1: failClosed capacity boundary rejects new nonce and preserves entries', () => {
  const d=fs.mkdtempSync(path.join(os.tmpdir(),'wp03c1-'));
  const f=path.join(d,'r.json');
  const s=new FileReplayStore(f,{maxEntries:2,ttlMs:60000,capacityMode:'failClosed'});
  assert.equal(s.checkAndAdd('n1').ok,true);
  assert.equal(s.checkAndAdd('n2').ok,true);
  const r=s.checkAndAdd('n3');
  assert.equal(r.ok,false);
  assert.equal(r.reason,'REPLAY_CAPACITY_EXCEEDED');
  assert.throws(()=>s.add('n9'), /REPLAY_CAPACITY_EXCEEDED/);
  assert.equal(s.has('n1'),true);
  assert.equal(s.has('n2'),true);
  assert.equal(s.has('n3'),false);
  const st=s.status();
  assert.equal(st.entries,2);
  assert.equal(st.capacity,2);
  assert.equal(st.capacityMode,'failClosed');
  assert.equal(st.full,true);
});

test('WP03-C/T-C2: failClosed never evicts active entries under repeated new writes', () => {
  const d=fs.mkdtempSync(path.join(os.tmpdir(),'wp03c2-'));
  const f=path.join(d,'r.json');
  const s=new FileReplayStore(f,{maxEntries:2,ttlMs:60000,capacityMode:'failClosed'});
  assert.equal(s.checkAndAdd('n1').ok,true);
  assert.equal(s.checkAndAdd('n2').ok,true);
  for (const n of ['n3','n4','n5']) {
    const r=s.checkAndAdd(n);
    assert.equal(r.ok,false);
    assert.equal(r.reason,'REPLAY_CAPACITY_EXCEEDED');
  }
  const again=s.checkAndAdd('n1');
  assert.equal(again.ok,false);
  assert.equal(again.reason,'REPLAY_DETECTED'); // n1 still present, not evicted
  assert.equal(s.has('n1'),true);
  assert.equal(s.has('n2'),true);
});

test('WP03-C/T-C3: duplicate-while-full reports REPLAY_DETECTED before capacity', () => {
  const d=fs.mkdtempSync(path.join(os.tmpdir(),'wp03c3-'));
  const f=path.join(d,'r.json');
  const s=new FileReplayStore(f,{maxEntries:2,ttlMs:60000,capacityMode:'failClosed'});
  assert.equal(s.checkAndAdd('n1').ok,true);
  assert.equal(s.checkAndAdd('n2').ok,true);
  const r=s.checkAndAdd('n2');
  assert.equal(r.ok,false);
  assert.equal(r.reason,'REPLAY_DETECTED');
});

test('WP03-C/T-C4: expired entries free capacity; unexpired entries are never evicted', async () => {
  const d=fs.mkdtempSync(path.join(os.tmpdir(),'wp03c4-'));
  const f=path.join(d,'r.json');
  const s=new FileReplayStore(f,{maxEntries:1,ttlMs:150,capacityMode:'failClosed'});
  assert.equal(s.checkAndAdd('n1').ok,true);
  const blocked=s.checkAndAdd('n2');
  assert.equal(blocked.ok,false);
  assert.equal(blocked.reason,'REPLAY_CAPACITY_EXCEEDED');
  assert.equal(s.has('n1'),true); // not evicted before expiry
  await new Promise(r=>setTimeout(r,220));
  assert.equal(s.checkAndAdd('n2').ok,true); // n1 expired/pruned, space freed
  assert.equal(s.has('n1'),false);
  assert.equal(s.has('n2'),true);
});

test('WP03-C/T-C5: concurrent failClosed capacity race admits exactly one writer', async () => {
  const d=fs.mkdtempSync(path.join(os.tmpdir(),'wp03c5-'));
  const f=path.join(d,'r.json');
  const storePath = path.resolve('m0.5/project-control/replay-store.mjs');
  const code = `
    import { FileReplayStore } from ${JSON.stringify(storePath)};
    const s=new FileReplayStore(process.argv[1],{maxEntries:1,ttlMs:60000,lockTimeoutMs:3000,capacityMode:'failClosed'});
    const r=s.checkAndAdd(process.argv[2]);
    process.stdout.write(JSON.stringify(r));
  `;
  const run=(nonce)=>new Promise((resolve,reject)=>{
    const ch=spawn(process.execPath,['--input-type=module','-e',code,f,nonce]);
    let out='';
    ch.stdout.on('data',c=>{ out+=c; });
    ch.on('error',reject);
    ch.on('close',()=>resolve(JSON.parse((out||'').trim()||'{"ok":false,"reason":"NO_OUT"}')));
  });
  const [ra,rb]=await Promise.all([run('race-n1'),run('race-n2')]);
  assert.equal([ra,rb].filter(r=>r.ok===true).length,1);
  assert.equal([ra,rb].filter(r=>r.reason==='REPLAY_CAPACITY_EXCEEDED').length,1);
  const s=new FileReplayStore(f,{maxEntries:1,ttlMs:60000,capacityMode:'failClosed'});
  const st=s.status();
  assert.equal(st.ok,true);
  assert.equal(st.entries,1);
  assert.equal(st.full,true);
});

test('WP03-C/T-C6: restart persistence keeps failClosed store full and entries intact', () => {
  const d=fs.mkdtempSync(path.join(os.tmpdir(),'wp03c6-'));
  const f=path.join(d,'r.json');
  const s=new FileReplayStore(f,{maxEntries:2,ttlMs:60000,capacityMode:'failClosed'});
  assert.equal(s.checkAndAdd('n1').ok,true);
  assert.equal(s.checkAndAdd('n2').ok,true);
  const s2=new FileReplayStore(f,{maxEntries:2,ttlMs:60000,capacityMode:'failClosed'}); // restart/new instance
  const r=s2.checkAndAdd('n3');
  assert.equal(r.ok,false);
  assert.equal(r.reason,'REPLAY_CAPACITY_EXCEEDED');
  assert.equal(s2.has('n1'),true);
  assert.equal(s2.has('n2'),true);
  const st=s2.status();
  assert.equal(st.entries,2);
  assert.equal(st.full,true);
});

test('WP03-C/T-C7: default evict behavior unchanged; invalid capacityMode rejected at construction', () => {
  const d=fs.mkdtempSync(path.join(os.tmpdir(),'wp03c7-'));
  const f=path.join(d,'r.json');
  const s=new FileReplayStore(f,{maxEntries:2,ttlMs:60000}); // no capacityMode => default evict
  assert.equal(s.capacityMode,'evict');
  assert.equal(s.checkAndAdd('n1').ok,true);
  assert.equal(s.checkAndAdd('n2').ok,true);
  assert.equal(s.checkAndAdd('n3').ok,true);
  assert.equal(s.has('n1'),false); // FIFO-pruned as before
  assert.equal(s.has('n3'),true);
  assert.throws(()=>new FileReplayStore(path.join(d,'x.json'),{capacityMode:'bogus'}), /REPLAY_CAPACITY_MODE_INVALID/);
});

test('WP03-C/T-C8: corrupt store and lock timeout remain fail-closed in failClosed mode', () => {
  const d=fs.mkdtempSync(path.join(os.tmpdir(),'wp03c8-'));
  const f1=path.join(d,'corrupt.json');
  fs.writeFileSync(f1,'not-json');
  const sc=new FileReplayStore(f1,{capacityMode:'failClosed'});
  const rc=sc.checkAndAdd('n1');
  assert.equal(rc.ok,false);
  assert.equal(rc.reason,'REPLAY_STORE_CORRUPT');
  assert.equal(sc.has('n1'),true); // fail-closed read
  const f2=path.join(d,'locked.json');
  const lock=f2 + '.lock';
  const meta={token:'holder-token-c8', pid:process.pid, pid_start: (()=>{
    try{ const stat=fs.readFileSync(`/proc/${process.pid}/stat`,'utf8'); const rp=stat.lastIndexOf(')'); return stat.slice(rp+2).trim().split(/\s+/)[19]||null; }catch{return null;}
  })(), acquired_at:new Date().toISOString()};
  fs.writeFileSync(lock, JSON.stringify(meta));
  const contender=new FileReplayStore(f2,{lockTimeoutMs:150,capacityMode:'failClosed'});
  const rl=contender.checkAndAdd('n1');
  assert.equal(rl.ok,false);
  assert.equal(rl.reason,'REPLAY_LOCK_TIMEOUT');
  const cur=JSON.parse(fs.readFileSync(lock,'utf8'));
  assert.equal(cur.token,'holder-token-c8');
});
