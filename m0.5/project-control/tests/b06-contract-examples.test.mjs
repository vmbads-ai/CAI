// B06 contract examples: each example in CAI-B06-IDEMPOTENCY-CONTRACT.md is
// executed here against the real TaskBoard so the document cannot drift from code.
import test from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { TaskBoard } from '../task-board.mjs';

function mk(){
  const d=fs.mkdtempSync(path.join(os.tmpdir(),'b06ex-'));
  const p=path.join(d,'TASK-LEDGER.json');
  const now=new Date().toISOString();
  const task={task_id:'T1',description:'t',work_package:'WP',priority:'P1',estimated_duration_min:5,estimated_duration_max:10,actual_duration:null,dependencies:[],assigned_to:'AUTO',owner:null,required_capabilities:[],required_tools:[],required_model_capabilities:[],resource_requirements:{ram_mb:64,cpu_cores:1,disk_mb:16},task_class:'LIGHT',lease_id:null,lease_expires_at:null,heartbeat_at:null,attempt_count:0,checkpoint:null,acceptance_criteria:'a',outputs:[],evidence:[],tests:[],created_at:now,updated_at:now,completed_at:null,state:'READY',legacy_state:'READY',history:[]};
  fs.writeFileSync(p,JSON.stringify({schema:'cai-task-board-v2',version:'2.0.0',updatedAt:now,tasks:[task]},null,2));
  return {p,board:new TaskBoard(p)};
}
const get=(p)=>new TaskBoard(p).load().tasks.find(t=>t.task_id==='T1');
const claim=(b)=>b.claim('T1',{owner:'w1',machine:'MACBOX',leaseMs:600000,ctx:{}});

test('EX-1 claim: READY -> CLAIMED, attempt and fencing increment, lease set', () => {
  const {p,board}=mk();
  const c=claim(board);
  assert.equal(c.ok,true);
  const t=get(p);
  assert.equal(t.state,'CLAIMED');
  assert.equal(t.attempt_count,1);
  assert.equal(t.fencing_token,1);
  assert.equal(t.owner,'w1');
  assert.equal(t.lease_id,c.lease.leaseId);
  assert.ok(Date.parse(t.lease_expires_at)>Date.now());
});

test('EX-2 duplicate ACK: ignored idempotently, canonical state unchanged', () => {
  const {p,board}=mk(); const c=claim(board);
  const r1=board.recordEvent('T1',{event:'DUPLICATE_ACK',actor:'tvbox',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,details:{dup:1}});
  const r2=board.recordEvent('T1',{event:'DUPLICATE_ACK',actor:'tvbox',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,details:{dup:2}});
  assert.equal(r1.ok,true); assert.equal(r1.action,'IGNORED_DUPLICATE');
  assert.equal(r2.ok,true); assert.equal(r2.action,'IGNORED_DUPLICATE');
  assert.equal(get(p).state,'CLAIMED');
});

test('EX-3 heartbeat: seq 1 accepted, duplicate seq 1 idempotent, seq 0 out-of-order', () => {
  const {p,board}=mk(); const c=claim(board);
  const base={owner:'w1',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,worker:'w1'};
  const h1=board.heartbeat('T1',{...base,seq:1});
  assert.equal(h1.ok,true); assert.equal(h1.duplicate,false);
  const dup=board.heartbeat('T1',{...base,seq:1});
  assert.equal(dup.ok,true); assert.equal(dup.duplicate,true);
  const ooo=board.heartbeat('T1',{...base,seq:0});
  assert.equal(ooo.ok,false); assert.equal(ooo.reason,'OUT_OF_ORDER_SEQ');
  assert.equal(get(p).state,'CLAIMED');
});

test('EX-4 completion without evidence: MISSING_EVIDENCE, state unchanged', () => {
  const {p,board}=mk(); const c=claim(board);
  const r=board.complete('T1',{owner:'w1',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,evidence:[]});
  assert.equal(r.ok,false); assert.equal(r.reason,'MISSING_EVIDENCE');
  assert.equal(get(p).state,'CLAIMED');
});

test('EX-5 valid completion: DONE_VERIFIED with persisted evidence', () => {
  const {p,board}=mk(); const c=claim(board);
  const r=board.complete('T1',{owner:'w1',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,evidence:['e1']});
  assert.equal(r.ok,true);
  const t=get(p);
  assert.equal(t.state,'DONE_VERIFIED');
  assert.deepEqual(t.evidence,['e1']);
  assert.ok(t.completed_at);
});

test('EX-6 duplicate completion: fenced, no second completion', () => {
  const {p,board}=mk(); const c=claim(board);
  assert.equal(board.complete('T1',{owner:'w1',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,evidence:['e1']}).ok,true);
  const dup=board.complete('T1',{owner:'w1',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,evidence:['e2']});
  assert.equal(dup.ok,false); assert.equal(dup.reason,'FENCING_MISMATCH');
  const t=get(p);
  assert.equal(t.state,'DONE_VERIFIED');
  assert.deepEqual(t.evidence,['e1']);
});

test('EX-7 lease expiry: reconcile -> UNKNOWN, lease cleared, not auto-claimed', () => {
  const {p,board}=mk(); claim(board);
  const rec=board.reconcileExpiredLeases({now:Date.now()+700000,actor:'test'});
  assert.equal(rec.ok,true); assert.equal(rec.changes.length,1);
  const t=get(p);
  assert.equal(t.state,'UNKNOWN');
  assert.equal(t.owner,null); assert.equal(t.lease_id,null); assert.equal(t.lease_expires_at,null);
  const again=board.claim('T1',{owner:'w2',machine:'MACBOX',leaseMs:60000,ctx:{}});
  assert.equal(again.ok,false); assert.equal(again.reason,'NOT_ELIGIBLE');
});

test('EX-8 explicit release: READY again, retry increments attempt and fencing', () => {
  const {p,board}=mk(); const c=claim(board);
  const rel=board.release('T1',{owner:'w1',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,reason:'retry',nextState:'READY'});
  assert.equal(rel.ok,true); assert.equal(get(p).state,'READY');
  const c2=claim(board);
  assert.equal(c2.ok,true);
  const t=get(p);
  assert.equal(t.state,'CLAIMED');
  assert.equal(t.attempt_count,2);
  assert.equal(t.fencing_token,2);
});

test('EX-9 stopped/lost/timeout ACK: UNKNOWN, reconcile required', () => {
  for (const event of ['STOPPED_ACK','LOST_ACK','TIMEOUT_UNCLEAR']) {
    const {p,board}=mk(); const c=claim(board);
    const r=board.recordEvent('T1',{event,actor:'tvbox',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,details:{}});
    assert.equal(r.ok,true);
    assert.ok(['STOPPED_RECONCILE_REQUIRED','RECONCILE_REQUIRED'].includes(r.action),`${event}:${r.action}`);
    const t=get(p);
    assert.equal(t.state,'UNKNOWN',event);
    assert.equal(t.owner,null,event);
  }
});

test('EX-10 no blind retry: UNKNOWN cannot be claimed and stale fencing cannot mutate', () => {
  const {p,board}=mk(); const c=claim(board);
  board.recordEvent('T1',{event:'UNKNOWN',actor:'tvbox',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,details:{}});
  assert.equal(board.claim('T1',{owner:'w2',machine:'MACBOX',leaseMs:60000,ctx:{}}).ok,false);
  const stale=board.release('T1',{owner:'w1',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken-1,reason:'x',nextState:'READY'});
  assert.equal(stale.ok,false); assert.equal(stale.reason,'FENCING_MISMATCH');
  assert.equal(get(p).state,'UNKNOWN');
});
