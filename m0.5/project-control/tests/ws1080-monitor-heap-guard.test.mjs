// WS1080: canh ap luc heap monitor khi dang dung that (trang tu goi
// lai lien tuc nen don-khi-ranh khong bao gio kich hoat; do that
// 30/12/2026 monitor sap OOM heap 62,9/64,5MB sau 17 phut dung).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createMonitorServer, monitorHeapPressureAction,
  monitorHeapGuardEnabled } from '../../../tools/cai-monitor/cai-monitor.mjs';

const MB = 1024 * 1024;
test('WS1080 quyet dinh ap luc heap: thap yen, cao don, rat cao sau don thi khoi dong lai em', () => {
  assert.equal(monitorHeapPressureAction(
    { heapUsedBytes: 30 * MB, heapLimitBytes: 64 * MB }), 'none');
  assert.equal(monitorHeapPressureAction(
    { heapUsedBytes: 50 * MB, heapLimitBytes: 64 * MB }), 'trim');
  // Rat cao nhung chua don lan nao: don truoc, chua thoat.
  assert.equal(monitorHeapPressureAction(
    { heapUsedBytes: 60 * MB, heapLimitBytes: 64 * MB }), 'trim');
  // Da don ma van rat cao, khong ai dang goi: khoi dong lai em.
  assert.equal(monitorHeapPressureAction({ heapUsedBytes: 60 * MB,
    heapLimitBytes: 64 * MB, trimmedRecently: true }), 'restart');
  // Dang co yeu cau/viec chay thi khong thoat giua chung, chi don.
  assert.equal(monitorHeapPressureAction({ heapUsedBytes: 60 * MB,
    heapLimitBytes: 64 * MB, trimmedRecently: true, activeRequests: 1 }), 'trim');
  assert.equal(monitorHeapPressureAction({ heapUsedBytes: 60 * MB,
    heapLimitBytes: 64 * MB, trimmedRecently: true, busy: true }), 'trim');
  // So lieu hong thi yen, khong sap monitor vi canh bao loi.
  assert.equal(monitorHeapPressureAction({}), 'none');
  assert.equal(monitorHeapPressureAction(
    { heapUsedBytes: NaN, heapLimitBytes: 0 }), 'none');
  assert.equal(monitorHeapGuardEnabled({}), true);
  assert.equal(monitorHeapGuardEnabled({ CAI_MONITOR_HEAP_GUARD: '0' }), false);
});

test('WS1080 heap cao lien tuc: don cache truoc, van cao thi bao khoi dong lai ma 75, trang van phuc vu', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cai-ws1080-'));
  const fired = []; let gcCount = 0;
  const server = createMonitorServer(root, {
    heapStatsImpl: () => ({ heapUsedBytes: 60 * MB, heapLimitBytes: 64 * MB }),
    heapCheckMs: 250, heapTrimCooldownMs: 1000,
    gcImpl: () => { gcCount += 1; },
    onHeapPressureRestart: (code) => fired.push(code) });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const port = server.address().port;
    const res = await fetch(`http://127.0.0.1:${port}/bat-dau`,
      { headers: { 'user-agent': 'Mozilla/5.0 (X11; Linux x86_64)' } });
    assert.equal(res.status, 200); await res.text();
    const deadline = Date.now() + 6000;
    while (fired.length === 0 && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 200));
    }
    assert.deepEqual(fired, [75]);
    assert.ok(gcCount >= 1, 'phai don cache + GC truoc khi bao khoi dong lai');
  } finally {
    await new Promise((r) => server.close(r));
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('WS1080 heap thap: khong don, khong khoi dong lai', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cai-ws1080b-'));
  const fired = []; let gcCount = 0;
  const server = createMonitorServer(root, {
    heapStatsImpl: () => ({ heapUsedBytes: 20 * MB, heapLimitBytes: 64 * MB }),
    heapCheckMs: 250, heapTrimCooldownMs: 1000,
    gcImpl: () => { gcCount += 1; },
    onHeapPressureRestart: (code) => fired.push(code) });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    await new Promise((r) => setTimeout(r, 900));
    assert.deepEqual(fired, []);
    assert.equal(gcCount, 0);
  } finally {
    await new Promise((r) => server.close(r));
    fs.rmSync(root, { recursive: true, force: true });
  }
});
