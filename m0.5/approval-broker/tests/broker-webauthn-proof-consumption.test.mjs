import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { ApprovalBroker, loadAllowlist } from '../src/broker.js';
import { createWebAuthnSessionAdapter, createChallengeStore, normalizeSessionRequest } from '../src/webauthn-session-adapter.mjs';

const NOW = Date.parse('2026-12-06T00:01:00Z');
function tmpDir() { return fs.mkdtempSync(path.join(os.tmpdir(), 'cai-ws113c23-')); }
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

async function makeBroker({ dir=tmpDir(), webAuthnAdapter=null, stateFile=null, dispatchAuditDir=null } = {}) {
  const allowlist = await loadAllowlist(new URL('../config/allowlist.json', import.meta.url));
  return ApprovalBroker.create({
    allowlist,
    logDir: path.join(dir,'log'),
    stateFile,
    lockFile: path.join(dir,'lock'),
    walFile: path.join(dir,'wal.jsonl'),
    dispatchAuditDir: dispatchAuditDir || path.join(dir,'log','dispatch-audit'),
    now: () => NOW,
    webAuthnAdapter,
  });
}

function baseRequest(over={}) {
  return {
    requestId: 'req-1',
    actionId: 'mock.create_directory',
    params: { path: '/var/lib/cai/workspaces/demo', mode: '0755' },
    reason: 'test proof',
    sessionId: 'ses-1',
    workspaceId: '/home/user/linux-setup',
    requesterId: 'owner-1',
    policyVersion: 'v1',
    paramsFingerprint: 'fp-1',
    ...over,
  };
}

function setupScenario({ request=baseRequest(), credentialOverrides={}, now=NOW, ttlMs=60_000 } = {}) {
  const { publicKeyPem, privateKey } = makeKeypair();
  const dir = tmpDir();
  const credentialStorePath = writeStore(dir, publicKeyPem, credentialOverrides);
  const challengeStore = createChallengeStore();
  const challengeValue = b64url(crypto.randomBytes(32));
  const challenge = { challengeId: 'chal-1', challengeValue };
  // register challenge for adapter using the same binding shape broker will produce
  const norm = normalizeSessionRequest({
    requestId: request.requestId,
    actionId: request.actionId,
    paramsFingerprint: request.paramsFingerprint || 'fp-1',
    workspaceId: request.workspaceId,
    sessionId: request.sessionId,
    requesterId: request.requesterId,
    policyVersion: request.policyVersion,
    issuedAt: new Date(now).toISOString(),
    expiresAt: new Date(now + ttlMs).toISOString(),
  });
  challengeStore.register({ challengeId: challenge.challengeId, requestFingerprint: norm.requestFingerprint, expiresAt: new Date(now + ttlMs).toISOString() });
  const authAdapter = createWebAuthnSessionAdapter({ credentialStorePath, expectedRpId:'localhost', expectedOrigin:'http://localhost:3000', requireUserVerification:true, now: () => now, challengeStore });
  return { dir, privateKey, challengeStore, challenge, authAdapter, request, requestFingerprint: norm.requestFingerprint, ttlMs };
}

test('valid proof + exact binding => VERIFIED_NOT_ACTIVATED (DENY, no dispatch)', async () => {
  const s = setupScenario();
  const broker = await makeBroker({ dir: s.dir, webAuthnAdapter: s.authAdapter });
  const assertion = makeAssertion({ challenge: s.challenge.challengeValue, privateKey: s.privateKey });
  const r = await broker.authorizeWebAuthnProof({ ...s.request, challenge: s.challenge, assertion, requestFingerprint: s.requestFingerprint });
  assert.equal(r.decision, 'DENY');
  assert.equal(r.reason, 'VERIFIED_NOT_ACTIVATED');
  assert.equal(r.status, 'VERIFIED_NOT_ACTIVATED');
  assert.equal(r.execution, null);
});

