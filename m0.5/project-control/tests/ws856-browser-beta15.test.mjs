// WS856: trinh duyet that bam qua /bat-dau + kich ban beta kin 15 phut
// tu chay (scripts/cai-browser-beta15.mjs, Chromium profile sach cach
// ly, evidence docs/WS856-EVIDENCE.md). Test CI khong can Chromium:
// khoa hoi quy P1/P2 lo khi bam that (cap quyen khong luu/nut Chi xem
// chet, notice giong khong dau, nghe thu im lang) + harness du muc.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { API_ROUTES, createMonitorServer, renderStartHtml } from '../../../tools/cai-monitor/cai-monitor.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

async function server(t) {
  const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'cai-ws856-'));
  // root tach rieng khoi scratch du lieu nhu monitor that (guard
  // insideRepo chan ghi so quyen ben trong repo).
  const srv = createMonitorServer(path.join(tmp, 'repo'), { historyDir: path.join(tmp, 'hist'),
    resilienceDir: path.join(tmp, 'res'), personalityDir: path.join(tmp, 'pers'),
    desktopHome: tmp });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  t.after(async () => { srv.closeAllConnections?.(); srv.close();
    await fsp.rm(tmp, { recursive: true, force: true }); });
  return { tmp, base: 'http://127.0.0.1:' + srv.address().port, port: srv.address().port };
}
const post = async (base, p, body, headers = {}) => {
  const r = await fetch(base + p, { method: 'POST',
    headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
  return { status: r.status, json: await r.json().catch(() => null) };
};

test('ws856: cap quyen mot lan luu ben, chi xem/thu hoi hieu luc ngay', async (t) => {
  const { tmp, base } = await server(t);
  let r = await (await fetch(base + '/api/resilience')).json();
  assert.equal(r.permission.granted, false);
  assert.equal(r.permission.viewOnly, false);
  r = await post(base, '/api/resilience', { action: 'grant' });
  assert.equal(r.status, 200); assert.equal(r.json.ok, true);
  assert.equal(r.json.permission.granted, true);
  assert.match(r.json.notice, /Đã cấp quyền một lần/);
  assert.ok(fs.existsSync(path.join(tmp, 'res', 'quyen.json')), 'quyen phai ghi file ben');
  r = await (await fetch(base + '/api/resilience')).json();
  assert.equal(r.permission.granted, true, 'tai lai van nho da cap');
  r = await post(base, '/api/resilience', { action: 'view-only' });
  assert.equal(r.json.permission.granted, false);
  assert.equal(r.json.permission.viewOnly, true);
  assert.match(r.json.notice, /chỉ xem, không sửa/);
  r = await post(base, '/api/resilience', { action: 'grant' });
  assert.equal(r.json.permission.granted, true);
  r = await post(base, '/api/resilience', { action: 'revoke' });
  assert.equal(r.json.permission.granted, false);
  assert.match(r.json.notice, /Đã thu hồi quyền/);
  r = await post(base, '/api/resilience', { action: 'la' });
  assert.equal(r.json.ok, false); assert.equal(r.json.reason, 'ACTION_UNKNOWN');
});

test('ws856: trang la khong cap duoc quyen (cong CSRF WS855 tren route moi)', async (t) => {
  const { base, port } = await server(t);
  const evil = await post(base, '/api/resilience', { action: 'grant' },
    { origin: 'https://evil.example' });
  assert.equal(evil.status, 403);
  const crossSite = await new Promise((resolve, reject) => {
    const q = http.request({ host: '127.0.0.1', port, path: '/api/resilience', method: 'POST',
      headers: { 'content-type': 'text/plain', 'sec-fetch-site': 'cross-site' } }, (resp) => {
      resp.resume(); resp.on('end', () => resolve(resp.statusCode));
    });
    q.on('error', reject); q.end(JSON.stringify({ action: 'grant' }));
  });
  assert.equal(crossSite, 403);
  const r = await (await fetch(base + '/api/resilience')).json();
  assert.equal(r.permission.granted, false, 'trang la khong doi duoc quyen');
  assert.deepEqual(API_ROUTES['/api/resilience'], ['GET', 'POST']);
});

test('ws856: trang bat dau co nut quyen that + phan hoi nghe thu + notice co dau', () => {
  const html = renderStartHtml('linux');
  for (const id of ['agree', 'viewOnly', 'revokeConsent', 'consentMsg']) {
    assert.ok(html.includes(`id="${id}"`), 'thieu #' + id);
  }
  assert.ok(html.includes('consentPost("grant")'));
  assert.ok(html.includes('consentPost("view-only")'));
  assert.ok(html.includes('consentPost("revoke")'));
  assert.ok(html.includes('CAI đang đọc thử'), 'nghe thu phai co chu phan hoi');
  const monitor = fs.readFileSync(path.join(ROOT, 'tools/cai-monitor/cai-monitor.mjs'), 'utf8');
  assert.ok(monitor.includes('Đã xóa mẫu giọng khỏi máy.'));
  assert.ok(monitor.includes('Đã ghi mẫu giọng của bạn trên máy.'));
  assert.ok(!monitor.includes('Da xoa mau giong'), 'notice khong dau con sot');
});

test.skip('ws856: harness beta15 du muc chinh + evidence ton tai [WS959: report/evidence da loai khoi cay hien tai, con trong lich su Git]', () => {
  const harness = fs.readFileSync(path.join(ROOT, 'scripts/cai-browser-beta15.mjs'), 'utf8');
  for (const needle of ['launchPersistentContext', '#agree', '#viewOnly', '#sampleRun',
    '#freeRun', '#historyFind', '#kbFind', '#organizePreview', '#organizeUndo', '#stuck',
    '#rename', '#savePersonality', '#voicePreview', '#mic', 'Content Security Policy',
    'evil.test', 'HOST_NOT_LOOPBACK', 'consoleErrorsLegit']) {
    assert.ok(harness.includes(needle), 'harness thieu ' + needle);
  }
  const evidence = fs.readFileSync(path.join(ROOT, 'docs/WS856-EVIDENCE.md'), 'utf8');
  assert.match(evidence, /20\/20/);
  assert.match(evidence, /Chưa kiểm chứng/);
});
