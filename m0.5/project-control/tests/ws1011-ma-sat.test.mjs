// WS1011: ra ma sat giao dien theo phan bien Sunny/Edison + Ethan.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { renderStartHtml } from '../../../tools/cai-monitor/cai-monitor.mjs';
const monitor = readFileSync(new URL('../../../tools/cai-monitor/cai-monitor.mjs', import.meta.url), 'utf8');
const html = renderStartHtml('linux');
test('WS1011 trang thai noi bo dich loi thuong, khong snake_case', () => {
  assert.match(html, /done_verified:'Đã xong · đã kiểm chứng'/);
  assert.match(html, /waiting_approval:'Chờ bạn duyệt'/);
  assert.match(html, /caiStatusVi/);
  assert.match(html, /caiCleanTitle/);
  assert.match(html, /\.recentBtn\{white-space:normal!important/);
});
test('WS1011 bo han Tong quan, mo app vao Tro chuyen, link cu chuyen', () => {
  assert.match(html, /Bo han Tong quan/);
  assert.match(html, /tong-quan/);
  assert.match(html, /id==='tong-quan'\|\|!id\)id='giao-viec'/);
  assert.match(html, /chatRecentStrip/);
});
test('WS1011 chon tep Viet hoa, o tim truyen du rong', () => {
  assert.match(html, /Chọn truyện/);
  assert.match(html, /Chưa chọn tệp nào/);
  assert.match(html, /#storyLibSearch\{flex:1 1 170px;min-width:150px/);
  assert.match(html, /q\.placeholder='Tìm truyện'/);
});
test('WS1011 Cong cu bo Mau chung, co nut Dung, mo ta toi da 2 dong', () => {
  assert.match(html, /Mẫu chung:/); // chuoi trong script loc bo
  assert.match(html, /toolUse/);
  assert.match(html, /-webkit-line-clamp:2/);
});
test('WS1011 composer mic ranh tay Gui trong o nhap', () => {
  assert.match(html, /\.composerBtns button\{[^}]*width:48px;height:48px/);
  assert.match(html, /#freeRun\{background:#0a7a5c!important/); // WS1014 bo #homeSend
  assert.match(monitor, /composer\("freePrompt",\["attach","handsBtn","mic"\],"freeRun"\)/);
});
test('WS1011 accessibility focus giam chuyen dong phim Esc Space K', () => {
  assert.match(html, /prefers-reduced-motion:reduce/);
  assert.match(html, /:focus-visible\{outline:3px/);
  assert.match(html, /e\.key==='Escape'/);
  assert.match(html, /e\.key==='k'/);
});
