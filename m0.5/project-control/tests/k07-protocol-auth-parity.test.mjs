import test from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { spawnSync } from 'node:child_process';
import { signBoardMessage, verifyBoardMessage } from '../board-transport.mjs';
import { FileReplayStore } from '../replay-store.mjs';
import { publishCandidateList } from '../coordinator.mjs';
import { TaskBoard } from '../task-board.mjs';

import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const WORKER=path.join(ROOT,'m0.5/project-control/tvbox-worker.mjs');
function tmp(){ return fs.mkdtempSync(path.join(os.tmpdir(),'k07-')); }
function memStore(){ const s=new Set(); return { checkAndAdd(n){ if(s.has(n)) return {ok:false,reason:'REPLAY_DETECTED'}; s.add(n); return {ok:true}; }, has(n){return s.has(n);}, add(n){s.add(n);} }; }
function task(){ const now=new Date().toISOString(); return {task_id:'T1',description:'t',work_package:'WP',priority:'P1',estimated_duration_min:5,estimated_duration_max:10,actual_duration:null,dependencies:[],assigned_to:'TVBOX',owner:null,required_capabilities:[],required_tools:[],required_model_capabilities:[],resource_requirements:{ram_mb:64,cpu_cores:1,disk_mb:16},task_class:'LIGHT',lease_id:null,lease_expires_at:null,heartbeat_at:null,attempt_count:0,checkpoint:null,acceptance_criteria:'ok',outputs:[],evidence:[],tests:[],created_at:now,updated_at:now,completed_at:null,state:'READY',legacy_state:'READY',history:[]}; }
function mkLedger(d){ const p=path.join(d,'L.json'); fs.writeFileSync(p,JSON.stringify({version:'1.0',updatedAt:new Date().toISOString(),tasks:[task()]},null,2)); return p; }
const ctx={capabilities:['shell'],tools:['bash','node'],resources:{available_ram_mb:686,free_disk_mb:872,cpu_cores:2},max_concurrent:1,running_count:0,disk_reserve_mb:128,allowed_task_classes:['LIGHT','VERY_LIGHT'],reject_unknown_class:true,prefer_task_class:'LIGHT_FIRST'};

function runWorker(staging,secretPath){
  return spawnSync(process.execPath,[WORKER,'--staging',staging,'--secret',secretPath,'--once','--drain','--disk-reserve-mb','8','--min-ram-mb','8'],{encoding:'utf8',timeout:20000});
}

test('K07: signer envelope has exactly the canonical fields', () => {
  const env=signBoardMessage({type:'REPORT',taskId:'T1',payload:{status:'DONE',evidence:['e']},secret:Buffer.alloc(32,1)});
  assert.deepEqual(Object.keys(env).sort(),['mac','payload','taskId','ts','type','version']);
  assert.equal(env.version,'p0-board-msg-v1');
  assert.match(env.mac,/^[a-f0-9]{64}$/);
});

test('K07: worker-produced signed claim request verifies with board-transport', () => {
  const d=tmp(); const secret=Buffer.alloc(32,7); const sp=path.join(d,'secret.bin'); fs.writeFileSync(sp,secret);
  const ledger=mkLedger(d);
  const board=new TaskBoard(ledger); board.migrateIfNeeded();
  const staging=path.join(d,'staging'); fs.mkdirSync(staging,{recursive:true});
  publishCandidateList({ledgerPath:ledger,machine:'TVBOX',ctx,outPath:path.join(staging,'candidates.json'),secretPath:sp,limit:10});
  const r=runWorker(staging,sp);
  assert.equal(r.status,0,r.stderr);
  const claimPath=path.join(staging,'claims','T1.claim.json');
  assert.equal(fs.existsSync(claimPath),true, r.stdout+r.stderr+' files='+JSON.stringify(fs.readdirSync(staging)));
  const env=JSON.parse(fs.readFileSync(claimPath,'utf8'));
  const v=verifyBoardMessage(env,secret,{replayStore:memStore()});
  assert.equal(v.ok,true,JSON.stringify(v));
  assert.equal(v.type,'CLAIM_REQUEST');
});

