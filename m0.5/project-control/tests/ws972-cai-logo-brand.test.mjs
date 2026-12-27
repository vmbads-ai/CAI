// WS972: logo/mau CAI hien dai toi gian, dong bo app/tray/favicon/mascot.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const pngSize = (p) => {
  const b = fs.readFileSync(path.join(ROOT, p));
  assert.equal(b.subarray(1, 4).toString(), 'PNG');
  return [b.readUInt32BE(16), b.readUInt32BE(20)];
};

test('WS972 logo chinh: vong mo C, loi A, diem kiem chung, 3 mau', () => {
  const svg = read('docs/user/images/cai-logo.svg');
  assert.match(svg, /viewBox="0 0 1024 1024"/);
  assert.match(svg, /#06231c/i);
  assert.match(svg, /#2ee6a8/i);
  assert.match(svg, /#ffc24b/i);
  assert.ok(!/linearGradient|<script|href=/.test(svg), 'khong gradient/script/link ngoai');
});

test('WS972 ban nen sang, don sac, favicon, linh vat dong bo', () => {
  assert.match(read('docs/user/images/cai-mark.svg'), /#0a7a5c/i);
  assert.match(read('docs/user/images/cai-logo-mono.svg'), /currentColor/);
  assert.equal(read('docs/user/images/favicon.svg'), read('docs/user/images/cai-logo.svg'));
  assert.match(read('docs/user/images/cai-mascot.svg'), /#ffc24b/i);
});

test('WS972 PNG dung kich thuoc: logo, app icon, tien ich', () => {
  assert.deepEqual(pngSize('docs/user/images/cai-logo-512.png'), [512, 512]);
  assert.deepEqual(pngSize('docs/user/images/cai-logo-192.png'), [192, 192]);
  assert.deepEqual(pngSize('tools/cai-app/tauri/src-tauri/icons/icon.png'), [512, 512]);
  for (const s of [16, 32, 48, 128]) {
    assert.deepEqual(pngSize(`tools/cai-browser-extension/icon${s}.png`), [s, s]);
  }
});

test('WS972 monitor co favicon va cham vang linh vat', () => {
  const m = read('tools/cai-monitor/cai-monitor.mjs');
  assert.match(m, /rel="icon"/);
  assert.match(m, /#ffc24b/);
});
