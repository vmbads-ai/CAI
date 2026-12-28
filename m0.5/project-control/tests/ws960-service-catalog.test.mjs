// WS960: client danh muc dich vu cong khai cai-catalog.
// Khoa test sinh trong bo nho, khong dung khoa that; fetch gia lap.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { generateKeyPairSync, createHash, sign as edSign } from 'node:crypto';
import {
  SERVICE_CATALOG_URL, SERVICE_CATALOG_KEY_ID,
  SERVICE_CATALOG_PUBLIC_KEY_PEM, canonicalCatalogPayload,
  verifyServiceCatalog, effectiveServiceStates, refreshServiceCatalog,
  serviceCatalogStatus, setServiceUserDisabled,
} from '../product-service-catalog.mjs';
import { grantSimple } from '../product-resilience.mjs';

const NOW = Date.parse('2026-12-27T07:30:00+07:00');
const pair = generateKeyPairSync('ed25519');
const testPubPem = pair.publicKey.export({ type: 'spki', format: 'pem' });
const TEST_KEY_ID = 'cai-catalog-test';

function entry(id, over = {}) {
  return {
    id, name: `Dich vu ${id}`, kind: 'llm', signup: 'none', card: false,
    cost_class: 'FREE', data_class: 'public-filtered', limits: 'test',
    status: 'enabled', source_count: 0, sources: [], score: 100,
    reason_vi: 'test', ...over,
  };
}
function makeCatalog(over = {}, signWith = pair.privateKey) {
  const catalog = {
    schema: 'cai-catalog/1', version: 100,
    generated_at: new Date(NOW - 3600e3).toISOString(),
    expires_at: new Date(NOW + 7 * 24 * 3600e3).toISOString(),
    policy: {
      zero_payment: true, never_auto_enable_candidate: true,
      hard_gates_win: true, default_no_signup_first: true,
    },
    entries: [
      entry('free-on'),
      entry('candidate-one', { status: 'candidate', cost_class: 'UNKNOWN' }),
      entry('denied-one', { status: 'deny', cost_class: 'DENY', card: true }),
      entry('paid-sneaky', { cost_class: 'PAID' }),
      entry('card-sneaky', { card: true }),
      entry('unknown-sneaky', { cost_class: 'UNKNOWN' }),
    ],
    ...over,
  };
  const payload = canonicalCatalogPayload(catalog);
  catalog.sha256 = createHash('sha256').update(payload).digest('hex');
  catalog.signature_alg = 'ed25519';
  catalog.key_id = TEST_KEY_ID;
  catalog.signature = edSign(null, Buffer.from(payload, 'utf8'), signWith)
    .toString('base64');
  return catalog;
}
const verify = (catalog, over = {}) => verifyServiceCatalog(catalog, {
  nowMs: NOW, publicKeyPem: testPubPem, keyId: TEST_KEY_ID, ...over,
});
function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'cai-ws960-'));
}
// Quyen Don gian da cap de refresh qua cong mang/cap nhat.
function grantDir(dir) { grantSimple(dir); }
const fetchOf = (catalog, { etag = '"v1"', status = 200 } = {}) =>
  async (url, opts) => {
    assert.equal(url, SERVICE_CATALOG_URL);
    assert.equal(opts.redirect, 'error');
    return {
      ok: status === 200, status,
      headers: { get: (h) => (h === 'etag' ? etag : null) },
      text: async () => JSON.stringify(catalog),
    };
  };
const refresh = (dir, fetchImpl, over = {}) => refreshServiceCatalog({
  dir, permissionDir: dir, fetchImpl, nowMs: NOW, force: true,
  publicKeyPem: testPubPem, keyId: TEST_KEY_ID, ...over,
});

test('ws960 khoa ghim trong client la Ed25519 that, dung key_id da dang', () => {
  assert.match(SERVICE_CATALOG_PUBLIC_KEY_PEM, /BEGIN PUBLIC KEY/);
  assert.equal(SERVICE_CATALOG_KEY_ID, 'cai-catalog-ededf8f334feb3af');
  assert.equal(SERVICE_CATALOG_URL,
    'https://raw.githubusercontent.com/vmbads-ai/cai-catalog/main/catalog.json');
});

test('ws960 catalog ky dung duoc ap dung, chi enabled qua cong cung moi bat', async () => {
  const dir = tmpDir(); grantDir(dir);
  const r = await refresh(dir, fetchOf(makeCatalog()));
  assert.equal(r.ok, true, r.reason);
  assert.ok(r.status.enabled.includes("free-on"));
  const byId = Object.fromEntries(r.status.services.map((s) => [s.id, s.state]));
  assert.equal(byId['candidate-one'], 'listed-only');
  assert.equal(byId["denied-one"], undefined); // WS1028 deny an khoi danh sach chinh
  // PAID/can the/UNKNOWN du catalog ghi enabled van bi cong cung chan.
  assert.equal(byId['paid-sneaky'], 'blocked-hard-gate');
  assert.equal(byId['card-sneaky'], 'blocked-hard-gate');
  assert.equal(byId['unknown-sneaky'], 'blocked-hard-gate');
  assert.match(r.status.notice, /^Danh mục dịch vụ: đã cập nhật lúc /);
});

