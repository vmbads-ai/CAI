// WS969: dashboard tai nguyen + sua CROSS_SITE oan localhost<->127.0.0.1.
// Khong mang/model that: fixture /proc tiem, server loopback cong tam.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createMonitorServer, monitorRequestGate, monitorGateNotice, renderHtml, renderStartHtml }
  from '../../../tools/cai-monitor/cai-monitor.mjs';
import { collectResources, freshResourceState, parseProcStat, cpuPercentBetween,
  parseMeminfo, parseNetDev, classifyProcess, summarizeUsage }
  from '../../../tools/cai-monitor/cai-resources.mjs';

test('WS969 gate: doi ten loopback dung cong qua, cong khac/trang ngoai chan', () => {
  const gate = (headers) => monitorRequestGate({ headers });
  // Trang mo bang localhost goi API bang 127.0.0.1 cung cong: qua.
  assert.equal(gate({ host: '127.0.0.1:49380', origin: 'http://localhost:49380', 'sec-fetch-site': 'cross-site' }).ok, true);
  assert.equal(gate({ host: 'localhost:49380', origin: 'http://127.0.0.1:49380', 'sec-fetch-site': 'cross-site' }).ok, true);
  assert.equal(gate({ host: '[::1]:49380', origin: 'http://localhost:49380', 'sec-fetch-site': 'same-site' }).ok, true);
  assert.equal(gate({ host: '127.0.0.1:49380', origin: 'http://127.0.0.1:49380', 'sec-fetch-site': 'same-origin' }).ok, true);
  assert.equal(gate({ host: '127.0.0.1:49380' }).ok, true); // curl/test khong Origin
  // Cong khac (trang local la) va trang ngoai: chan, CSRF giu nguyen.
  assert.equal(gate({ host: '127.0.0.1:49380', origin: 'http://127.0.0.1:9999', 'sec-fetch-site': 'cross-site' }).reason, 'ORIGIN_PORT_MISMATCH');
  assert.equal(gate({ host: '127.0.0.1:49380', origin: 'http://localhost:3000' }).ok, false);
  assert.equal(gate({ host: '127.0.0.1:49380', origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' }).reason, 'ORIGIN_NOT_LOOPBACK');
  assert.equal(gate({ host: '127.0.0.1:49380', 'sec-fetch-site': 'cross-site' }).reason, 'CROSS_SITE');
  assert.equal(gate({ host: 'evil.example', origin: 'http://localhost:49380' }).ok, false);
  assert.match(monitorGateNotice({ headers: { host: 'localhost:49380' } }), /http:\/\/127\.0\.0\.1:49380\//);
});

test('WS969 phan tich /proc: CPU/RAM/mang dung so, nhan tien trinh khong lo dong lenh', () => {
  const a = parseProcStat('cpu  100 0 100 800 0 0 0 0 0 0\ncpu0 1 2 3 4\n');
  const b = parseProcStat('cpu  200 0 200 1600 0 0 0 0 0 0\n');
  assert.equal(cpuPercentBetween(a, b), 20);
  assert.equal(cpuPercentBetween(null, b), null);
  const mem = parseMeminfo('MemTotal:       16384000 kB\nMemFree:         1024000 kB\nMemAvailable:    8192000 kB\n');
  assert.equal(mem.total_bytes, 16384000 * 1024);
  assert.equal(mem.used_bytes, (16384000 - 8192000) * 1024);
  const net = parseNetDev('h1\nh2\n  lo: 999 0 0 0 0 0 0 0 999 0\n  eth0: 1000 0 0 0 0 0 0 0 2000 0\n');
  assert.deepEqual(net, { rx_bytes: 1000, tx_bytes: 2000 });
  assert.equal(classifyProcess('node /x/tools/cai-monitor/cai-monitor.mjs'), 'CAI (trang theo dõi)');
  assert.equal(classifyProcess('/usr/bin/opencode serve'), 'OpenCode');
  assert.equal(classifyProcess('firefox --private'), null);
});

test('WS969 tong hop token/model/buoc: co so thi hien, thieu thi khong do duoc', () => {
  const usage = summarizeUsage({
    telemetryReport: { report: { by_model_stage: [{
      provider: 'free', model_id: 'model-a', stage: 'execute', attempts: 4,
      completed: 3, failed: 1, unknown: 0, blocked: 0, tokens_in_total: 1000,
      tokens_out_total: 500, duration_ms_total: 8000, retry_total: 2 }] } },
    historyEntries: [{ model: 'model-b', status: 'done_verified', durationMs: 3000 },
      { model: 'model-b', status: 'failed', durationMs: 1000 }],
    agyLines: [JSON.stringify({ exit: 0, duration_s: 5 }), JSON.stringify({ exit: 1, duration_s: 2 }), 'hong'],
    paidLines: [JSON.stringify({ model: 'paid-x', tokens_in: 10, tokens_out: 5, cost_est_usd: 0.01 })],
  });
  const a = usage.by_model_stage.find((g) => g.model === 'model-a');
  assert.equal(a.tokens_in, 1000); assert.equal(a.retries, 2); assert.equal(a.duration_ms_avg, 2000);
  const b = usage.by_model_stage.find((g) => g.model === 'model-b');
  assert.equal(b.tokens_in, null); // lich su khong khai token: khong bia
  assert.equal(usage.agy_bridge.calls, 2); assert.equal(usage.agy_bridge.errors, 1);
  assert.equal(usage.user_paid.cost_est_usd, 0.01);
  assert.equal(usage.totals.tokens_in, 1010);
  assert.ok(!JSON.stringify(usage).includes('CANARY'));
});

test('WS969 collectResources: mau thua, bieu do, canh bao nang, nguon ro rang', async () => {
  const state = freshResourceState();
  const base = {
    state, root: '/tmp', home: '/tmp/ws969-home-khong-co',
    cores: 4, loadavg: [1.5, 1, 0.5], uptime: 3600,
    meminfo: { total_bytes: 16e9, available_bytes: 1e9, used_bytes: 15e9 },
    statfs: () => ({ blocks: 100, bsize: 1e9, bavail: 5 }),
    processes: [{ pid: 111, label: 'OpenCode', cpu_ms: 1000, rss_bytes: 5e8 }],
    historyEntries: [], agyLines: [], paidLines: [],
  };
  const first = await collectResources('/tmp', { ...base, nowMs: 1_000_000,
    cpuStat: { idle: 800, total: 1000 }, netDev: { rx_bytes: 1000, tx_bytes: 2000 } });
  assert.equal(first.machine.cpu.percent, null); // mau dau: khong bia
  assert.equal(first.machine.cpu.source, 'unknown');
  assert.equal(first.machine.ram.used_percent, 93.8);
  assert.ok(first.warnings.some((w) => w.includes('Bộ nhớ')));
  assert.ok(first.warnings.some((w) => w.includes('Ổ đĩa')));
  const cached = await collectResources('/tmp', { ...base, nowMs: 1_005_000,
    cpuStat: { idle: 900, total: 2000 }, netDev: { rx_bytes: 2000, tx_bytes: 3000 } });
  assert.equal(cached.cached, true); // mau thua 10 giay
  const second = await collectResources('/tmp', { ...base, nowMs: 1_020_000,
    cpuStat: { idle: 1600, total: 3000 }, netDev: { rx_bytes: 21000, tx_bytes: 12000 },
    processes: [{ pid: 111, label: 'OpenCode', cpu_ms: 6000, rss_bytes: 6e8 }] });
  assert.equal(second.machine.cpu.percent, 60);
  assert.equal(second.machine.network.rx_bytes_per_s, 1000);
  assert.equal(second.cai_processes.rows[0].cpu_percent, 25);
  assert.equal(second.history.length, 2);
  assert.equal(second.history[1].net_rx_bytes_per_s, 1000);
  assert.equal(second.history[1].net_tx_bytes_per_s, 500);
  assert.equal(second.legend.measured, 'số đo thật trên máy này');
});

async function server(t, opts = {}) {
  const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'cai-ws969-'));
  const srv = createMonitorServer(tmp, { historyDir: path.join(tmp, 'hist'),
    personalityDir: path.join(tmp, 'pers'),
    resilienceDir: await fsp.mkdtemp(path.join(os.tmpdir(), 'cai-ws969-res-')),
    desktopHome: tmp, ...opts });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  t.after(async () => { srv.closeAllConnections?.(); srv.close(); await fsp.rm(tmp, { recursive: true, force: true }); });
  return { tmp, srv, base: 'http://127.0.0.1:' + srv.address().port, port: srv.address().port };
}
const raw = (port, method, p, headers, body = '') => new Promise((resolve, reject) => {
  const q = http.request({ host: '127.0.0.1', port, path: p, method, headers }, (resp) => {
    let d = ''; resp.on('data', (c) => { d += c; });
    resp.on('end', () => resolve({ status: resp.statusCode, text: d }));
  });
  q.on('error', reject); q.end(body);
});

test('WS969 server: /api/resources xem duoc khi chua Dong y, ghi/gui van chan', async (t) => {
  const { base, port } = await server(t);
  // Chua Dong y: xem tai nguyen duoc (chi doc), giao viec bi chan.
  const res = await fetch(base + '/api/resources');
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.ok('machine' in body && 'usage' in body && 'history' in body && 'warnings' in body);
  assert.ok(!JSON.stringify(body).match(/api[_-]?key|secret|password/i));
  const blocked = await fetch(base + '/api/free-task', { method: 'POST',
    headers: { 'content-type': 'application/json' }, body: JSON.stringify({ prompt: 'viec thu' }) });
  assert.equal((await blocked.json()).reason, 'VIEW_ONLY');
  // Doi ten loopback dung cong qua HTTP that; cong khac/trang ngoai 403.
  const crossName = await raw(port, 'GET', '/api/resources',
    { host: '127.0.0.1:' + port, origin: 'http://localhost:' + port, 'sec-fetch-site': 'cross-site' });
  assert.equal(crossName.status, 200);
  const otherPort = await raw(port, 'GET', '/api/resources',
    { host: '127.0.0.1:' + port, origin: 'http://127.0.0.1:9999', 'sec-fetch-site': 'cross-site' });
  assert.equal(otherPort.status, 403);
  assert.match(otherPort.text, /127\.0\.0\.1/);
  const evil = await raw(port, 'POST', '/api/free-task',
    { host: '127.0.0.1:' + port, origin: 'https://evil.example', 'content-type': 'application/json' },
    JSON.stringify({ prompt: 'x' }));
  assert.equal(evil.status, 403);
  // Chi xem: van xem duoc, ghi van chan.
  await fetch(base + '/api/resilience', { method: 'POST',
    headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'view-only' }) });
  assert.equal((await fetch(base + '/api/resources')).status, 200);
  const blocked2 = await fetch(base + '/api/free-task', { method: 'POST',
    headers: { 'content-type': 'application/json' }, body: JSON.stringify({ prompt: 'viec thu' }) });
  assert.equal((await blocked2.json()).reason, 'VIEW_ONLY');
});

