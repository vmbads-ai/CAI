import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { ApprovalBroker, loadAllowlist } from '../src/broker.js';
import { createWebAuthnSessionAdapter, createChallengeStore, normalizeSessionRequest } from '../src/webauthn-session-adapter.mjs';

// BROKER2 (CAI-GRANT-P2-WS44-BROKER2): WebAuthn WAL extension tests.
const NOW = Date.parse('2026-12-06T00:01:00Z');
function tmpDir() { return fs.mkdtempSync(path.join(os.tmpdir(), 'cai-ws44-broker2-')); }
function b64url(buf) { return Buffer.from(buf).toString('base64url'); }
function sha256(buf) { return crypto.createHash('sha256').update(buf).digest(); }
function makeKeypair() { const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' }); return { publicKeyPem: publicKey.export({ type:'spki', format:'pem' }), privateKey }; }
function makeAuthData({ rpId, up=true, uv=true, signCount=1 }) { const rpIdHash=sha256(Buffer.from(rpId,'utf8')); const flags=(up?0x01:0)|(uv?0x04:0); const counter=Buffer.alloc(4); counter.writeUInt32BE(signCount,0); return Buffer.concat([rpIdHash, Buffer.from([flags]), counter]); }
function signAssertion({ privateKey, authData, clientDataJSON }) { const payload=Buffer.concat([authData, sha256(clientDataJSON)]); const signer=crypto.createSign('SHA256'); signer.update(payload); signer.end(); return signer.sign(privateKey); }
function makeAssertion({ rpId='localhost', origin='http://localhost:3000', challenge, privateKey, credentialId='cred-1', up=true, uv=true, signCount=1 }) {
  const clientDataJSON = Buffer.from(JSON.stringify({ type:'webauthn.get', challenge, origin, crossOrigin:false }), 'utf8');
  const authData = makeAuthData({ rpId, up, uv, signCount });
  const signature = signAssertion({ privateKey, authData, clientDataJSON });
  return { id: credentialId, rawId: credentialId, type:'public-key', response:{ clientDataJSON:b64url(clientDataJSON), authenticatorData:b64url(authData), signature:b64url(signature), userHandle:null }, clientDataJSON:b64url(clientDataJSON), authenticatorData:b64url(authData), signature:b64url(signature) };
}
function writeStore(dir, publicKeyPem) {
  const storePath = path.join(dir,'owner-credentials.json');
  fs.writeFileSync(storePath, JSON.stringify({ schema:'cai-owner-credential-store-v1', credentials:[{ credential_id:'cred-1', owner_ref:'owner-1', public_key_pem:publicKeyPem, algorithm:'ES256', status:'ACTIVE', rp_id:'localhost', sign_count:0, expires_at:'2027-01-01T00:00:00Z' }] }, null, 2));
  return storePath;
}
async function makeBroker({ dir=tmpDir(), webAuthnAdapter=null, walFile=undefined } = {}) {
  const allowlist = await loadAllowlist(new URL('../config/allowlist.json', import.meta.url));
  return ApprovalBroker.create({
    allowlist,
    logDir: path.join(dir,'log'),
    lockFile: path.join(dir,'lock'),
    walFile: walFile === undefined ? path.join(dir,'wal.jsonl') : walFile,
    dispatchAuditDir: path.join(dir,'log','dispatch-audit'),
    now: () => NOW,
    webAuthnAdapter,
  });
}
function baseRequest(over={}) {
  return { requestId:'req-1', actionId:'mock.create_directory', params:{ path:'/var/lib/cai/workspaces/demo', mode:'0755' }, reason:'test proof', sessionId:'ses-1', workspaceId:'/home/user/linux-setup', requesterId:'owner-1', policyVersion:'v1', paramsFingerprint:'fp-1', ...over };
}
function setupScenario({ request=baseRequest() } = {}) {
  const { publicKeyPem, privateKey } = makeKeypair();
  const dir = tmpDir();
  const credentialStorePath = writeStore(dir, publicKeyPem);
  const challengeStore = createChallengeStore();
  const challengeValue = b64url(crypto.randomBytes(32));
  const challenge = { challengeId:'chal-1', challengeValue };
  const norm = normalizeSessionRequest({
    requestId: request.requestId, actionId: request.actionId, paramsFingerprint: request.paramsFingerprint || 'fp-1',
    workspaceId: request.workspaceId, sessionId: request.sessionId, requesterId: request.requesterId, policyVersion: request.policyVersion,
    issuedAt: new Date(NOW).toISOString(), expiresAt: new Date(NOW + 60_000).toISOString(),
  });
  challengeStore.register({ challengeId: challenge.challengeId, requestFingerprint: norm.requestFingerprint, expiresAt: new Date(NOW + 60_000).toISOString() });
  const authAdapter = createWebAuthnSessionAdapter({ credentialStorePath, expectedRpId:'localhost', expectedOrigin:'http://localhost:3000', requireUserVerification:true, now: () => NOW, challengeStore });
  return { dir, privateKey, challenge, authAdapter, request, requestFingerprint: norm.requestFingerprint };
}

test('BROKER2: walFile=null behaves as no-op for deny path (integrity true)', async () => {
  const broker = await makeBroker({ walFile: null });
  const r = await broker.authorizeWebAuthnProof({ ...baseRequest({ actionId:'not.allowed' }), challenge:null, assertion:null });
  assert.equal(r.decision, 'DENY');
  assert.equal(r.status, 'INVALID_REQUEST');
  assert.equal(r.auditIntegrityOk, true);
});

test('BROKER2: WAL BEGIN failure on deny path lowers integrity, decision/status unchanged', async () => {
  const dir = tmpDir();
  const walDir = path.join(dir,'wal-is-a-dir');
  fs.mkdirSync(walDir);
  const broker = await makeBroker({ dir, walFile: walDir });
  const r = await broker.authorizeWebAuthnProof({ ...baseRequest({ actionId:'not.allowed' }), challenge:null, assertion:null });
  assert.equal(r.decision, 'DENY');
  assert.equal(r.status, 'INVALID_REQUEST');
  assert.equal(r.auditIntegrityOk, false);
  assert.match(String(r.auditIntegrityError), /WAL_BEGIN_FAILED/);
});

test('BROKER2: valid WebAuthn proof with WAL ok stays VERIFIED_NOT_ACTIVATED, integrity true, no execution', async () => {
  const s = setupScenario();
  const broker = await makeBroker({ dir: s.dir, webAuthnAdapter: s.authAdapter });
  const assertion = makeAssertion({ challenge: s.challenge.challengeValue, privateKey: s.privateKey });
  const r = await broker.authorizeWebAuthnProof({ ...s.request, challenge: s.challenge, assertion, requestFingerprint: s.requestFingerprint });
  assert.equal(r.decision, 'DENY');
  assert.equal(r.status, 'VERIFIED_NOT_ACTIVATED');
  assert.equal(r.auditIntegrityOk, true);
  assert.equal(r.execution, null);
});

test('BROKER2: valid proof + WAL failure => AUDIT_INTEGRITY_FAIL_CLOSED (single integrity semantics)', async () => {
  const s = setupScenario();
  const walDir = path.join(s.dir,'wal-is-a-dir');
  fs.mkdirSync(walDir);
  const broker = await makeBroker({ dir: s.dir, webAuthnAdapter: s.authAdapter, walFile: walDir });
  const assertion = makeAssertion({ challenge: s.challenge.challengeValue, privateKey: s.privateKey });
  const r = await broker.authorizeWebAuthnProof({ ...s.request, challenge: s.challenge, assertion, requestFingerprint: s.requestFingerprint });
  assert.equal(r.decision, 'DENY');
  assert.equal(r.status, 'AUDIT_INTEGRITY_FAIL_CLOSED');
  assert.equal(r.auditIntegrityOk, false);
  assert.equal(r.execution, null);
});
