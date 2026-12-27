import test from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { TaskBoard } from '../task-board.mjs';
import { signBoardMessage, applyVerifiedReport, applyVerifiedHeartbeat } from '../board-transport.mjs';
import { processClaimRequest } from '../coordinator.mjs';
import { FileReplayStore } from '../replay-store.mjs';

function mk(){ const d=fs.mkdtempSync(path.join(os.tmpdir(),'g04w-')); const p=path.join(d,'TASK-LEDGER.json'); const now=new Date().toISOString(); fs.writeFileSync(p, JSON.stringify({schema:'cai-task-board-v2',version:'2.0.0',updatedAt:now,tasks:[{task_id:'T1',description:'t',work_package:'WP',priority:'P1',estimated_duration_min:5,estimated_duration_max:10,actual_duration:null,dependencies:[],assigned_to:'AUTO',owner:null,required_capabilities:[],required_tools:[],required_model_capabilities:[],resource_requirements:{ram_mb:64,cpu_cores:1,disk_mb:16},task_class:'LIGHT',lease_id:null,lease_expires_at:null,heartbeat_at:null,attempt_count:0,checkpoint:null,acceptance_criteria:'a',outputs:[],evidence:[],tests:[],created_at:now,updated_at:now,completed_at:null,state:'READY',legacy_state:'READY',history:[]}]},null,2)); return {p}; }

test('G04: applyVerifiedReport rejects replay when replayStore provided', () => {
  const {p}=mk(); const b=new TaskBoard(p);
  const c=b.claim('T1',{owner:'w1',machine:'MACBOX',leaseMs:60000,ctx:{}});
  const secret=Buffer.from('0123456789abcdef0123456789abcdef');
  const report=signBoardMessage({type:'REPORT',taskId:'T1',payload:{result_schema_version:'cai-result-v1',status:'DONE',owner:'w1',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,evidence:['e1']},secret});
  const replayStore=new Set();
  const r1=applyVerifiedReport(b, report, {secret, actor:'w1', replayStore});
  assert.equal(r1.ok,true);
  // replay same message - should be rejected by replay guard before applying
  const r2=applyVerifiedReport(b, report, {secret, actor:'w1', replayStore});
  assert.equal(r2.ok,false);
  assert.equal(r2.detail,'REPLAY_DETECTED');
});

test('G04/T10a: processClaimRequest with same FileReplayStore rejects replayed claim (pull-loop core behavior)', async () => {
  const d=fs.mkdtempSync(path.join(os.tmpdir(),'g04-claim-'));
  const ledger=path.join(d,'TASK-LEDGER.json'); const now=new Date().toISOString();
  fs.writeFileSync(ledger, JSON.stringify({schema:'cai-task-board-v2',version:'2.0.0',updatedAt:now,tasks:[{task_id:'T1',description:'t',work_package:'WP',priority:'P1',estimated_duration_min:5,estimated_duration_max:10,actual_duration:null,dependencies:[],assigned_to:'AUTO',owner:null,required_capabilities:[],required_tools:[],required_model_capabilities:[],resource_requirements:{ram_mb:64,cpu_cores:1,disk_mb:16},task_class:'LIGHT',lease_id:null,lease_expires_at:null,heartbeat_at:null,attempt_count:0,checkpoint:null,acceptance_criteria:'a',outputs:[],evidence:[],tests:[],created_at:now,updated_at:now,completed_at:null,state:'READY',legacy_state:'READY',history:[]}]},null,2));
  const secretPath=path.join(d,'secret'); fs.writeFileSync(secretPath,'0123456789abcdef0123456789abcdef');
  const secret=fs.readFileSync(secretPath);
  const claimPath=path.join(d,'c.claim.json');
  const env = signBoardMessage({type:'CLAIM_REQUEST', taskId:'T1', payload:{worker:'w1'}, secret});
  fs.writeFileSync(claimPath, JSON.stringify(env));
  const rs = new FileReplayStore(path.join(d,'replay.json'), {lockTimeoutMs:500});
  // First claim consumes nonce and also claims the task in ledger.
  const r1 = processClaimRequest({ ledgerPath: ledger, requestPath: claimPath, secretPath, owner:'tvbox-worker', machine:'TVBOX', ctx:{}, leaseMs:60000, replayStore: rs });
  assert.equal(r1.ok, true);
  // Reset task to READY to isolate replay protection (otherwise ownership blocks) - but easier: same request should be rejected by replay before re-claim.
  // Re-create a fresh ledger with READY task to prove replay-store itself blocks.
  const ledger2=path.join(d,'TASK-LEDGER2.json');
  fs.writeFileSync(ledger2, JSON.stringify({schema:'cai-task-board-v2',version:'2.0.0',updatedAt:now,tasks:[{task_id:'T1',description:'t',work_package:'WP',priority:'P1',estimated_duration_min:5,estimated_duration_max:10,actual_duration:null,dependencies:[],assigned_to:'AUTO',owner:null,required_capabilities:[],required_tools:[],required_model_capabilities:[],resource_requirements:{ram_mb:64,cpu_cores:1,disk_mb:16},task_class:'LIGHT',lease_id:null,lease_expires_at:null,heartbeat_at:null,attempt_count:0,checkpoint:null,acceptance_criteria:'a',outputs:[],evidence:[],tests:[],created_at:now,updated_at:now,completed_at:null,state:'READY',legacy_state:'READY',history:[]}]},null,2));
  const r2 = processClaimRequest({ ledgerPath: ledger2, requestPath: claimPath, secretPath, owner:'tvbox-worker', machine:'TVBOX', ctx:{}, leaseMs:60000, replayStore: rs });
  assert.equal(r2.ok, false);
  // replay-store rejection surfaces as VERIFY_FAILED with detail REPLAY_DETECTED
  const why = String(r2.reason) + ' ' + String(r2.detail||'');
  assert.match(why, /REPLAY_DETECTED|REPLAY_REJECTED/);
});

test('G04/T10b: coordinator wiring static check - pull loop forwards replayStore and CLI forwards replayStorePath', () => {
  const src = fs.readFileSync(path.resolve('m0.5/project-control/coordinator.mjs'), 'utf8');
  // pull-loop claim call forwards replayStore: replay
  assert.match(src, /processClaimRequest\(\{[^}]*requestPath:localReq[\s\S]*?replayStore:\s*replay/);
  // --pull forwards replayStorePath
  assert.match(src, /runTvboxPullLoop\(\{[\s\S]*?replayStorePath:\s*get\('replay-store'\)/);
  // process-claim still forwards replayStorePath
  assert.match(src, /processClaimRequest\(\{ ledgerPath, requestPath, secretPath, replayStorePath: get\('replay-store'\) \}\)/);
});
