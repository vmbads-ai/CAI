// WS1010: he thiet ke chuyen nghiep Sunny+Edison.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { renderStartHtml } from '../../../tools/cai-monitor/cai-monitor.mjs';
const monitor = readFileSync(new URL('../../../tools/cai-monitor/cai-monitor.mjs', import.meta.url), 'utf8');
const html = renderStartHtml('linux');
test('WS1010 token mau/chu/khoang cach, header khong subtitle', () => {
  assert.match(html, /--cai-accent:#0a7a5c/);
  assert.match(html, /\.screenHead h2\{font-size:24px;line-height:32px/);
  assert.match(html, /\.screenHead p\{display:none!important\}/);
  assert.match(html, /screenHead p/);
});
test('WS1010 nut 44-48, the bo16, icon SVG khong emoji chinh', () => {
  assert.match(html, /button\{min-height:44px;border-radius:12px/);
  assert.match(html, /\.card\{[^}]*border-radius:16px/);
  assert.match(monitor, /stroke-width:1\.75/);
  assert.match(monitor, /data-screen/);
});
test('WS1010 dich vu AI khong cat ten/tinh nang', () => {
  assert.match(html, /\.svcTxt\{[^}]*white-space:normal!important/);
  assert.match(html, /overflow-wrap:anywhere/);
});
test('WS1010 man nghe chu truoc, dieu khien phu vao panel Them', () => {
  assert.match(monitor, /slMore/);
  assert.match(html, /Thêm: hẹn giờ, tìm đoạn, riêng tư/);
  assert.match(html, /#storyChapterText\{max-width:720px/);
  assert.match(html, /#storyFloat\{min-height:56px;max-height:64px/);
});
test('WS1010 tiep tuc viec dang do (WS1014 bo han man Tong quan + the chao)', () => {
  assert.doesNotMatch(monitor, /Chào buổi/);
  assert.match(html, /Tiếp tục việc đang dở/);
});