test('WS969 giao dien: the tai nguyen o trang Monitor va trang Bat dau', () => {
  for (const html of [renderHtml(), renderStartHtml('linux')]) {
    assert.ok(html.includes('CAI đang dùng bao nhiêu'));
    assert.ok(html.includes('/api/resources'));
    assert.ok(html.includes('không đo được'));
    assert.ok(html.includes('Máy bận (CPU) gần đây'));
    assert.ok(html.includes('Bộ nhớ (RAM) gần đây'));
    assert.ok(html.includes('Mạng gần đây (xanh nhận, đỏ gửi)'));
    assert.ok(html.includes('thấp nhất'));
    assert.ok(html.includes('trục đứng'));
  }
  assert.ok(renderStartHtml('linux').includes('id="tai-nguyen"'));
});

import { summarizeTasks, parseSystemdTimers, internalScheduleRows, collectWork }
  from '../../../tools/cai-monitor/cai-resources.mjs';

test('WS969b viec: dang lam truc tiep, cho/xong/that bai, khong lo noi dung rieng', () => {
  const nowMs = Date.parse('2026-12-27T03:00:00Z');
  const out = summarizeTasks({
    nowMs,
    monitorStatus: { state: 'running', task: 'Sua dashboard token=sk-abcdefgh12345678',
      step: 'viet test', model: 'model-a', worker: 'King', percent: 40,
      started_at: '2026-12-27T02:50:00Z', heartbeat_at: '2026-12-27T02:59:30Z',
      tokens_in: 100, tokens_out: 50, blocker: '', last_error: '' },
    historyEntries: [
      { model: 'model-b', status: 'done_verified', durationMs: 60000, createdAt: '2026-12-27T01:00:00Z', prompt: 'noi dung rieng CANARY-WS969-123456' },
      { model: 'model-b', status: 'quota-paused', durationMs: 1000, createdAt: '2026-12-27T01:10:00Z' },
      { model: 'model-b', status: 'failed', durationMs: 2000, createdAt: '2026-12-27T01:20:00Z' },
    ],
    boardTasks: [
      { task_id: 'T1', description: 'Viec cho', state: 'READY', priority: 'P1' },
      { task_id: 'T2', description: 'Viec xong', state: 'DONE_VERIFIED' },
      { task_id: 'T3', description: 'Viec vuong', state: 'BLOCKED_EXTERNAL', assigned_to: 'Sunny' },
    ],
  });
  assert.equal(out.current.elapsed_s, 600);
  assert.equal(out.current.step, 'viet test');
  assert.equal(out.current.tokens_in, 100);
  assert.ok(!out.current.name.includes('sk-'));
  assert.equal(out.counts.running, 1);
  assert.equal(out.counts.waiting, 2); // quota-paused + READY
  assert.equal(out.counts.done, 2);
  assert.equal(out.counts.failed, 2);
  assert.ok(!JSON.stringify(out).includes('CANARY-WS969'));
  assert.ok(!JSON.stringify(out).includes('noi dung rieng'));
});