test('invalid signature => DENY', async () => {
  const s = setupScenario();
  const broker = await makeBroker({ dir: s.dir, webAuthnAdapter: s.authAdapter });
  const assertion = makeAssertion({ challenge: s.challenge.challengeValue, privateKey: s.privateKey });
  assertion.signature = b64url(Buffer.alloc(64, 9));
  const r = await broker.authorizeWebAuthnProof({ ...s.request, challenge: s.challenge, assertion, requestFingerprint: s.requestFingerprint });
  assert.equal(r.decision, 'DENY');
  assert.notEqual(r.reason, 'VERIFIED_NOT_ACTIVATED');
  assert.equal(r.execution, null);
});

test('expired proof/challenge => DENY', async () => {
  const s = setupScenario({ now: NOW });
  // re-register challenge with already-expired window
  const expiredStore = createChallengeStore();
  const norm = normalizeSessionRequest({
    requestId: s.request.requestId, actionId: s.request.actionId, paramsFingerprint: s.request.paramsFingerprint || 'fp-1',
    workspaceId: s.request.workspaceId, sessionId: s.request.sessionId, requesterId: s.request.requesterId, policyVersion: s.request.policyVersion,
    issuedAt: new Date(NOW - 120000).toISOString(), expiresAt: new Date(NOW - 1000).toISOString(),
  });
  expiredStore.register({ challengeId: s.challenge.challengeId, requestFingerprint: norm.requestFingerprint, expiresAt: new Date(NOW - 1000).toISOString() });
  const authAdapter = createWebAuthnSessionAdapter({ credentialStorePath: path.join(s.dir,'owner-credentials.json'), expectedRpId:'localhost', expectedOrigin:'http://localhost:3000', requireUserVerification:true, now: () => NOW, challengeStore: expiredStore });
  const broker = await makeBroker({ dir: s.dir, webAuthnAdapter: authAdapter });
  const assertion = makeAssertion({ challenge: s.challenge.challengeValue, privateKey: s.privateKey });
  const r = await broker.authorizeWebAuthnProof({ ...s.request, challenge: s.challenge, assertion, requestFingerprint: s.requestFingerprint });
  assert.equal(r.decision, 'DENY');
  assert.notEqual(r.reason, 'VERIFIED_NOT_ACTIVATED');
});

test('replayed proof => DENY (one-time consumption)', async () => {
  const s = setupScenario();
  const broker = await makeBroker({ dir: s.dir, webAuthnAdapter: s.authAdapter });
  const assertion = makeAssertion({ challenge: s.challenge.challengeValue, privateKey: s.privateKey });
  const r1 = await broker.authorizeWebAuthnProof({ ...s.request, challenge: s.challenge, assertion, requestFingerprint: s.requestFingerprint });
  assert.equal(r1.reason, 'VERIFIED_NOT_ACTIVATED');
  const r2 = await broker.authorizeWebAuthnProof({ ...s.request, challenge: s.challenge, assertion, requestFingerprint: s.requestFingerprint });
  assert.equal(r2.decision, 'DENY');
  assert.match(r2.reason, /ALREADY_USED_OR_IN_FLIGHT|REPLAY|CHALLENGE_REPLAYED/);
});

test('request binding mismatch (action/params/workspace/session/requester/policy/fingerprint) => DENY', async () => {
  const s = setupScenario();
  const broker = await makeBroker({ dir: s.dir, webAuthnAdapter: s.authAdapter });
  const assertion = makeAssertion({ challenge: s.challenge.challengeValue, privateKey: s.privateKey });
  const cases = [
    { actionId: 'mock.write_file' },
    { params: { path: '/var/lib/cai/workspaces/other', mode: '0755' } },
    { workspaceId: '/tmp/other' },
    { sessionId: 'ses-x' },
    { requesterId: 'someone-else' },
    { policyVersion: 'v2' },
  ];
  for (const c of cases) {
    const r = await broker.authorizeWebAuthnProof({ ...s.request, ...c, requestId: `req-${Object.keys(c)[0]}`, challenge: { challengeId: `chal-${Object.keys(c)[0]}`, challengeValue: s.challenge.challengeValue }, assertion, requestFingerprint: c.requestFingerprint || s.requestFingerprint });
    assert.equal(r.decision, 'DENY', JSON.stringify(c));
    assert.notEqual(r.reason, 'VERIFIED_NOT_ACTIVATED', JSON.stringify(c));
  }
});

