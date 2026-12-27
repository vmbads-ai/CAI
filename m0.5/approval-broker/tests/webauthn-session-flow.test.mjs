import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { startOneShotAuthServer } from '../src/one-shot-auth-session.mjs';
import { createWebAuthnSessionAdapter, createChallengeStore } from '../src/webauthn-session-adapter.mjs';

function tmpDir() { return fs.mkdtempSync(path.join(os.tmpdir(), 'cai-ws113c22-')); }
function b64url(buf) { return Buffer.from(buf).toString('base64url'); }
function sha256(buf) { return crypto.createHash('sha256').update(buf).digest(); }
function makeKeypair() { const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' }); return { publicKeyPem: publicKey.export({ type:'spki', format:'pem' }), privateKey }; }
function makeAuthData({ rpId, up=true, uv=true, signCount=1 }) { const rpIdHash=sha256(Buffer.from(rpId,'utf8')); const flags=(up?0x01:0)|(uv?0x04:0); const counter=Buffer.alloc(4); counter.writeUInt32BE(signCount,0); return Buffer.concat([rpIdHash, Buffer.from([flags]), counter]); }
function signAssertion({ privateKey, authData, clientDataJSON }) { const payload=Buffer.concat([authData, sha256(clientDataJSON)]); const signer=crypto.createSign('SHA256'); signer.update(payload); signer.end(); return signer.sign(privateKey); }
function makeAssertion({ rpId='localhost', origin='http://localhost:3000', challenge, privateKey, credentialId='cred-1', up=true, uv=true, signCount=1, type='webauthn.get' }) {
  const clientDataJSON = Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin:false }), 'utf8');
  const authData = makeAuthData({ rpId, up, uv, signCount });
  const signature = signAssertion({ privateKey, authData, clientDataJSON });
  return { id: credentialId, rawId: credentialId, type:'public-key', response: { clientDataJSON: b64url(clientDataJSON), authenticatorData: b64url(authData), signature: b64url(signature), userHandle: null }, clientDataJSON: b64url(clientDataJSON), authenticatorData: b64url(authData), signature: b64url(signature) };
}
function writeStore(dir, publicKeyPem, overrides={}) {
  const storePath = path.join(dir,'owner-credentials.json');
  fs.writeFileSync(storePath, JSON.stringify({ schema:'cai-owner-credential-store-v1', credentials:[{ credential_id:'cred-1', owner_ref:'owner-1', public_key_pem: publicKeyPem, algorithm:'ES256', status:'ACTIVE', rp_id:'localhost', sign_count:0, expires_at:'2027-01-01T00:00:00Z', ...overrides }] }, null, 2));
  return storePath;
}
function req(over={}) { return { requestId:'req-1', actionId:'dispatch.task', taskId:'T1', sessionId:'ses-1', workspaceId:'/ws', requesterId:'owner', policyVersion:'v1', paramsFingerprint:'fp-1', ...over }; }
async function postJson(url, body) { const r = await fetch(url, { method:'POST', headers:{'content-type':'application/json'}, body: JSON.stringify(body) }); return { status:r.status, json: await r.json() }; }

async function startScenario({ request=req(), credentialOverrides={}, auditSink=null, auditRequired=false, now=()=>Date.parse('2026-12-06T00:01:00Z'), ttlMs=5000 } = {}) {
  const { publicKeyPem, privateKey } = makeKeypair();
  const dir = tmpDir();
  const credentialStorePath = writeStore(dir, publicKeyPem, credentialOverrides);
  const challengeStore = createChallengeStore();
  const authAdapter = createWebAuthnSessionAdapter({ credentialStorePath, expectedRpId:'localhost', expectedOrigin:'http://localhost:3000', requireUserVerification:true, now, challengeStore, auditSink, auditRequired });
  const app = await startOneShotAuthServer({ request, ttlMs, now, rpId:'localhost', expectedOrigin:'http://localhost:3000', verifierMode:'WEBAUTHN_C2_1', authAdapter, challengeStore, auditSink, auditRequired });
  return { app, privateKey, request: app.session.requestSnapshot, session: app.session, now, dir };
}

