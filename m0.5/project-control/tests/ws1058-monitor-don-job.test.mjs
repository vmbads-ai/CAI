// WS1058: ranh thi bo job nhap truyen da ket thuc khoi RAM (meta dia giu
// ket qua), giu job dang chay; don lap lai trong luc ranh.
import test from 'node:test';
import assert from 'node:assert/strict';
import { storyImportJobs, trimMonitorMemory } from '../../../tools/cai-monitor/cai-monitor.mjs';

test('WS1058 don job xong/loi/huy, giu job dang chay', () => {
  storyImportJobs.set('ws1058-done', { state: 'done', result: { text: 'x'.repeat(1000) } });
  storyImportJobs.set('ws1058-error', { state: 'error', result: { ok: false } });
  storyImportJobs.set('ws1058-cancelled', { state: 'cancelled', result: { ok: false } });
  storyImportJobs.set('ws1058-running', { state: 'running', result: null });
  try {
    const out = trimMonitorMemory(() => {});
    assert.equal(out.storyJobsPruned, 3);
    assert.equal(storyImportJobs.has('ws1058-done'), false);
    assert.equal(storyImportJobs.has('ws1058-running'), true);
    assert.equal(trimMonitorMemory(() => {}).storyJobsPruned, 0);
  } finally { storyImportJobs.delete('ws1058-running'); }
});
