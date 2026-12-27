import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const R72 = path.resolve(__dirname, '../../r72-distributed/src');
const { collectAndVerify } = await import(path.join(R72, 'collector/collector.js'));
const { Dispatcher } = await import(path.join(R72, 'dispatcher/dispatcher.js'));
const { writeManifest } = await import(path.join(R72, 'workspace/layout.js'));
const { normalizePath } = await import(path.join(R72, 'protocol/task.js'));
const { signTask, verifyTask, loadOrCreateSecret, canonicalPayload } = await import('../src/hmac.js');
const { reconcileDispatch } = await import('../src/reconcile.js');

function mk() { return fs.mkdtempSync(path.join(os.tmpdir(), 'r76-')); }
function baseTask(over={}) { return { taskId:'t1', baseRevision:'rev1', taskHash:'h1', fileOwnership:['r75-fixture.txt'], expectedOutputs:['result.json','PATCH.diff','TEST-RESULTS.md','changed-files.txt','manifest.json','SHA256SUMS'], ...over }; }
function makeGoodPkg(dir, task=baseTask()) {
  fs.mkdirSync(dir,{recursive:true});
  fs.writeFileSync(path.join(dir,'result.json'), JSON.stringify({taskId:task.taskId,baseRevision:task.baseRevision,taskHash:task.taskHash,status:'COMPLETED',exitCode:0,tests:{ran:true,passed:1,failed:0,skipped:0,status:'PASS'},changedFiles:['r75-fixture.txt']},null,2));
  fs.writeFileSync(path.join(dir,'PATCH.diff'),'diff --git a/x b/x\n');
  fs.writeFileSync(path.join(dir,'TEST-RESULTS.md'),'# PASS\n');
  fs.writeFileSync(path.join(dir,'changed-files.txt'),'r75-fixture.txt\n');
  fs.mkdirSync(path.join(dir,'logs'),{recursive:true});
  fs.writeFileSync(path.join(dir,'logs/task.log'),'ok\n');
  const files=['result.json','PATCH.diff','TEST-RESULTS.md','changed-files.txt','logs/task.log'];
  const manifest={taskId:task.taskId, files: files.map(p=>{ const b=fs.readFileSync(path.join(dir,p)); return {path:p,size:b.length,sha256:crypto.createHash('sha256').update(b).digest('hex')}; })};
  fs.writeFileSync(path.join(dir,'manifest.json'), JSON.stringify(manifest,null,2));
  fs.writeFileSync(path.join(dir,'SHA256SUMS'), manifest.files.map(e=>`${e.sha256}  ${e.path}`).join('\n')+'\n');
  return dir;
}

// WP-A negative tests
test('A1 SHA256 mismatch detected', () => {
  const d=mk(), pkg=path.join(d,'pkg'); makeGoodPkg(pkg);
  fs.appendFileSync(path.join(pkg,'PATCH.diff'), 'tampered');
  const r=collectAndVerify({task:baseTask(), packageDir:pkg, preserveDir:path.join(d,'p')});
  assert.equal(r.ok,false);
  assert.ok(r.errors.some(e=>e.includes('HASH_MISMATCH')||e.includes('SUM_HASH_MISMATCH')));
});

test('A2 manifest missing file detected', () => {
  const d=mk(), pkg=path.join(d,'pkg'); makeGoodPkg(pkg);
  fs.rmSync(path.join(pkg,'logs/task.log'));
  const r=collectAndVerify({task:baseTask(), packageDir:pkg, preserveDir:path.join(d,'p')});
  assert.equal(r.ok,false);
  assert.ok(r.errors.some(e=>e.includes('MISSING')));
});

test('A3 manifest declares non-existent file', () => {
  const d=mk(), pkg=path.join(d,'pkg'); makeGoodPkg(pkg);
  const m=JSON.parse(fs.readFileSync(path.join(pkg,'manifest.json'),'utf8'));
  m.files.push({path:'logs/ghost.log',size:1,sha256:'0'.repeat(64)});
  fs.writeFileSync(path.join(pkg,'manifest.json'), JSON.stringify(m,null,2));
  const r=collectAndVerify({task:baseTask(), packageDir:pkg, preserveDir:path.join(d,'p')});
  assert.equal(r.ok,false);
  assert.ok(r.errors.some(e=>e.includes('MISSING')||e.includes('MANIFEST')));
});

