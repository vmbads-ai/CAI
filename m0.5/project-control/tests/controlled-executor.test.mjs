import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { TaskBoard } from '../task-board.mjs';
import { dispatchControlledTask } from '../controlled-executor.mjs';
import { makeEvidence as __ws44Evidence } from './helpers/ws44-evidence.mjs';

import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const CLI=path.join(ROOT,'m0.5/project-control/cai-supervisor.mjs');
function tmp(pfx='cai-ce-'){ return fs.mkdtempSync(path.join(os.tmpdir(),pfx)); }
function mkLedger(tasks){
  const d=tmp(); const p=path.join(d,'TASK-LEDGER.json');
  fs.writeFileSync(p, JSON.stringify({version:'1.0',updatedAt:new Date().toISOString(),tasks},null,2));
  const b=new TaskBoard(p); b.migrateIfNeeded(); return {b,p,d};
}
function readyTask(over={}){
  return {task_id:'T1',title:'t',priority:'P1',dependencies:[],state:'READY',acceptance_criteria:'a',task_class:'LIGHT',resource_requirements:{ram_mb:64,disk_mb:16},...over};
}
function validOwnership(workerId, leaseId='L1', ft=1){
  return {ownerId:workerId, owner:workerId, leaseId, fencingToken:ft, status:'ACTIVE', leaseExpiresAt:new Date(Date.now()+3600000).toISOString()};
}

test('WP05.1 observe mode does not dispatch', () => {
  const {p,d}=mkLedger([readyTask()]);
  const r=spawnSync(process.execPath,[CLI,'once','--ledger',p,'--mode','observe','--state-dir',path.join(d,'s'),'--report',path.join(d,'r.json')],{cwd:ROOT,encoding:'utf8'});
  assert.equal(r.status,0);
  const j=JSON.parse(r.stdout.trim());
  assert.equal(j.execution,'OBSERVE_ONLY');
});

test('WP05.2 controlled mode without explicit flag rejected', () => {
  const {p,d}=mkLedger([readyTask()]);
  const r=spawnSync(process.execPath,[CLI,'once','--ledger',p,'--mode','controlled','--task-id','T1','--state-dir',path.join(d,'s')],{cwd:ROOT,encoding:'utf8'});
  assert.notEqual(r.status,0);
  assert.match(r.stdout, /CONTROLLED_MODE_REQUIRES_EXPLICIT_FLAG/);
});

test('WP05.3 READY + valid ownership allowed through adapter', async () => {
  const {p,d}=mkLedger([readyTask()]);
  const audit=path.join(d,'audit.jsonl');
  fs.mkdirSync('/tmp/cai-mvp-sandbox-test', { recursive: true });
  const r=await dispatchControlledTask({ authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),ledgerPath:p,taskId:'T1',workerId:'w1',machine:'MACBOX',ctx:{},executor:async(t)=>({ok:true,version:'cai-result-v1',evidence:[__ws44Evidence('ok')],outputs:[],note:'done'}),auditPath:audit,ownershipEvidence:validOwnership('w1'),dryRun:false,guard:{sideEffectClass:'opencode_runtime',intentAuditDir:d,sandbox:{enabled:true,required:true,sourceDir:ROOT,writableDir:'/tmp/cai-mvp-sandbox-test'}}});
  assert.equal(r.ok,true);
  assert.equal(r.decision,'COMPLETED');
  const lines=fs.readFileSync(audit,'utf8').trim().split('\n').map(x=>JSON.parse(x));
  assert.ok(lines.some(l=>l.event==='CLAIMED'));
  assert.ok(lines.some(l=>l.event==='COMPLETED'));
});

test('WP05.4 missing ownership rejected', async () => {
  const {p,d}=mkLedger([readyTask()]);
  const r=await dispatchControlledTask({ authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),ledgerPath:p,taskId:'T1',workerId:'w1',machine:'MACBOX',executor:async()=>({ok:true,version:'cai-result-v1',evidence:[]}),auditPath:path.join(d,'a.jsonl'),ownershipEvidence:null});
  assert.equal(r.ok,false);
  assert.ok(r.reasons.some(x=>x.includes('OWNERSHIP')));
});

test('WP05.5 expired/stale lease rejected', async () => {
  const {p,d}=mkLedger([readyTask()]);
  const ev={ownerId:'w1',owner:'w1',leaseId:'L1',fencingToken:1,status:'ACTIVE',leaseExpired:true,leaseExpiresAt:new Date(Date.now()-1000).toISOString()};
  const r=await dispatchControlledTask({ authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),ledgerPath:p,taskId:'T1',workerId:'w1',machine:'MACBOX',executor:async()=>({ok:true,version:'cai-result-v1',evidence:[]}),auditPath:path.join(d,'a.jsonl'),ownershipEvidence:ev});
  assert.equal(r.ok,false);
  assert.ok(r.reasons.some(x=>/EXPIRED|STALE|OWNERSHIP/i.test(x)));
});