test('WS969b lich: systemd cai-* + noi bo, lan ke/truoc/ket qua', async () => {
  const timers = parseSystemdTimers(JSON.stringify([
    { unit: 'cai-catalog.timer', activates: 'cai-catalog.service',
      next: Date.parse('2026-12-27T06:00:00Z') * 1000, last: Date.parse('2026-12-27T00:00:00Z') * 1000 },
    { unit: 'other.timer', activates: 'other.service', next: 1, last: 1 },
  ]));
  assert.equal(timers.length, 1);
  assert.equal(timers[0].can_toggle, true);
  assert.equal(timers[0].next_at, '2026-12-27T06:00:00.000Z');
  const internal = internalScheduleRows(Date.parse('2026-12-27T03:00:00Z'),
    new Map([['catalog-refresh', Date.parse('2026-12-27T01:00:00Z')]]));
  const cat = internal.find((x) => x.id === 'catalog-refresh');
  assert.equal(cat.next_at, '2026-12-27T07:00:00.000Z');
  assert.equal(cat.can_toggle, false);
  const work = await collectWork('/tmp', { nowMs: Date.parse('2026-12-27T03:00:00Z'),
    monitorStatus: null, historyEntries: [], boardTasks: [], timers,
    internalLastRun: new Map() });
  assert.equal(work.schedules.length, 4);
  assert.equal(work.sources.king_schedules, 'unknown');
  assert.match(work.note, /không nằm trên máy này/);
});

