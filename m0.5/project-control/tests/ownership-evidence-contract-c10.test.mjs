import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyOwnershipEvidence, verifyOwnershipForAcceptance } from '../ownership-adapter.mjs';

test('C10 contract: MISSING evidence classified', () => {
  const c=classifyOwnershipEvidence({});
  assert.equal(c.state,'MISSING');
});

test('C10 contract: INVALID evidence classified', () => {
  const c=classifyOwnershipEvidence({ownershipEvidence:{corrupt:true}});
  assert.equal(c.state,'INVALID');
});

test('C10 contract: EXPIRED lease classified', () => {
  const c=classifyOwnershipEvidence({ownershipEvidence:{ownerId:'w1',leaseId:'l1',fencingToken:1,status:'ACTIVE',leaseExpired:true}});
  assert.equal(c.state,'EXPIRED');
});

test('C10 contract: STALE evidence classified', () => {
  const c=classifyOwnershipEvidence({ownershipEvidence:{ownerId:'w1',leaseId:'l1',fencingToken:1,status:'ACTIVE',stale:true}});
  assert.equal(c.state,'STALE');
});

test('C10 contract: UNKNOWN classified and rejected', () => {
  const c=classifyOwnershipEvidence({ownershipState:'UNKNOWN'});
  assert.equal(c.state,'UNKNOWN');
  const r=verifyOwnershipForAcceptance({ownershipState:'UNKNOWN'},{mode:'strict'});
  assert.equal(r.ok,false);
});

test('C10 contract: VERIFIED evidence classified', () => {
  const c=classifyOwnershipEvidence({ownershipEvidence:{ownerId:'w1',leaseId:'l1',fencingToken:1,status:'ACTIVE'}});
  assert.equal(c.state,'VERIFIED');
});

test('C10 contract: strict remote-untrusted rejects MISSING', () => {
  const r=verifyOwnershipForAcceptance({},{mode:'strict',sourceKind:'remote-untrusted'});
  assert.equal(r.ok,false);
  assert.equal(r.reason,'OWNERSHIP_EVIDENCE_MISSING');
});

test('C10 contract: trusted-local can be explicitly legacy/auto (separate path)', () => {
  const r=verifyOwnershipForAcceptance({},{mode:'legacy',sourceKind:'trusted-local'});
  assert.equal(r.ok,true);
  assert.equal(r.sourceKind,'trusted-local');
});
