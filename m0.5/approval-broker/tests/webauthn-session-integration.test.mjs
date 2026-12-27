import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createWebAuthnSessionAdapter, createChallengeStore, normalizeSessionRequest } from '../src/webauthn-session-adapter.mjs';

function tmpDir() { return fs.mkdtempSync(path.join(os.tmpdir(), 'cai-ws113c21-')); }
function b64url(buf) { return Buffer.from(buf).toString('base64url'); }
function sha256(buf) { return crypto.createHash('sha256').update(buf).digest(); }

function makeKeypair() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  return { publicKeyPem: publicKey.export({ type: 'spki', format: 'pem' }), privateKey };
}
function makeAuthData({ rpId, up = true, uv = true, signCount = 1 }) {
  const rpIdHash = sha256(Buffer.from(rpId, 'utf8'));
  const flags = (up ? 0x01 : 0) | (uv ? 0x04 : 0);
  const counter = Buffer.alloc(4);
  counter.writeUInt32BE(signCount, 0);
  return Buffer.concat([rpIdHash, Buffer.from([flags]), counter]);
}
function signAssertion({ privateKey, authData, clientDataJSON }) {
  const payload = Buffer.concat([authData, sha256(clientDataJSON)]);
  const signer = crypto.createSign('SHA256');
  signer.update(payload);
  signer.end();
  return signer.sign(privateKey);
}
function makeAssertion({ rpId = 'localhost', origin = 'http://localhost:3000', challenge, privateKey, credentialId = 'cred-1', up = true, uv = true, signCount = 1 }) {
  const clientDataJSON = Buffer.from(JSON.stringify({ type: 'webauthn.get', challenge, origin, crossOrigin: false }), 'utf8');
  const authData = makeAuthData({ rpId, up, uv, signCount });
  const signature = signAssertion({ privateKey, authData, clientDataJSON });
  return { credentialId, clientDataJSON: b64url(clientDataJSON), authenticatorData: b64url(authData), signature: b64url(signature) };
}
function writeStore(dir, publicKeyPem, overrides = {}) {
  const storePath = path.join(dir, 'owner-credentials.json');
  fs.writeFileSync(storePath, JSON.stringify({ schema: 'cai-owner-credential-store-v1', credentials: [{ credential_id: 'cred-1', owner_ref: 'owner-1', public_key_pem: publicKeyPem, algorithm: 'ES256', status: 'ACTIVE', rp_id: 'localhost', sign_count: 0, expires_at: '2027-01-01T00:00:00Z', ...overrides }] }, null, 2));
  return storePath;
}
function baseRequest(overrides = {}) {
  return {
    requestId: 'req-1', actionId: 'dispatch.task', paramsFingerprint: 'fp-params', workspaceId: '/home/user/linux-setup',
    sessionId: 'ses-1', requesterId: 'owner-1', policyVersion: 'v1', issuedAt: '2026-12-06T00:00:00Z', expiresAt: '2026-12-06T00:05:00Z', ...overrides,
  };
}
function setup(overrides = {}) {
  const { publicKeyPem, privateKey } = makeKeypair();
  const dir = tmpDir();
  const credentialStorePath = writeStore(dir, publicKeyPem, overrides.credential || {});
  const challengeStore = createChallengeStore();
  const challengeValue = b64url(crypto.randomBytes(32));
  const challenge = { challengeId: 'chal-1', challengeValue, ...overrides.challenge };
  const request = baseRequest(overrides.request || {});
  const norm = normalizeSessionRequest(request);
  challengeStore.register({ challengeId: challenge.challengeId, requestFingerprint: norm.requestFingerprint, expiresAt: request.expiresAt });
  const adapter = createWebAuthnSessionAdapter({
    credentialStorePath,
    expectedRpId: 'localhost',
    expectedOrigin: 'http://localhost:3000',
    requireUserVerification: true,
    now: () => Date.parse('2026-12-06T00:01:00Z'),
    challengeStore,
    auditRequired: overrides.auditRequired || false,
    auditSink: overrides.auditSink || null,
  });
  return { privateKey, credentialStorePath, challengeStore, challenge, request, adapter, challengeValue };
}

test('valid assertion verifies with real C1 but returns DENY (NOT_ACTIVATED, no ALLOW)', async () => {
  const s = setup();
  const assertion = makeAssertion({ challenge: s.challengeValue, privateKey: s.privateKey });
  const r = await s.adapter.verifySessionAssertion({ request: s.request, challenge: s.challenge, assertion });
  assert.equal(r.ok, true);
  assert.equal(r.verified, true);
  assert.equal(r.decision, 'DENY');
  assert.equal(r.activation, false);
  assert.equal(r.reason, 'VERIFIED_NOT_ACTIVATED');
  assert.notEqual(r.decision, 'ALLOW');
});

test('replay: same challenge cannot be consumed twice (atomic/process-local)', async () => {
  const s = setup();
  const assertion = makeAssertion({ challenge: s.challengeValue, privateKey: s.privateKey });
  const r1 = await s.adapter.verifySessionAssertion({ request: s.request, challenge: s.challenge, assertion });
  assert.equal(r1.verified, true);
  const r2 = await s.adapter.verifySessionAssertion({ request: s.request, challenge: s.challenge, assertion });
  assert.equal(r2.ok, false);
  assert.equal(r2.decision, 'DENY');
  assert.equal(r2.reason, 'CHALLENGE_REPLAYED');
});

