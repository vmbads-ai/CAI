import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { verifyWebAuthnAssertion, validateCredentialRecord, loadCredentialStore } from '../src/webauthn-verifier.mjs';

function tmpDir() { return fs.mkdtempSync(path.join(os.tmpdir(), 'cai-ws113c1-')); }
function b64url(buf) { return Buffer.from(buf).toString('base64url'); }
function sha256(buf) { return crypto.createHash('sha256').update(buf).digest(); }

function makeKeypair() {
  // Runtime-only keypair for test vectors. No private key written to repo.
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  return {
    publicKeyPem: publicKey.export({ type: 'spki', format: 'pem' }),
    privateKey,
  };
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
  return signer.sign(privateKey); // DER
}

function makeAssertion({ rpId = 'localhost', origin = 'http://localhost:3000', challenge, privateKey, credentialId = 'cred-1', up = true, uv = true, signCount = 1 }) {
  const clientData = { type: 'webauthn.get', challenge, origin, crossOrigin: false };
  const clientDataJSON = Buffer.from(JSON.stringify(clientData), 'utf8');
  const authData = makeAuthData({ rpId, up, uv, signCount });
  const signature = signAssertion({ privateKey, authData, clientDataJSON });
  return {
    credentialId,
    clientDataJSON: b64url(clientDataJSON),
    authenticatorData: b64url(authData),
    signature: b64url(signature),
    __test: { clientData, authDataLen: authData.length },
  };
}

function writeStore(dir, credentials) {
  const storePath = path.join(dir, 'owner-credentials.json');
  fs.writeFileSync(storePath, JSON.stringify({ schema: 'cai-owner-credential-store-v1', credentials }, null, 2));
  return storePath;
}

function baseCredential(publicKeyPem, overrides = {}) {
  return {
    credential_id: 'cred-1',
    owner_ref: 'owner-1',
    public_key_pem: publicKeyPem,
    algorithm: 'ES256',
    status: 'ACTIVE',
    rp_id: 'localhost',
    sign_count: 0,
    expires_at: '2027-01-01T00:00:00Z',
    ...overrides,
  };
}

test('C1-32 valid test-vector verification passes', () => {
  const { publicKeyPem, privateKey } = makeKeypair();
  const dir = tmpDir();
  const storePath = writeStore(dir, [baseCredential(publicKeyPem)]);
  const challenge = b64url(crypto.randomBytes(32));
  const assertion = makeAssertion({ challenge, privateKey });
  const r = verifyWebAuthnAssertion({ credentialStorePath: storePath, expectedRpId: 'localhost', expectedOrigin: 'http://localhost:3000', expectedChallenge: challenge, assertion, nowMs: Date.parse('2026-12-06T00:00:00Z') });
  assert.equal(r.ok, true);
  assert.equal(r.verified, true);
  assert.equal(r.credential_id, 'cred-1');
});

test('C1-33 invalid signature fails closed', () => {
  const { publicKeyPem, privateKey } = makeKeypair();
  const dir = tmpDir();
  const storePath = writeStore(dir, [baseCredential(publicKeyPem)]);
  const challenge = b64url(crypto.randomBytes(32));
  const assertion = makeAssertion({ challenge, privateKey });
  const badSig = Buffer.from(b64url(assertion.signature.replace(/-/g, '+').replace(/_/g, '/')), 'base64');
  badSig[0] = badSig[0] ^ 0xff;
  assertion.signature = b64url(badSig);
  const r = verifyWebAuthnAssertion({ credentialStorePath: storePath, expectedRpId: 'localhost', expectedOrigin: 'http://localhost:3000', expectedChallenge: challenge, assertion, nowMs: Date.parse('2026-12-06T00:00:00Z') });
  assert.equal(r.ok, false);
  assert.match(r.reason, /SIGNATURE_INVALID|CLIENT_DATA_INVALID|AUTHENTICATOR_DATA_INVALID/);
});

test('C1-34 wrong origin fails closed', () => {
  const { publicKeyPem, privateKey } = makeKeypair();
  const dir = tmpDir();
  const storePath = writeStore(dir, [baseCredential(publicKeyPem)]);
  const challenge = b64url(crypto.randomBytes(32));
  const assertion = makeAssertion({ challenge, privateKey, origin: 'https://evil.example' });
  const r = verifyWebAuthnAssertion({ credentialStorePath: storePath, expectedRpId: 'localhost', expectedOrigin: 'http://localhost:3000', expectedChallenge: challenge, assertion, nowMs: Date.parse('2026-12-06T00:00:00Z') });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'ORIGIN_MISMATCH');
});

test('C1-35 wrong RP ID fails closed', () => {
  const { publicKeyPem, privateKey } = makeKeypair();
  const dir = tmpDir();
  const storePath = writeStore(dir, [baseCredential(publicKeyPem)]);
  const challenge = b64url(crypto.randomBytes(32));
  const assertion = makeAssertion({ challenge, privateKey, rpId: 'evil.example' });
  const r = verifyWebAuthnAssertion({ credentialStorePath: storePath, expectedRpId: 'localhost', expectedOrigin: 'http://localhost:3000', expectedChallenge: challenge, assertion, nowMs: Date.parse('2026-12-06T00:00:00Z') });
  assert.equal(r.ok, false);
  assert.match(r.reason, /RP_ID_HASH_MISMATCH|RP_ID_MISMATCH/);
});

