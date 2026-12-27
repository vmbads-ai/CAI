import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { dispatchControlledTask } from '../controlled-executor.mjs';
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

function mkLedger(){
  const d=fs.mkdtempSync(path.join(os.tmpdir(),'ce-blocked-'));
  const p=path.join(d,'TASK-LEDGER.json');
  const now=new Date().toISOString();
  const task={task_id:'T1',description:'t',work_package:'WP',priority:'P1',estimated_duration_min:5,estimated_duration_max:10,actual_duration:null,dependencies:[],assigned_to:'AUTO',owner:null,required_capabilities:[],required_tools:[],required_model_capabilities:[],resource_requirements:{ram_mb:64,cpu_cores:1,disk_mb:16},task_class:'LIGHT',lease_id:null,lease_expires_at:null,heartbeat_at:null,attempt_count:0,checkpoint:null,acceptance_criteria:'a',outputs:[],evidence:[],tests:[],created_at:now,updated_at:now,completed_at:null,state:'READY',legacy_state:'READY',history:[]};
  fs.writeFileSync(p, JSON.stringify({schema:'cai-task-board-v2',version:'2.0.0',updatedAt:now,tasks:[task]},null,2));
  return p;
}

const ctx={ capabilities:['*'], tools:['bash','node','python3'], reject_unknown_class:false };
const ownershipEvidence={ owner:'w1', status:'ACTIVE', leaseId:'L1', fencingToken:1 };

test('CAI-WORK-387 controlled-executor: BLOCKED result is preserved', async () => {
  const ledgerPath=mkLedger();
  fs.mkdirSync('/tmp/cai-mvp-sandbox-test', { recursive: true });
  const r = await dispatchControlledTask({
    ledgerPath, taskId:'T1', workerId:'w1', machine:'MACBOX', ctx,
    executor: async () => ({ ok:false, blocked:true, reason:'BLOCKED' }),
    authorizeDispatch: async () => ({ decision:'ALLOW', reason:'TEST' }),
    ownershipEvidence,
    guard:{sideEffectClass:'opencode_runtime',intentAuditDir:path.dirname(ledgerPath),sandbox:{enabled:true,required:true,sourceDir:ROOT,writableDir:'/tmp/cai-mvp-sandbox-test'}},
  });
  assert.equal(r.decision,'BLOCKED');
  assert.equal(r.nextState,'BLOCKED');
  const t=JSON.parse(fs.readFileSync(ledgerPath,'utf8')).tasks.find(x=>x.task_id==='T1');
  assert.equal(t.state,'BLOCKED');
});

test('CAI-WORK-387 controlled-executor: UNKNOWN remains UNKNOWN', async () => {
  const ledgerPath=mkLedger();
  fs.mkdirSync('/tmp/cai-mvp-sandbox-test', { recursive: true });
  const r = await dispatchControlledTask({
    ledgerPath, taskId:'T1', workerId:'w1', machine:'MACBOX', ctx,
    executor: async () => ({ ok:false, unknown:true, reason:'UNKNOWN' }),
    authorizeDispatch: async () => ({ decision:'ALLOW', reason:'TEST' }),
    ownershipEvidence,
    guard:{sideEffectClass:'opencode_runtime',intentAuditDir:path.dirname(ledgerPath),sandbox:{enabled:true,required:true,sourceDir:ROOT,writableDir:'/tmp/cai-mvp-sandbox-test'}},
  });
  assert.equal(r.decision,'UNKNOWN');
  const t=JSON.parse(fs.readFileSync(ledgerPath,'utf8')).tasks.find(x=>x.task_id==='T1');
  assert.notEqual(t.state,'DONE_VERIFIED');
  assert.notEqual(t.state,'READY');
  assert.notEqual(t.state,'BLOCKED');
});
