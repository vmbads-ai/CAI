// WS1078: kiem suc khoe tu dong khong reset dong ho ranh cua monitor
// (truoc day luot kiem theo gio cham /bat-dau lam tu khoi dong lai khi
// ranh 2 gio khong bao gio kich hoat); nguoi dung that van reset.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createMonitorServer, isMonitorHealthProbe }
  from '../../../tools/cai-monitor/cai-monitor.mjs';

test('WS1078 phan loai kiem suc khoe: GET khong trinh duyet/header, POST va trinh duyet thi khong', () => {
  assert.equal(isMonitorHealthProbe({ method: 'GET', headers: { 'user-agent': 'curl/8.0' } }), true);
  assert.equal(isMonitorHealthProbe({ method: 'GET', headers: {} }), true);
  assert.equal(isMonitorHealthProbe({ method: 'HEAD', headers: { 'user-agent': 'node' } }), true);
  assert.equal(isMonitorHealthProbe({ method: 'GET', headers: {
    'user-agent': 'Mozilla/5.0', 'x-cai-health-check': '1' } }), true);
  assert.equal(isMonitorHealthProbe({ method: 'GET', headers: { 'user-agent': 'Mozilla/5.0 (X11; Linux x86_64)' } }), false);
  assert.equal(isMonitorHealthProbe({ method: 'POST', headers: { 'user-agent': 'curl/8.0' } }), false);
  assert.equal(isMonitorHealthProbe({ method: 'POST', headers: { 'x-cai-health-check': '1' } }), false);
});

test('WS1078 kiem suc khoe lap lai van de monitor ranh tu khoi dong lai, trinh duyet thi chan', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cai-ws1078-'));
  const fired = [];
  const server = createMonitorServer(root, { idleRestartMs: 1000,
    idleRestartMinUptimeMs: 1000, onIdleRestart: (code) => fired.push(code) });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const port = server.address().port;
    // Nguoi dung that mo trang: reset dong ho ranh.
    let res = await fetch(`http://127.0.0.1:${port}/bat-dau`,
      { headers: { 'user-agent': 'Mozilla/5.0 (X11; Linux x86_64)' } });
    assert.equal(res.status, 200); await res.text();
    // Kiem suc khoe moi 300ms trong 2,4 giay: khong duoc giu monitor
    // thuc mai; qua han ranh 1 giay ke tu lan mo trang that thi bao
    // khoi dong lai ma 75 du kiem van dang cham.
    const deadline = Date.now() + 6000;
    while (fired.length === 0 && Date.now() < deadline) {
      res = await fetch(`http://127.0.0.1:${port}/bat-dau`,
        { headers: { 'user-agent': 'curl/8.0' } });
      assert.equal(res.status, 200); await res.text();
      await new Promise((r) => setTimeout(r, 300));
    }
    assert.deepEqual(fired, [75]);
  } finally {
    await new Promise((r) => server.close(r));
    fs.rmSync(root, { recursive: true, force: true });
  }
});