test('WP05.6 fencing/ownership mismatch rejected', async () => {
  const {p,d}=mkLedger([readyTask()]);
  // ownership evidence owner mismatch
  const ev=validOwnership('other-worker');
  const r=await dispatchControlledTask({ authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),ledgerPath:p,taskId:'T1',workerId:'w1',machine:'MACBOX',executor:async()=>({ok:true,version:'cai-result-v1',evidence:[]}),auditPath:path.join(d,'a.jsonl'),ownershipEvidence:ev});
  assert.equal(r.ok,false);
  assert.ok(r.reasons.some(x=>/OWNERSHIP|MISMATCH/i.test(x)));
});

test('WP05.11 executor failure audited and does not crash', async () => {
  const {p,d}=mkLedger([readyTask()]);
  const audit=path.join(d,'a.jsonl');
  fs.mkdirSync('/tmp/cai-mvp-sandbox-test', { recursive: true });
  const r=await dispatchControlledTask({ authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),ledgerPath:p,taskId:'T1',workerId:'w1',machine:'MACBOX',executor:async()=>{ throw new Error('boom'); },auditPath:audit,ownershipEvidence:validOwnership('w1'),guard:{sideEffectClass:'opencode_runtime',intentAuditDir:path.join(d,'audit'),sandbox:{enabled:true,required:true,sourceDir:ROOT,writableDir:'/tmp/cai-mvp-sandbox-test'}}});
  assert.equal(r.ok,false);
  assert.equal(r.decision,'UNKNOWN');
  const lines=fs.readFileSync(audit,'utf8').trim().split('\n').map(x=>JSON.parse(x));
  assert.ok(lines.some(l=>l.event==='EXECUTOR_ERROR'));
});

test('WP05.12 task completion only recorded after executor ok', async () => {
  const {p,d}=mkLedger([readyTask()]);
  const audit=path.join(d,'a.jsonl');
  fs.mkdirSync('/tmp/cai-mvp-sandbox-test', { recursive: true });
  const r=await dispatchControlledTask({ authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),ledgerPath:p,taskId:'T1',workerId:'w1',machine:'MACBOX',executor:async()=>({ok:false,unknown:false,reason:'FAILED'}),auditPath:audit,ownershipEvidence:validOwnership('w1'),guard:{sideEffectClass:'opencode_runtime',intentAuditDir:d,sandbox:{enabled:true,required:true,sourceDir:ROOT,writableDir:'/tmp/cai-mvp-sandbox-test'}}});
  assert.equal(r.ok,false);
  assert.equal(r.decision,'RELEASED');
  const b=new TaskBoard(p); const t=b.load().tasks.find(x=>x.task_id==='T1');
  assert.notEqual(t.state,'DONE');
});

test('WP05.14 protected hashes unchanged by temp-ledger controlled dispatch', async () => {
  const before = spawnSync('sha256sum',['m0.5/approval-broker/src/lock.js','m0.5/approval-broker/src/wal.js','m0.5/project-control/TASK-LEDGER.json'],{cwd:ROOT,encoding:'utf8'}).stdout;
  const {p,d}=mkLedger([readyTask()]);
  fs.mkdirSync('/tmp/cai-mvp-sandbox-test', { recursive: true });
  await dispatchControlledTask({ authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),ledgerPath:p,taskId:'T1',workerId:'w1',machine:'MACBOX',executor:async()=>({ok:true,version:'cai-result-v1',evidence:[__ws44Evidence('ok')]}),ownershipEvidence:validOwnership('w1'),guard:{sideEffectClass:'opencode_runtime',intentAuditDir:d,sandbox:{enabled:true,required:true,sourceDir:ROOT,writableDir:'/tmp/cai-mvp-sandbox-test'}}});
  const after = spawnSync('sha256sum',['m0.5/approval-broker/src/lock.js','m0.5/approval-broker/src/wal.js','m0.5/project-control/TASK-LEDGER.json'],{cwd:ROOT,encoding:'utf8'}).stdout;
  assert.equal(before, after);
});

test('WP05.10 gateway denial not bypassed', async () => {
  const {p,d}=mkLedger([readyTask()]);
  const r=await dispatchControlledTask({ authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),
    ledgerPath:p,taskId:'T1',workerId:'w1',machine:'MACBOX',
    executor:async()=>({ok:true,version:'cai-result-v1',evidence:[__ws44Evidence('ok')]}),
    ownershipEvidence:validOwnership('w1'),
    requireGateway:true,
    gatewayReq:{request_id:'g1',requester_agent:'macbox-worker',task_id:'T1',operation_id:'op1',command_id:'diag.node_version',arguments:['-v'],working_directory:ROOT,requested_scope:'read-only-diagnostics',impact_class:'low',timeout:10000,worker_identity:'w1',lease_id:'L1',fencing_token:1},
    // no gatewayOpts.ledgerPath => gateway denies TASK_AUTHORITY_REQUIRED
  });
  assert.equal(r.ok,false);
  assert.ok(r.reasons.some(x=>x.startsWith('GATEWAY_')));
});

