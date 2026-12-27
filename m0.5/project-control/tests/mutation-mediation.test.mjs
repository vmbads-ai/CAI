import test from 'node:test';
import assert from 'node:assert/strict';
import { SURFACE_POLICY, getSurfacePolicy, authorizeSurfaceSideEffect, APPROVED_WRITABLE_DIR } from '../mutation-mediation.mjs';

const ALLOW = { decision: 'ALLOW', reason: 'TEST' };
const DENY = { decision: 'DENY', reason: 'NO' };

test('policy contains 10 surfaces', () => {
  assert.deepEqual(Object.keys(SURFACE_POLICY).map(Number).sort((a,b)=>a-b), [1,2,3,4,5,6,7,8,9,10]);
});

test('unknown surface is denied', () => {
  for (const bad of [0, 11, 'x', null, undefined, NaN]) {
    const r = authorizeSurfaceSideEffect({ surfaceId: bad, brokerDecision: ALLOW, sandboxEnforced: true });
    assert.equal(r.decision, 'DENY');
    assert.equal(r.reason, 'UNKNOWN_SURFACE');
  }
});

test('surfaces 6,7,8,10 are DENY_FOR_MVP', () => {
  for (const id of [6,7,8,10]) {
    const r = authorizeSurfaceSideEffect({ surfaceId: id, brokerDecision: ALLOW, sandboxEnforced: true });
    assert.equal(r.decision, 'DENY');
    assert.equal(r.reason, 'SURFACE_DENIED_FOR_MVP');
    assert.equal(getSurfacePolicy(id).policy.id, id);
  }
});

test('surfaces 1-4 require broker ALLOW', () => {
  for (const id of [1,2,3,4]) {
    const ok = authorizeSurfaceSideEffect({ surfaceId: id, brokerDecision: ALLOW, sandboxEnforced: false });
    assert.equal(ok.decision, 'ALLOW');
    assert.equal(ok.ok, true);

    const denied = authorizeSurfaceSideEffect({ surfaceId: id, brokerDecision: DENY, sandboxEnforced: false });
    assert.equal(denied.decision, 'DENY');
    assert.equal(denied.reason, 'BROKER_DENY_OR_NOT_ALLOW');
  }
});

test('missing/invalid broker decisions are fail-closed for 1-5', () => {
  for (const id of [1,2,3,4,5]) {
    for (const bad of [undefined, null, {}, { decision: 'MAYBE' }, { decision: true }, 'ALLOW', []]) {
      const r = authorizeSurfaceSideEffect({ surfaceId: id, brokerDecision: bad, sandboxEnforced: true });
      assert.equal(r.decision, 'DENY');
      assert.match(r.reason, /BROKER_DECISION_MISSING_OR_INVALID|BROKER_DENY_OR_NOT_ALLOW/);
    }
  }
});

test('surface 5 requires broker ALLOW and sandboxEnforced=true', () => {
  const noSandbox = authorizeSurfaceSideEffect({ surfaceId: 5, brokerDecision: ALLOW, sandboxEnforced: false });
  assert.equal(noSandbox.decision, 'DENY');
  assert.equal(noSandbox.reason, 'SANDBOX_NOT_ENFORCED');

  const missingSandbox = authorizeSurfaceSideEffect({ surfaceId: 5, brokerDecision: ALLOW });
  assert.equal(missingSandbox.decision, 'DENY');
  assert.equal(missingSandbox.reason, 'SANDBOX_NOT_ENFORCED');

  const ok = authorizeSurfaceSideEffect({ surfaceId: 5, brokerDecision: ALLOW, sandboxEnforced: true });
  assert.equal(ok.decision, 'ALLOW');
  assert.equal(ok.ok, true);
});

test('surface 9 allows only within approved writable directory', () => {
  const ok = authorizeSurfaceSideEffect({ surfaceId: 9, brokerDecision: DENY, sandboxEnforced: false, context: { targetPath: APPROVED_WRITABLE_DIR + '/state.json' } });
  assert.equal(ok.decision, 'ALLOW');
  assert.equal(ok.ok, true);

  const exact = authorizeSurfaceSideEffect({ surfaceId: 9, brokerDecision: DENY, sandboxEnforced: false, context: { targetPath: APPROVED_WRITABLE_DIR } });
  assert.equal(exact.decision, 'ALLOW');

  for (const bad of [
    undefined,
    '/tmp/other/file',
    '/tmp/cai-mvp-sandbox-test-evil/file',
    '/etc/passwd',
    '',
    null,
    {},
  ]) {
    const r = authorizeSurfaceSideEffect({ surfaceId: 9, brokerDecision: ALLOW, sandboxEnforced: true, context: { targetPath: bad } });
    assert.equal(r.decision, 'DENY');
    assert.equal(r.reason, 'WRITABLE_PATH_NOT_APPROVED');
  }
});

test('surface 9 denied when context missing/malformed', () => {
  const r = authorizeSurfaceSideEffect({ surfaceId: 9, brokerDecision: ALLOW, sandboxEnforced: true });
  assert.equal(r.decision, 'DENY');
  assert.equal(r.reason, 'WRITABLE_PATH_NOT_APPROVED');
});
