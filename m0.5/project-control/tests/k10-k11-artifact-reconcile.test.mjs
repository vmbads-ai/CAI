import test from 'node:test'; import assert from 'node:assert/strict';
import crypto from 'node:crypto'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { verifyArtifactChecksums } from '../board-transport.mjs';
import { TaskBoard } from '../task-board.mjs';

test('K10: artifact checksum collection verifies SHA-256', () => {
  const b=Buffer.from('artifact'); const h=crypto.createHash('sha256').update(b).digest('hex');
  const ok=verifyArtifactChecksums([{path:'a.bin',sha256:h,bytes_b64:b.toString('base64')}]);
  assert.equal(ok.ok,true);
  const bad=verifyArtifactChecksums([{path:'a.bin',sha256:'0'.repeat(64),bytes_b64:b.toString('base64')}]);
  assert.equal(bad.ok,false);
});

test('K11: reconcile expired lease moves to UNKNOWN (audit completion)', () => {
  const d=fs.mkdtempSync(path.join(os.tmpdir(),'k11-'));
  const p=path.join(d,'TASK-LEDGER.json'); const now=new Date().toISOString();
  fs.writeFileSync(p, JSON.stringify({schema:'cai-task-board-v2',version:'2.0.0',updatedAt:now,tasks:[{task_id:'T1',description:'t',work_package:'WP',priority:'P1',estimated_duration_min:5,estimated_duration_max:10,actual_duration:null,dependencies:[],assigned_to:'AUTO',owner:null,required_capabilities:[],required_tools:[],required_model_capabilities:[],resource_requirements:{ram_mb:64,cpu_cores:1,disk_mb:16},task_class:'LIGHT',lease_id:null,lease_expires_at:null,heartbeat_at:null,attempt_count:0,checkpoint:null,acceptance_criteria:'a',outputs:[],evidence:[],tests:[],created_at:now,updated_at:now,completed_at:null,state:'READY',legacy_state:'READY',history:[]}]},null,2));
  const b=new TaskBoard(p);
  b.claim('T1',{owner:'w1',machine:'MACBOX',leaseMs:1,ctx:{}});
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,5);
  const r=b.reconcileExpiredLeases({now:Date.now()+1000,actor:'test'});
  assert.equal(r.ok,true);
  assert.equal(r.changes.length,1);
  const t=b.load().tasks.find(x=>x.task_id==='T1');
  assert.equal(t.state,'UNKNOWN');
});