test('WP05.9 UNKNOWN result not marked complete', async () => {
  const {p,d}=mkLedger([readyTask()]);
  fs.mkdirSync('/tmp/cai-mvp-sandbox-test', { recursive: true });
  const r=await dispatchControlledTask({ authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),ledgerPath:p,taskId:'T1',workerId:'w1',machine:'MACBOX',executor:async()=>({ok:false,unknown:true,reason:'UNCLEAR'}),ownershipEvidence:validOwnership('w1'),guard:{sideEffectClass:'opencode_runtime',intentAuditDir:path.join(d,'audit'),sandbox:{enabled:true,required:true,sourceDir:ROOT,writableDir:'/tmp/cai-mvp-sandbox-test'}}});
  assert.equal(r.ok,false);
  assert.equal(r.decision,'UNKNOWN');
  const b=new TaskBoard(p); const t=b.load().tasks.find(x=>x.task_id==='T1');
  assert.notEqual(t.state,'DONE');
});

test('fail-closed when ledger schema is not v2', async () => {
  const d=fs.mkdtempSync(path.join(os.tmpdir(),'cai-ce-v1-'));
  const p=path.join(d,'TASK-LEDGER.json');
  fs.writeFileSync(p, JSON.stringify({version:'1.0',updatedAt:new Date().toISOString(),tasks:[{task_id:'T1',title:'t',priority:'P1',dependencies:[],state:'READY'}]},null,2));
  const audit=path.join(d,'audit.jsonl');
  const r=await dispatchControlledTask({ authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),ledgerPath:p,taskId:'T1',workerId:'w1',machine:'MACBOX',executor:async()=>({ok:true,version:'cai-result-v1',evidence:[__ws44Evidence('ok')]}),auditPath:audit,ownershipEvidence:{ownerId:'w1',owner:'w1',leaseId:'L1',fencingToken:1,status:'ACTIVE'}});
  assert.equal(r.ok,false);
  assert.deepEqual(r.reasons,['LEDGER_NOT_V2_SCHEMA']);
  const lines=fs.readFileSync(audit,'utf8').trim().split('\n').map(x=>JSON.parse(x));
  assert.ok(lines.some(l=>l.event==='DISPATCH_DENIED'));
});

test('D07 TOCTOU: pre-dispatch recheck fails closed when task state drifts before execution', async () => {
  const {p,d}=mkLedger([readyTask()]);
  const audit=path.join(d,'a.jsonl');
  let executed=false;
  const r = await dispatchControlledTask({ authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),
    ledgerPath:p, taskId:'T1', workerId:'w1', machine:'MACBOX',
    executor: async ()=>{ executed=true; return {ok:true,version:'cai-result-v1',evidence:[__ws44Evidence('ok')]}; },
    auditPath:audit, ownershipEvidence:validOwnership('w1'),
    preDispatchHook: async ({board, taskId}) => {
      const l=board.load(); const t=l.tasks.find(x=>x.task_id===taskId); t.state='READY'; t.owner=null; board.save(l);
    }
  });
  assert.equal(executed,false);
  assert.equal(r.ok,false);
  assert.equal(r.decision,'DENY');
  assert.ok(r.reasons.some(x=>x.includes('STATE_CHANGED')||x.includes('OWNER_CHANGED')));
  const lines=fs.readFileSync(audit,'utf8').trim().split('\n').map(x=>JSON.parse(x));
  assert.ok(lines.some(l=>l.event==='DISPATCH_PRECHECK_FAILED'));
});

test('D07 TOCTOU: pre-dispatch recheck fails closed on fencing drift', async () => {
  const {p,d}=mkLedger([readyTask()]);
  let executed=false;
  const r = await dispatchControlledTask({ authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),
    ledgerPath:p, taskId:'T1', workerId:'w1', machine:'MACBOX',
    executor: async ()=>{ executed=true; return {ok:true,version:'cai-result-v1',evidence:[__ws44Evidence('ok')]}; },
    auditPath:path.join(d,'a.jsonl'), ownershipEvidence:validOwnership('w1'),
    preDispatchHook: async ({board, taskId}) => {
      const l=board.load(); const t=l.tasks.find(x=>x.task_id===taskId); t.fencing_token=999; board.save(l);
    }
  });
  assert.equal(executed,false);
  assert.equal(r.ok,false);
  assert.ok(r.reasons.some(x=>x.includes('FENCING_CHANGED')));
});