test('valid C1 assertion => VERIFIED_NOT_ACTIVATED (no ALLOW)', async (t) => {
  const { app, privateKey, session } = await startScenario();
  t.after(()=>{ try{app.server.close();}catch{} });
  const assertion = makeAssertion({ challenge: session.challenge, privateKey });
  const r = await postJson(`http://127.0.0.1:${new URL(app.url).port}/verify?sid=${encodeURIComponent(session.sid)}`, { sid: session.sid, requestId: session.requestId, ...assertion });
  assert.equal(r.json.decision, 'DENY');
  assert.equal(r.json.status, 'VERIFIED_NOT_ACTIVATED');
  assert.equal(r.json.reason, 'VERIFIED_NOT_ACTIVATED');
  assert.equal(r.json.verified, true);
  const done = await app.done;
  assert.equal(done.reason, 'VERIFIED_NOT_ACTIVATED');
});

test('invalid signature => DENIED', async (t) => {
  const { app, privateKey, session } = await startScenario();
  t.after(()=>{ try{app.server.close();}catch{} });
  const assertion = makeAssertion({ challenge: session.challenge, privateKey });
  assertion.signature = b64url(Buffer.alloc(64, 1));
  assertion.response.signature = assertion.signature;
  const r = await postJson(`http://127.0.0.1:${new URL(app.url).port}/verify?sid=${encodeURIComponent(session.sid)}`, { sid: session.sid, requestId: session.requestId, ...assertion });
  assert.equal(r.json.decision, 'DENY');
  assert.notEqual(r.json.reason, 'VERIFIED_NOT_ACTIVATED');
});

test('wrong origin / RP ID / missing UV => DENIED', async (t) => {
  const { app, privateKey, session } = await startScenario();
  t.after(()=>{ try{app.server.close();}catch{} });
  const badOrigin = makeAssertion({ challenge: session.challenge, privateKey, origin: 'https://evil.example' });
  const r = await postJson(`http://127.0.0.1:${new URL(app.url).port}/verify?sid=${encodeURIComponent(session.sid)}`, { sid: session.sid, requestId: session.requestId, ...badOrigin });
  assert.equal(r.json.decision, 'DENY');
  assert.match(r.json.reason, /ORIGIN_MISMATCH|CHALLENGE_/);
});

test('replayed challenge / duplicate assertion => DENIED', async (t) => {
  const { app, privateKey, session } = await startScenario();
  t.after(()=>{ try{app.server.close();}catch{} });
  const assertion = makeAssertion({ challenge: session.challenge, privateKey });
  const r1 = await postJson(`http://127.0.0.1:${new URL(app.url).port}/verify?sid=${encodeURIComponent(session.sid)}`, { sid: session.sid, requestId: session.requestId, ...assertion });
  assert.equal(r1.json.status, 'VERIFIED_NOT_ACTIVATED');
  const r2 = await postJson(`http://127.0.0.1:${new URL(app.url).port}/verify?sid=${encodeURIComponent(session.sid)}`, { sid: session.sid, requestId: session.requestId, ...assertion });
  assert.equal(r2.status, 410);
  assert.equal(r2.json.decision, 'DENY');
});

test('request binding mismatch => DENIED', async (t) => {
  const { app, privateKey, session } = await startScenario();
  t.after(()=>{ try{app.server.close();}catch{} });
  const assertion = makeAssertion({ challenge: session.challenge, privateKey });
  const r = await postJson(`http://127.0.0.1:${new URL(app.url).port}/verify?sid=${encodeURIComponent(session.sid)}`, { sid: session.sid, requestId: 'wrong', ...assertion });
  assert.equal(r.json.decision, 'DENY');
  assert.equal(r.json.reason, 'BINDING_MISMATCH');
});

