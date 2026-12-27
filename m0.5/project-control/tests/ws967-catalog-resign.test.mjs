// WS967: pipeline ky lai catalog — verify truoc/sau, ban hong giu
// ban tot cuoi, qua han van ky lai duoc neu chu ky ghim dung.
import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, createHash, sign as edSign } from 'node:crypto';
import { resignCatalog } from '../../../scripts/cai-catalog-resign.mjs';
import {
  canonicalCatalogPayload, verifyServiceCatalog,
} from '../product-service-catalog.mjs';

const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const pub = publicKey.export({ type: 'spki', format: 'pem' });
const priv = privateKey.export({ type: 'pkcs8', format: 'pem' });
const KEY_ID = 'test-key';
const T0 = Date.parse('2026-12-27T00:00:00Z');

function signedCatalog(over = {}) {
  const c = {
    schema: 'cai-catalog/1', version: 100,
    generated_at: new Date(T0).toISOString(),
    expires_at: new Date(T0 + 14 * 86400000).toISOString(),
    policy: { zero_payment: true, never_auto_enable_candidate: true, hard_gates_win: true },
    entries: [{ id: 'svc-a', name: 'A', kind: 'llm', cost_class: 'FREE', card: false, status: 'enabled' }],
    signature_alg: 'ed25519', key_id: KEY_ID, ...over,
  };
  const payload = canonicalCatalogPayload(c);
  c.sha256 = createHash('sha256').update(payload).digest('hex');
  c.signature = edSign(null, Buffer.from(payload), privateKey).toString('base64');
  return c;
}
const opts = { privateKeyPem: priv, publicKeyPem: pub, keyId: KEY_ID };

test('ky lai: version tang, han moi, verify dat', () => {
  const next = resignCatalog(signedCatalog(), { ...opts, nowMs: T0 + 86400000 });
  assert.ok(next.version > 100);
  assert.equal(Date.parse(next.expires_at), T0 + 15 * 86400000);
  assert.equal(verifyServiceCatalog(next, {
    nowMs: T0 + 86400000, highestSeenVersion: 100, publicKeyPem: pub, keyId: KEY_ID,
  }).ok, true);
});

test('WS1021 ky lai 45 ngay: han xa, entries/policy nguyen ven', () => {
  const before = signedCatalog();
  const next = resignCatalog(before, { ...opts, nowMs: T0 + 86400000, days: 45 });
  assert.equal(Date.parse(next.expires_at), T0 + 46 * 86400000);
  assert.deepEqual(next.entries, before.entries);
  assert.deepEqual(next.policy, before.policy);
  assert.equal(verifyServiceCatalog(next, {
    nowMs: T0 + 86400000, highestSeenVersion: 100, publicKeyPem: pub, keyId: KEY_ID,
  }).ok, true);
});

test('ban cu qua han nhung chu ky dung: ky lai duoc', () => {
  const next = resignCatalog(signedCatalog(), { ...opts, nowMs: T0 + 30 * 86400000 });
  assert.ok(Date.parse(next.expires_at) > T0 + 30 * 86400000);
});

test('ban cu bi sua noi dung: tu choi, khong ky', () => {
  const bad = signedCatalog();
  bad.entries[0].status = 'candidate';
  assert.throws(() => resignCatalog(bad, { ...opts, nowMs: T0 }),
    /CATALOG_CURRENT_INVALID:CATALOG_SHA256/);
});

test('ban cu khong chu ky / sai khoa: tu choi', () => {
  const unsigned = signedCatalog(); delete unsigned.signature;
  assert.throws(() => resignCatalog(unsigned, { ...opts, nowMs: T0 }),
    /CATALOG_CURRENT_INVALID/);
  const other = generateKeyPairSync('ed25519');
  assert.throws(() => resignCatalog(signedCatalog(), {
    ...opts, nowMs: T0,
    publicKeyPem: other.publicKey.export({ type: 'spki', format: 'pem' }),
  }), /CATALOG_CURRENT_INVALID:CATALOG_SIGNATURE/);
});