test('K07: board-transport rejects every tampered field / bad envelope', () => {
  const secret=Buffer.alloc(32,7);
  const good=signBoardMessage({type:'REPORT',taskId:'T1',payload:{status:'DONE',evidence:['e']},secret});
  assert.equal(verifyBoardMessage(good,secret,{replayStore:memStore()}).ok,true);
  const cases=[
    [{...good,payload:{status:'DONE',evidence:['evil']}},'MAC_MISMATCH'],
    [{...good,taskId:'T2'},'MAC_MISMATCH'],
    [{...good,type:'HEARTBEAT'},'MAC_MISMATCH'],
    [{...good,ts:new Date(Date.now()+1000).toISOString()},'MAC_MISMATCH'],
    [{...good,extra:1},'UNEXPECTED_FIELD'],
    [{...good,mac:'zz'},'BAD_MAC'],
    [{...good,version:'p0-board-msg-v2'},'BAD_VERSION'],
  ];
  for (const [env,reason] of cases) assert.equal(verifyBoardMessage(env,secret,{replayStore:memStore()}).reason,reason);
  assert.equal(verifyBoardMessage(good,Buffer.alloc(32,8),{replayStore:memStore()}).reason,'MAC_MISMATCH');
});

test('K07: consumer parity - real worker report verified; replay rejected', () => {
  const d=tmp(); const secret=Buffer.alloc(32,7); const sp=path.join(d,'secret.bin'); fs.writeFileSync(sp,secret);
  const staging=path.join(d,'staging'); fs.mkdirSync(staging,{recursive:true});
  const grant=signBoardMessage({type:'CLAIM_GRANT',taskId:'T1',payload:{owner:'w1',leaseId:'L1',fencingToken:1,lease_expires_at:new Date(Date.now()+600000).toISOString(),task:{task_id:'T1',task_class:'LIGHT',required_capabilities:[],required_tools:[],resource_requirements:{ram_mb:64,disk_mb:16},fixture:{command:'echo k07'}}},secret});
  fs.writeFileSync(path.join(staging,'T1.grant.json'),JSON.stringify(grant));
  const r=runWorker(staging,sp);
  assert.equal(r.status,0,r.stderr);
  const rep=JSON.parse(fs.readFileSync(path.join(staging,'reports','T1.report.json'),'utf8'));
  const store=memStore();
  assert.equal(verifyBoardMessage(rep,secret,{replayStore:store}).ok,true);
  const again=verifyBoardMessage(rep,secret,{replayStore:store});
  assert.equal(again.ok,false);
  assert.equal(again.reason,'REPLAY_DETECTED');
});

test('K07: worker verifier rejects tampered/extra-field grants fail-closed', () => {
  const d=tmp(); const secret=Buffer.alloc(32,7); const sp=path.join(d,'secret.bin'); fs.writeFileSync(sp,secret);
  const staging=path.join(d,'staging'); fs.mkdirSync(staging,{recursive:true});
  const payload={owner:'w1',leaseId:'L1',fencingToken:1,lease_expires_at:new Date(Date.now()+600000).toISOString(),task:{task_id:'T1',task_class:'LIGHT',required_capabilities:[],required_tools:[],resource_requirements:{ram_mb:64,disk_mb:16},fixture:{command:'echo k07'}}};
  const good=signBoardMessage({type:'CLAIM_GRANT',taskId:'T1',payload,secret});
  fs.writeFileSync(path.join(staging,'A.grant.json'),JSON.stringify({...good,payload:{...payload,owner:'attacker'}}));
  fs.writeFileSync(path.join(staging,'B.grant.json'),JSON.stringify({...good,extra:'x'}));
  const r=runWorker(staging,sp);
  assert.equal(r.status,0,r.stderr);
  assert.match(r.stdout,/MAC_MISMATCH/);
  assert.match(r.stdout,/UNEXPECTED_FIELD/);
  assert.equal(fs.existsSync(path.join(staging,'reports','T1.report.json')),false,'tampered grants must not execute');
  assert.equal(fs.readdirSync(path.join(staging,'reports')).filter(f=>f.endsWith('.report.json')).length,0);
});
