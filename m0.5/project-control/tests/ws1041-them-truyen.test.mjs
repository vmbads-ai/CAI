// WS1041: bo muc Them truyen ben duoi Thu vien; nut trong Thu vien
// bam la mo chon file truyen va tu them, khong cuon xuong muc thua.
import test from 'node:test';
import assert from 'node:assert/strict';
import { renderStartHtml } from '../../../tools/cai-monitor/cai-monitor.mjs';
const html = renderStartHtml('linux');

test('WS1041 nut Them truyen mo thang chon file', () => {
  assert.match(html, /WS1041: bo muc Them truyen/);
  assert.match(html, /tg\.onclick=function\(ev\)\{ev\.preventDefault\(\);pick\(\);\}/);
  assert.match(html, /function pick\(\)\{var f=\$\('storyFile'\);if\(f\)f\.click\(\);\}/);
});

test('WS1041 chon file xong tu them vao thu vien', () => {
  assert.match(html, /f\.addEventListener\('change'/);
  assert.match(html, /ab\.click\(\)/);
});

test('WS1041 bo vung Them truyen ben duoi, cach khac thu gon trong Thu vien', () => {
  assert.match(html, /add\.remove\(\)/);
  assert.match(html, /storyOtherWays/);
  assert.match(html, /Cách thêm khác: liên kết, dán nội dung, truyện mẫu/);
});

test('WS1041 nut Them truyen chu trang tren nen xanh ro ca sang toi', () => {
  assert.match(html, /#storyAddToggle\{background:var\(--accent,#0a7a5c\)!important;color:#fff!important/);
  assert.match(html, /html\[data-theme=dark\] #storyAddToggle/);
});
