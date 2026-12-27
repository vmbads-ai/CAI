import test from 'node:test';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { publishCandidateList, processClaimRequest } from '../coordinator.mjs';
import { verifyBoardMessage } from '../board-transport.mjs';
import { TaskBoard } from '../task-board.mjs';
import { FileReplayStore } from '../replay-store.mjs';

function mkLedger(tasks){ return {version:'1.0',updatedAt:new Date().toISOString(),tasks}; }

test('discovery -> claim request -> grant -> worker report flow (local simulation)', () => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'p0disc-'));
  const secret=Buffer.alloc(32,7);
  const secretPath=path.join(dir,'secret.bin');
  fs.writeFileSync(secretPath,secret);
  const ledger=path.join(dir,'TASK-LEDGER.json');
  fs.writeFileSync(ledger,JSON.stringify(mkLedger([
    {task_id:'L1',title:'light',priority:'P0',dependencies:[],state:'READY',assigned_to:'TVBOX',acceptance_criteria:'ok',task_class:'LIGHT',resource_requirements:{ram_mb:64,disk_mb:16},fixture:{command:'echo l1 > /tmp/p0disc-l1.txt'}},
    {task_id:'H1',title:'heavy',priority:'P0',dependencies:[],state:'READY',assigned_to:'TVBOX',acceptance_criteria:'ok',task_class:'HEAVY',resource_requirements:{ram_mb:64,disk_mb:16}},
  ]),null,2));
  const board=new TaskBoard(ledger); board.migrateIfNeeded();
  const candPath=path.join(dir,'candidates.json');
  const tvboxCtx={capabilities:['shell'],tools:['bash','node'],resources:{available_ram_mb:686,free_disk_mb:872,cpu_cores:2},max_concurrent:1,running_count:0,disk_reserve_mb:128,allowed_task_classes:['LIGHT','VERY_LIGHT'],reject_unknown_class:true,prefer_task_class:'LIGHT_FIRST'};
  const pub=publishCandidateList({ledgerPath:ledger,machine:'TVBOX',ctx:tvboxCtx,outPath:candPath,secretPath,limit:10});
  assert.equal(pub.ok,true);
  assert.equal(pub.count,1); // HEAVY excluded by policy

  // simulate TVBox worker discovering candidates
  const staging=path.join(dir,'staging');
  fs.mkdirSync(staging,{recursive:true});
  fs.copyFileSync(candPath,path.join(staging,'candidates.json'));
  const r=spawnSync(process.execPath,[path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..','tvbox-worker.mjs'),'--staging',staging,'--secret',secretPath,'--once','--drain','--disk-reserve-mb','128','--min-ram-mb','64','--allowed-classes','LIGHT,VERY_LIGHT'],{cwd:process.cwd(),encoding:'utf8',timeout:15000});
  assert.equal(r.status,0);
  const claimPath=path.join(staging,'claims','L1.claim.json');
  assert.equal(fs.existsSync(claimPath),true);

  // MacBox processes claim request
  const grantRes=processClaimRequest({ledgerPath:ledger,requestPath:claimPath,secretPath,owner:'tvbox-worker',machine:'TVBOX',ctx:tvboxCtx,leaseMs:300000,replayStorePath:path.join(dir,'replay-claim.json')});
  assert.equal(grantRes.ok,true);
  const grantPath=path.join(staging,'L1.grant.json');
  fs.writeFileSync(grantPath, JSON.stringify(grantRes.grant));

  // TVBox executes granted task
  const r2=spawnSync(process.execPath,[path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..','tvbox-worker.mjs'),'--staging',staging,'--secret',secretPath,'--once','--drain','--disk-reserve-mb','128','--min-ram-mb','64','--allowed-classes','LIGHT,VERY_LIGHT'],{cwd:process.cwd(),encoding:'utf8',timeout:15000});
  assert.equal(r2.status,0);
  const reportPath=path.join(staging,'reports','L1.report.json');
  assert.equal(fs.existsSync(reportPath),true);
  const report=JSON.parse(fs.readFileSync(reportPath,'utf8'));
  const v=verifyBoardMessage(report,secret);
  assert.equal(v.ok,true);
  assert.equal(v.payload.status,'DONE');
});
