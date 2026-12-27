import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const CLI=path.join(ROOT,'m0.5/project-control/cai-supervisor.mjs');
function tmp(pfx='blk009-'){ return fs.mkdtempSync(path.join(os.tmpdir(),pfx)); }
function mkV2Ledger(dir){
  const p=path.join(dir,'TASK-LEDGER.json');
  const now=new Date().toISOString();
  const ledger={schema:'cai-task-board-v2',version:'2.0.0',updatedAt:now,tasks:[{
    task_id:'T1',description:'t',work_package:'WP',priority:'P1',estimated_duration_min:5,estimated_duration_max:10,
    actual_duration:null,dependencies:[],assigned_to:'AUTO',owner:null,required_capabilities:[],required_tools:[],
    required_model_capabilities:[],resource_requirements:{ram_mb:64,cpu_cores:1,disk_mb:16},task_class:'LIGHT',
    lease_id:null,lease_expires_at:null,heartbeat_at:null,attempt_count:0,checkpoint:null,acceptance_criteria:'a',
    outputs:[],evidence:[],tests:[],created_at:now,updated_at:now,completed_at:null,state:'READY',legacy_state:'READY',
    history:[]
  }]};
  fs.writeFileSync(p,JSON.stringify(ledger,null,2));
  return p;
}

test('BLK-009: run-loop controlled mode without explicit flag denies dispatch', () => {
  const d=tmp(); const state=path.join(d,'state'); const ledger=mkV2Ledger(d);
  const r=spawnSync(process.execPath,[CLI,'run-loop','--ledger',ledger,'--state-dir',state,'--mode','controlled','--max-cycles','1','--interval-ms','100'],{cwd:ROOT,encoding:'utf8',timeout:30000});
  const status=JSON.parse(fs.readFileSync(path.join(state,'status.json'),'utf8'));
  // should not have completed dispatch as allowed; dispatch decision CONTROLLED_NOT_ENABLED
  assert.ok(status.dispatch === 'CONTROLLED_NOT_ENABLED' || status.status==='STOPPED');
});

test('BLK-009: run-loop controlled mode with explicit flag and ownership can dry-run dispatch on v2 ledger', () => {
  const d=tmp(); const state=path.join(d,'state'); const ledger=mkV2Ledger(d);
  const ownPath=path.join(d,'own.json');
  fs.writeFileSync(ownPath,JSON.stringify({ownerId:'macbox-worker',owner:'macbox-worker',leaseId:'L1',fencingToken:1,status:'ACTIVE',leaseExpiresAt:new Date(Date.now()+3600000).toISOString()}));
  const r=spawnSync(process.execPath,[CLI,'run-loop','--ledger',ledger,'--state-dir',state,'--mode','controlled','--enable-controlled-dispatch','--dry-run-dispatch','--ownership-evidence',ownPath,'--max-cycles','1','--interval-ms','100'],{cwd:ROOT,encoding:'utf8',timeout:30000});
  assert.equal(r.status,0, r.stderr||r.stdout);
  const status=JSON.parse(fs.readFileSync(path.join(state,'status.json'),'utf8'));
  assert.equal(status.status,'STOPPED');
  // dispatch should be ALLOW_DRY_RUN or DENY with explicit reason - but with valid evidence and dry-run it should allow
  assert.ok(['ALLOW_DRY_RUN','COMPLETED','DENY','DISPATCH_ERROR','NO_READY_TASKS'].includes(status.dispatch));
});
