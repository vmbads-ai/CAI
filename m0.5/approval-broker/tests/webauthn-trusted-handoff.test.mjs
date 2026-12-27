import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { ApprovalBroker, loadAllowlist } from '../src/broker.js';
import { createWebAuthnSessionAdapter, createChallengeStore, normalizeSessionRequest } from '../src/webauthn-session-adapter.mjs';
import { startOneShotAuthServer } from '../src/one-shot-auth-session.mjs';

const NOW = Date.parse('2026-12-06T00:01:00Z');
function tmpDir() { return fs.mkdtempSync(path.join(os.tmpdir(), 'cai-ws113c2ho-')); }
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
async function makeBroker({ dir=tmpDir(), stateFile=null } = {}) {
  const allowlist = await loadAllowlist(new URL('../config/allowlist.json', import.meta.url));
  return ApprovalBroker.create({
    allowlist,
    logDir: path.join(dir,'log'),
    stateFile,
    lockFile: path.join(dir,'lock'),
    walFile: path.join(dir,'wal.jsonl'),
    dispatchAuditDir: path.join(dir,'log','dispatch-audit'),
    now: () => NOW,
  });
}
function baseReq(over={}) {
  return { requestId:'req-1', actionId:'dispatch.task', paramsFingerprint:'fp-1', workspaceId:'/ws', sessionId:'ses-1', requesterId:'owner', policyVersion:'v1', issuedAt:'2026-12-06T00:00:00Z', expiresAt:'2026-12-06T00:05:00Z', ...over };
}
function handoffFromReq(request, over={}) {
  const norm = normalizeSessionRequest(request);
  return {
    requestId: request.requestId,
    actionId: request.actionId,
    paramsFingerprint: request.paramsFingerprint,
    workspaceId: request.workspaceId,
    sessionId: request.sessionId,
    requesterId: request.requesterId,
    policyVersion: request.policyVersion,
    issuedAt: request.issuedAt,
    expiresAt: request.expiresAt,
    challengeId: 'chal-1',
    requestFingerprint: norm.requestFingerprint,
    source: { sessionSid: 'sid-1', verifiedBy: 'c2-1-adapter' },
    credential_id: 'cred-1',
    owner_ref: 'owner-1',
    ...over,
  };
}

test('valid trusted handoff consume => DENY / VERIFIED_NOT_ACTIVATED (no ALLOW)', async () => {
  const broker = await makeBroker();
  const req = baseReq();
  const reg = await broker.registerTrustedHandoff(handoffFromReq(req));
  assert.equal(reg.ok, true);
  assert.equal(reg.reason, 'HANDOFF_REGISTERED_NOT_ACTIVATED');
  const r = await broker.consumeTrustedHandoff({ handoffId: reg.handoffId, ...req, requestFingerprint: reg.requestFingerprint, challengeId: 'chal-1' });
  assert.equal(r.decision, 'DENY');
  assert.equal(r.reason, 'VERIFIED_NOT_ACTIVATED');
  assert.equal(r.status, 'VERIFIED_NOT_ACTIVATED');
  assert.equal(r.execution, null);
});

test('unknown/expired/replayed handoff => DENY', async () => {
  const broker = await makeBroker();
  const req = baseReq();
  const unknown = await broker.consumeTrustedHandoff({ handoffId: 'nope', ...req, requestFingerprint: 'x', challengeId: 'chal-1' });
  assert.equal(unknown.reason, 'HANDOFF_UNKNOWN');

  const reg = await broker.registerTrustedHandoff(handoffFromReq(req, { expiresAt: '2026-12-06T00:00:30Z', issuedAt: '2026-12-06T00:00:00Z' }));
  assert.equal(reg.ok, false);
  assert.equal(reg.reason, 'HANDOFF_EXPIRED');

  const req2 = baseReq({ requestId: 'req-2' });
  const reg2 = await broker.registerTrustedHandoff(handoffFromReq(req2, { challengeId: 'chal-2' }));
  const r1 = await broker.consumeTrustedHandoff({ handoffId: reg2.handoffId, ...req2, requestFingerprint: reg2.requestFingerprint, challengeId: 'chal-2' });
  assert.equal(r1.reason, 'VERIFIED_NOT_ACTIVATED');
  const r2 = await broker.consumeTrustedHandoff({ handoffId: reg2.handoffId, ...req2, requestFingerprint: reg2.requestFingerprint, challengeId: 'chal-2' });
  assert.equal(r2.reason, 'HANDOFF_REPLAYED');
});

