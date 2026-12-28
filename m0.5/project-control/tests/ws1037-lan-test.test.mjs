// WS1037: cong test LAN tam thoi — ma 1 lan, het han, chan API nhay cam.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createLanTestServer, isPrivateLanIp, lanTestRouteAllowed,
  parseFirewalldAllowedPorts, lanCookieHeader }
  from '../../../tools/cai-monitor/cai-lan-test.mjs';

function listen(server) {
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r(server.address().port)));
}
async function setup(t, opts = {}) {
  const upstream = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: true, host: req.headers.host, url: req.url }));
  });
  const upPort = await listen(upstream);
  const gate = createLanTestServer({ code: 'MA-TEST-1234', upstreamPort: upPort, ...opts });
  const port = await listen(gate);
  t.after(() => { gate.close(); upstream.close(); });
  return { base: `http://127.0.0.1:${port}` };
}

test('chi IP mang nha moi duoc bind/vao', () => {
  for (const ok of ['192.168.1.50', '10.0.0.5', '172.16.0.9', '172.31.255.1'])
    assert.equal(isPrivateLanIp(ok), true, ok);
  for (const no of ['8.8.8.8', '100.96.88.109', '127.0.0.1', '172.32.0.1',
    '::1', '192.168.1.999', '', null])
    assert.equal(isPrivateLanIp(no), false, String(no));
});

test('quyen test gioi han: xem+chat duoc, key/cai dat/xoa bi chan', () => {
  assert.equal(lanTestRouteAllowed('GET', '/bat-dau'), true);
  assert.equal(lanTestRouteAllowed('POST', '/api/free-task'), true);
  assert.equal(lanTestRouteAllowed('POST', '/api/voice-native/story-position'), true);
  assert.equal(lanTestRouteAllowed('POST', '/api/voice-native/story-import'), true, 'them truyen tu dien thoai');
  assert.equal(lanTestRouteAllowed('POST', '/api/voice-native/story-library'), true, 'thu vien tu dien thoai');
  for (const p of ['/api/key-entry', '/api/user-paid', '/api/sentry',
    '/api/history/delete', '/api/desktop-summon', '/api/organize',
    '/api/personality'])
    assert.equal(lanTestRouteAllowed('POST', p), false, p);
  assert.equal(lanTestRouteAllowed('GET', '/api/key-entry'), false);
});

test('khong ma/sai ma bi chan, ma dung 1 lan vao duoc, dung lai bi chan', async (t) => {
  const { base } = await setup(t);
  assert.equal((await fetch(base + '/bat-dau')).status, 401);
  assert.equal((await fetch(base + '/__lan/vao?ma=SAI')).status, 401);
  const good = await fetch(base + '/__lan/vao?ma=MA-TEST-1234', { redirect: 'manual' });
  assert.equal(good.status, 303);
  const cookie = good.headers.get('set-cookie');
  assert.match(cookie, /HttpOnly/);
  const page = await fetch(base + '/bat-dau', { headers: { cookie } });
  assert.equal((await fetch(base + '/__lan/vao?ma=MA-TEST-1234',
    { redirect: 'manual' })).status, 401, 'da vao thanh cong thi ma dung lai phai bi chan');
  assert.equal(page.status, 200);
  const body = await page.json();
  assert.match(body.host, /^127\.0\.0\.1:/, 'proxy viet lai Host loopback');
  const blocked = await fetch(base + '/api/key-entry',
    { method: 'POST', headers: { cookie } });
  assert.equal(blocked.status, 403);
  const chat = await fetch(base + '/api/free-task',
    { method: 'POST', headers: { cookie } });
  assert.equal(chat.status, 200);
});

