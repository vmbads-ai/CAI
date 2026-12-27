import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeRedboxTaskToR72View, classifyBoundaryEvidence, evaluateRedboxScopedResult } from './r72r77-scoped-adapter.mjs';

const validTask = {
  task_id:'t1', type:'LOCAL_SHELL', command:'echo hi', source:'redbox',
  owner:'macbox', worker_identity:'redbox-1', leaseId:'L1', fencingToken:2,
  signatureStatus:'VERIFIED',
  ownershipEvidence:{ ownerId:'macbox', leaseId:'L1', fencingToken:2, status:'ACTIVE', leaseExpiresAt:'2099-01-01T00:00:00Z' }
};
const validPull = { ok:true, status:'PULLED', verified:true, serial:'redbox-1', state:{task_id:'t1',state:'SUCCEEDED'} };

test('scoped adapter: valid task+verified ownership+verified signature accepted', () => {
  const r = evaluateRedboxScopedResult({task:validTask,pullResult:validPull,nowMs:Date.parse('2026-01-01T00:00:00Z')});
  assert.equal(r.ok,true);
  assert.equal(r.status,'ACCEPTED_SCOPED');
});

test('scoped adapter: invalid task rejected', () => {
  const r = evaluateRedboxScopedResult({task:{...validTask,task_id:'bad id'},pullResult:validPull});
  assert.equal(r.ok,false);
});

test('scoped adapter: missing signature rejected (no fake)', () => {
  const r = evaluateRedboxScopedResult({task:{...validTask,signatureStatus:'NOT_VERIFIED'},pullResult:validPull});
  assert.equal(r.ok,false);
  assert.equal(r.reason,'SIGNATURE_NOT_VERIFIED');
});

test('scoped adapter: expired lease rejected', () => {
  const task={...validTask,ownershipEvidence:{...validTask.ownershipEvidence,leaseExpired:true}};
  const r=evaluateRedboxScopedResult({task,pullResult:validPull});
  assert.equal(r.ok,false);
  assert.match(r.reason,/EXPIRED/);
});

test('scoped adapter: stale fencing mismatch rejected', () => {
  const task={...validTask,ownershipEvidence:{...validTask.ownershipEvidence,fencingToken:1}};
  const r=evaluateRedboxScopedResult({task,pullResult:validPull});
  assert.equal(r.ok,false);
  assert.match(r.reason,/STALE|FENCING/);
});

test('scoped adapter: UNKNOWN ownership rejected fail-closed', () => {
  const task={...validTask,ownershipEvidence:{...validTask.ownershipEvidence,state:'UNKNOWN'}};
  const r=evaluateRedboxScopedResult({task,pullResult:validPull});
  assert.equal(r.ok,false);
  assert.match(r.reason,/UNKNOWN/);
});

test('scoped adapter: missing ownership evidence rejected', () => {
  const task={...validTask,ownershipEvidence:null};
  const r=evaluateRedboxScopedResult({task,pullResult:validPull});
  assert.equal(r.ok,false);
  assert.match(r.reason,/MISSING/);
});

test('scoped adapter: task_id mismatch rejected', () => {
  const r=evaluateRedboxScopedResult({task:validTask,pullResult:{...validPull,state:{task_id:'t2',state:'SUCCEEDED'}}});
  assert.equal(r.ok,false);
  assert.equal(r.reason,'TASK_ID_MISMATCH');
});

test('scoped adapter: unverified pull result rejected', () => {
  const r=evaluateRedboxScopedResult({task:validTask,pullResult:{...validPull,verified:false}});
  assert.equal(r.ok,false);
});

test('scoped adapter: privileged field rejected', () => {
  const n=normalizeRedboxTaskToR72View({...validTask, root_executor:true});
  assert.equal(n.ok,false);
  assert.ok(n.errors.some(e=>e.includes('UNSUPPORTED_PRIVILEGED_FIELD')));
});

test('classifyBoundaryEvidence: duplicate/recovery UNKNOWN handled fail-closed', () => {
  const r=classifyBoundaryEvidence({ownershipEvidence:{ownership_status:'UNKNOWN'},signatureStatus:'VERIFIED'});
  assert.equal(r.state,'UNKNOWN');
});
