import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { FREE_ADDON_ENTRIES, mergeAddonServices, convertUnit, qrPayload, fetchPublicAddon, ADDON_CALLS } from '../product-free-addons.mjs';
import { serviceCatalogStatus, setServiceUserDisabled, verifyServiceCatalog, canonicalCatalogPayload, refreshServiceCatalog } from '../product-service-catalog.mjs';
import { generateKeyPairSync, createHash, sign as edSign } from 'node:crypto';
import { grantSimple } from '../product-resilience.mjs';
import { evaluate, proposalDiff } from '../../../tools/cai-catalog-collector/src/collector.mjs';

test('goi1 du muc, ngoai may tat mac dinh, tren may bat san', () => {
  const ids = FREE_ADDON_ENTRIES.map((e) => e.id);
  for (const id of ['frankfurter','wikimedia','open-library','nager-date','npm-registry','pypi','local-ocr','local-qr','local-units','local-time']) assert.ok(ids.includes(id), id);
  const merged = mergeAddonServices([]);
  assert.equal(merged.find((s) => s.id === 'frankfurter').state, 'off-default');
  assert.equal(merged.find((s) => s.id === 'local-qr').state, 'on');
  assert.equal(merged.find((s) => s.id === 'usgs-earthquake').state, 'listed-only');
  assert.ok(merged.every((s) => s.categoryVi && s.dataLeavingVi && s.reviewAt));
});
test('xep lai muc cu: AI/TTS chua ro ha candidate, deny an', () => {
  const merged = mergeAddonServices([
    { id: 'kilo-anonymous', name: 'Kilo', kind: 'llm', status: 'enabled', state: 'on', signup: 'none' },
    { id: 'edge-tts', name: 'Edge', kind: 'tts', status: 'enabled', state: 'on', signup: 'none' },
    { id: 'groq', name: 'Groq', kind: 'llm', status: 'deny', state: 'denied', signup: 'account' },
  ]);
  assert.equal(merged.find((s) => s.id === 'kilo-anonymous').state, 'off-default');
  assert.equal(merged.find((s) => s.id === 'edge-tts').state, 'off-default');
  assert.ok(!merged.some((s) => s.id === 'groq'));
});
test('bat/tat nguoi dung thang va nho ben', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cai-ws1028-'));
  let st = serviceCatalogStatus(dir);
  assert.equal(st.services.find((s) => s.id === 'frankfurter').state, 'off-default');
  setServiceUserDisabled(dir, 'frankfurter', false);
  st = serviceCatalogStatus(dir);
  assert.equal(st.services.find((s) => s.id === 'frankfurter').state, 'on');
  setServiceUserDisabled(dir, 'frankfurter', true);
  assert.equal(serviceCatalogStatus(dir).services.find((s) => s.id === 'frankfurter').state, 'off-by-user');
  fs.rmSync(dir, { recursive: true, force: true });
});
test('tien ich tren may', () => {
  assert.equal(convertUnit(1, 'km', 'm'), 1000);
  assert.equal(convertUnit(100, 'c', 'f'), 212);
  assert.equal(convertUnit(1, 'km', 'kg'), null);
  assert.equal(qrPayload(' https://example.com ').ok, true);
  assert.equal(qrPayload('').ok, false);
});
test('goi cong khai: allowlist, 429 het luot, loi thuong', async () => {
  assert.equal((await fetchPublicAddon('https://evil.example/x')).ok, false);
  const quota = await fetchPublicAddon('https://api.frankfurter.dev/v2/rates', { fetchImpl: async () => ({ status: 429, ok: false, text: async () => '' }) });
  assert.equal(quota.state, 'quota');
  let seen = '';
  const ok = await ADDON_CALLS.frankfurter({ base: 'USD', quote: 'VND' }, { fetchImpl: async (u) => { seen = String(u); return { status: 200, ok: true, text: async () => '{"rate":1}' }; } });
  assert.equal(ok.ok, true); assert.match(seen, /api\.frankfurter\.dev\/v2\/rates/);
});
test('collector de xuat: khong tu nang cap/ky/phat hanh', () => {
  const cat = evaluate([], new Date('2026-12-28T00:00:00Z'));
  assert.equal(cat.entries.find((e) => e.id === 'frankfurter').status, 'enabled');
  assert.equal(cat.entries.find((e) => e.id === 'kilo-anonymous').status, 'candidate');
  assert.equal(cat.entries.find((e) => e.id === 'usgs-earthquake').status, 'candidate');
  const diff = proposalDiff({ entries: [{ id: 'x', status: 'candidate', limits: '' }] },
    { entries: [{ id: 'x', status: 'enabled', limits: '' }, { id: 'y', status: 'enabled', limits: '' }] });
  assert.equal(diff.autoPublish, false); assert.equal(diff.autoSign, false);
  assert.ok(diff.changes.some((c) => c.type === 'upgrade-blocked'));
  assert.ok(diff.changes.some((c) => c.type === 'new-candidate-only'));
});
test('man hinh co loc/danh muc/du lieu roi may', () => {
  const src = fs.readFileSync(new URL('../../../tools/cai-monitor/cai-monitor.mjs', import.meta.url), 'utf8');
  for (const t of ['Dịch vụ miễn phí','Bật khi cần. Mục gửi dữ liệu ra ngoài tắt mặc định.','Không cần đăng ký','Cần tài khoản của bạn','Dữ liệu rời máy:','mỗi 6 giờ']) assert.ok(src.includes(t), t);
});

