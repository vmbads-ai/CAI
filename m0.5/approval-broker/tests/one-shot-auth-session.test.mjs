import test from 'node:test';
import assert from 'node:assert/strict';
import { createOneShotAuthSession, evaluateOneShotSession, startOneShotAuthServer } from '../src/one-shot-auth-session.mjs';

function req(over={}) {
  return {
    requestId: 'req_1',
    actionId: 'dispatch.task',
    taskId: 'T1',
    sessionId: 'ses_1',
    workspaceId: '/ws',
    requesterId: 'owner',
    policyVersion: 'mvp-2',
    paramsFingerprint: 'fp',
    ...over,
  };
}

async function post(url, body) {
  const r = await fetch(url, { method:'POST', headers:{'content-type':'application/json'}, body: JSON.stringify(body) });
  return { status: r.status, json: await r.json() };
}

test('session create: CSPRNG challenge, TTL, pending', () => {
  const s = createOneShotAuthSession({ request: req(), ttlMs: 30000 });
  assert.equal(s.status, 'PENDING');
  assert.equal(s.consumed, false);
  assert.match(s.challenge, /^[A-Za-z0-9_-]+$/);
  assert.ok(s.challenge.length >= 40);
  assert.equal(s.requestId, 'req_1');
  assert.equal(s.actionId, 'dispatch.task');
  assert.ok(s.expiresAt > s.createdAt);
});

test('evaluate: denies expired / replayed / missing', () => {
  const s = createOneShotAuthSession({ request: req(), ttlMs: 30000, now: () => 1000 });
  assert.deepEqual(evaluateOneShotSession(null), { ok:false, status:'DENIED', reason:'SESSION_NOT_FOUND' });
  assert.equal(evaluateOneShotSession(s, { now: () => 1001 }).ok, true);
  assert.equal(evaluateOneShotSession(s, { now: () => 500000 }).reason, 'EXPIRED');
  s.consumed = true;
  assert.equal(evaluateOneShotSession(s, { now: () => 1001 }).reason, 'REPLAYED');
});

test('server: GET /session returns bound info, no secret', async (t) => {
  const app = await startOneShotAuthServer({ request: req(), ttlMs: 5000 });
  t.after(() => { try { app.server.close(); } catch {} });
  const r = await fetch(`${app.url}`);
  assert.equal(r.status, 200);
  const html = await r.text();
  assert.match(html, /CAI Owner Authorization/);
  assert.match(html, /Passkey/);
  const s = await (await fetch(`http://127.0.0.1:${new URL(app.url).port}/session?sid=${encodeURIComponent(app.session.sid)}`)).json();
  assert.equal(s.requestId, 'req_1');
  assert.equal(s.actionId, 'dispatch.task');
  assert.equal(s.workspaceId, '/ws');
  assert.equal(s.verifierMode, 'DENY_NOT_VERIFIED_NO_CREDENTIAL_STORE');
  assert.ok(!('approvalSecret' in s));
});

test('server: cancel => DENIED USER_CANCEL, one-shot consumed', async (t) => {
  const app = await startOneShotAuthServer({ request: req(), ttlMs: 5000 });
  t.after(() => { try { app.server.close(); } catch {} });
  const port = new URL(app.url).port;
  const r = await post(`http://127.0.0.1:${port}/cancel?sid=${encodeURIComponent(app.session.sid)}`, { reason:'USER_CANCEL' });
  assert.equal(r.json.decision, 'DENY');
  assert.equal(r.json.reason, 'USER_CANCEL');
  // replay
  const r2 = await post(`http://127.0.0.1:${port}/cancel?sid=${encodeURIComponent(app.session.sid)}`, { reason:'USER_CANCEL' });
  assert.equal(r2.status, 410);
  const done = await app.done;
  assert.equal(done.reason, 'USER_CANCEL');
});

test('server: timeout => DENIED TIMEOUT', async () => {
  const app = await startOneShotAuthServer({ request: req(), ttlMs: 50 });
  const done = await app.done;
  assert.equal(done.decision, 'DENY');
  assert.equal(done.reason, 'TIMEOUT');
});

test('server: verify without approved verifier => DENY PASSKEY_VERIFIER_NOT_CONFIGURED (fail-closed)', async (t) => {
  const app = await startOneShotAuthServer({ request: req(), ttlMs: 5000 });
  t.after(() => { try { app.server.close(); } catch {} });
  const port = new URL(app.url).port;
  const r = await post(`http://127.0.0.1:${port}/verify?sid=${encodeURIComponent(app.session.sid)}`, {
    sid: app.session.sid,
    requestId: 'req_1',
    type: 'public-key',
    response: { clientDataJSON:'x', authenticatorData:'y', signature:'z', userHandle:null },
  });
  assert.equal(r.json.decision, 'DENY');
  assert.equal(r.json.reason, 'PASSKEY_VERIFIER_NOT_CONFIGURED');
});

test('server: binding mismatch => DENY BINDING_MISMATCH', async (t) => {
  const app = await startOneShotAuthServer({ request: req(), ttlMs: 5000 });
  t.after(() => { try { app.server.close(); } catch {} });
  const port = new URL(app.url).port;
  const r = await post(`http://127.0.0.1:${port}/verify?sid=${encodeURIComponent(app.session.sid)}`, {
    sid: app.session.sid,
    requestId: 'WRONG',
    type: 'public-key',
    response: {},
  });
  assert.equal(r.json.decision, 'DENY');
  assert.equal(r.json.reason, 'BINDING_MISMATCH');
});

test('server: verifier returning ALLOW is still blocked in Phase 1 (no real ALLOW)', async (t) => {
  const app = await startOneShotAuthServer({ request: req(), ttlMs: 5000, verifier: async () => ({ decision:'ALLOW' }) });
  t.after(() => { try { app.server.close(); } catch {} });
  const port = new URL(app.url).port;
  const r = await post(`http://127.0.0.1:${port}/verify?sid=${encodeURIComponent(app.session.sid)}`, {
    sid: app.session.sid,
    requestId: 'req_1',
    type: 'public-key',
    response: {},
  });
  assert.equal(r.json.decision, 'DENY');
  assert.equal(r.json.reason, 'ALLOW_NOT_AUTHORIZED_IN_PHASE_1');
});

test('server: invalid sid => DENY SESSION_NOT_FOUND', async (t) => {
  const app = await startOneShotAuthServer({ request: req(), ttlMs: 5000 });
  t.after(() => { try { app.server.close(); } catch {} });
  const port = new URL(app.url).port;
  const r = await post(`http://127.0.0.1:${port}/cancel?sid=bad`, { reason:'USER_CANCEL' });
  assert.equal(r.status, 404);
  assert.equal(r.json.reason, 'SESSION_NOT_FOUND');
});