test('failed assertion consumes reserved challenge (no retry with same challenge)', async () => {
  const s = setup();
  const bad = makeAssertion({ challenge: s.challengeValue, privateKey: s.privateKey, origin: 'https://evil.example' });
  const r1 = await s.adapter.verifySessionAssertion({ request: s.request, challenge: s.challenge, assertion: bad });
  assert.equal(r1.ok, false);
  assert.equal(r1.reason, 'ORIGIN_MISMATCH');
  const good = makeAssertion({ challenge: s.challengeValue, privateKey: s.privateKey });
  const r2 = await s.adapter.verifySessionAssertion({ request: s.request, challenge: s.challenge, assertion: good });
  assert.equal(r2.ok, false);
  assert.equal(r2.reason, 'CHALLENGE_REPLAYED');
});

test('request binding mismatch is DENY', async () => {
  const s = setup();
  const assertion = makeAssertion({ challenge: s.challengeValue, privateKey: s.privateKey });
  const tampered = { ...s.request, actionId: 'dispatch.other' };
  const r = await s.adapter.verifySessionAssertion({ request: tampered, challenge: s.challenge, assertion });
  assert.equal(r.ok, false);
  assert.equal(r.decision, 'DENY');
  assert.match(r.reason, /CHALLENGE_BINDING_MISMATCH|REQUEST_BINDING/);
});

test('caller-supplied VERIFIED/ALLOW fields are rejected', async () => {
  const s = setup();
  const assertion = makeAssertion({ challenge: s.challengeValue, privateKey: s.privateKey });
  const badReq = { ...s.request, verified: true, ALLOW: true };
  const r = await s.adapter.verifySessionAssertion({ request: badReq, challenge: s.challenge, assertion });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'CALLER_SUPPLIED_DECISION_FORBIDDEN');
});

test('expired challenge/request is DENY', async () => {
  const { publicKeyPem, privateKey } = makeKeypair();
  const dir = tmpDir();
  const credentialStorePath = writeStore(dir, publicKeyPem);
  const challengeStore = createChallengeStore();
  const challengeValue = b64url(crypto.randomBytes(32));
  const request = baseRequest({ expiresAt: '2026-12-06T00:00:30Z' });
  const norm = normalizeSessionRequest(request);
  challengeStore.register({ challengeId: 'chal-exp', requestFingerprint: norm.requestFingerprint, expiresAt: request.expiresAt });
  const adapter = createWebAuthnSessionAdapter({ credentialStorePath, expectedRpId: 'localhost', expectedOrigin: 'http://localhost:3000', now: () => Date.parse('2026-12-06T00:02:00Z'), challengeStore });
  const assertion = makeAssertion({ challenge: challengeValue, privateKey });
  const r = await adapter.verifySessionAssertion({ request, challenge: { challengeId: 'chal-exp', challengeValue }, assertion });
  assert.equal(r.ok, false);
  assert.equal(r.decision, 'DENY');
  assert.match(r.reason, /CHALLENGE_EXPIRED|REQUEST_EXPIRED/);
});

test('audit failure DENY when audit is required', async () => {
  const s = setup({ auditRequired: true, auditSink: async () => ({ ok: false, reason: 'AUDIT_STORE_DOWN' }) });
  const assertion = makeAssertion({ challenge: s.challengeValue, privateKey: s.privateKey });
  const r = await s.adapter.verifySessionAssertion({ request: s.request, challenge: s.challenge, assertion });
  assert.equal(r.ok, false);
  assert.equal(r.decision, 'DENY');
  assert.match(r.reason, /AUDIT_INTEGRITY_FAIL_CLOSED|AUDIT/);
});

test('invalid signature fails closed (real C1 verifier)', async () => {
  const s = setup();
  const assertion = makeAssertion({ challenge: s.challengeValue, privateKey: s.privateKey });
  const badSig = Buffer.from(assertion.signature.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
  badSig[0] ^= 0xff;
  assertion.signature = b64url(badSig);
  const r = await s.adapter.verifySessionAssertion({ request: s.request, challenge: s.challenge, assertion });
  assert.equal(r.ok, false);
  assert.equal(r.decision, 'DENY');
});

test('missing/unknown credential store path fails closed', async () => {
  const challengeStore = createChallengeStore();
  const challengeValue = b64url(crypto.randomBytes(32));
  const request = baseRequest();
  const norm = normalizeSessionRequest(request);
  challengeStore.register({ challengeId: 'chal-x', requestFingerprint: norm.requestFingerprint, expiresAt: request.expiresAt });
  const adapter = createWebAuthnSessionAdapter({ credentialStorePath: '/tmp/no-such-cred-store.json', expectedRpId: 'localhost', expectedOrigin: 'http://localhost:3000', now: () => Date.parse('2026-12-06T00:01:00Z'), challengeStore });
  const { privateKey } = makeKeypair();
  const assertion = makeAssertion({ challenge: challengeValue, privateKey });
  const r = await adapter.verifySessionAssertion({ request, challenge: { challengeId: 'chal-x', challengeValue }, assertion });
  assert.equal(r.ok, false);
  assert.match(r.reason, /CREDENTIAL_STORE_MISSING|CREDENTIAL_/);
});

test('no private key material in results', async () => {
  const s = setup();
  const bad = makeAssertion({ challenge: s.challengeValue, privateKey: s.privateKey, origin: 'https://evil.example' });
  const r = await s.adapter.verifySessionAssertion({ request: s.request, challenge: s.challenge, assertion: bad });
  const text = JSON.stringify(r);
  assert.doesNotMatch(text, /BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY/);
});
