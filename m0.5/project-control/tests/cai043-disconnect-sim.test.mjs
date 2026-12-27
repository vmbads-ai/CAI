import test from 'node:test';
import assert from 'node:assert/strict';

// C11/CAI-043: deterministic fixture simulation (non-live) - interrupted pull/disconnect
function simulatePullResult({disconnect=false, partial=false, ok=false}) {
  if (disconnect) return { ok:false, status:'UNKNOWN', reason:'DISCONNECT_DURING_PULL' };
  if (partial) return { ok:false, status:'UNKNOWN', reason:'INTERRUPTED_PULL' };
  if (ok) return { ok:true, status:'PULLED' };
  return { ok:false, status:'UNKNOWN', reason:'PULL_FAILED' };
}

test('CAI-043 fixture: disconnect during pull => UNKNOWN fail-closed', () => {
  const r=simulatePullResult({disconnect:true});
  assert.equal(r.ok,false);
  assert.equal(r.status,'UNKNOWN');
});

test('CAI-043 fixture: interrupted pull => UNKNOWN fail-closed', () => {
  const r=simulatePullResult({partial:true});
  assert.equal(r.ok,false);
  assert.equal(r.status,'UNKNOWN');
});

test('CAI-043 fixture: UNKNOWN result must not be treated as ACCEPTED', () => {
  const r=simulatePullResult({disconnect:true});
  assert.notEqual(r.status,'ACCEPTED');
  assert.notEqual(r.status,'DONE');
  assert.notEqual(r.status,'VERIFIED');
});
