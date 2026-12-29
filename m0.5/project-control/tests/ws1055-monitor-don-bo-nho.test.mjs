// WS1055: monitor chinh ranh lau thi don cache + GC, RAM khong tang dan.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createMonitorServer, monitorIdleTrimMs, staticPage, trimMonitorMemory }
  from '../../../tools/cai-monitor/cai-monitor.mjs';

test('WS1055 han don mac dinh 1 phut (WS1070), ghi de bang bien moi truong', () => {
  assert.equal(monitorIdleTrimMs({}), 60000);
  assert.equal(monitorIdleTrimMs({ CAI_MONITOR_IDLE_TRIM_MS: '2000' }), 2000);
  assert.equal(monitorIdleTrimMs({ CAI_MONITOR_IDLE_TRIM_MS: '0' }), 0);
  assert.equal(monitorIdleTrimMs({ CAI_MONITOR_IDLE_TRIM_MS: 'abc' }), 0);
  assert.equal(monitorIdleTrimMs({ CAI_MONITOR_IDLE_TRIM_MS: '500' }), 0);
});

test('WS1055 don cache trang tinh va goi GC, loi GC khong sap', () => {
  staticPage('ws1055-probe', () => '<p>probe</p>');
  let gcCalls = 0;
  const out = trimMonitorMemory(() => { gcCalls += 1; });
  assert.ok(out.staticPages >= 1); assert.equal(out.gcRan, true); assert.ok(gcCalls >= 1); // WS1058 don lap lai khi ranh
  const out2 = trimMonitorMemory(() => { throw new Error('gc loi'); });
  assert.equal(out2.gcRan, false);
  assert.equal(trimMonitorMemory(null).gcRan, false);
});

test('WS1055 server ranh du han thi tu don mot lan', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cai-ws1055-'));
  let gcCalls = 0;
  const server = createMonitorServer(root, { idleTrimMs: 1000, gcImpl: () => { gcCalls += 1; } });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const port = server.address().port;
    const res = await fetch(`http://127.0.0.1:${port}/bat-dau`);
    assert.equal(res.status, 200); await res.text();
    const deadline = Date.now() + 5000;
    while (gcCalls === 0 && Date.now() < deadline) await new Promise((r) => setTimeout(r, 200));
    assert.equal(gcCalls, 1);
  } finally {
    await new Promise((r) => server.close(r));
    fs.rmSync(root, { recursive: true, force: true });
  }
});
