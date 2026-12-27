// WS1012: ma sat King thay trong anh WS1011 (cuon het/chup cuoi/tim trung).
import test from 'node:test';
import assert from 'node:assert/strict';
import { renderStartHtml } from '../../../tools/cai-monitor/cai-monitor.mjs';
const html = renderStartHtml('linux');
test('WS1012 o nhap tu gian, khong cat dong, bo nut tep trung duoi composer', () => {
  assert.match(html, /WS1012 ma sat/);
  assert.match(html, /setProperty\('height',Math\.min\(t\.scrollHeight/);
  assert.match(html, /#screen-giao-viec \.filePick\{display:none!important\}/);
});
test('WS1012 Thu ngay nhan ngan gon', () => {
  assert.match(html, /'Sắp xếp thư mục Tải xuống':'Dọn thư mục Tải xuống'/);
  assert.match(html, /'Kiểm tra máy tính':'Kiểm tra máy'/);
});
test('WS1012 Nghe truyen trong gop mot khoi', () => {
  assert.match(html, /storyMerged/);
  assert.match(html, /storyAddToggle/); // WS1015: them truyen gon cuoi, khong gop vao thu vien
});
test('WS1012 Cai dat bo trung May tinh cua toi, hang mot dong', () => {
  assert.match(html, /advDupHead/);
  assert.match(html, /advToggle{white-space:nowrap/);
});
