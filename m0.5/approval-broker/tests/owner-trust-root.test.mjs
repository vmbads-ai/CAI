import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import * as trustRootApi from '../src/owner-trust-root.mjs';
import * as grantContractApi from '../src/owner-grant-contract.mjs';
import {
  parseStrictJson,
  canonicalBytes,
  sha256Hex,
  normalizeFingerprint,
  computeSpkiFingerprintSha256,
  parseAndVerifyTrustRoot,
} from '../src/owner-trust-root.mjs';
import { parseAndVerifyGrantEnvelope } from '../src/owner-grant-contract.mjs';

function makeKeypair() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const publicPem = publicKey.export({ type: 'spki', format: 'pem' });
  const spkiDer = publicKey.export({ type: 'spki', format: 'der' });
  const fp = crypto.createHash('sha256').update(spkiDer).digest('hex');
  return { publicKey, privateKey, publicPem, spkiDer, fp };
}

function trustRootObj(publicPem, fp, overrides = {}) {
  return {
    schema: 'cai-owner-trust-root-v1',
    version: 1,
    trust_root_id: 'tr1',
    key_id: 'k1',
    algorithm: 'Ed25519',
    public_key_pem: publicPem,
    fingerprint_sha256: fp,
    status: 'ACTIVE',
    not_before: '2020-01-01T00:00:00Z',
    expires_at: null,
    revoked_at: null,
    ...overrides,
  };
}

function verifyTR(obj, opts = {}) {
  return parseAndVerifyTrustRoot(Buffer.from(JSON.stringify(obj)), opts);
}

test('computeSpkiFingerprintSha256 matches DER SPKI sha256', () => {
  const { publicPem, fp } = makeKeypair();
  assert.equal(computeSpkiFingerprintSha256(publicPem), fp);
});

test('normalizeFingerprint accepts lowercase hex', () => {
  const { fp } = makeKeypair();
  assert.equal(normalizeFingerprint(fp), fp);
  assert.equal(normalizeFingerprint('SHA256:' + fp.toUpperCase()), fp);
});

test('TRUST_ROOT_VALID for valid active record', () => {
  const { publicPem, fp } = makeKeypair();
  const obj = trustRootObj(publicPem, fp);
  const res = verifyTR(obj, { nowMs: Date.parse('2026-01-01T00:00:00Z'), expectedFingerprint: fp });
  assert.equal(res.status, 'TRUST_ROOT_VALID');
  assert.equal(res.fingerprint_sha256, fp);
});

test('fingerprint mismatch rejected', () => {
  const { publicPem } = makeKeypair();
  const { fp: other } = makeKeypair();
  const obj = trustRootObj(publicPem, other);
  const res = verifyTR(obj, { nowMs: Date.parse('2026-01-01T00:00:00Z') });
  assert.equal(res.status, 'INVALID');
  assert.equal(res.reason, 'FINGERPRINT_MISMATCH');
});

test('private key material rejected', () => {
  const { privateKey } = crypto.generateKeyPairSync('ed25519');
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' });
  const { fp } = makeKeypair();
  const obj = trustRootObj(pem, fp);
  const res = verifyTR(obj, { nowMs: Date.parse('2026-01-01T00:00:00Z') });
  assert.equal(res.status, 'INVALID');
});

test('revoked/expired/not_before blocked', () => {
  const { publicPem, fp } = makeKeypair();
  const base = trustRootObj(publicPem, fp);
  assert.equal(verifyTR({ ...base, status: 'REVOKED' }, { nowMs: Date.parse('2026-01-01T00:00:00Z') }).status, 'BLOCKED');
  assert.equal(verifyTR({ ...base, expires_at: '2021-01-01T00:00:00Z' }, { nowMs: Date.parse('2026-01-01T00:00:00Z') }).status, 'BLOCKED');
  assert.equal(verifyTR({ ...base, not_before: '2030-01-01T00:00:00Z' }, { nowMs: Date.parse('2026-01-01T00:00:00Z') }).status, 'BLOCKED');
});