// WS1028 du lieu hu/het han (cuoi packet 2026-12-28)
const pair2 = generateKeyPairSync('ed25519');
const pub2 = pair2.publicKey.export({ type: 'spki', format: 'pem' });
function signedCatalog(entries, over = {}) {
  const now = Date.parse('2026-12-28T00:00:00Z');
  const cat = { schema: 'cai-catalog/1', version: 200,
    generated_at: new Date(now - 3600e3).toISOString(),
    expires_at: new Date(now + 7 * 24 * 3600e3).toISOString(),
    policy: { zero_payment: true, never_auto_enable_candidate: true, hard_gates_win: true },
    entries, ...over };
  const payload = canonicalCatalogPayload(cat);
  cat.sha256 = createHash('sha256').update(payload).digest('hex');
  cat.signature_alg = 'ed25519'; cat.key_id = 'test-key';
  cat.signature = edSign(null, Buffer.from(payload, 'utf8'), pair2.privateKey).toString('base64');
  return cat;
}
const goodEntry = (id, over = {}) => ({ id, name: id, kind: 'llm', signup: 'none',
  card: false, cost_class: 'FREE', status: 'enabled', ...over });
const fetchCat = (cat) => async () => ({ ok: true, status: 200,
  headers: { get: () => null }, text: async () => JSON.stringify(cat) });
const NOW28 = Date.parse('2026-12-28T00:00:00Z');

