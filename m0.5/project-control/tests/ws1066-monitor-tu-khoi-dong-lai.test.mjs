// WS1066: monitor ranh lau tu khoi dong lai chi khi bo giam sat bat
// (CAI_MONITOR_IDLE_RESTART_MS), mac dinh tat; chan khi job nhap
// truyen/yeu cau dang chay; uptime toi thieu chong vong lap; ma
// thoat 75 de systemd Restart=on-failure/Docker unless-stopped dung lai.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createMonitorServer, idleRestartDue, monitorIdleRestartMinUptimeMs,
  monitorIdleRestartMs, MONITOR_IDLE_RESTART_EXIT_CODE, storyImportJobs }
  from '../../../tools/cai-monitor/cai-monitor.mjs';

test('WS1066 mac dinh tat, chi bat khi env ro rang hop le', () => {
  assert.equal(monitorIdleRestartMs({}), 0);
  assert.equal(monitorIdleRestartMs({ CAI_MONITOR_IDLE_RESTART_MS: '' }), 0);
  assert.equal(monitorIdleRestartMs({ CAI_MONITOR_IDLE_RESTART_MS: '7200000' }), 7200000);
  assert.equal(monitorIdleRestartMs({ CAI_MONITOR_IDLE_RESTART_MS: '0' }), 0);
  assert.equal(monitorIdleRestartMs({ CAI_MONITOR_IDLE_RESTART_MS: 'abc' }), 0);
  assert.equal(monitorIdleRestartMs({ CAI_MONITOR_IDLE_RESTART_MS: '500' }), 0);
  assert.equal(MONITOR_IDLE_RESTART_EXIT_CODE, 75);
  assert.notEqual(MONITOR_IDLE_RESTART_EXIT_CODE, 0);
  // Docker: unless-stopped dung lai moi ma thoat; env bat co che phai
  // nam cung dich vu co chinh sach dung lai do.
  const compose = fs.readFileSync(new URL("../../../docker-compose.yml", import.meta.url), "utf8");
  assert.equal(compose.split("restart: unless-stopped").length - 1, 2);
  assert.equal(compose.split("CAI_MONITOR_IDLE_RESTART_MS").length - 1, 2);
});

test('WS1066 uptime toi thieu mac dinh chong vong lap', () => {
  assert.equal(monitorIdleRestartMinUptimeMs({}, 7200000), 7200000);
  assert.equal(monitorIdleRestartMinUptimeMs({}, 1000), 3600000);
  assert.equal(monitorIdleRestartMinUptimeMs(
    { CAI_MONITOR_IDLE_RESTART_MIN_UPTIME_MS: '1000' }, 1000), 1000);
  assert.equal(monitorIdleRestartMinUptimeMs(
    { CAI_MONITOR_IDLE_RESTART_MIN_UPTIME_MS: 'abc' }, 1000), 3600000);
});

test('WS1066 dieu kien thoat: du ranh + du uptime + khong viec dang chay', () => {
  const base = { now: 100000, startedAt: 0, lastRequestAt: 0,
    restartMs: 7200000, minUptimeMs: 7200000 };
  assert.equal(idleRestartDue({ ...base, now: 7200000 }), true);
  assert.equal(idleRestartDue({ ...base, now: 7199999 }), false);
  assert.equal(idleRestartDue({ ...base, now: 7200000, lastRequestAt: 7000000 }), false);
  assert.equal(idleRestartDue({ ...base, now: 7200000, activeRequests: 1 }), false);
  assert.equal(idleRestartDue({ ...base, now: 7200000, storyJobsRunning: 1 }), false);
  assert.equal(idleRestartDue({ ...base, now: 7200000, busy: true }), false);
  assert.equal(idleRestartDue({ ...base, now: 99999999, restartMs: 0 }), false);
  // Han ranh ngan nhung chua du uptime toi thieu: khong vong lap.
  assert.equal(idleRestartDue({ now: 5000, startedAt: 0, lastRequestAt: 0,
    restartMs: 1000, minUptimeMs: 3600000 }), false);
});

test('WS1066 server ranh du han thi bao khoi dong lai ma 75, job chay thi chan', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cai-ws1066-'));
  const fired = [];
  storyImportJobs.set('ws1066-running', { state: 'running', result: null });
  const server = createMonitorServer(root, { idleRestartMs: 1000,
    idleRestartMinUptimeMs: 1000, onIdleRestart: (code) => fired.push(code) });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const port = server.address().port;
    const res = await fetch(`http://127.0.0.1:${port}/bat-dau`);
    assert.equal(res.status, 200); await res.text();
    // Job dang chay: qua han ranh van khong duoc thoat.
    await new Promise((r) => setTimeout(r, 2200));
    assert.deepEqual(fired, []);
    storyImportJobs.delete('ws1066-running');
    const deadline = Date.now() + 6000;
    while (fired.length === 0 && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 200));
    }
    assert.deepEqual(fired, [75]);
  } finally {
    storyImportJobs.delete('ws1066-running');
    await new Promise((r) => server.close(r));
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('WS1066 server khong bat thi khong bao gio tu thoat', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cai-ws1066-off-'));
  const fired = [];
  const server = createMonitorServer(root,
    { onIdleRestart: (code) => fired.push(code) });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const port = server.address().port;
    const res = await fetch(`http://127.0.0.1:${port}/bat-dau`);
    assert.equal(res.status, 200); await res.text();
    await new Promise((r) => setTimeout(r, 1500));
    assert.deepEqual(fired, []);
  } finally {
    await new Promise((r) => server.close(r));
    fs.rmSync(root, { recursive: true, force: true });
  }
});
