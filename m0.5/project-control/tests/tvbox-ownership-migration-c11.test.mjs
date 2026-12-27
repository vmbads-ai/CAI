import test from 'node:test';
import assert from 'node:assert/strict';
import { buildTvboxOwnershipEvidence, validateTvboxOwnershipEvidence } from '../tvbox-ownership-migration-prototype.mjs';

test('C11 TVBox migration: current report shape produces MISSING evidence (no fake)', () => {
  const ev = buildTvboxOwnershipEvidence({owner:'w1',leaseId:'L1',fencingToken:1,status:'DONE',worker:'tvbox-worker'}, {taskId:'T1',ts:'2026-12-02T00:00:00Z',mac:'a'.repeat(64)});
  assert.equal(ev._state,'MISSING');
  assert.ok(ev._missing.includes('ownership_status'));
  assert.ok(ev._missing.includes('result_identity'));
  const v=validateTvboxOwnershipEvidence(ev);
  assert.equal(v.ok,false);
});

test('C11 TVBox migration: VERIFIED when all required fields present', () => {
  const ev = {
    task_id:'T1', owner:'w1', worker_identity:'tvbox-worker', leaseId:'L1', fencingToken:1,
    ownership_status:'ACTIVE', recovery_takeover_decision:null, result_identity:'res1',
    checksum:'b'.repeat(64), timestamps:{report_ts:'2026-12-02T00:00:00Z',observed_at:'2026-12-02T00:00:01Z'},
    signature_hmac_verification_status:'VERIFIED', _missing:[]
  };
  const v=validateTvboxOwnershipEvidence(ev);
  assert.equal(v.ok,true);
  assert.equal(v.state,'VERIFIED');
});

test('C11 TVBox migration: INVALID on bad fencingToken/signature', () => {
  const ev = {task_id:'T1',owner:'w1',worker_identity:'w',leaseId:'L',fencingToken:'bad',ownership_status:'ACTIVE',result_identity:'r',checksum:'c',timestamps:{report_ts:'t'},signature_hmac_verification_status:'FAILED',_missing:[]};
  const v=validateTvboxOwnershipEvidence(ev);
  assert.equal(v.ok,false);
  assert.equal(v.state,'INVALID');
});

test('C11 TVBox migration: EXPIRED/STALE/UNKNOWN classified', () => {
  const base={task_id:'T1',owner:'w1',worker_identity:'w',leaseId:'L',fencingToken:1,result_identity:'r',checksum:'c',timestamps:{report_ts:'t'},signature_hmac_verification_status:'VERIFIED',_missing:[]};
  assert.equal(validateTvboxOwnershipEvidence({...base,ownership_status:'EXPIRED'}).state,'EXPIRED');
  assert.equal(validateTvboxOwnershipEvidence({...base,ownership_status:'STALE'}).state,'STALE');
  assert.equal(validateTvboxOwnershipEvidence({...base,ownership_status:'UNKNOWN'}).state,'UNKNOWN');
});