test('revoked credential => DENY', async () => {
  const s = setupScenario({ credentialOverrides: { status: 'REVOKED' } });
  const broker = await makeBroker({ dir: s.dir, webAuthnAdapter: s.authAdapter });
  const assertion = makeAssertion({ challenge: s.challenge.challengeValue, privateKey: s.privateKey });
  const r = await broker.authorizeWebAuthnProof({ ...s.request, challenge: s.challenge, assertion, requestFingerprint: s.requestFingerprint });
  assert.equal(r.decision, 'DENY');
  assert.match(r.reason, /CREDENTIAL_REVOKED|DENIED_WEBAUTHN_PROOF_INVALID|CREDENTIAL_/);
});

test('audit integrity failure => DENY', async () => {
  const s = setupScenario();
  const dir = s.dir;
  const auditDir = path.join(dir,'log','dispatch-audit');
  fs.mkdirSync(auditDir, { recursive: true });
  fs.writeFileSync(path.join(auditDir,'dispatch-audit.jsonl'), '{"broken"\n');
  const broker = await makeBroker({ dir, webAuthnAdapter: s.authAdapter, dispatchAuditDir: auditDir });
  const assertion = makeAssertion({ challenge: s.challenge.challengeValue, privateKey: s.privateKey });
  const r = await broker.authorizeWebAuthnProof({ ...s.request, challenge: s.challenge, assertion, requestFingerprint: s.requestFingerprint });
  assert.equal(r.decision, 'DENY');
  assert.equal(r.auditIntegrityOk, false);
});

test('restart replay behavior: used proof remains denied when stateFile persists', async () => {
  const s = setupScenario();
  const stateFile = path.join(s.dir, 'state.json');
  const broker1 = await makeBroker({ dir: s.dir, webAuthnAdapter: s.authAdapter, stateFile });
  const assertion = makeAssertion({ challenge: s.challenge.challengeValue, privateKey: s.privateKey });
  const r1 = await broker1.authorizeWebAuthnProof({ ...s.request, challenge: s.challenge, assertion, requestFingerprint: s.requestFingerprint });
  assert.equal(r1.reason, 'VERIFIED_NOT_ACTIVATED');
  // restart broker (new instance, same stateFile)
  const broker2 = await makeBroker({ dir: s.dir, webAuthnAdapter: s.authAdapter, stateFile });
  const r2 = await broker2.authorizeWebAuthnProof({ ...s.request, challenge: s.challenge, assertion, requestFingerprint: s.requestFingerprint });
  assert.equal(r2.decision, 'DENY');
  assert.match(r2.reason, /ALREADY_USED_OR_IN_FLIGHT|REPLAY/);
});

test('caller-supplied VERIFIED/ALLOW/approved/decision spoofing => DENY', async () => {
  const s = setupScenario();
  const broker = await makeBroker({ dir: s.dir, webAuthnAdapter: s.authAdapter });
  const assertion = makeAssertion({ challenge: s.challenge.challengeValue, privateKey: s.privateKey });
  for (const field of ['VERIFIED','ALLOW','approved','decision','status','verified']) {
    const r = await broker.authorizeWebAuthnProof({ ...s.request, [field]: true, challenge: s.challenge, assertion, requestFingerprint: s.requestFingerprint, requestId: `req-spoof-${field}` });
    assert.equal(r.decision, 'DENY', field);
    assert.equal(r.reason, 'CALLER_SUPPLIED_DECISION_FORBIDDEN', field);
  }
});

test('zero executor/dispatch side effects', async () => {
  const s = setupScenario();
  const broker = await makeBroker({ dir: s.dir, webAuthnAdapter: s.authAdapter });
  let side = 0;
  const assertion = makeAssertion({ challenge: s.challenge.challengeValue, privateKey: s.privateKey });
  const r = await broker.authorizeWebAuthnProof({ ...s.request, challenge: s.challenge, assertion, requestFingerprint: s.requestFingerprint, executor: () => { side++; }, dispatch: () => { side++; } });
  assert.equal(r.decision, 'DENY');
  assert.equal(side, 0);
  assert.equal(r.execution, null);
});
