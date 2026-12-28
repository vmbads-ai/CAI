// WS1037: cong test LAN tam thoi — ma 1 lan, het han, chan API nhay cam.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createLanTestServer, isPrivateLanIp, lanTestRouteAllowed }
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
  for (const p of ['/api/key-entry', '/api/user-paid', '/api/sentry',
    '/api/history/delete', '/api/desktop-summon', '/api/organize',
    '/api/voice-native/story-import', '/api/personality'])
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
  assert.equal((await fetch(base + '/__lan/vao?ma=MA-TEST-1234',
    { redirect: 'manual' })).status, 401, 'ma dung lai phai bi chan');
  const page = await fetch(base + '/bat-dau', { headers: { cookie } });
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

test('het han thi 410 va dong cong', async (t) => {
  let clock = 1000000;
  const { base } = await setup(t, { ttlMs: 60000, now: () => clock });
  const good = await fetch(base + '/__lan/vao?ma=MA-TEST-1234', { redirect: 'manual' });
  const cookie = good.headers.get('set-cookie');
  clock += 61000;
  assert.equal((await fetch(base + '/bat-dau', { headers: { cookie } })).status, 410);
});