test('them truyen qua LAN duoc, xoa sach bi chan', async (t) => {
  const { base } = await setup(t);
  const good = await fetch(base + '/__lan/vao?ma=MA-TEST-1234', { redirect: 'manual' });
  const cookie = good.headers.get('set-cookie');
  const post = (path, body) => fetch(base + path, { method: 'POST',
    headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  assert.equal((await post('/api/voice-native/story-import', { action: 'chunk' })).status, 200);
  assert.equal((await post('/api/voice-native/story-library', { action: 'add', text: 'x' })).status, 200);
  assert.equal((await post('/api/voice-native/story-library', { action: 'list' })).status, 200);
  const del = await post('/api/voice-native/story-library', { action: 'delete', id: '1' });
  assert.equal(del.status, 403);
  assert.match((await del.json()).notice, /máy tính/);
});

test('het han thi 410 va dong cong', async (t) => {
  let clock = 1000000;
  const { base } = await setup(t, { ttlMs: 60000, now: () => clock });
  const good = await fetch(base + '/__lan/vao?ma=MA-TEST-1234', { redirect: 'manual' });
  const cookie = good.headers.get('set-cookie');
  clock += 61000;
  assert.equal((await fetch(base + '/bat-dau', { headers: { cookie } })).status, 410);
});

test('WS1044 firewalld: doc cong dang mo, cookie Secure khi HTTPS, log khong lo ma', async (t) => {
  const xml = '<zone><service name="ssh"/><service name="dhcpv6-client"/>'
    + '<port port="4096" protocol="tcp"/></zone>';
  const allowed = parseFirewalldAllowedPorts(xml);
  assert.equal(allowed.has(22), true);
  assert.equal(allowed.has(4096), true);
  assert.equal(allowed.has(49381), false, 'cong 49381 khong mo -> dien thoai bi chan');
  assert.match(lanCookieHeader('a'.repeat(64), 60, true), /; Secure$/);
  assert.doesNotMatch(lanCookieHeader('a'.repeat(64), 60, false), /Secure/);
  const logs = [];
  const { base } = await setup(t, { onRequest: (r) => logs.push(r) });
  await fetch(base + '/__lan/vao?ma=MA-TEST-1234', { redirect: 'manual' });
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(logs.length, 1);
  assert.equal(logs[0].pathname, '/__lan/vao');
  assert.equal(logs[0].status, 303);
  assert.doesNotMatch(JSON.stringify(logs), /MA-TEST/, 'log khong chua ma');
});

test('WS1045 quet QR tu vao: khong o nhap ma, cookie Lax, ma chi tieu khi vao thanh cong', async (t) => {
  const { base } = await setup(t);
  // Trang cho + trang chua dang nhap: khong form/input nhap ma.
  for (const path of ['/__lan/', '/bat-dau']) {
    const html = await (await fetch(base + path)).text();
    assert.doesNotMatch(html, /<form|<input/, path + ' khong duoc co o nhap ma');
    assert.match(html, /Quét mã QR/, path + ' huong dan quet QR');
  }
  // Quet lan 1: cookie bi mat (trinh duyet khong gui lai) -> chua vao.
  const scan1 = await fetch(base + '/__lan/vao?ma=MA-TEST-1234', { redirect: 'manual' });
  assert.equal(scan1.status, 303);
  const cookie1 = scan1.headers.get('set-cookie');
  assert.match(cookie1, /SameSite=Lax/, 'Strict bi giu cookie khi mo tu app quet QR');
  assert.doesNotMatch(cookie1, /SameSite=Strict/);
  // Quet lai cung QR van duoc (ma chua tieu vi chua vao thanh cong).
  const scan2 = await fetch(base + '/__lan/vao?ma=MA-TEST-1234', { redirect: 'manual' });
  assert.equal(scan2.status, 303, 'quet lai khi chua vao thanh cong phai duoc');
  const cookie2 = scan2.headers.get('set-cookie');
  // Vao thanh cong bang phien 2 -> ma tieu, phien cho 1 bi huy.
  assert.equal((await fetch(base + '/bat-dau', { headers: { cookie: cookie2 } })).status, 200);
  assert.equal((await fetch(base + '/bat-dau', { headers: { cookie: cookie1 } })).status, 401,
    'phien cho khac bi huy sau khi mot phien vao thanh cong');
  assert.equal((await fetch(base + '/__lan/vao?ma=MA-TEST-1234',
    { redirect: 'manual' })).status, 401, 'ma da tieu sau khi vao thanh cong');
  // Phien da vao van dung tiep duoc.
  assert.equal((await fetch(base + '/bat-dau', { headers: { cookie: cookie2 } })).status, 200);
});