test('binding mismatch / forged caller fields => DENY', async () => {
  const broker = await makeBroker();
  const req = baseReq();
  const reg = await broker.registerTrustedHandoff(handoffFromReq(req));
  const bad = await broker.consumeTrustedHandoff({ handoffId: reg.handoffId, ...req, actionId: 'other.action', requestFingerprint: reg.requestFingerprint, challengeId: 'chal-1' });
  assert.equal(bad.reason, 'REQUEST_BINDING_MISMATCH');

  const forged = await broker.consumeTrustedHandoff({ handoffId: reg.handoffId, ...req, requestFingerprint: reg.requestFingerprint, challengeId: 'chal-1', VERIFIED: true, ALLOW: true, decision: 'ALLOW' });
  assert.equal(forged.reason, 'CALLER_SUPPLIED_DECISION_FORBIDDEN');

  const regBad = await broker.registerTrustedHandoff(handoffFromReq(baseReq({ requestId: 'req-bad' }), { decision: 'ALLOW' }));
  assert.equal(regBad.ok, false);
  assert.equal(regBad.reason, 'CALLER_SUPPLIED_DECISION_FORBIDDEN');
});

test('audit failure => no consumable successful handoff', async () => {
  const dir = tmpDir();
  const broker = await makeBroker({ dir });
  const req = baseReq();
  // corrupt dispatch audit store before registration
  const auditDir = path.join(dir,'log','dispatch-audit');
  fs.mkdirSync(auditDir, { recursive: true });
  fs.writeFileSync(path.join(auditDir,'dispatch-audit.jsonl'), '{"broken"\n');
  const reg = await broker.registerTrustedHandoff(handoffFromReq(req));
  assert.equal(reg.ok, false);
  assert.match(reg.reason, /AUDIT_INTEGRITY_FAIL_CLOSED|AUDIT/);
  // ensure nothing consumable was registered
  const consume = await broker.consumeTrustedHandoff({ handoffId: reg.handoffId || 'hof_missing', ...req, requestFingerprint: normalizeSessionRequest(req).requestFingerprint });
  assert.equal(consume.decision, 'DENY');
});

test('session verifies then registers trusted handoff server-side (no HTTP handoff endpoint)', async (t) => {
  const { publicKeyPem, privateKey } = makeKeypair();
  const dir = tmpDir();
  const credentialStorePath = writeStore(dir, publicKeyPem);
  const broker = await makeBroker({ dir });
  const request = { requestId:'req-sess', actionId:'dispatch.task', taskId:'T1', sessionId:'ses-1', workspaceId:'/ws', requesterId:'owner', policyVersion:'v1', paramsFingerprint:'fp-1' };
  const challengeStore = createChallengeStore();
  const authAdapter = createWebAuthnSessionAdapter({ credentialStorePath, expectedRpId:'localhost', expectedOrigin:'http://localhost:3000', requireUserVerification:true, now:()=>NOW, challengeStore });
  const app = await startOneShotAuthServer({ request, ttlMs:5000, now:()=>NOW, rpId:'localhost', expectedOrigin:'http://localhost:3000', verifierMode:'WEBAUTHN_C2_1', authAdapter, challengeStore, handoffBroker: broker });
  t.after(()=>{ try{app.server.close();}catch{} });
  const assertion = makeAssertion({ challenge: app.session.challenge, privateKey });
  const r = await (await fetch(`http://127.0.0.1:${new URL(app.url).port}/verify?sid=${encodeURIComponent(app.session.sid)}`, { method:'POST', headers:{'content-type':'application/json'}, body: JSON.stringify({ sid: app.session.sid, requestId: app.session.requestId, ...assertion }) })).json();
  assert.equal(r.status, 'VERIFIED_NOT_ACTIVATED');
  assert.equal(r.decision, 'DENY');
  assert.ok(r.handoffId);

  // no HTTP handoff endpoint
  const noRoute = await fetch(`http://127.0.0.1:${new URL(app.url).port}/handoff?sid=${encodeURIComponent(app.session.sid)}`);
  assert.equal(noRoute.status, 404);

  // broker consumes internal handoff
  const req = app.session.requestSnapshot;
  const consume = await broker.consumeTrustedHandoff({ handoffId: r.handoffId, ...req, requestFingerprint: app.session.requestFingerprint, challengeId: app.session.challengeId });
  assert.equal(consume.decision, 'DENY');
  assert.equal(consume.reason, 'VERIFIED_NOT_ACTIVATED');
  assert.equal(consume.execution, null);

  // replay denied
  const replay = await broker.consumeTrustedHandoff({ handoffId: r.handoffId, ...req, requestFingerprint: app.session.requestFingerprint, challengeId: app.session.challengeId });
  assert.equal(replay.reason, 'HANDOFF_REPLAYED');
});

test('zero executor/dispatch side effects', async () => {
  const broker = await makeBroker();
  const req = baseReq({ requestId: 'req-side' });
  const reg = await broker.registerTrustedHandoff(handoffFromReq(req, { challengeId: 'chal-side' }));
  let side = 0;
  const r = await broker.consumeTrustedHandoff({ handoffId: reg.handoffId, ...req, requestFingerprint: reg.requestFingerprint, challengeId: 'chal-side', executor: () => { side++; }, dispatch: () => { side++; } });
  assert.equal(r.decision, 'DENY');
  assert.equal(side, 0);
  assert.equal(r.execution, null);
});
