import test from 'node:test';
import assert from 'node:assert/strict';
import { verifyOwnershipForAcceptance, classifyOwnershipEvidence } from '../ownership-adapter.mjs';

const baseEv = { ownerId:'w1', leaseId:'L1', fencingToken:1, status:'ACTIVE' };

test('matrix PASS: valid active ownership evidence', () => {
  const r = verifyOwnershipForAcceptance({ ownershipEvidence: baseEv }, { mode:'strict', sourceKind:'remote-untrusted', expectedOwner:'w1', expectedLeaseId:'L1', expectedFencingToken:1 });
  assert.equal(r.ok, true);
  assert.equal(r.evidenceState, 'VERIFIED');
});

test('matrix FAIL MISSING: strict requires evidence', () => {
  const r = verifyOwnershipForAcceptance({}, { mode:'strict', sourceKind:'remote-untrusted' });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'OWNERSHIP_EVIDENCE_MISSING');
});

test('matrix FAIL EXPIRED: leaseExpired flag', () => {
  const r = verifyOwnershipForAcceptance({ ownershipEvidence:{...baseEv, leaseExpired:true} }, { mode:'strict', expectedOwner:'w1' });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'LEASE_EXPIRED');
});

test('matrix FAIL EXPIRED: leaseExpiresAt in past', () => {
  const r = verifyOwnershipForAcceptance({ ownershipEvidence:{...baseEv, leaseExpiresAt:new Date(Date.now()-1000).toISOString()} }, { mode:'strict' });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'LEASE_EXPIRED');
});

test('matrix FAIL STALE', () => {
  const r = verifyOwnershipForAcceptance({ ownershipEvidence:{...baseEv, stale:true} }, { mode:'strict' });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'OWNERSHIP_STALE');
});

test('matrix FAIL MISMATCH owner', () => {
  const r = verifyOwnershipForAcceptance({ ownershipEvidence: baseEv }, { mode:'strict', expectedOwner:'other' });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'OWNER_MISMATCH');
});

test('matrix FAIL MISMATCH fencing', () => {
  const r = verifyOwnershipForAcceptance({ ownershipEvidence: baseEv }, { mode:'strict', expectedFencingToken:2 });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'FENCING_MISMATCH');
});

test('matrix FAIL MISMATCH lease', () => {
  const r = verifyOwnershipForAcceptance({ ownershipEvidence: baseEv }, { mode:'strict', expectedLeaseId:'L2' });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'LEASE_MISMATCH');
});

test('matrix FAIL UNKNOWN ownership state', () => {
  const r = verifyOwnershipForAcceptance({ ownershipState:'UNKNOWN' }, { mode:'strict' });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'OWNERSHIP_UNKNOWN');
});

test('matrix FAIL INVALID/corrupt evidence', () => {
  const r = verifyOwnershipForAcceptance({ ownershipEvidence:{corrupt:true} }, { mode:'strict' });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'OWNERSHIP_EVIDENCE_INVALID');
});

test('matrix classify states explicit', () => {
  assert.equal(classifyOwnershipEvidence({ownershipState:'UNKNOWN'}).state, 'UNKNOWN');
  assert.equal(classifyOwnershipEvidence({}).state, 'MISSING');
  assert.equal(classifyOwnershipEvidence({ownershipEvidence:{corrupt:true}}).state, 'INVALID');
  assert.equal(classifyOwnershipEvidence({ownershipEvidence:{...baseEv,leaseExpired:true}}).state, 'EXPIRED');
  assert.equal(classifyOwnershipEvidence({ownershipEvidence:{...baseEv,stale:true}}).state, 'STALE');
  assert.equal(classifyOwnershipEvidence({ownershipEvidence:baseEv}).state, 'VERIFIED');
});