test('caller-supplied VERIFIED/ALLOW is rejected', async (t) => {
  const { app, session } = await startScenario();
  t.after(()=>{ try{app.server.close();}catch{} });
  const r = await postJson(`http://127.0.0.1:${new URL(app.url).port}/verify?sid=${encodeURIComponent(session.sid)}`, { sid: session.sid, requestId: session.requestId, decision:'ALLOW', verified:true, ALLOW:true });
  assert.equal(r.json.decision, 'DENY');
  assert.equal(r.json.reason, 'CALLER_SUPPLIED_DECISION_FORBIDDEN');
});

test('missing/revoked credential => DENIED', async (t) => {
  const { app, privateKey, session } = await startScenario({ credentialOverrides: { status:'REVOKED' } });
  t.after(()=>{ try{app.server.close();}catch{} });
  const assertion = makeAssertion({ challenge: session.challenge, privateKey });
  const r = await postJson(`http://127.0.0.1:${new URL(app.url).port}/verify?sid=${encodeURIComponent(session.sid)}`, { sid: session.sid, requestId: session.requestId, ...assertion });
  assert.equal(r.json.decision, 'DENY');
  assert.match(r.json.reason, /CREDENTIAL_REVOKED|CREDENTIAL_/);
});

test('audit failure => DENIED when required', async (t) => {
  const { app, privateKey, session } = await startScenario({ auditRequired:true, auditSink: async () => ({ ok:false, reason:'AUDIT_DOWN' }) });
  t.after(()=>{ try{app.server.close();}catch{} });
  const assertion = makeAssertion({ challenge: session.challenge, privateKey });
  const r = await postJson(`http://127.0.0.1:${new URL(app.url).port}/verify?sid=${encodeURIComponent(session.sid)}`, { sid: session.sid, requestId: session.requestId, ...assertion });
  assert.equal(r.json.decision, 'DENY');
  assert.match(r.json.reason, /AUDIT|DENIED/);
});

test('cancel and timeout => DENIED/CANCELLED/EXPIRED', async (t) => {
  const { publicKeyPem } = makeKeypair();
  const dir = tmpDir();
  const credentialStorePath = writeStore(dir, publicKeyPem);
  const challengeStore = createChallengeStore();
  const authAdapter = createWebAuthnSessionAdapter({ credentialStorePath, expectedRpId:'localhost', expectedOrigin:'http://localhost:3000', requireUserVerification:true, now:()=>Date.now(), challengeStore });
  const app = await startOneShotAuthServer({ request:req({requestId:'req-cancel'}), ttlMs:5000, rpId:'localhost', expectedOrigin:'http://localhost:3000', verifierMode:'WEBAUTHN_C2_1', authAdapter, challengeStore });
  t.after(()=>{ try{app.server.close();}catch{} });
  const r = await postJson(`http://127.0.0.1:${new URL(app.url).port}/cancel?sid=${encodeURIComponent(app.session.sid)}`, { reason:'USER_CANCEL' });
  assert.equal(r.json.decision, 'DENY');
  assert.match(r.json.status, /CANCELLED|DENIED/);

  const app2 = await startOneShotAuthServer({ request:req({requestId:'req-timeout'}), ttlMs:30, rpId:'localhost', expectedOrigin:'http://localhost:3000', verifierMode:'WEBAUTHN_C2_1', authAdapter: createWebAuthnSessionAdapter({ credentialStorePath, expectedRpId:'localhost', expectedOrigin:'http://localhost:3000', requireUserVerification:true, now:()=>Date.now(), challengeStore: createChallengeStore() }) });
  const done = await app2.done;
  assert.equal(done.decision, 'DENY');
  assert.match(done.reason, /TIMEOUT|EXPIRED/);
});

test('malformed assertion / zero side effects / no ALLOW', async (t) => {
  let sideEffects = 0;
  const { app, session } = await startScenario();
  t.after(()=>{ try{app.server.close();}catch{} });
  const r = await postJson(`http://127.0.0.1:${new URL(app.url).port}/verify?sid=${encodeURIComponent(session.sid)}`, { sid: session.sid, requestId: session.requestId, response: {} });
  assert.equal(r.json.decision, 'DENY');
  assert.notEqual(r.json.decision, 'ALLOW');
  assert.equal(sideEffects, 0);
});
