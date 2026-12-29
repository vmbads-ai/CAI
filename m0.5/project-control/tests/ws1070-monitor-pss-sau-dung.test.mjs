// WS1070: giam PSS monitor sau khi dung. Do that cach ly HOME gia
// 29/12/2026: --optimize-for-size giam PSS ranh 36.866->34.274kB,
// sau dung dien hinh 47.833->43.675kB, sau don 44.605->42.280kB,
// /bat-dau lai 23ms (khong cham ro). Don bo nho mac dinh 5 phut -> 1
// phut de RAM sau dung nhe lai som, khong doi noi dung tra loi.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { monitorIdleTrimMs } from '../../../tools/cai-monitor/cai-monitor.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('WS1070 moi duong mo monitor deu --optimize-for-size', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.match(pkg.scripts['cai:start'], /--optimize-for-size tools\/cai-monitor\/cai-monitor-boot\.mjs$/);
  for (const rel of ['Dockerfile', 'm0.5/project-control/product-unified-app.mjs',
    'm0.5/project-control/product-desktop-summon.mjs',
    'tools/cai-app/tauri/src-tauri/src/main.rs']) {
    assert.match(read(rel), /--optimize-for-size/, rel);
  }
  // giu tran heap cu 64MB cho truyen/chat lon, khong ha xuong 32MB
  assert.match(pkg.scripts['cai:start'], /--max-old-space-size=64/);
});

test('WS1070 don bo nho sau 1 phut ranh, kiem moi 15 giay', () => {
  assert.equal(monitorIdleTrimMs({}), 60000);
  assert.equal(monitorIdleTrimMs({ CAI_MONITOR_IDLE_TRIM_MS: '0' }), 0);
  const src = read('tools/cai-monitor/cai-monitor.mjs');
  assert.match(src, /\}, Math\.min\(15000, trimMs\)\);/);
});
