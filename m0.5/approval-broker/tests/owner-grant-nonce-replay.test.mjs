import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { canonicalBytes, sha256Hex, parseAndVerifyGrantEnvelope } from '../src/owner-grant-contract.mjs';
import { ApprovalBroker } from '../src/broker.js';

const NOW = Date.parse('2026-06-01T12:00:00Z');
const WS = '/home/user/linux-setup';
const NONCE = 'abcdef0123456789';
const iso = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');

function makeKeypair() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const publicPem = publicKey.export({ type: 'spki', format: 'pem' });
  const spkiDer = publicKey.export({ type: 'spki', format: 'der' });
  const fp = crypto.createHash('sha256').update(spkiDer).digest('hex');
  return { publicKey, privateKey, publicPem, fp };
}

function trustRootBytes(kp, overrides = {}) {
  const obj = {
    schema: 'cai-owner-trust-root-v1',
    version: 1,
    trust_root_id: 'tr1',
    key_id: 'k1',
    algorithm: 'Ed25519',
    public_key_pem: kp.publicPem,
    fingerprint_sha256: kp.fp,
    status: 'ACTIVE',
    not_before: '2020-01-01T00:00:00Z',
    expires_at: null,
    revoked_at: null,
    ...overrides,
  };
  return Buffer.from(JSON.stringify(obj));
}

function grantBytes(kp, { notBeforeMs = NOW - 60_000, validityMs = 2 * 3_600_000, workspace = WS, actions = ['VERIFY'], nonce = NONCE, tamper = false } = {}) {
  const manifest = [{ path: 'm0.5/docs/G0_TRUST_ROOT_SPEC.md', action: 'CREATE', precondition: 'ABSENT' }];
  const payload = {
    schema: 'cai-owner-grant-payload-v1',
    grant_id: 'g1',
    trust_root_id: 'tr1',
    key_id: 'k1',
    algorithm: 'Ed25519',
    issued_at: iso(notBeforeMs - 60_000),
    not_before: iso(notBeforeMs),
    expires_at: iso(notBeforeMs + validityMs),
    nonce,
    scope: { workspace, phase: 'P0-2', mode: 'VERIFY_ONLY', allowed_actions: actions },
    manifest_sha256: sha256Hex(canonicalBytes(manifest)),
    manifest,
    dependency_hashes: [],
    revocation_ref: null,
  };
  const sig = crypto.sign(null, canonicalBytes(payload), kp.privateKey);
  const effective = tamper ? { ...payload, grant_id: 'g2' } : payload;
  return Buffer.from(JSON.stringify({
    schema: 'cai-owner-grant-envelope-v1',
    payload: effective,
    signature: { algorithm: 'Ed25519', key_id: 'k1', trust_root_id: 'tr1', value_b64: sig.toString('base64') },
  }));
}

function makeBroker() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'grant-verify-'));
  const broker = new ApprovalBroker({ allowlist: { actions: {} }, logDir: d, now: () => NOW });
  return { broker, d };
}

async function verify(broker, kp, env, extra = {}) {
  return broker.verifySignedGrant({
    grantBytes: env,
    trustRootBytes: trustRootBytes(kp),
    expectedWorkspace: WS,
    actionId: 'VERIFY',
    nowMs: NOW,
    expectedFingerprint: kp.fp,
    ...extra,
  });
}

test('T-G1: valid grant verifies but always DENY_NOT_ACTIVATED with fields exposed only after success', async () => {
  const kp = makeKeypair();
  const { broker } = makeBroker();
  const env = grantBytes(kp);
  const res = await verify(broker, kp, env);
  assert.equal(res.verified, true);
  assert.equal(res.ok, true);
  assert.equal(res.decision, 'DENY');
  assert.notEqual(res.decision, 'ALLOW');
  assert.equal(res.status, 'GRANT_CONTRACT_VALID_NOT_ACTIVATED');
  assert.equal(res.reason, 'GRANT_VERIFICATION_ONLY_NOT_ACTIVATED');
  assert.equal(res.execution_valid, false);
  assert.equal(res.execution, null);
  assert.equal(res.grant_id, 'g1');
  assert.equal(res.nonce, NONCE);
  assert.deepEqual(res.scope, { workspace: WS, phase: 'P0-2', mode: 'VERIFY_ONLY', allowed_actions: ['VERIFY'] });
  assert.equal(res.not_before, iso(NOW - 60_000));
  assert.equal(res.expires_at, iso(NOW - 60_000 + 2 * 3_600_000));
});

