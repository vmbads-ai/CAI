import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { handleRequest } from './gateway.mjs';
import { RequestStore } from './request-store.mjs';
import { backupFile, restoreFile } from './rollback.mjs';
import { TaskBoard } from '../../project-control/task-board.mjs';

function tmp(pfx){ return fs.mkdtempSync(path.join(os.tmpdir(),pfx)); }
function mkBoard(tasks,over={}){
  const d=tmp('cpea21-board-'); const p=path.join(d,'TASK-LEDGER.json');
  fs.writeFileSync(p,JSON.stringify({version:'1.0',updatedAt:new Date().toISOString(),tasks,...over},null,2));
  const b=new TaskBoard(p); b.migrateIfNeeded(); return {b,p,d};
}
function claimed(taskId='T1',owner='opencode'){
  const {b,p}=mkBoard([{task_id:taskId,title:'t',priority:'P0',dependencies:[],state:'READY',acceptance_criteria:'a',task_class:'LIGHT'}]);
  const c=b.claim(taskId,{owner,machine:'MACBOX',leaseMs:60000,ctx:{allowed_task_classes:['LIGHT'],reject_unknown_class:false}});
  if(!c.ok) throw new Error(JSON.stringify(c));
  return {b,p,lease:c.lease,owner};
}
function baseReq(over={},lease,owner='opencode'){ return {
  request_id:'r1', requester_agent:owner, task_id:'T1', operation_id:'op1',
  command_id:'diag.node_version', arguments:['-v'], working_directory:'/home/user/linux-setup',
  requested_scope:'read-only-diagnostics', impact_class:'low', timeout:10000,
  worker_identity:owner, lease_id:lease?.leaseId||'L', fencing_token:lease?.fencingToken??1, ...over
}; }

test('WP03: persistent dedup - replay after restart denied', () => {
  const {p,lease,owner}=claimed();
  const d=tmp('cpea21-store-'); const sp=path.join(d,'req.jsonl');
  const audit=path.join(d,'a.jsonl');
  const r1=handleRequest(baseReq({request_id:'rp1'},lease,owner),{auditPath:audit,requestStorePath:sp,ledgerPath:p});
  assert.equal(r1.ok,true);
  const r2=handleRequest(baseReq({request_id:'rp1'},lease,owner),{auditPath:audit,requestStorePath:sp,ledgerPath:p});
  assert.equal(r2.ok,false);
  assert.match(r2.status,/DENIED_DUPLICATE|DENIED_PREVIOUS_PENDING_UNKNOWN/);
});

test('WP03: previous PENDING unknown fail-closed, no rerun', () => {
  const {p,lease,owner}=claimed();
  const d=tmp('cpea21-pend-'); const sp=path.join(d,'req.jsonl');
  fs.writeFileSync(sp, JSON.stringify({request_id:'pend1',task_id:'T1',command_id:'diag.node_version',status:'PENDING',at:new Date().toISOString()})+'\n');
  const r=handleRequest(baseReq({request_id:'pend1'},lease,owner),{requestStorePath:sp,auditPath:path.join(d,'a.jsonl'),ledgerPath:p});
  assert.equal(r.ok,false);
  assert.equal(r.status,'DENIED_PREVIOUS_PENDING_UNKNOWN');
});

test('WP02: task not found denied when authority enforced', () => {
  const {p,lease,owner}=claimed();
  const r=handleRequest(baseReq({request_id:'ta1',task_id:'NOPE'},lease,owner),{ledgerPath:p,auditPath:path.join(tmp('cpea21-a-'),'a.jsonl')});
  assert.equal(r.ok,false);
  assert.equal(r.status,'DENIED_TASK_AUTHORITY');
  assert.equal(r.reason,'TASK_NOT_FOUND');
});

test('WP02: stale fencing denied', () => {
  const {p,lease,owner}=claimed();
  const r=handleRequest(baseReq({request_id:'tf1',task_id:'T1',fencing_token:lease.fencingToken+9},lease,owner),{ledgerPath:p,auditPath:path.join(tmp('cpea21-a-'),'a.jsonl')});
  assert.equal(r.ok,false);
  assert.equal(r.reason,'STALE_FENCING');
});

