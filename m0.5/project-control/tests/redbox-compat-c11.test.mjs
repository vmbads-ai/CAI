import test from 'node:test';
import assert from 'node:assert/strict';

// C11 fixture: Redbox boundary mapping must not fake HMAC/fencing/lease.
function normalizeRedboxBoundaryResult(pullResult) {
  const st = pullResult?.state || {};
  return {
    task_id: st.task_id || pullResult?.task_id || null,
    worker_identity: pullResult?.serial || null,
    leaseId: null,
    fencingToken: null,
    ownership_status: 'MISSING',
    recovery_takeover_decision: null,
    result_identity: st.task_id ? `redbox:${st.task_id}` : null,
    checksum: null,
    timestamps: { started_at: st.started_at || null, finished_at: st.finished_at || null },
    signature_hmac_verification_status: 'NOT_VERIFIED',
    _boundary: 'REDBOX_ADB_MVP'
  };
}

test('C11 Redbox boundary: missing ownership/fencing/signature are explicit, never faked', () => {
  const n = normalizeRedboxBoundaryResult({task_id:'T1',serial:'dev1',state:{task_id:'T1',state:'SUCCEEDED',started_at:'a',finished_at:'b'}});
  assert.equal(n.leaseId,null);
  assert.equal(n.fencingToken,null);
  assert.equal(n.ownership_status,'MISSING');
  assert.equal(n.signature_hmac_verification_status,'NOT_VERIFIED');
});

test('C11 Redbox boundary: task_id mismatch should be detectable', () => {
  const n = normalizeRedboxBoundaryResult({task_id:'T1',state:{task_id:'T2',state:'SUCCEEDED'}});
  assert.notEqual(n.task_id, 'T1');
});
