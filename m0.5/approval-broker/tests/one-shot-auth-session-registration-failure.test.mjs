import test from 'node:test';
import assert from 'node:assert/strict';
import { startOneShotAuthServer } from '../src/one-shot-auth-session.mjs';

const BINDING = {
  requestId: 'req-reg-fail-1',
  actionId: 'dispatch.task',
  workspaceId: process.cwd(),
  sessionId: 'sess-1',
  requesterId: 'owner',
  policyVersion: 'v1',
  paramsFingerprint: 'fp-1',
  reason: 'test',
};

test('challenge registration failure resolves app.done once with DENY and no hang', async () => {
  const challengeStore = {
    register() { return { ok: false, reason: 'CHALLENGE_ID_COLLISION' }; },
    consume() { return { ok: false, reason: 'SHOULD_NOT_BE_CALLED' }; },
  };

  const app = await startOneShotAuthServer({
    request: { ...BINDING },
    ttlMs: 5000,
    challengeStore,
  });

  const result = await Promise.race([
    app.done,
    new Promise((_, reject) => setTimeout(() => reject(new Error('HUNG_WAITING_FOR_DONE')), 1000)),
  ]);

  assert.deepEqual({
    status: result.status,
    decision: result.decision,
    reason: result.reason,
    verified: result.verified,
  }, {
    status: 'DENIED',
    decision: 'DENY',
    reason: 'CHALLENGE_REGISTRATION_FAILED',
    verified: false,
  });
  assert.equal(app.session.consumed, true);

  // close() is idempotent/safe after startup failure
  const closed = app.close();
  assert.equal(closed.reason, 'CHALLENGE_REGISTRATION_FAILED');
  assert.equal(closed.decision, 'DENY');

  // server should be closable (no-op if already closing)
  try { app.server.close(); } catch {}
});

test('challenge registration failure does not produce ALLOW/dispatch activation shape', async () => {
  const app = await startOneShotAuthServer({
    request: { ...BINDING, requestId: 'req-reg-fail-2' },
    ttlMs: 5000,
    challengeStore: { register() { return { ok: false }; }, consume() { return { ok: false }; } },
  });
  const result = await app.done;
  assert.notEqual(result.decision, 'ALLOW');
  assert.equal(result.execution, null);
  try { app.server.close(); } catch {}
});