test('WP02: expired lease denied', () => {
  const {p,lease,owner}=claimed();
  const led=JSON.parse(fs.readFileSync(p,'utf8'));
  led.tasks[0].lease_expires_at=new Date(Date.now()-60000).toISOString();
  fs.writeFileSync(p,JSON.stringify(led,null,2));
  const r=handleRequest(baseReq({request_id:'te1',task_id:'T1'},lease,owner),{ledgerPath:p,auditPath:path.join(tmp('cpea21-a-'),'a.jsonl')});
  assert.equal(r.ok,false);
  assert.equal(r.reason,'LEASE_EXPIRED');
});

test('WP04: expired authorization denied', () => {
  const {p,lease,owner}=claimed();
  const r=handleRequest(baseReq({request_id:'exp1', expiry_at: new Date(Date.now()-1000).toISOString()},lease,owner),{ledgerPath:p,auditPath:path.join(tmp('cpea21-e-'),'a.jsonl')});
  assert.equal(r.ok,false);
  assert.equal(r.status,'DENIED_EXPIRED');
});

test('WP04: rollback failure on backup hash mismatch', () => {
  const d=tmp('cpea21-rbf-'); const f=path.join(d,'f.txt'); fs.writeFileSync(f,'orig');
  const bdir=path.join(d,'bak');
  const b=backupFile(f,bdir);
  fs.writeFileSync(f,'changed');
  const r=restoreFile({filePath:f,backupPath:b.backupPath,expectedSha256:'bad'});
  assert.equal(r.ok,false);
  assert.equal(r.reason,'BACKUP_HASH_MISMATCH');
});

test('WP04: request store tolerates corrupted line (audit/store recovery)', () => {
  const d=tmp('cpea21-cor-'); const sp=path.join(d,'req.jsonl');
  fs.writeFileSync(sp, '{"request_id":"ok1","status":"EXECUTED"}\n{corrupt\n{"request_id":"ok2","status":"FAILED"}\n');
  const store=new RequestStore(sp);
  assert.equal(store.has('ok1'), true);
  assert.equal(store.has('ok2'), true);
  assert.equal(store.has('corrupt'), false);
});

test('WP01: two processes same request_id - only one executes (file lock)', () => {
  const {p,lease,owner}=claimed('T1','opencode');
  const d=tmp('cpea21-mp-'); const sp=path.join(d,'req.jsonl'); const audit=path.join(d,'a.jsonl');
  const req = baseReq({request_id:'mp1'},lease,owner);
  fs.writeFileSync(path.join(d,'req.json'), JSON.stringify(req));
  const code = `
import { handleRequest } from '/home/user/linux-setup/m0.5/cpea-v2/privileged-gateway/gateway.mjs';
import fs from 'fs';
const req=JSON.parse(fs.readFileSync(process.argv[2],'utf8'));
const r=handleRequest(req,{auditPath:process.argv[3],requestStorePath:process.argv[4],ledgerPath:process.argv[5]});
process.stdout.write(JSON.stringify({ok:r.ok,status:r.status}));
`;
  fs.writeFileSync(path.join(d,'run.mjs'), code);
  const a = spawnSync(process.execPath, [path.join(d,'run.mjs'), path.join(d,'req.json'), audit, sp, p], {encoding:'utf8',timeout:15000});
  const b = spawnSync(process.execPath, [path.join(d,'run.mjs'), path.join(d,'req.json'), audit, sp, p], {encoding:'utf8',timeout:15000});
  const ra = JSON.parse((a.stdout||'').trim()||'{}');
  const rb = JSON.parse((b.stdout||'').trim()||'{}');
  const oks = [ra.ok, rb.ok].filter(Boolean).length;
  assert.equal(oks, 1, 'exactly one should execute: '+JSON.stringify({ra,rb,aerr:a.stderr,berr:b.stderr}));
  const statuses = [ra.status, rb.status];
  assert.ok(statuses.includes('EXECUTED'));
  assert.ok(statuses.some(s=>/DENIED_DUPLICATE|DENIED_PREVIOUS_PENDING_UNKNOWN/.test(String(s))));
});