test('parseAndVerifyTrustRoot parses strict JSON and validates', () => {
  const { publicPem, fp } = makeKeypair();
  const obj = trustRootObj(publicPem, fp);
  const bytes = Buffer.from(JSON.stringify(obj));
  const res = parseAndVerifyTrustRoot(bytes, { nowMs: Date.parse('2026-01-01T00:00:00Z'), expectedFingerprint: fp });
  assert.equal(res.status, 'TRUST_ROOT_VALID');
});

test('T-H01 missing nowMs rejected (trust root)', () => {
  const { publicPem, fp } = makeKeypair();
  const obj = trustRootObj(publicPem, fp);
  const res = parseAndVerifyTrustRoot(Buffer.from(JSON.stringify(obj)), { expectedFingerprint: fp });
  assert.equal(res.status, 'BLOCKED');
  assert.equal(res.reason, 'CLOCK_TIME_REQUIRED');
});

test('T-H02 non-finite/non-integer nowMs rejected', () => {
  const { publicPem, fp } = makeKeypair();
  const obj = trustRootObj(publicPem, fp);
  for (const bad of [NaN, Infinity, -Infinity, 1.2, '1700000000000']) {
    const res = parseAndVerifyTrustRoot(Buffer.from(JSON.stringify(obj)), { nowMs: bad, expectedFingerprint: fp });
    assert.equal(res.status, 'BLOCKED');
    assert.equal(res.reason, 'CLOCK_TIME_INVALID');
  }
});

test('T-H03 nowMs before not_before rejected', () => {
  const { publicPem, fp } = makeKeypair();
  const obj = trustRootObj(publicPem, fp, { not_before: '2026-01-01T00:00:00Z' });
  const res = parseAndVerifyTrustRoot(Buffer.from(JSON.stringify(obj)), { nowMs: Date.parse('2025-12-31T23:59:59Z') });
  assert.equal(res.status, 'BLOCKED');
  assert.equal(res.reason, 'NOT_BEFORE');
});

test('T-H04 nowMs at expires_at rejected', () => {
  const { publicPem, fp } = makeKeypair();
  const obj = trustRootObj(publicPem, fp, { expires_at: '2026-01-01T00:00:00Z' });
  const res = parseAndVerifyTrustRoot(Buffer.from(JSON.stringify(obj)), { nowMs: Date.parse('2026-01-01T00:00:00Z') });
  assert.equal(res.status, 'BLOCKED');
  assert.equal(res.reason, 'EXPIRED');
});

test('T-H05 non-UTC timestamp rejected', () => {
  const { publicPem, fp } = makeKeypair();
  const obj = trustRootObj(publicPem, fp, { not_before: '2020-01-01T07:00:00+07:00' });
  const res = parseAndVerifyTrustRoot(Buffer.from(JSON.stringify(obj)), { nowMs: Date.parse('2026-01-01T00:00:00Z') });
  assert.equal(res.status, 'INVALID');
  assert.equal(res.reason, 'TIME_INVALID');
});

test('T-B01 object-verifier bypass unavailable (no public export)', () => {
  assert.equal('verifyTrustRootObject' in trustRootApi, false);
  assert.equal('verifyGrantEnvelopeObject' in trustRootApi, false);
  assert.equal('verifyTrustRootObject' in grantContractApi, false);
  assert.equal('verifyGrantEnvelopeObject' in grantContractApi, false);
  assert.equal(typeof parseAndVerifyTrustRoot, 'function');
  assert.equal(typeof parseAndVerifyGrantEnvelope, 'function');
});

