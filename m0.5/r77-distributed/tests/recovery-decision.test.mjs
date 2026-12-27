import test from 'node:test';
import assert from 'node:assert/strict';
import { decideRecovery } from '../src/recovery-decision.js';

const base = { hasMarker:true, markerValid:true, hasOwnership:true, leaseActive:false, heartbeatFresh:false, lockPresent:false, processIdentityVerified:false, checkpointValid:true, checkpointUnfinished:['s2'], fencingCurrent:true, taskCompleted:false };

test('recovery: missing marker => quarantine', () => {
  assert.equal(decideRecovery({...base, hasMarker:false}).action, 'QUARANTINE_UNKNOWN');
});
test('recovery: invalid marker => quarantine', () => {
  assert.equal(decideRecovery({...base, markerValid:false}).reason, 'INVALID_OR_MISSING_MARKER');
});
test('recovery: stale fencing => quarantine', () => {
  assert.equal(decideRecovery({...base, fencingCurrent:false}).reason, 'STALE_FENCING');
});
test('recovery: active lease + fresh heartbeat + no lock => skip (active owner)', () => {
  assert.equal(decideRecovery({...base, leaseActive:true, heartbeatFresh:true}).action, 'SKIP');
});
test('recovery: active lease + stale heartbeat => quarantine fail-closed', () => {
  const r = decideRecovery({...base, leaseActive:true, heartbeatFresh:false});
  assert.equal(r.action, 'QUARANTINE_UNKNOWN');
  assert.equal(r.reason, 'ACTIVE_LEASE_STALE_HEARTBEAT');
});
test('recovery: lock present but identity unverified => quarantine', () => {
  const r = decideRecovery({...base, lockPresent:true, processIdentityVerified:false});
  assert.equal(r.reason, 'LOCK_AMBIGUOUS_IDENTITY');
});
test('recovery: lock present and identity verified => skip', () => {
  const r = decideRecovery({...base, lockPresent:true, processIdentityVerified:true});
  assert.equal(r.action, 'SKIP');
});
test('recovery: completed task => skip', () => {
  const r = decideRecovery({...base, taskCompleted:true});
  assert.equal(r.reason, 'ALREADY_COMPLETED');
});
test('recovery: valid checkpoint but no ownership proof => quarantine', () => {
  const r = decideRecovery({...base, hasOwnership:false, checkpointValid:true, checkpointUnfinished:['s2']});
  assert.equal(r.action, 'QUARANTINE_UNKNOWN');
});
