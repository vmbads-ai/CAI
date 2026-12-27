import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { validateLocalEvidenceArtifacts } from '../result-schema.mjs';
import { runCoordinatorCycle } from '../coordinator.mjs';

// DF-3 (CAI-GRANT-P2-WS44-EVD): local evidence artifact contract.
function sha256File(p) { return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex'); }
function tmpRoot() { return fs.mkdtempSync(path.join(os.tmpdir(), 'cai-ws44-df3-')); }
function writeArtifact(root, name, content='evidence') { const p = path.join(root,name); fs.writeFileSync(p, content); return { path:name, sha256:sha256File(p) }; }

function mkLedger(tasks){
  const d=fs.mkdtempSync(path.join(os.tmpdir(),'df3-ledger-'));
  const p=path.join(d,'TASK-LEDGER.json');
  fs.writeFileSync(p, JSON.stringify({schema:'cai-task-board-v2',version:'2.0.0',updatedAt:new Date().toISOString(),tasks},null,2));
  return {p,d};
}
function readyTask(over={}){
  const now=new Date().toISOString();
  return {task_id:'T1',description:'t',work_package:'WP',priority:'P1',estimated_duration_min:5,estimated_duration_max:10,actual_duration:null,dependencies:[],assigned_to:'AUTO',owner:null,required_capabilities:[],required_tools:[],required_model_capabilities:[],resource_requirements:{ram_mb:64,cpu_cores:1,disk_mb:16},task_class:'LIGHT',lease_id:null,lease_expires_at:null,heartbeat_at:null,attempt_count:0,checkpoint:null,acceptance_criteria:'a',outputs:[],evidence:[],tests:[],created_at:now,updated_at:now,completed_at:null,state:'READY',legacy_state:'READY',history:[],...over};
}

test('DF-3 helper: valid artifact inside root passes and artifact count is 1', () => {
  const root = tmpRoot();
  const art = writeArtifact(root,'out.txt','hello');
  const r = validateLocalEvidenceArtifacts({ root, evidence:[art], readFile:(p)=>fs.readFileSync(p) });
  assert.equal(r.ok, true);
  assert.equal(r.artifacts, 1);
});

test('DF-3 helper: bare string evidence is rejected (artifact required)', () => {
  const root = tmpRoot();
  const r = validateLocalEvidenceArtifacts({ root, evidence:['e1'], readFile:(p)=>fs.readFileSync(p) });
  assert.equal(r.ok, false);
  assert.ok(r.reasons.includes('EVIDENCE_ARTIFACT_REQUIRED'));
});

test('DF-3 helper: missing file / wrong hash / outside root are rejected', () => {
  const root = tmpRoot();
  const missing = validateLocalEvidenceArtifacts({ root, evidence:[{path:'nope.txt',sha256:'a'.repeat(64)}], readFile:(p)=>fs.readFileSync(p) });
  assert.equal(missing.ok,false); assert.ok(missing.reasons.includes('EVIDENCE_ARTIFACT_MISSING'));

  const art = writeArtifact(root,'out.txt','hello');
  const wrong = validateLocalEvidenceArtifacts({ root, evidence:[{...art, sha256:'b'.repeat(64)}], readFile:(p)=>fs.readFileSync(p) });
  assert.equal(wrong.ok,false); assert.ok(wrong.reasons.includes('EVIDENCE_SHA256_MISMATCH'));

  const outside = validateLocalEvidenceArtifacts({ root, evidence:[{path:'../escape.txt',sha256:'a'.repeat(64)}], readFile:(p)=>fs.readFileSync(p) });
  assert.equal(outside.ok,false); assert.ok(outside.reasons.includes('EVIDENCE_PATH_OUTSIDE_ROOT'));

  const abs = validateLocalEvidenceArtifacts({ root, evidence:[{path:'/etc/passwd',sha256:'a'.repeat(64)}], readFile:(p)=>fs.readFileSync(p) });
  assert.equal(abs.ok,false); assert.ok(abs.reasons.includes('EVIDENCE_PATH_OUTSIDE_ROOT'));
});

test('DF-3 coordinator: real artifact + matching hash => DONE', async () => {
  const {p}=mkLedger([readyTask()]);
  const root = tmpRoot();
  const r = await runCoordinatorCycle({ authorizeDispatch: async () => ({ decision:'ALLOW', reason:'TEST_AUTHORIZER' }), ledgerPath:p, machine:'MACBOX', owner:'macbox-coordinator', ctx:{}, maxTasks:1, evidenceRoot:root,
    executor: async () => ({ ok:true, version:'cai-result-v1', evidence:[writeArtifact(root,'result.txt','proof')] }) });
  assert.equal(r.results[0].action,'DONE');
});

test('DF-3 coordinator: string evidence => UNKNOWN (no completion)', async () => {
  const {p}=mkLedger([readyTask()]);
  const root = tmpRoot();
  const r = await runCoordinatorCycle({ authorizeDispatch: async () => ({ decision:'ALLOW', reason:'TEST_AUTHORIZER' }), ledgerPath:p, machine:'MACBOX', owner:'macbox-coordinator', ctx:{}, maxTasks:1, evidenceRoot:root,
    executor: async () => ({ ok:true, version:'cai-result-v1', evidence:['e1'] }) });
  assert.equal(r.results[0].action,'UNKNOWN');
  assert.equal(r.results[0].reason,'INVALID_RESULT_SHAPE');
  assert.ok(r.results[0].reasons.includes('EVIDENCE_ARTIFACT_REQUIRED'));
});

test('DF-3 coordinator: declared hash mismatch => UNKNOWN (checker recomputes)', async () => {
  const {p}=mkLedger([readyTask()]);
  const root = tmpRoot();
  const art = writeArtifact(root,'result.txt','proof');
  const r = await runCoordinatorCycle({ authorizeDispatch: async () => ({ decision:'ALLOW', reason:'TEST_AUTHORIZER' }), ledgerPath:p, machine:'MACBOX', owner:'macbox-coordinator', ctx:{}, maxTasks:1, evidenceRoot:root,
    executor: async () => ({ ok:true, version:'cai-result-v1', evidence:[{...art, sha256:'c'.repeat(64)}] }) });
  assert.equal(r.results[0].action,'UNKNOWN');
  assert.ok(r.results[0].reasons.includes('EVIDENCE_SHA256_MISMATCH'));
});