test('grant signature verifies with trusted root (CONTRACT_VALID, execution not evaluated)', () => {
  const { publicPem, privateKey, fp } = makeKeypair();
  const trustRoot = { status: 'TRUST_ROOT_VALID', trust_root_id: 'tr1', key_id: 'k1', public_key_pem: publicPem, fingerprint_sha256: fp };
  const manifest = [
    { path:'m0.5/approval-broker/src/owner-trust-root.mjs', action:'CREATE', precondition:'ABSENT' },
    { path:'m0.5/approval-broker/src/owner-grant-contract.mjs', action:'CREATE', precondition:'ABSENT' },
    { path:'m0.5/approval-broker/tests/owner-trust-root.test.mjs', action:'CREATE', precondition:'ABSENT' },
    { path:'m0.5/approval-broker/tests/owner-grant-contract.test.mjs', action:'CREATE', precondition:'ABSENT' },
    { path:'m0.5/docs/G0_TRUST_ROOT_SPEC.md', action:'CREATE', precondition:'ABSENT' },
  ];
  const depHashes = [{ path:'m0.5/approval-broker/src/broker.js', sha256:'2f672d8590a8ca4439c601f253305c359273f78980783a8e32c41b5e2df04a96' }];
  const payload = {
    schema:'cai-owner-grant-payload-v1', grant_id:'g1', trust_root_id:'tr1', key_id:'k1', algorithm:'Ed25519',
    issued_at:'2026-01-01T00:00:00Z', not_before:'2026-01-01T00:00:00Z', expires_at:'2027-01-01T00:00:00Z', nonce:'abcdef0123456789',
    scope:{ workspace:'/home/user/linux-setup', phase:'G0', mode:'CREATE_ONLY', allowed_actions:['CREATE'] },
    manifest_sha256: sha256Hex(canonicalBytes(manifest)),
    manifest,
    dependency_hashes: depHashes,
    revocation_ref: null,
  };
  const payloadBytes = canonicalBytes(payload);
  const sig = crypto.sign(null, payloadBytes, privateKey);
  const envelope = {
    schema:'cai-owner-grant-envelope-v1',
    payload,
    signature:{ algorithm:'Ed25519', key_id:'k1', trust_root_id:'tr1', value_b64: sig.toString('base64') }
  };
  const res = parseAndVerifyGrantEnvelope(Buffer.from(JSON.stringify(envelope)), { trustRoot, nowMs: Date.parse('2026-06-01T00:00:00Z') });
  assert.equal(res.status, 'CONTRACT_VALID');
  assert.equal(res.signature_valid, true);
  assert.equal(res.execution_valid, false);
});

test('tampered payload fails signature', () => {
  const { publicPem, privateKey, fp } = makeKeypair();
  const trustRoot = { status: 'TRUST_ROOT_VALID', trust_root_id: 'tr1', key_id: 'k1', public_key_pem: publicPem, fingerprint_sha256: fp };
  const manifest = [{ path:'m0.5/docs/G0_TRUST_ROOT_SPEC.md', action:'CREATE', precondition:'ABSENT' }];
  const payload = { schema:'cai-owner-grant-payload-v1', grant_id:'g1', trust_root_id:'tr1', key_id:'k1', algorithm:'Ed25519', issued_at:'2026-01-01T00:00:00Z', not_before:'2026-01-01T00:00:00Z', expires_at:'2027-01-01T00:00:00Z', nonce:'abcdef0123456789', scope:{workspace:'/home/user/linux-setup',phase:'G0',mode:'CREATE_ONLY',allowed_actions:['CREATE']}, manifest_sha256: sha256Hex(canonicalBytes(manifest)), manifest, dependency_hashes:[], revocation_ref:null };
  const sig = crypto.sign(null, canonicalBytes(payload), privateKey);
  const tampered = { ...payload, grant_id:'g2' };
  const envelope = { schema:'cai-owner-grant-envelope-v1', payload: tampered, signature:{ algorithm:'Ed25519', key_id:'k1', trust_root_id:'tr1', value_b64: sig.toString('base64') } };
  const res = parseAndVerifyGrantEnvelope(Buffer.from(JSON.stringify(envelope)), { trustRoot, nowMs: Date.parse('2026-06-01T00:00:00Z') });
  assert.equal(res.status, 'INVALID');
  assert.equal(res.reason, 'SIGNATURE_INVALID');
});
