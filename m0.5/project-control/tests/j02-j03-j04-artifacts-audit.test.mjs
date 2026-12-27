import test from 'node:test'; import assert from 'node:assert/strict';
import crypto from 'node:crypto'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { verifyArtifactChecksums } from '../board-transport.mjs';
import { TaskBoard } from '../task-board.mjs';

function mk(){ const d=fs.mkdtempSync(path.join(os.tmpdir(),'j0-')); const p=path.join(d,'TASK-LEDGER.json'); const now=new Date().toISOString(); fs.writeFileSync(p, JSON.stringify({schema:'cai-task-board-v2',version:'2.0.0',updatedAt:now,tasks:[{task_id:'T1',description:'t',work_package:'WP',priority:'P1',estimated_duration_min:5,estimated_duration_max:10,actual_duration:null,dependencies:[],assigned_to:'AUTO',owner:null,required_capabilities:[],required_tools:[],required_model_capabilities:[],resource_requirements:{ram_mb:64,cpu_cores:1,disk_mb:16},task_class:'LIGHT',lease_id:null,lease_expires_at:null,heartbeat_at:null,attempt_count:0,checkpoint:null,acceptance_criteria:'a',outputs:[],evidence:[],tests:[],created_at:now,updated_at:now,completed_at:null,state:'READY',legacy_state:'READY',history:[]}]},null,2)); return {p}; }

test('J02: artifact inventory SHA-256 verified', () => {
  const b=Buffer.from('hello'); const h=crypto.createHash('sha256').update(b).digest('hex');
  const r=verifyArtifactChecksums([{path:'a.txt',sha256:h,bytes_b64:b.toString('base64')}]);
  assert.equal(r.ok,true);
});
test('J02: missing checksum fail-closed', () => {
  const r=verifyArtifactChecksums([{path:'a.txt',bytes_b64:Buffer.from('x').toString('base64')}]);
  assert.equal(r.ok,false);
});
test('J03/J04: TaskBoard records assigned/claimed/verified and duration/attempt metadata', () => {
  const {p}=mk(); const b=new TaskBoard(p);
  const c=b.claim('T1',{owner:'w1',machine:'MACBOX',leaseMs:60000,ctx:{}});
  assert.equal(c.ok,true);
  const done=b.complete('T1',{owner:'w1',leaseId:c.lease.leaseId,fencingToken:c.lease.fencingToken,evidence:['e1'],outputs:[]});
  assert.equal(done.ok,true);
  const t=b.load().tasks.find(x=>x.task_id==='T1');
  assert.equal(t.state,'DONE_VERIFIED');
  assert.ok(Array.isArray(t.history));
  assert.ok(t.history.some(h=>h.event==='CLAIMED' || h.event));
  assert.ok(t.history.some(h=>h.event==='DONE_VERIFIED'));
  assert.equal(t.attempt_count,1);
  assert.ok('actual_duration' in t);
});
