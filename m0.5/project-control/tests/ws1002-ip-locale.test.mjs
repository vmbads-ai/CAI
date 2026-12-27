// WS1002: ip-api.com mac dinh quoc gia/mui gio/ngon ngu sua duoc, tat duoc,
// sua tay khong bi ghi de, khong luu IP, khong dung cho bao mat.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  loadIpLocale, saveIpLocaleSettings, refreshIpLocale, ipLocaleStatus,
  deriveLanguage, ipLocaleConfigFile,
} from '../product-ip-locale.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');
const tmpHome = () => fs.mkdtempSync(path.join(os.tmpdir(), 'cai-ws1002-'));
const okFetch = (calls) => async (url) => {
  calls.push(String(url));
  return { ok: true, json: async () => ({ status: 'success', country: 'Vietnam', countryCode: 'VN', timezone: 'Asia/Ho_Chi_Minh', query: '203.0.113.9' }) };
};

test('WS1002 do theo mang: quoc gia/mui gio/ngon ngu, khong luu IP, cache 24h', async () => {
  const home = tmpHome(); const calls = [];
  const r = await refreshIpLocale(home, { fetchImpl: okFetch(calls), now: 1_800_000_000_000 });
  assert.equal(r.ok, true);
  assert.equal(r.country, 'Vietnam');
  assert.equal(r.timezone, 'Asia/Ho_Chi_Minh');
  assert.equal(r.language, 'vi');
  assert.match(calls[0], /^http:\/\/ip-api\.com\/json\//);
  assert.doesNotMatch(calls[0], /203\.0\.113/);
  const raw = fs.readFileSync(ipLocaleConfigFile(home), 'utf8');
  assert.doesNotMatch(raw, /203\.0\.113|query/);
  const again = await refreshIpLocale(home, { fetchImpl: okFetch(calls), now: 1_800_000_000_000 + 3600_000 });
  assert.equal(again.reason, 'cache');
  assert.equal(calls.length, 1, 'cache con han khong goi lai');
});

test('WS1002 tat thi khong goi mang; sua tay khong bi do lai ghi de; bo sua tay duoc', async () => {
  const home = tmpHome(); const calls = [];
  saveIpLocaleSettings(home, { enabled: false });
  const off = await refreshIpLocale(home, { fetchImpl: okFetch(calls), force: true });
  assert.equal(off.reason, 'disabled');
  assert.equal(calls.length, 0);
  saveIpLocaleSettings(home, { enabled: true, manualFields: { country: 'Nhật Bản', countryCode: 'JP', timezone: 'Asia/Tokyo', language: 'ja' } });
  const kept = await refreshIpLocale(home, { fetchImpl: okFetch(calls), now: Date.now() + 90_000_000 });
  assert.equal(kept.reason, 'manual');
  assert.equal(loadIpLocale(home).timezone, 'Asia/Tokyo');
  assert.equal(calls.length, 0);
  saveIpLocaleSettings(home, { resetManual: true });
  assert.equal(loadIpLocale(home).manual, false);
});

test('WS1002 loi mang giu mac dinh cu; mui gio sai bi tu choi; ngon ngu suy tu ma quoc gia', async () => {
  const home = tmpHome();
  saveIpLocaleSettings(home, { manualFields: { country: 'Vietnam', countryCode: 'VN', timezone: 'Asia/Ho_Chi_Minh', language: 'vi' } });
  saveIpLocaleSettings(home, { resetManual: true });
  const fail = await refreshIpLocale(home, {
    fetchImpl: async () => { throw new Error('mat mang'); },
    now: Date.now() + 90_000_000, force: true,
  });
  assert.equal(fail.ok, false);
  assert.equal(loadIpLocale(home).country, 'Vietnam', 'loi mang khong xoa mac dinh cu');
  assert.throws(() => saveIpLocaleSettings(home, { manualFields: { timezone: 'Khong/Co' } }), /Múi giờ/);
  assert.equal(deriveLanguage('VN'), 'vi');
  assert.equal(deriveLanguage('ZZ'), '');
  assert.match(ipLocaleStatus(home).notice, /không dùng cho bảo mật|sửa tay|Đang tắt/);
});

test('WS1002 giao dien + API: o tat, o sua tay, nut do lai, canh bao khong bao mat', () => {
  const monitor = fs.readFileSync(path.join(root, 'tools/cai-monitor/cai-monitor.mjs'), 'utf8');
  for (const anchor of ['id="ipLocaleEnabled"', 'id="ipLocaleCountry"', 'id="ipLocaleTimezone"',
    'id="ipLocaleLanguage"', 'id="ipLocaleSave"', 'id="ipLocaleRefresh"', '/api/ip-locale',
    'không dùng kết quả này cho bảo mật', 'ip-api.com']) {
    assert.ok(monitor.includes(anchor), `thieu ${anchor}`);
  }
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.match(pkg.scripts['test:mvp'], /ws1002-ip-locale\.test\.mjs/);
});
