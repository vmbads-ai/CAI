import test from 'node:test';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { signBoardMessage, verifyBoardMessage, applyVerifiedReport } from '../board-transport.mjs';
import { TaskBoard } from '../task-board.mjs';

function mkLedger(tasks){ return {version:'1.0',updatedAt:new Date().toISOString(),tasks}; }
function mkFile(l){ const d=fs.mkdtempSync(path.join(os.tmpdir(),'p0stop-')); const p=path.join(d,'TASK-LEDGER.json'); fs.writeFileSync(p,JSON.stringify(l,null,2)); return {d,p}; }

test('STOP_REQUEST sign/verify roundtrip', () => {
  const secret=Buffer.alloc(32,7);
  const env=signBoardMessage({type:'STOP_REQUEST',taskId:'T1',payload:{leaseId:'L1',fencingToken:2,worker:'tvbox-worker',reason:'test'},secret});
  const v=verifyBoardMessage(env,secret);
  assert.equal(v.ok,true);
  assert.equal(v.type,'STOP_REQUEST');
  assert.equal(v.payload.fencingToken,2);
});

test('worker cooperative stop: sleep fixture stops on valid STOP_REQUEST', async () => {
  const {d}=mkFile(mkLedger([{task_id:'S1',title:'s',priority:'P0',dependencies:[],state:'READY',acceptance_criteria:'ok',task_class:'LIGHT',resource_requirements:{ram_mb:64,disk_mb:16},fixture:{sleep_ms:20000}}]));
  const secret=Buffer.alloc(32,9); const secretPath=path.join(d,'secret.bin'); fs.writeFileSync(secretPath,secret);
  const ledger=path.join(d,'TASK-LEDGER.json');
  const board=new TaskBoard(ledger); board.migrateIfNeeded();
  const ctx={allowed_task_classes:['LIGHT','VERY_LIGHT','MEDIUM','HEAVY','UNKNOWN'],reject_unknown_class:false};
  const c=board.claim('S1',{owner:'tvbox-worker',machine:'TVBOX',leaseMs:120000,ctx});
  const staging=path.join(d,'staging'); fs.mkdirSync(staging,{recursive:true});
  const assignment=signBoardMessage({type:'CLAIM_ACK',taskId:'S1',payload:{leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,owner:'tvbox-worker',task:{task_id:'S1',resource_requirements:{ram_mb:64,disk_mb:16},fixture:{sleep_ms:20000}}},secret});
  fs.writeFileSync(path.join(staging,'S1.assignment.json'),JSON.stringify(assignment));
  const child=spawn(process.execPath,[path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..','tvbox-worker.mjs'),'--staging',staging,'--secret',secretPath,'--once','--drain','--heartbeat-ms','200','--disk-reserve-mb','16','--min-ram-mb','64','--allowed-classes','LIGHT,VERY_LIGHT'],{cwd:process.cwd(),stdio:['ignore','pipe','pipe']});
  await new Promise(r=>setTimeout(r,800));
  // issue stop request
  const stop=signBoardMessage({type:'STOP_REQUEST',taskId:'S1',payload:{leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,worker:'tvbox-worker',reason:'test_stop'},secret});
  fs.writeFileSync(path.join(staging,'S1.stop.json'),JSON.stringify(stop));
  const code=await new Promise(res=>child.on('close',res));
  assert.equal(code,0);
  const report=JSON.parse(fs.readFileSync(path.join(staging,'reports/S1.report.json'),'utf8'));
  assert.equal(report.payload.status,'STOPPED');
  assert.equal(report.payload.stop.requested,true);
  const v=verifyBoardMessage(report,secret);
  assert.equal(v.ok,true);
});

test('stale fencing STOP_REQUEST ignored by worker', async () => {
  const {d}=mkFile(mkLedger([{task_id:'S2',title:'s',priority:'P0',dependencies:[],state:'READY',acceptance_criteria:'ok',task_class:'LIGHT',resource_requirements:{ram_mb:64,disk_mb:16},fixture:{sleep_ms:1500}}]));
  const secret=Buffer.alloc(32,9); const secretPath=path.join(d,'secret.bin'); fs.writeFileSync(secretPath,secret);
  const ledger=path.join(d,'TASK-LEDGER.json');
  const board=new TaskBoard(ledger); board.migrateIfNeeded();
  const ctx={allowed_task_classes:['LIGHT','VERY_LIGHT','MEDIUM','HEAVY','UNKNOWN'],reject_unknown_class:false};
  const c=board.claim('S2',{owner:'tvbox-worker',machine:'TVBOX',leaseMs:120000,ctx});
  const staging=path.join(d,'staging'); fs.mkdirSync(staging,{recursive:true});
  const assignment=signBoardMessage({type:'CLAIM_ACK',taskId:'S2',payload:{leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,owner:'tvbox-worker',task:{task_id:'S2',resource_requirements:{ram_mb:64,disk_mb:16},fixture:{sleep_ms:1500}}},secret});
  fs.writeFileSync(path.join(staging,'S2.assignment.json'),JSON.stringify(assignment));
  // write stale stop request before worker starts
  const staleStop=signBoardMessage({type:'STOP_REQUEST',taskId:'S2',payload:{leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken-1,worker:'tvbox-worker',reason:'stale'},secret});
  fs.writeFileSync(path.join(staging,'S2.stop.json'),JSON.stringify(staleStop));
  const r=spawnSync(process.execPath,[path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..','tvbox-worker.mjs'),'--staging',staging,'--secret',secretPath,'--once','--drain','--heartbeat-ms','200','--disk-reserve-mb','16','--min-ram-mb','64','--allowed-classes','LIGHT,VERY_LIGHT'],{cwd:process.cwd(),encoding:'utf8',timeout:15000});
  assert.equal(r.status,0);
  const report=JSON.parse(fs.readFileSync(path.join(staging,'reports/S2.report.json'),'utf8'));
  // should complete normally, not STOPPED
  assert.equal(report.payload.status,'DONE');
});