test('T-G2: contract exposes nonce/scope/validity only on CONTRACT_VALID (tamper hides them)', async () => {
  const kp = makeKeypair();
  const trustRoot = { status: 'TRUST_ROOT_VALID', trust_root_id: 'tr1', key_id: 'k1', public_key_pem: kp.publicPem, fingerprint_sha256: kp.fp };
  const ok = parseAndVerifyGrantEnvelope(grantBytes(kp), { trustRoot, nowMs: NOW });
  assert.equal(ok.status, 'CONTRACT_VALID');
  assert.equal(ok.nonce, NONCE);
  assert.equal(ok.scope.workspace, WS);
  assert.equal(ok.not_before, iso(NOW - 60_000));
  assert.equal(ok.expires_at, iso(NOW - 60_000 + 2 * 3_600_000));
  const bad = parseAndVerifyGrantEnvelope(grantBytes(kp, { tamper: true }), { trustRoot, nowMs: NOW });
  assert.equal(bad.status, 'INVALID');
  assert.equal(bad.reason, 'SIGNATURE_INVALID');
  assert.equal(bad.nonce, undefined);
  assert.equal(bad.scope, undefined);
  const { broker } = makeBroker();
  const res = await verify(broker, kp, grantBytes(kp, { tamper: true }));
  assert.equal(res.verified, false);
  assert.equal(res.decision, 'DENY');
  assert.equal(res.reason, 'GRANT_NOT_CONTRACT_VALID');
  assert.equal(res.grant_reason, 'SIGNATURE_INVALID');
});

test('T-G3: expired grant is DENY (EXPIRED)', async () => {
  const kp = makeKeypair();
  const { broker } = makeBroker();
  const res = await verify(broker, kp, grantBytes(kp, { notBeforeMs: NOW - 3_600_000, validityMs: 60_000 }));
  assert.equal(res.verified, false);
  assert.equal(res.decision, 'DENY');
  assert.equal(res.reason, 'GRANT_NOT_CONTRACT_VALID');
  assert.equal(res.grant_reason, 'EXPIRED');
});

test('T-G4: not_before in future is DENY (NOT_BEFORE)', async () => {
  const kp = makeKeypair();
  const { broker } = makeBroker();
  const res = await verify(broker, kp, grantBytes(kp, { notBeforeMs: NOW + 3_600_000, validityMs: 7_200_000 }));
  assert.equal(res.verified, false);
  assert.equal(res.decision, 'DENY');
  assert.equal(res.grant_reason, 'NOT_BEFORE');
});

test('T-G5: validity over 24h max is DENY even with valid signature', async () => {
  const kp = makeKeypair();
  const { broker } = makeBroker();
  const res = await verify(broker, kp, grantBytes(kp, { validityMs: 86_400_000 + 1_000 }));
  assert.equal(res.verified, false);
  assert.equal(res.decision, 'DENY');
  assert.equal(res.reason, 'GRANT_VALIDITY_EXCEEDS_MAX');
});

test('T-G6: validity exactly 24h passes verification (still DENY_NOT_ACTIVATED)', async () => {
  const kp = makeKeypair();
  const { broker } = makeBroker();
  const res = await verify(broker, kp, grantBytes(kp, { validityMs: 86_400_000 }));
  assert.equal(res.verified, true);
  assert.equal(res.decision, 'DENY');
  assert.equal(res.status, 'GRANT_CONTRACT_VALID_NOT_ACTIVATED');
});

