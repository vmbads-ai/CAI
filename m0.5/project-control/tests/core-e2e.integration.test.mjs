import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { TaskBoard } from '../task-board.mjs';
import { dispatchControlledTask } from '../controlled-executor.mjs';
import { signBoardMessage, applyVerifiedReport } from '../board-transport.mjs';
import { makeEvidence as __ws44Evidence } from './helpers/ws44-evidence.mjs';

import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
function tmp(pfx='core-e2e-'){ return fs.mkdtempSync(path.join(os.tmpdir(),pfx)); }
function mkLedger(tasks){
  const d=tmp(); const p=path.join(d,'TASK-LEDGER.json');
  fs.writeFileSync(p, JSON.stringify({schema:'cai-task-board-v2',version:'2.0.0',updatedAt:new Date().toISOString(),tasks},null,2));
  return {p,d};
}
function readyTask(over={}){
  const now=new Date().toISOString();
  return {task_id:'T1',description:'e2e',work_package:'WP',priority:'P1',estimated_duration_min:5,estimated_duration_max:10,actual_duration:null,dependencies:[],assigned_to:'AUTO',owner:null,required_capabilities:[],required_tools:[],required_model_capabilities:[],resource_requirements:{ram_mb:64,cpu_cores:1,disk_mb:16},task_class:'LIGHT',lease_id:null,lease_expires_at:null,heartbeat_at:null,attempt_count:0,checkpoint:null,acceptance_criteria:'ok',outputs:[],evidence:[],tests:[],created_at:now,updated_at:now,completed_at:null,state:'READY',legacy_state:'READY',history:[],...over};
}
function own(workerId='w1', over={}){
  return {ownerId:workerId,owner:workerId,leaseId:'L1',fencingToken:1,status:'ACTIVE',leaseExpiresAt:new Date(Date.now()+3600000).toISOString(),...over};
}

test('Core E2E success: claim -> ownership/fencing -> controlled executor -> audit -> completion', async () => {
  const {p,d}=mkLedger([readyTask()]);
  const audit=path.join(d,'audit.jsonl');
  fs.mkdirSync('/tmp/cai-mvp-sandbox-test', { recursive: true });
  const r = await dispatchControlledTask({ authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),
    ledgerPath:p, taskId:'T1', workerId:'w1', machine:'MACBOX',
    executor: async (task)=>({ok:true,version:'cai-result-v1', evidence:[__ws44Evidence(`done:${task.task_id}`)], outputs:['o1']}),
    auditPath:audit, ownershipEvidence:own('w1'),
    guard:{sideEffectClass:'opencode_runtime',intentAuditDir:d,sandbox:{enabled:true,required:true,sourceDir:ROOT,writableDir:'/tmp/cai-mvp-sandbox-test'}}
  });
  assert.equal(r.ok,true);
  assert.equal(r.decision,'COMPLETED');
  const t=new TaskBoard(p).load().tasks.find(x=>x.task_id==='T1');
  assert.equal(t.state,'DONE_VERIFIED');
  const lines=fs.readFileSync(audit,'utf8').trim().split('\n').map(x=>JSON.parse(x));
  assert.ok(lines.some(x=>x.event==='CLAIMED'));
  assert.ok(lines.some(x=>x.event==='COMPLETED'));
});

test('Core E2E DENY: missing ownership evidence is fail-closed', async () => {
  const {p,d}=mkLedger([readyTask()]);
  let executed=false;
  const r = await dispatchControlledTask({ authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),
    ledgerPath:p, taskId:'T1', workerId:'w1', machine:'MACBOX',
    executor: async ()=>{ executed=true; return {ok:true,version:'cai-result-v1',evidence:[__ws44Evidence('ok')]}; },
    auditPath:path.join(d,'audit.jsonl'), ownershipEvidence:null
  });
  assert.equal(executed,false);
  assert.equal(r.ok,false);
  assert.ok(['DENY','DENY_OR_QUARANTINE'].includes(r.decision) || r.reasons?.some(x=>/OWNERSHIP/.test(String(x))));
  const t=new TaskBoard(p).load().tasks.find(x=>x.task_id==='T1');
  assert.notEqual(t.state,'DONE_VERIFIED');
});

test('Core E2E DENY: gateway authorization required but invalid request denied', async () => {
  const {p,d}=mkLedger([readyTask()]);
  let executed=false;
  const r = await dispatchControlledTask({ authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),
    ledgerPath:p, taskId:'T1', workerId:'w1', machine:'MACBOX',
    executor: async ()=>{ executed=true; return {ok:true,version:'cai-result-v1',evidence:[__ws44Evidence('ok')]}; },
    auditPath:path.join(d,'audit.jsonl'), ownershipEvidence:own('w1'),
    requireGateway:true,
    gatewayReq:{ request_id:'bad', task_id:'T1' } // intentionally invalid/incomplete
  });
  assert.equal(executed,false);
  assert.equal(r.ok,false);
  assert.ok(r.decision==='DENY' || String(r.reasons).includes('GATEWAY_DENY'));
});

test('Core E2E drift: ownership/fencing drift before dispatch denies, no execution', async () => {
  const {p,d}=mkLedger([readyTask()]);
  let executed=false;
  const r = await dispatchControlledTask({ authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),
    ledgerPath:p, taskId:'T1', workerId:'w1', machine:'MACBOX',
    executor: async ()=>{ executed=true; return {ok:true,version:'cai-result-v1',evidence:[__ws44Evidence('ok')]}; },
    auditPath:path.join(d,'audit.jsonl'), ownershipEvidence:own('w1'),
    preDispatchHook: async ({board, taskId}) => { const l=board.load(); l.tasks.find(x=>x.task_id===taskId).owner='evil'; board.save(l); }
  });
  assert.equal(executed,false);
  assert.equal(r.ok,false);
  assert.ok(r.reasons.some(x=>String(x).includes('OWNER_CHANGED')||String(x).includes('OWNERSHIP')));
});

