import test from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { signBoardMessage } from '../board-transport.mjs';
import { verifyCollaborationMessage, createCollaborationMessage } from '../collaboration-workflow.mjs';
import { processClaimRequest } from '../coordinator.mjs';
import { applyVerifiedHeartbeat } from '../board-transport.mjs';
import { TaskBoard } from '../task-board.mjs';

function memStore(){ const s=new Set(); return { checkAndAdd(n){ if(s.has(n)) return {ok:false,reason:'REPLAY_DETECTED'}; s.add(n); return {ok:true}; }, has(n){return s.has(n);}, add(n){s.add(n);} }; }
function mkLedger(tasks){ return {schema:'cai-task-board-v2',version:'2.0.0',updatedAt:new Date().toISOString(),tasks}; }

test('G04 inventory: collaboration verify without replayStore fails closed', () => {
  const secret=Buffer.alloc(32,9);
  const msg=createCollaborationMessage({from:'redbox',to:'macbox',taskId:'T1',kind:'RESEARCH',payload:{},secret});
  const v=verifyCollaborationMessage(msg,secret,{expectedTo:'macbox'});
  assert.equal(v.ok,false);
  assert.equal(v.reason,'REPLAY_STORE_REQUIRED');
});

test('G04 inventory: processClaimRequest without replayStore fails closed', () => {
  const d=fs.mkdtempSync(path.join(os.tmpdir(),'g04inv-'));
  const secret=Buffer.alloc(32,7); const sp=path.join(d,'s.bin'); fs.writeFileSync(sp,secret);
  const ledger=path.join(d,'L.json');
  fs.writeFileSync(ledger,JSON.stringify(mkLedger([{task_id:'T1',title:'t',priority:'P0',dependencies:[],state:'READY',assigned_to:'TVBOX',acceptance_criteria:'ok',task_class:'LIGHT',required_capabilities:[],required_tools:[],resource_requirements:{ram_mb:64,disk_mb:16}}]),null,2));
  const req=signBoardMessage({type:'CLAIM_REQUEST',taskId:'T1',payload:{worker:'w1',task_id:'T1'},secret});
  const reqPath=path.join(d,'req.json'); fs.writeFileSync(reqPath,JSON.stringify(req));
  const r=processClaimRequest({ledgerPath:ledger,requestPath:reqPath,secretPath:sp,owner:'w1',machine:'TVBOX',ctx:{capabilities:['shell'],tools:['bash']}});
  assert.equal(r.ok,false);
  assert.equal(r.reason,'REPLAY_STORE_REQUIRED');
});

test('G04 inventory: processClaimRequest with replayStore rejects replayed request', () => {
  const d=fs.mkdtempSync(path.join(os.tmpdir(),'g04inv2-'));
  const secret=Buffer.alloc(32,7); const sp=path.join(d,'s.bin'); fs.writeFileSync(sp,secret);
  const ledger=path.join(d,'L.json');
  fs.writeFileSync(ledger,JSON.stringify(mkLedger([{task_id:'T1',title:'t',priority:'P0',dependencies:[],state:'READY',assigned_to:'TVBOX',acceptance_criteria:'ok',task_class:'LIGHT',required_capabilities:[],required_tools:[],resource_requirements:{ram_mb:64,disk_mb:16}}]),null,2));
  const req=signBoardMessage({type:'CLAIM_REQUEST',taskId:'T1',payload:{worker:'w1',task_id:'T1'},secret});
  const reqPath=path.join(d,'req.json'); fs.writeFileSync(reqPath,JSON.stringify(req));
  const store=memStore();
  const r1=processClaimRequest({ledgerPath:ledger,requestPath:reqPath,secretPath:sp,owner:'w1',machine:'TVBOX',ctx:{capabilities:['shell'],tools:['bash']},replayStore:store});
  assert.equal(r1.ok,true);
  const r2=processClaimRequest({ledgerPath:ledger,requestPath:reqPath,secretPath:sp,owner:'w1',machine:'TVBOX',ctx:{capabilities:['shell'],tools:['bash']},replayStore:store});
  assert.equal(r2.ok,false);
  assert.equal(r2.detail,'REPLAY_DETECTED');
});

test('G04 inventory: heartbeat remote-untrusted without replayStore fails closed', () => {
  const d=fs.mkdtempSync(path.join(os.tmpdir(),'g04hb-'));
  const p=path.join(d,'L.json');
  fs.writeFileSync(p,JSON.stringify(mkLedger([{task_id:'T1',title:'t',priority:'P0',dependencies:[],state:'READY',assigned_to:'TVBOX',acceptance_criteria:'ok',task_class:'LIGHT',required_capabilities:[],required_tools:[],resource_requirements:{ram_mb:64,disk_mb:16}}]),null,2));
  const b=new TaskBoard(p);
  const secret=Buffer.alloc(32,7);
  const hb=signBoardMessage({type:'HEARTBEAT',taskId:'T1',payload:{owner:'w1',leaseId:'L',fencingToken:1,seq:0,status:'RUNNING'},secret});
  const r=applyVerifiedHeartbeat(b,hb,{secret,actor:'w1',sourceKind:'remote-untrusted'});
  assert.equal(r.ok,false);
  assert.equal(r.reason,'REPLAY_STORE_REQUIRED');
});
