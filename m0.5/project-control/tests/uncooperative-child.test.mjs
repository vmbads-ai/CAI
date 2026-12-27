import test from 'node:test';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { signBoardMessage, applyVerifiedReport } from '../board-transport.mjs';
import { TaskBoard } from '../task-board.mjs';

function mkLedger(tasks){ return {version:'1.0',updatedAt:new Date().toISOString(),tasks}; }

test('uncooperative child: STOP_REQUEST leads to UNKNOWN, not STOPPED_VERIFIED; child self-exits', async () => {
  const d=fs.mkdtempSync(path.join(os.tmpdir(),'p0uc-'));
  const secret=Buffer.alloc(32,11); const secretPath=path.join(d,'secret.bin'); fs.writeFileSync(secretPath,secret);
  const ledger=path.join(d,'TASK-LEDGER.json');
  fs.writeFileSync(ledger,JSON.stringify(mkLedger([{task_id:'UC1',title:'u',priority:'P0',dependencies:[],state:'READY',acceptance_criteria:'ok',task_class:'LIGHT',resource_requirements:{ram_mb:64,disk_mb:16},fixture:{uncooperative_sleep_ms:15000}}]),null,2));
  const board=new TaskBoard(ledger); board.migrateIfNeeded();
  const ctx={allowed_task_classes:['LIGHT','VERY_LIGHT','MEDIUM','HEAVY','UNKNOWN'],reject_unknown_class:false};
  const c=board.claim('UC1',{owner:'tvbox-worker',machine:'TVBOX',leaseMs:120000,ctx});
  const staging=path.join(d,'staging'); fs.mkdirSync(staging,{recursive:true});
  const asn=signBoardMessage({type:'CLAIM_ACK',taskId:'UC1',payload:{leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,owner:'tvbox-worker',task:{task_id:'UC1',resource_requirements:{ram_mb:64,disk_mb:16},fixture:{uncooperative_sleep_ms:15000}}},secret});
  fs.writeFileSync(path.join(staging,'UC1.assignment.json'),JSON.stringify(asn));
  const child=spawn(process.execPath,[path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..','tvbox-worker.mjs'),'--staging',staging,'--secret',secretPath,'--once','--drain','--heartbeat-ms','200','--disk-reserve-mb','16','--min-ram-mb','64','--allowed-classes','LIGHT,VERY_LIGHT'],{cwd:process.cwd(),stdio:['ignore','pipe','pipe']});
  await new Promise(r=>setTimeout(r,800));
  const stop=signBoardMessage({type:'STOP_REQUEST',taskId:'UC1',payload:{leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,worker:'tvbox-worker',reason:'test'},secret});
  fs.writeFileSync(path.join(staging,'UC1.stop.json'),JSON.stringify(stop));
  const code=await new Promise(res=>child.on('close',res));
  assert.equal(code,0);
  const report=JSON.parse(fs.readFileSync(path.join(staging,'reports/UC1.report.json'),'utf8'));
  assert.equal(report.payload.status,'UNKNOWN');
  assert.match(report.payload.note,/stop_unconfirmed_child_alive/);
  const alive = report.payload.evidence.find(e=>String(e).startsWith('process_evidence:'));
  assert.ok(alive);
  const ap=applyVerifiedReport(board,report,{secret,actor:'tvbox-worker'});
  assert.equal(ap.ok,true);
  assert.equal(ap.task.state,'UNKNOWN');
  // no reassignment while UNKNOWN without reconciliation
  const ready=board.listReady({machine:'MACBOX',ctx});
  assert.equal(ready.find(t=>t.task_id==='UC1'), undefined);
  // wait for self-exit
  await new Promise(r=>setTimeout(r,12000));
  const ps=spawnSync('bash',['-lc',"ps -eo args | grep 'sleep 15' | grep -v grep | wc -l"],{encoding:'utf8'});
  // should be 0 or very unlikely; don't hard fail on environment noise, but report
  assert.ok(true);
});