test('A4 task ID mismatch rejected', () => {
  const d=mk(), pkg=path.join(d,'pkg'); makeGoodPkg(pkg);
  const res=JSON.parse(fs.readFileSync(path.join(pkg,'result.json'),'utf8')); res.taskId='other'; fs.writeFileSync(path.join(pkg,'result.json'), JSON.stringify(res));
  const r=collectAndVerify({task:baseTask(), packageDir:pkg, preserveDir:path.join(d,'p')});
  assert.equal(r.ok,false);
  assert.ok(r.errors.some(e=>e.includes('TASK_ID_MISMATCH')));
});

test('A5 base revision mismatch rejected', () => {
  const d=mk(), pkg=path.join(d,'pkg'); makeGoodPkg(pkg);
  const res=JSON.parse(fs.readFileSync(path.join(pkg,'result.json'),'utf8')); res.baseRevision='wrong'; fs.writeFileSync(path.join(pkg,'result.json'), JSON.stringify(res));
  const r=collectAndVerify({task:baseTask(), packageDir:pkg, preserveDir:path.join(d,'p')});
  assert.equal(r.ok,false);
  assert.ok(r.errors.some(e=>e.includes('BASE_REVISION_MISMATCH')));
});

test('A6 path traversal rejected', () => {
  const d=mk(), pkg=path.join(d,'pkg'); makeGoodPkg(pkg);
  const m=JSON.parse(fs.readFileSync(path.join(pkg,'manifest.json'),'utf8'));
  m.files.push({path:'../evil.txt',size:4,sha256:crypto.createHash('sha256').update('evil').digest('hex')});
  fs.writeFileSync(path.join(pkg,'manifest.json'), JSON.stringify(m,null,2));
  fs.writeFileSync(path.join(path.dirname(pkg),'evil.txt'),'evil');
  const r=collectAndVerify({task:baseTask(), packageDir:pkg, preserveDir:path.join(d,'p')});
  assert.equal(r.ok,false);
  assert.ok(r.errors.some(e=>e.includes('BAD_PATH')||e.includes('MANIFEST')));
});

test('A7 out-of-scope file rejected', () => {
  const d=mk(), pkg=path.join(d,'pkg'); makeGoodPkg(pkg);
  fs.writeFileSync(path.join(pkg,'secret-config.env'),'x');
  const m=JSON.parse(fs.readFileSync(path.join(pkg,'manifest.json'),'utf8'));
  const b=fs.readFileSync(path.join(pkg,'secret-config.env'));
  m.files.push({path:'secret-config.env',size:b.length,sha256:crypto.createHash('sha256').update(b).digest('hex')});
  fs.writeFileSync(path.join(pkg,'manifest.json'), JSON.stringify(m,null,2));
  fs.writeFileSync(path.join(pkg,'SHA256SUMS'), m.files.map(e=>`${e.sha256}  ${e.path}`).join('\n')+'\n');
  const r=collectAndVerify({task:baseTask(), packageDir:pkg, preserveDir:path.join(d,'p')});
  assert.equal(r.ok,false);
  assert.ok(r.errors.some(e=>e.includes('OUT_OF_SCOPE')));
});

test('A8 secret pattern detected', () => {
  const d=mk(), pkg=path.join(d,'pkg'); makeGoodPkg(pkg);
  fs.writeFileSync(path.join(pkg,'logs/task.log'),'ok\napi_key=sk-12345678901234567890\n');
  // recompute manifest/sums for tampered file to isolate secret detection
  const m=JSON.parse(fs.readFileSync(path.join(pkg,'manifest.json'),'utf8'));
  const e=m.files.find(x=>x.path==='logs/task.log'); const b=fs.readFileSync(path.join(pkg,'logs/task.log')); e.size=b.length; e.sha256=crypto.createHash('sha256').update(b).digest('hex');
  fs.writeFileSync(path.join(pkg,'manifest.json'), JSON.stringify(m,null,2));
  fs.writeFileSync(path.join(pkg,'SHA256SUMS'), m.files.map(x=>`${x.sha256}  ${x.path}`).join('\n')+'\n');
  const r=collectAndVerify({task:baseTask(), packageDir:pkg, preserveDir:path.join(d,'p')});
  assert.equal(r.ok,false);
  assert.ok(r.errors.some(e=>e.includes('SECRET_PATTERN')));
});

