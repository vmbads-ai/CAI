import test from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { FileReplayStore } from '../replay-store.mjs';
import { signBoardMessage, verifyBoardMessage, applyVerifiedReport } from '../board-transport.mjs';
import { TaskBoard } from '../task-board.mjs';

function mk(){ const d=fs.mkdtempSync(path.join(os.tmpdir(),'wp03-')); const p=path.join(d,'TASK-LEDGER.json'); const now=new Date().toISOString(); fs.writeFileSync(p, JSON.stringify({schema:'cai-task-board-v2',version:'2.0.0',updatedAt:now,tasks:[{task_id:'T1',description:'t',work_package:'WP',priority:'P1',estimated_duration_min:5,estimated_duration_max:10,actual_duration:null,dependencies:[],assigned_to:'AUTO',owner:null,required_capabilities:[],required_tools:[],required_model_capabilities:[],resource_requirements:{ram_mb:64,cpu_cores:1,disk_mb:16},task_class:'LIGHT',lease_id:null,lease_expires_at:null,heartbeat_at:null,attempt_count:0,checkpoint:null,acceptance_criteria:'a',outputs:[],evidence:[],tests:[],created_at:now,updated_at:now,completed_at:null,state:'READY',legacy_state:'READY',history:[]}]},null,2)); return {d,p}; }

test('WP03: FileReplayStore persists across restart and rejects replay', () => {
  const d=fs.mkdtempSync(path.join(os.tmpdir(),'wp03r-'));
  const f=path.join(d,'replay.json');
  const s1=new FileReplayStore(f);
  s1.add('nonce1');
  assert.equal(s1.has('nonce1'),true);
  const s2=new FileReplayStore(f); // restart
  assert.equal(s2.has('nonce1'),true);
  assert.equal(s2.has('nonce2'),false);
});

test('WP03: corrupt replay store fails closed', () => {
  const d=fs.mkdtempSync(path.join(os.tmpdir(),'wp03c-'));
  const f=path.join(d,'replay.json');
  fs.writeFileSync(f,'{bad json');
  const s=new FileReplayStore(f);
  assert.equal(s.status().ok,false);
  assert.equal(s.has('anything'),true); // fail-closed
  assert.throws(()=>s.add('x'),/REPLAY_STORE_CORRUPT/);
});

test('WP03: applyVerifiedReport with FileReplayStore rejects replay after restart', () => {
  const {d,p}=mk(); const b=new TaskBoard(p);
  const c=b.claim('T1',{owner:'w1',machine:'MACBOX',leaseMs:60000,ctx:{}});
  const secret=Buffer.from('0123456789abcdef0123456789abcdef');
  const report=signBoardMessage({type:'REPORT',taskId:'T1',payload:{result_schema_version:'cai-result-v1',status:'DONE',owner:'w1',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,evidence:['e1']},secret});
  const rsPath=path.join(d,'replay.json');
  const rs1=new FileReplayStore(rsPath);
  const r1=applyVerifiedReport(b, report, {secret, actor:'w1', replayStore:rs1});
  assert.equal(r1.ok,true);
  // restart store
  const rs2=new FileReplayStore(rsPath);
  const r2=applyVerifiedReport(b, report, {secret, actor:'w1', replayStore:rs2});
  assert.equal(r2.ok,false);
  assert.equal(r2.detail,'REPLAY_DETECTED');
});
function pidAlive(pid){ try{ process.kill(Number(pid),0); return true; }catch{return false;} }

test('WP03/T2: stale lock by dead pid is broken and store proceeds', () => {
  const d=fs.mkdtempSync(path.join(os.tmpdir(),'wp03-stale-dead-'));
  const f=path.join(d,'r.json');
  fs.writeFileSync(f + '.lock', JSON.stringify({token:'old', pid:999999999, pid_start:'1', acquired_at:new Date().toISOString()}));
  const s=new FileReplayStore(f);
  const r=s.checkAndAdd('n1');
  assert.equal(r.ok,true);
  const s2=new FileReplayStore(f);
  assert.equal(s2.checkAndAdd('n1').ok,false);
  assert.equal(s2.checkAndAdd('n1').reason,'REPLAY_DETECTED');
});

test('WP03/T3: pid reuse (live pid, pid_start mismatch) treated as stale and broken', () => {
  const d=fs.mkdtempSync(path.join(os.tmpdir(),'wp03-pidreuse-'));
  const f=path.join(d,'r.json');
  // live pid but impossible starttime => identity mismatch => stale-proven
  fs.writeFileSync(f + '.lock', JSON.stringify({token:'old', pid:process.pid, pid_start:'999999999999', acquired_at:new Date().toISOString()}));
  const s=new FileReplayStore(f,{lockTimeoutMs:500});
  const r=s.checkAndAdd('n1');
  assert.equal(r.ok,true);
});

test('WP03/T4: safe release does not unlink successor lock (token+ino mismatch)', () => {
  const d=fs.mkdtempSync(path.join(os.tmpdir(),'wp03-saferelease-'));
  const f=path.join(d,'r.json');
  const s1=new FileReplayStore(f,{lockTimeoutMs:500});
  // Simulate s1 holding a lock identity, but on disk a different successor lock exists.
  s1._lockToken = 'token-s1';
  s1._lockIno = '1:1';
  const successor = {token:'token-successor', pid:process.pid, pid_start:'1', acquired_at:new Date().toISOString()};
  fs.writeFileSync(f + '.lock', JSON.stringify(successor));
  const before = fs.readFileSync(f + '.lock','utf8');
  s1._releaseLock();
  const after = fs.readFileSync(f + '.lock','utf8');
  assert.equal(after, before);
  const cur = JSON.parse(after);
  assert.equal(cur.token, 'token-successor');
});

