import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { handleRequest } from './gateway.mjs';
import { appendAudit, redact } from './audit.mjs';
import { backupFile, restoreFile } from './rollback.mjs';
import { TaskBoard } from '../../project-control/task-board.mjs';

function tmpDir(pfx='cpea2-'){ return fs.mkdtempSync(path.join(os.tmpdir(),pfx)); }
function tmpAudit() { const d=tmpDir(); return path.join(d,'audit.jsonl'); }
function mkBoard(tasks,over={}){
  const d=tmpDir('cpea2-b-'); const p=path.join(d,'TASK-LEDGER.json');
  fs.writeFileSync(p,JSON.stringify({version:'1.0',updatedAt:new Date().toISOString(),tasks,...over},null,2));
  const b=new TaskBoard(p); b.migrateIfNeeded(); return {b,p,d};
}
function claimedBoard(taskId='T1',owner='opencode'){
  const {b,p}=mkBoard([{task_id:taskId,title:'t',priority:'P0',dependencies:[],state:'READY',acceptance_criteria:'a',task_class:'LIGHT'}]);
  const c=b.claim(taskId,{owner,machine:'MACBOX',leaseMs:60000,ctx:{allowed_task_classes:['LIGHT'],reject_unknown_class:false}});
  if(!c.ok) throw new Error('claim failed '+JSON.stringify(c));
  return {b,p,lease:c.lease,owner};
}
function baseReq(over={}, lease=null, owner='opencode') { return {
  request_id:'r1', requester_agent:owner, task_id:'T1', operation_id:'op1',
  command_id:'diag.node_version', arguments:['-v'], working_directory:'/home/user/linux-setup',
  requested_scope:'read-only-diagnostics', impact_class:'low', timeout:10000,
  worker_identity: owner, lease_id: lease?.leaseId || 'LEASE', fencing_token: lease?.fencingToken ?? 1, ...over
}; }

test('CLASS A allowed command executes', () => {
  const {p,lease,owner}=claimedBoard();
  const res = handleRequest(baseReq({request_id:'r-a1'},lease,owner), { auditPath: tmpAudit(), ledgerPath:p });
  assert.equal(res.ok, true);
  assert.equal(res.status, 'EXECUTED');
  assert.match(res.stdout || '', /v\d+/);
});

test('unknown command requires owner approval (CLASS C)', () => {
  const {p,lease,owner}=claimedBoard();
  const res = handleRequest(baseReq({request_id:'r-c1', command_id:'sys.install_pkg', arguments:['vim']},lease,owner), { auditPath: tmpAudit(), ledgerPath:p });
  assert.equal(res.ok, false);
  assert.equal(res.status, 'OWNER_APPROVAL_REQUIRED');
});

test('prohibited pattern denied (CLASS D)', () => {
  const {p,lease,owner}=claimedBoard();
  const res = handleRequest(baseReq({request_id:'r-d1', command_id:'sys.bad', arguments:['; rm -rf /']},lease,owner), { auditPath: tmpAudit(), ledgerPath:p });
  assert.equal(res.ok, false);
  assert.match(res.status, /DENIED_PROHIBITED|OWNER_APPROVAL_REQUIRED|DENIED_INVALID/);
});

test('missing fields rejected', () => {
  const {p}=claimedBoard();
  const res = handleRequest({request_id:'r-m1'}, { auditPath: tmpAudit(), ledgerPath:p });
  assert.equal(res.ok, false);
  assert.equal(res.status, 'DENIED_INVALID');
});

test('duplicate request_id denied', () => {
  const {p,lease,owner}=claimedBoard();
  const audit = tmpAudit();
  const r1 = handleRequest(baseReq({request_id:'r-dup'},lease,owner), { auditPath: audit, ledgerPath:p });
  const r2 = handleRequest(baseReq({request_id:'r-dup'},lease,owner), { auditPath: audit, ledgerPath:p });
  assert.equal(r1.ok, true);
  assert.equal(r2.ok, false);
  assert.equal(r2.status, 'DENIED_DUPLICATE');
});

test('path traversal in args rejected', () => {
  const {p,lease,owner}=claimedBoard();
  const res = handleRequest(baseReq({request_id:'r-pt1', command_id:'proj.ls', arguments:['../../etc']},lease,owner), { auditPath: tmpAudit(), ledgerPath:p });
  assert.equal(res.ok, false);
});

test('shell metacharacters rejected', () => {
  const {p,lease,owner}=claimedBoard();
  const res = handleRequest(baseReq({request_id:'r-sh1', command_id:'proj.ls', arguments:['$(id)']},lease,owner), { auditPath: tmpAudit(), ledgerPath:p });
  assert.equal(res.ok, false);
});

test('invalid timeout rejected', () => {
  const {p,lease,owner}=claimedBoard();
  const res = handleRequest(baseReq({request_id:'r-t1', timeout: 999999},lease,owner), { auditPath: tmpAudit(), ledgerPath:p });
  assert.equal(res.ok, false);
});

test('audit redaction removes secrets', () => {
  const rec = redact({ token:'abc', nested:{password:'x'}, ok:true, command_id:'diag.id' });
  assert.equal(rec.token, '<REDACTED>');
  assert.equal(rec.nested.password, '<REDACTED>');
  assert.equal(rec.ok, true);
});

test('rollback backup and restore verified', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(),'cpea2rb-'));
  const f = path.join(d,'cfg.txt');
  fs.writeFileSync(f,'original');
  const bdir = path.join(d,'bak');
  const b = backupFile(f,bdir);
  assert.equal(b.ok, true);
  fs.writeFileSync(f,'changed');
  const r = restoreFile({ filePath:f, backupPath:b.backupPath, expectedSha256:b.sha256 });
  assert.equal(r.ok, true);
  assert.equal(fs.readFileSync(f,'utf8'),'original');
});

test('CLASS B sudo helper not configured denied', () => {
  const {p,lease,owner}=claimedBoard();
  const res = handleRequest(baseReq({request_id:'r-b1', command_id:'sys.restart_service', arguments:['nginx']},lease,owner), { auditPath: tmpAudit(), ledgerPath:p });
  assert.equal(res.ok, false);
  assert.match(res.status, /OWNER_APPROVAL_REQUIRED|DENIED/);
});

test('WP02 mandatory: missing task authority denied', () => {
  const {lease,owner}=claimedBoard();
  const res = handleRequest(baseReq({request_id:'r-noauth'},lease,owner), { auditPath: tmpAudit() });
  assert.equal(res.ok, false);
  assert.equal(res.status, 'DENIED_TASK_AUTHORITY');
});