test('T-G7: scope workspace mismatch is DENY (A1 bearer-workspace binding)', async () => {
  const kp = makeKeypair();
  const { broker } = makeBroker();
  const res = await verify(broker, kp, grantBytes(kp, { workspace: '/some/other/workspace' }));
  assert.equal(res.verified, false);
  assert.equal(res.decision, 'DENY');
  assert.equal(res.reason, 'GRANT_SCOPE_WORKSPACE_MISMATCH');
});

test('T-G8: action outside allowed_actions is DENY', async () => {
  const kp = makeKeypair();
  const { broker } = makeBroker();
  const res = await verify(broker, kp, grantBytes(kp), { actionId: 'DISPATCH' });
  assert.equal(res.verified, false);
  assert.equal(res.decision, 'DENY');
  assert.equal(res.reason, 'GRANT_SCOPE_ACTION_NOT_ALLOWED');
});

test('T-G9: trust-root pin mismatch and revoked root are DENY', async () => {
  const kp = makeKeypair();
  const other = makeKeypair();
  const { broker } = makeBroker();
  const pinned = await verify(broker, kp, grantBytes(kp), { expectedFingerprint: other.fp });
  assert.equal(pinned.verified, false);
  assert.equal(pinned.decision, 'DENY');
  assert.equal(pinned.reason, 'TRUST_ROOT_NOT_VALID');
  assert.equal(pinned.trust_reason, 'FINGERPRINT_PIN_MISMATCH');
  const res = await broker.verifySignedGrant({
    grantBytes: grantBytes(kp),
    trustRootBytes: trustRootBytes(kp, { status: 'REVOKED' }),
    expectedWorkspace: WS, actionId: 'VERIFY', nowMs: NOW, expectedFingerprint: kp.fp,
  });
  assert.equal(res.verified, false);
  assert.equal(res.decision, 'DENY');
  assert.equal(res.reason, 'TRUST_ROOT_NOT_VALID');
});

test('T-G10: expected-manifest mismatch is DENY', async () => {
  const kp = makeKeypair();
  const { broker } = makeBroker();
  const res = await verify(broker, kp, grantBytes(kp), {
    expectedManifest: [{ path: 'm0.5/other.mjs', action: 'CREATE', precondition: 'ABSENT' }],
  });
  assert.equal(res.verified, false);
  assert.equal(res.decision, 'DENY');
  assert.equal(res.reason, 'GRANT_NOT_CONTRACT_VALID');
  assert.equal(res.grant_reason, 'MANIFEST_MISMATCH');
});

test('T-G11: fail-closed input guards (bytes/workspace/now)', async () => {
  const kp = makeKeypair();
  const { broker } = makeBroker();
  const env = grantBytes(kp);
  const trb = trustRootBytes(kp);
  assert.equal((await broker.verifySignedGrant({ trustRootBytes: trb, expectedWorkspace: WS, nowMs: NOW })).reason, 'GRANT_INPUT_INVALID');
  assert.equal((await broker.verifySignedGrant({ grantBytes: env, trustRootBytes: trb, nowMs: NOW })).reason, 'GRANT_WORKSPACE_REQUIRED');
  assert.equal((await broker.verifySignedGrant({ grantBytes: env, trustRootBytes: trb, expectedWorkspace: WS, nowMs: NaN })).reason, 'GRANT_NOW_INVALID');
  assert.equal((await broker.verifySignedGrant({ grantBytes: env, trustRootBytes: trb, expectedWorkspace: WS, nowMs: 1.5 })).reason, 'GRANT_NOW_INVALID');
});

test('T-G12: verification consumes no nonce and mutates no broker state (D=B)', async () => {
  const kp = makeKeypair();
  const { broker, d } = makeBroker();
  const res = await verify(broker, kp, grantBytes(kp));
  assert.equal(res.verified, true);
  assert.equal(res.decision, 'DENY');
  assert.equal(res.execution, null);
  assert.equal(fs.existsSync(path.join(d, 'grant-nonce-replay.json')), false);
  assert.equal(broker.requests.size, 0);
  assert.deepEqual(fs.readdirSync(d), []);
});