test('WS969b server: /api/work + bat/tat lich can Dong y/xac nhan/dung timer', async (t) => {
  const toggled = [];
  const { base } = await server(t, {
    scheduleToggleRunner: async (unit, action) => { toggled.push([unit, action]); return true; },
    workDeps: {
      monitorStatus: { state: 'running', task: 'Viec dang lam', model: 'model-a',
        started_at: new Date(Date.now() - 60000).toISOString(),
        heartbeat_at: new Date().toISOString(), percent: 10 },
      historyEntries: [{ model: 'model-b', status: 'done_verified', durationMs: 1000,
        createdAt: new Date().toISOString(), prompt: 'rieng CANARY-WS969-999999' }],
      boardTasks: [{ task_id: 'T1', description: 'Viec cho', state: 'READY' }],
      timers: [{ id: 'cai-catalog.timer', name: 'cai-catalog', kind: 'systemd', enabled: true,
        can_toggle: true, next_at: null, last_at: null, last_result: 'lần trước xong tốt', source: 'measured' }],
    },
  });
  const work = await (await fetch(base + '/api/work')).json();
  assert.equal(work.current.name, 'Viec dang lam');
  assert.equal(work.tasks.counts.waiting, 1);
  assert.equal(work.tasks.counts.done, 1);
  assert.ok(work.schedules.length >= 4);
  assert.ok(!JSON.stringify(work).includes('CANARY-WS969'));
  const post = (body) => fetch(base + '/api/schedules/toggle', { method: 'POST',
    headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    .then((r) => r.json());
  // Chua Dong y: chan.
  assert.equal((await post({ unit: 'cai-catalog.timer', action: 'disable', confirmed: true })).reason, 'VIEW_ONLY');
  await fetch(base + '/api/resilience', { method: 'POST',
    headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'grant' }) });
  // Timer la / thieu xac nhan: chan, runner khong chay.
  assert.equal((await post({ unit: 'other.timer', action: 'disable', confirmed: true })).reason, 'SCHEDULE_NOT_TOGGLEABLE');
  assert.equal((await post({ unit: 'cai-catalog.timer', action: 'disable' })).reason, 'CONFIRM_REQUIRED');
  assert.equal(toggled.length, 0);
  const ok = await post({ unit: 'cai-catalog.timer', action: 'disable', confirmed: true });
  assert.equal(ok.ok, true);
  assert.deepEqual(toggled, [['cai-catalog.timer', 'disable']]);
  // Giao dien viec/lich + tim/loc.
  for (const html of [renderHtml(), renderStartHtml('linux')]) {
    assert.ok(html.includes('Việc và lịch'));
    assert.ok(html.includes('/api/work'));
    assert.ok(html.includes('workSearch'));
    assert.ok(html.includes('Đang làm trực tiếp'));
  }
});