test('ws1028 muc hu/trung bi bo rieng, muc tot van ap dung', async () => {
  const cat = signedCatalog([goodEntry('free-on'),
    goodEntry('free-on'), { id: 'BAD ID!', status: 'enabled' },
    goodEntry('broken', { status: 'weird' }), null]);
  const v = verifyServiceCatalog(cat, { nowMs: NOW28, publicKeyPem: pub2, keyId: 'test-key' });
  assert.equal(v.ok, true);
  assert.deepEqual(v.entries.map((e) => e.id), ['free-on']);
  assert.equal(v.droppedEntries.length, 4);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cai-ws1028-'));
  grantSimple(dir);
  const r = await refreshServiceCatalog({ dir, permissionDir: dir, force: true,
    nowMs: NOW28, fetchImpl: fetchCat(cat), publicKeyPem: pub2, keyId: 'test-key' });
  assert.equal(r.ok, true, r.reason);
  assert.ok(r.status.enabled.includes('free-on'));
  assert.equal(r.status.droppedEntries.length, 4);
  assert.match(r.status.notice, /bỏ 4 mục dịch vụ bị hỏng/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('ws1028 het han kiem chung tu ha chi xem, tren may van bat', () => {
  const after = Date.parse('2027-02-01T00:00:00Z'); // reviewAt 2027-01-27
  const merged = mergeAddonServices([], ['frankfurter'], after);
  const fx = merged.find((x) => x.id === 'frankfurter');
  assert.equal(fx.state, 'listed-only'); assert.equal(fx.enabled, false);
  assert.equal(fx.reviewExpired, true);
  assert.match(fx.reasonVi, /hết hạn kiểm chứng/);
  assert.equal(merged.find((x) => x.id === 'local-qr').state, 'on');
  const before = mergeAddonServices([], ['frankfurter'], NOW28);
  assert.equal(before.find((x) => x.id === 'frankfurter').state, 'on');
});

test('ws1028 catalog qua han giu de xem, ngoai may ha, tren may van dung', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cai-ws1028-'));
  grantSimple(dir);
  const cat = signedCatalog([goodEntry('free-on')]);
  const r = await refreshServiceCatalog({ dir, permissionDir: dir, force: true,
    nowMs: NOW28, fetchImpl: fetchCat(cat), publicKeyPem: pub2, keyId: 'test-key' });
  assert.equal(r.ok, true, r.reason);
  assert.ok(r.status.enabled.includes('free-on'));
  const later = NOW28 + 8 * 24 * 3600e3;
  const st = serviceCatalogStatus(dir, { nowMs: later });
  assert.equal(st.expired, true);
  assert.equal(st.services.find((x) => x.id === 'free-on').state, 'listed-only');
  assert.equal(st.services.find((x) => x.id === 'local-qr').state, 'on');
  assert.match(st.notice, /không bị xóa/);
  const soon = serviceCatalogStatus(dir, { nowMs: NOW28 + 5 * 24 * 3600e3 });
  assert.equal(soon.expiringSoon, true);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('ws1028 file cai dat hu: cach ly ban hu, khoi phuc ban sao tot', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cai-ws1028-'));
  setServiceUserDisabled(dir, 'frankfurter', true);
  setServiceUserDisabled(dir, 'frankfurter', true); // tao .bak tot
  const userFile = path.join(dir, 'service-catalog-user.json');
  fs.writeFileSync(userFile, '{hu hong');
  const st = serviceCatalogStatus(dir, { nowMs: NOW28 });
  assert.equal(st.services.find((x) => x.id === 'frankfurter').state, 'off-by-user');
  assert.ok(fs.readdirSync(dir).some((f) => f.includes('.corrupt-')));
  assert.match(st.notice, /khôi phục từ bản sao/);
  // Cache hu khong ban sao: cach ly, muc tren may van dung.
  fs.writeFileSync(path.join(dir, 'service-catalog-cache.json'), 'khong phai json');
  const st2 = serviceCatalogStatus(dir, { nowMs: NOW28 });
  assert.equal(st2.services.find((x) => x.id === 'local-qr').state, 'on');
  assert.ok(fs.readdirSync(dir).filter((f) => f.includes('.corrupt-')).length >= 2);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('ws1028 collector: han kiem chung + diff muc hu/het han', () => {
  const cat = evaluate([], new Date('2026-12-28T00:00:00Z'));
  const fx = cat.entries.find((e) => e.id === 'frankfurter');
  assert.equal(fx.verified_at, '2026-12-28');
  assert.equal(fx.review_at, '2027-01-27');
  const diff = proposalDiff(
    { entries: [{ id: 'x', status: 'enabled', limits: '' }] },
    { entries: [{ id: 'x', status: 'enabled', limits: '', review_at: '2026-01-01' },
      { status: 'enabled' }, { id: 'y', status: 'weird' }] },
    new Date('2026-12-28T00:00:00Z'));
  assert.ok(diff.changes.some((c) => c.type === 'downgrade' && c.reason === 'review-expired'));
  assert.equal(diff.changes.filter((c) => c.type === 'dropped-corrupt').length, 2);
  assert.equal(diff.autoPublish, false);
});