test('Core E2E uncertain executor outcome -> UNKNOWN quarantine, no auto-retry', async () => {
  const {p,d}=mkLedger([readyTask()]);
  fs.mkdirSync('/tmp/cai-mvp-sandbox-test', { recursive: true });
  const r = await dispatchControlledTask({ authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),
    ledgerPath:p, taskId:'T1', workerId:'w1', machine:'MACBOX',
    executor: async ()=>({ok:false, unknown:true, reason:'timeout_uncertain'}),
    auditPath:path.join(d,'audit.jsonl'), ownershipEvidence:own('w1'),
    guard:{sideEffectClass:'opencode_runtime',intentAuditDir:d,sandbox:{enabled:true,required:true,sourceDir:ROOT,writableDir:'/tmp/cai-mvp-sandbox-test'}}
  });
  assert.equal(r.decision,'UNKNOWN');
  const b=new TaskBoard(p);
  const t=b.load().tasks.find(x=>x.task_id==='T1');
  assert.equal(t.state,'UNKNOWN');
  assert.equal(b.listReady({machine:'MACBOX',ctx:{}}).length,0);
});

test('Core E2E duplicate completion fail-closed', () => {
  const {p}=mkLedger([readyTask()]);
  const b=new TaskBoard(p);
  const c=b.claim('T1',{owner:'w1',machine:'MACBOX',leaseMs:60000,ctx:{}});
  assert.equal(b.complete('T1',{owner:'w1',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,evidence:[__ws44Evidence('e1')]}).ok,true);
  assert.equal(b.complete('T1',{owner:'w1',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,evidence:[__ws44Evidence('e1')]}).ok,false);
  assert.equal(b.load().tasks.find(x=>x.task_id==='T1').state,'DONE_VERIFIED');
});

test('Core E2E lease expiry/recovery: expired lease reconciles to UNKNOWN, no owner session restore', () => {
  const {p}=mkLedger([readyTask()]);
  const b=new TaskBoard(p);
  b.claim('T1',{owner:'w1',machine:'MACBOX',leaseMs:1,ctx:{}});
  const rec=b.reconcileExpiredLeases({now:Date.now()+60000,actor:'test'});
  assert.equal(rec.changes.length,1);
  const t=b.load().tasks.find(x=>x.task_id==='T1');
  assert.equal(t.state,'UNKNOWN');
  assert.equal(t.owner,null);
  // recover dry-run no owner session restore
  // WS619: recover against the isolated fixture ledger built above, not
  // the canonical operational ledger (absent on clean clones by design).
  const r=spawnSync(process.execPath,[path.join(ROOT,'m0.5/project-control/cai-supervisor.mjs'),'recover','--dry-run','--ledger',p,'--state-dir',tmp()],{cwd:ROOT,encoding:'utf8',timeout:30000});
  assert.equal(r.status,0);
  assert.equal(JSON.parse(r.stdout).owner_session_restore,'DISABLED');
});

test('Core E2E ownership revoke/takeover bad state denies dispatch', async () => {
  const {p,d}=mkLedger([readyTask()]);
  let executed=false;
  const badOwn = own('w1', { takeoverState: 'REVOKED' });
  const r = await dispatchControlledTask({ authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),
    ledgerPath:p, taskId:'T1', workerId:'w1', machine:'MACBOX',
    executor: async ()=>{ executed=true; return {ok:true,version:'cai-result-v1',evidence:[__ws44Evidence('ok')]}; },
    auditPath:path.join(d,'audit.jsonl'), ownershipEvidence:badOwn
  });
  assert.equal(executed,false);
  assert.equal(r.ok,false);
});

test('Core E2E stale report cannot change canonical state', () => {
  const {p}=mkLedger([readyTask()]);
  const secret=Buffer.from('0123456789abcdef0123456789abcdef');
  const b=new TaskBoard(p);
  const c=b.claim('T1',{owner:'w1',machine:'TVBOX',leaseMs:60000,ctx:{}});
  const report=signBoardMessage({type:'REPORT',taskId:'T1',payload:{result_schema_version:'cai-result-v1',taskId:'T1',status:'DONE',owner:'w1',leaseId:c.lease.leaseId,fencingToken:999,evidence:[__ws44Evidence('x')]},secret});
  const ap=applyVerifiedReport(b, report, {secret, actor:'tvbox-worker', requireReplayStore:false, ownershipOpts:{mode:'strict',sourceKind:'remote-untrusted',expectedOwner:'w1',expectedLeaseId:c.lease.leaseId,expectedFencingToken:c.lease.fencingToken}});
  assert.equal(ap.ok,false);
  assert.equal(b.load().tasks.find(x=>x.task_id==='T1').state,'CLAIMED');
});

test('Core E2E duplicate ACK does not change canonical state', () => {
  const {p}=mkLedger([readyTask()]);
  const b=new TaskBoard(p);
  const c=b.claim('T1',{owner:'w1',machine:'MACBOX',leaseMs:60000,ctx:{}});
  b.recordEvent('T1',{event:'DUPLICATE_ACK',actor:'tvbox',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,details:{n:1}});
  b.recordEvent('T1',{event:'DUPLICATE_ACK',actor:'tvbox',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,details:{n:2}});
  assert.equal(b.load().tasks.find(x=>x.task_id==='T1').state,'CLAIMED');
});