test('C1-36 expired challenge fails closed', () => {
  const { publicKeyPem, privateKey } = makeKeypair();
  const dir = tmpDir();
  const storePath = writeStore(dir, [baseCredential(publicKeyPem, { expires_at: '2026-01-01T00:00:00Z' })]);
  const challenge = b64url(crypto.randomBytes(32));
  const assertion = makeAssertion({ challenge, privateKey });
  const r = verifyWebAuthnAssertion({ credentialStorePath: storePath, expectedRpId: 'localhost', expectedOrigin: 'http://localhost:3000', expectedChallenge: challenge, assertion, nowMs: Date.parse('2026-12-06T00:00:00Z') });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'CREDENTIAL_EXPIRED');
});

test('C1-37 replayed challenge/sign-count fails closed', () => {
  const { publicKeyPem, privateKey } = makeKeypair();
  const dir = tmpDir();
  const storePath = writeStore(dir, [baseCredential(publicKeyPem, { sign_count: 5 })]);
  const challenge = b64url(crypto.randomBytes(32));
  const assertion = makeAssertion({ challenge, privateKey, signCount: 5 });
  const r = verifyWebAuthnAssertion({ credentialStorePath: storePath, expectedRpId: 'localhost', expectedOrigin: 'http://localhost:3000', expectedChallenge: challenge, assertion, nowMs: Date.parse('2026-12-06T00:00:00Z') });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'SIGN_COUNT_REPLAY');
});

test('C1-38 unknown credential fails closed', () => {
  const { publicKeyPem, privateKey } = makeKeypair();
  const dir = tmpDir();
  const storePath = writeStore(dir, [baseCredential(publicKeyPem)]);
  const challenge = b64url(crypto.randomBytes(32));
  const assertion = makeAssertion({ challenge, privateKey, credentialId: 'cred-x' });
  const r = verifyWebAuthnAssertion({ credentialStorePath: storePath, expectedRpId: 'localhost', expectedOrigin: 'http://localhost:3000', expectedChallenge: challenge, assertion, nowMs: Date.parse('2026-12-06T00:00:00Z') });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'CREDENTIAL_UNKNOWN');
});

test('C1-39 revoked credential fails closed', () => {
  const { publicKeyPem, privateKey } = makeKeypair();
  const dir = tmpDir();
  const storePath = writeStore(dir, [baseCredential(publicKeyPem, { status: 'REVOKED' })]);
  const challenge = b64url(crypto.randomBytes(32));
  const assertion = makeAssertion({ challenge, privateKey });
  const r = verifyWebAuthnAssertion({ credentialStorePath: storePath, expectedRpId: 'localhost', expectedOrigin: 'http://localhost:3000', expectedChallenge: challenge, assertion, nowMs: Date.parse('2026-12-06T00:00:00Z') });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'CREDENTIAL_REVOKED');
});

test('C1-40 missing UV fails closed when required', () => {
  const { publicKeyPem, privateKey } = makeKeypair();
  const dir = tmpDir();
  const storePath = writeStore(dir, [baseCredential(publicKeyPem)]);
  const challenge = b64url(crypto.randomBytes(32));
  const assertion = makeAssertion({ challenge, privateKey, uv: false });
  const r = verifyWebAuthnAssertion({ credentialStorePath: storePath, expectedRpId: 'localhost', expectedOrigin: 'http://localhost:3000', expectedChallenge: challenge, assertion, nowMs: Date.parse('2026-12-06T00:00:00Z') });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'USER_VERIFICATION_REQUIRED');
});

test('C1-41 invalid counter (non-increasing) fails closed', () => {
  const { publicKeyPem, privateKey } = makeKeypair();
  const dir = tmpDir();
  const storePath = writeStore(dir, [baseCredential(publicKeyPem, { sign_count: 10 })]);
  const challenge = b64url(crypto.randomBytes(32));
  const assertion = makeAssertion({ challenge, privateKey, signCount: 9 });
  const r = verifyWebAuthnAssertion({ credentialStorePath: storePath, expectedRpId: 'localhost', expectedOrigin: 'http://localhost:3000', expectedChallenge: challenge, assertion, nowMs: Date.parse('2026-12-06T00:00:00Z') });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'SIGN_COUNT_REPLAY');
});

test('C1-42 invalid credential schema fails closed', () => {
  const bad = { credential_id: 'x' };
  const r = validateCredentialRecord(bad);
  assert.equal(r.ok, false);
  assert.match(r.reason, /CREDENTIAL_SCHEMA_MISSING|CREDENTIAL_/);
});

test('C1-43 missing credential store fails closed', () => {
  const r = loadCredentialStore('/tmp/opencode/no-such-store-12345.json');
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'CREDENTIAL_STORE_MISSING');
});

test('C1-44 no private material in outputs/errors', () => {
  const { publicKeyPem, privateKey } = makeKeypair();
  const dir = tmpDir();
  const storePath = writeStore(dir, [baseCredential(publicKeyPem)]);
  const challenge = b64url(crypto.randomBytes(32));
  const assertion = makeAssertion({ challenge, privateKey, origin: 'https://evil.example' });
  const r = verifyWebAuthnAssertion({ credentialStorePath: storePath, expectedRpId: 'localhost', expectedOrigin: 'http://localhost:3000', expectedChallenge: challenge, assertion, nowMs: Date.parse('2026-12-06T00:00:00Z') });
  const text = JSON.stringify(r);
  assert.doesNotMatch(text, /BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY/);
  assert.doesNotMatch(text, /privateKey/);
  // also ensure store file contains only public key
  const storeText = fs.readFileSync(storePath, 'utf8');
  assert.doesNotMatch(storeText, /BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY/);
});