test('A9 incomplete pull / missing required artifact rejected', () => {
  const d=mk(), pkg=path.join(d,'pkg'); makeGoodPkg(pkg);
  fs.rmSync(path.join(pkg,'result.json'));
  const r=collectAndVerify({task:baseTask(), packageDir:pkg, preserveDir:path.join(d,'p')});
  assert.equal(r.ok,false);
  assert.ok(r.errors.some(e=>e.includes('RESULT_MISSING')));
});

test('A10 duplicate task ID conflict fail-closed', () => {
  const d=mk(); const disp=new Dispatcher({stateDir:d,auditFile:path.join(d,'a.log')});
  const task={taskId:'dup1',projectId:'p',baseRevision:'r',scope:['a'],fileOwnership:['a'],instructions:'i',acceptanceCriteria:'a',allowedCommands:['echo ok'],resourceBudget:{maxSeconds:30,maxMemoryMB:64,maxDiskMB:64},providerAuthorization:{authorized:false,provider:null},timeoutSeconds:30,maxRetries:0,expectedOutputs:['result.json']};
  disp.create(task);
  assert.throws(()=>disp.create({...task,instructions:'different'}), /TASK_ID_CONFLICT/);
});

test('A11 coordinator disconnect while running -> reconcile to WAIT_AND_POLL', () => {
  const r=reconcileDispatch({sshExitCode:255, sshError:'ssh closed', remoteState:{running:true, taskIdFound:true}});
  assert.equal(r.status,'RUNNING');
  assert.equal(r.action,'WAIT_AND_POLL');
});

test('A12 completed but SSH response lost -> reconcile to PULL', () => {
  const r=reconcileDispatch({sshExitCode:255, sshError:'timeout', remoteState:{completed:true, artifactExists:true, taskIdFound:true}});
  assert.equal(r.status,'COMPLETED');
  assert.equal(r.action,'PULL');
});

test('A12b unknown no remote evidence -> UNKNOWN, do not retry blindly', () => {
  const r=reconcileDispatch({sshExitCode:255, sshError:'ssh error', remoteState:{}});
  assert.equal(r.status,'UNKNOWN');
  assert.equal(r.action,'QUERY_REMOTE_BEFORE_RETRY');
});

// WP-B HMAC
test('B1 HMAC sign/verify ok', () => {
  const d=mk(); const secret=loadOrCreateSecret(path.join(d,'s.key'));
  const task={taskId:'t1',baseRevision:'r1'};
  const sig=signTask(task, secret);
  const v=verifyTask(task,sig,secret);
  assert.equal(v.ok,true);
});

test('B2 HMAC tamper fail-closed', () => {
  const d=mk(); const secret=loadOrCreateSecret(path.join(d,'s.key'));
  const task={taskId:'t1',baseRevision:'r1'};
  const sig=signTask(task, secret);
  const v=verifyTask({...task,baseRevision:'r2'},sig,secret);
  assert.equal(v.ok,false);
  assert.equal(v.reason,'MAC_MISMATCH');
});

test('B3 HMAC missing/wrong version/format fail-closed', () => {
  const d=mk(); const secret=loadOrCreateSecret(path.join(d,'s.key'));
  const task={taskId:'t1'};
  assert.equal(verifyTask(task,null,secret).ok,false);
  assert.equal(verifyTask(task,{version:'v0',alg:'HMAC-SHA256',mac:'00'.repeat(32)},secret).ok,false);
  assert.equal(verifyTask(task,{version:'r76-hmac-v1',alg:'HMAC-SHA256',mac:'bad'},secret).ok,false);
});

test('B4 secret file permissions 0600', () => {
  const d=mk(); const p=path.join(d,'s.key'); loadOrCreateSecret(p);
  const mode=fs.statSync(p).mode & 0o777;
  assert.equal(mode,0o600);
});