test('WP03/T5: corrupt/unknown lock is never age-broken (fail-closed)', () => {
  const d=fs.mkdtempSync(path.join(os.tmpdir(),'wp03-corruptlock-'));
  const f=path.join(d,'r.json');
  const lock=f + '.lock';
  fs.writeFileSync(lock, ''); // empty/corrupt
  // backdate mtime to simulate "old" corrupt lock
  const old = new Date(Date.now() - 60_000);
  fs.utimesSync(lock, old, old);
  const s=new FileReplayStore(f,{lockTimeoutMs:150});
  const r=s.checkAndAdd('n1');
  assert.equal(r.ok,false);
  assert.equal(r.reason,'REPLAY_LOCK_TIMEOUT');
  // lock preserved (not deleted)
  assert.equal(fs.existsSync(lock), true);
});

test('WP03/T5b: legacy pid lock with live pid is not broken (fail-closed, no age-only)', () => {
  const d=fs.mkdtempSync(path.join(os.tmpdir(),'wp03-legacy-live-'));
  const f=path.join(d,'r.json');
  const lock=f + '.lock';
  fs.writeFileSync(lock, String(process.pid)); // legacy format, live pid
  const old = new Date(Date.now() - 60_000);
  fs.utimesSync(lock, old, old);
  const s=new FileReplayStore(f,{lockTimeoutMs:150});
  const r=s.checkAndAdd('n1');
  assert.equal(r.ok,false);
  assert.equal(r.reason,'REPLAY_LOCK_TIMEOUT');
});

test('WP03/T6: restart persistence already holds; new instance shares file and rejects', () => {
  const d=fs.mkdtempSync(path.join(os.tmpdir(),'wp03-restart-'));
  const f=path.join(d,'r.json');
  const s1=new FileReplayStore(f); assert.equal(s1.checkAndAdd('nonce-r').ok,true);
  const s2=new FileReplayStore(f); // restart/new instance
  const r=s2.checkAndAdd('nonce-r');
  assert.equal(r.ok,false);
  assert.equal(r.reason,'REPLAY_DETECTED');
});

test('WP03/T7: corrupt store stays fail-closed and does not self-heal', () => {
  const d=fs.mkdtempSync(path.join(os.tmpdir(),'wp03-corruptstore-'));
  const f=path.join(d,'r.json');
  fs.writeFileSync(f,'{"version":1,"entries":[{"nonce":'); // corrupt
  const s=new FileReplayStore(f,{lockTimeoutMs:500});
  const st=s.status();
  assert.equal(st.ok,false);
  assert.equal(st.corrupt,true);
  assert.equal(s.has('x'),true); // fail-closed
  const r=s.checkAndAdd('x');
  assert.equal(r.ok,false);
  assert.equal(r.reason,'REPLAY_STORE_CORRUPT');
  // file not overwritten/repaired
  const raw=fs.readFileSync(f,'utf8');
  assert.match(raw, /corrupt|entries|\{"version":1/);
});

test('WP03/T8 (process-crash proof): killed writer mid-loop leaves store loadable; no double-accept after restart', () => {
  const d=fs.mkdtempSync(path.join(os.tmpdir(),'wp03-crash-'));
  const f=path.join(d,'r.json');
  // Preload many entries so _save rewrites a non-trivial file.
  const preload=new FileReplayStore(f,{maxEntries:5000,ttlMs:24*60*60*1000,lockTimeoutMs:500});
  for(let i=0;i<200;i++) assert.equal(preload.checkAndAdd(`seed-${i}`).ok,true);
  const code = `
    import { FileReplayStore } from ${JSON.stringify(path.resolve('m0.5/project-control/replay-store.mjs'))};
    const s=new FileReplayStore(process.argv[1],{maxEntries:5000,ttlMs:24*60*60*1000,lockTimeoutMs:500});
    for(let i=0;i<200;i++){ try{ s.checkAndAdd('crash-'+i+'-'+Math.random()); }catch{} }
  `;
  const child = spawnSync(process.execPath, ['--input-type=module','-e', code, f], { timeout: 800, encoding:'utf8' });
  // child may be killed by timeout or exit; either is fine for this crash-injection.
  assert.ok(child.status !== null || child.signal !== null);
  // Store must remain loadable JSON (atomic rename+fsync means main file is old or new complete, never partial).
  const raw = fs.readFileSync(f,'utf8');
  const j = JSON.parse(raw);
  assert.equal(j.version, 1);
  assert.ok(Array.isArray(j.entries));
  // A new store can read it and enforces no double-accept for a nonce we commit now.
  const s2=new FileReplayStore(f,{lockTimeoutMs:500});
  const r1=s2.checkAndAdd('post-crash-nonce');
  assert.equal(r1.ok,true);
  const s3=new FileReplayStore(f,{lockTimeoutMs:500});
  const r2=s3.checkAndAdd('post-crash-nonce');
  assert.equal(r2.ok,false);
  assert.equal(r2.reason,'REPLAY_DETECTED');
});