test('ws960 sua noi dung/chu ky/sha256 deu bi loai, giu ban tot cuoi', async () => {
  const dir = tmpDir(); grantDir(dir);
  assert.equal((await refresh(dir, fetchOf(makeCatalog()))).ok, true);
  const tampered = makeCatalog({ version: 101 });
  tampered.entries[0] = entry('free-on', { name: 'Bi sua sau khi ky' });
  let r = await refresh(dir, fetchOf(tampered));
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'CATALOG_SHA256');
  assert.equal(r.keptLastGood, true);
  assert.equal(r.status.version, 100);
  const wrongKey = generateKeyPairSync('ed25519');
  r = await refresh(dir, fetchOf(makeCatalog({ version: 101 }, wrongKey.privateKey)));
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'CATALOG_SIGNATURE');
  const unsigned = makeCatalog({ version: 101 });
  unsigned.signature_alg = 'unsigned-dev'; unsigned.signature = null;
  r = await refresh(dir, fetchOf(unsigned));
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'CATALOG_UNSIGNED');
  assert.equal(serviceCatalogStatus(dir, { nowMs: NOW }).version, 100);
});

test('ws960 het han va ha cap bi loai', () => {
  const expired = makeCatalog({
    generated_at: new Date(NOW - 8 * 24 * 3600e3).toISOString(),
    expires_at: new Date(NOW - 3600e3).toISOString(),
  });
  assert.equal(verify(expired).reason, 'CATALOG_EXPIRED');
  const old = makeCatalog({ version: 99 });
  assert.equal(verify(old, { highestSeenVersion: 100 }).reason,
    'CATALOG_DOWNGRADE');
  assert.equal(verify(makeCatalog()).ok, true);
});

test('ws960 mat mang giu ban tot cuoi, khong chan app', async () => {
  const dir = tmpDir(); grantDir(dir);
  assert.equal((await refresh(dir, fetchOf(makeCatalog()))).ok, true);
  const r = await refresh(dir, async () => { throw new Error('offline'); });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'CATALOG_NETWORK');
  assert.equal(r.keptLastGood, true);
  assert.ok(r.status.enabled.includes("free-on"));
  const fresh = tmpDir(); grantDir(fresh);
  const r2 = await refresh(fresh, async () => { throw new Error('offline'); });
  assert.equal(r2.keptLastGood, false);
  assert.match(r2.status.notice, /chưa tải được bản mới/);
});

test('ws960 nguoi dung da tat thi cap nhat khong bat lai', async () => {
  const dir = tmpDir(); grantDir(dir);
  assert.equal(setServiceUserDisabled(dir, 'free-on', true).ok, true);
  const r = await refresh(dir, fetchOf(makeCatalog()));
  assert.equal(r.ok, true);
  assert.ok(!r.status.enabled.includes("free-on"));
  assert.equal(r.status.services.find((s) => s.id === 'free-on').state,
    'off-by-user');
  // Ban moi hon van khong bat lai; nguoi dung tu bat lai moi duoc.
  const r2 = await refresh(dir, fetchOf(makeCatalog({ version: 101 })));
  assert.ok(!r2.status.enabled.includes("free-on"));
  setServiceUserDisabled(dir, 'free-on', false);
  assert.ok(serviceCatalogStatus(dir, { nowMs: NOW }).enabled.includes('free-on'));
});

test('ws960 ETag 304 va nhip 6 gio khong tai lai', async () => {
  const dir = tmpDir(); grantDir(dir);
  assert.equal((await refresh(dir, fetchOf(makeCatalog()))).ok, true);
  let seenIfNoneMatch = null;
  const r = await refresh(dir, async (url, opts) => {
    seenIfNoneMatch = opts.headers['if-none-match'];
    return { ok: false, status: 304, headers: { get: () => null },
      text: async () => '' };
  });
  assert.equal(seenIfNoneMatch, '"v1"');
  assert.equal(r.reason, 'CATALOG_NOT_MODIFIED');
  const r2 = await refreshServiceCatalog({
    dir, permissionDir: dir, nowMs: NOW + 3600e3,
    fetchImpl: async () => { throw new Error('khong duoc goi'); },
    publicKeyPem: testPubPem, keyId: TEST_KEY_ID,
  });
  assert.equal(r2.reason, 'CATALOG_FRESH');
});

test('ws960 catalog qua co/parse hong/schema sai bi loai', async () => {
  const dir = tmpDir(); grantDir(dir);
  const big = await refresh(dir, async () => ({
    ok: true, status: 200, headers: { get: () => null },
    text: async () => 'x'.repeat(600 * 1024),
  }));
  assert.equal(big.reason, 'CATALOG_OVERSIZE');
  const bad = makeCatalog(); bad.schema = 'cai-catalog/2';
  assert.equal(verify(bad).reason, 'CATALOG_SCHEMA');
  const dup = makeCatalog({
    entries: [entry('free-on'), entry('free-on')],
  });
  // WS1028: muc trung/hu bi bo rieng muc do, khong hong ca catalog.
  const dupVerdict = verify(dup);
  assert.equal(dupVerdict.ok, true);
  assert.equal(dupVerdict.entries.length, 1);
  assert.equal(dupVerdict.droppedEntries[0].reason, 'CATALOG_ENTRY_DUPLICATE');
  const states = effectiveServiceStates(makeCatalog(), []);
  assert.equal(states.filter((s) => s.enabled).length, 1);
});
