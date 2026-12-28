import test from 'node:test';
import assert from 'node:assert/strict';
import { monitorIdleExitMs } from '../../../tools/cai-monitor/cai-monitor-boot.mjs';

test('WS1054 monitor chinh khong bao gio tu tat', () => {
  assert.equal(monitorIdleExitMs({}, 49380), 0);
});

test('WS1054 monitor cach ly tu tat sau 10 phut ranh', () => {
  assert.equal(monitorIdleExitMs({}, 49417), 600000);
});

test('WS1054 ghi de bang bien moi truong, gia tri hong thi tat co che', () => {
  assert.equal(monitorIdleExitMs({ CAI_MONITOR_IDLE_EXIT_MS: '2000' }, 49380), 2000);
  assert.equal(monitorIdleExitMs({ CAI_MONITOR_IDLE_EXIT_MS: '0' }, 49417), 0);
  assert.equal(monitorIdleExitMs({ CAI_MONITOR_IDLE_EXIT_MS: 'abc' }, 49417), 0);
  assert.equal(monitorIdleExitMs({ CAI_MONITOR_IDLE_EXIT_MS: '500' }, 49417), 0);
});
