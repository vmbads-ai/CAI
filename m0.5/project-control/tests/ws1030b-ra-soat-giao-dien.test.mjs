// WS1030b: ra soat giao dien 6 man, sua 7 loi nang/trung (Ethan xac nhan
// xu ly ban clone public; lam tren may Ethan qua SSH/gh, du lieu gia).
import test from 'node:test';
import assert from 'node:assert/strict';
import { renderStartHtml } from '../../../tools/cai-monitor/cai-monitor.mjs';
const html = renderStartHtml('linux');

test('WS1030b dieu huong di dong hien du 6 muc, bo nut Them', () => {
  assert.match(html, /WS1030b ra soat giao dien 6 man/);
  assert.match(html, /grid-template-columns:repeat\(6,minmax\(0,1fr\)\)/);
  assert.match(html, /#appNav #navMore,#moreSheet,#appNav button\[data-screen="nang-cao"\]\{display:none!important\}/);
});
test('WS1030b nut bieu tuong Tro chuyen co chu, hang dich mot dong', () => {
  for (const t of ['Đính kèm', 'Nói', 'Gửi', 'Rảnh tay', '⇄ Đổi chiều'])
    assert.ok(html.includes(t), t);
  assert.match(html, /#trBar\{display:flex!important;flex-wrap:nowrap!important/);
});
test('WS1030b Cong viec: lich tu dong gap, bo ma/gio ky thuat', () => {
  assert.ok(html.includes('Lịch tự động của CAI — bấm để xem'));
  assert.match(html, /· lịch \\d\+ · cập nhật lúc/);
  assert.ok(html.includes("'cai-catalog-expiry':'kiểm tra hạn danh mục dịch vụ'"));
});
test('WS1030b Nghe truyen: nut Lua chon doc duoc ca toi, an Nghe tiep trong', () => {
  assert.ok(html.includes("s.textContent='Lựa chọn'"));
  assert.match(html, /prefers-color-scheme:dark\)\{#storyLibrary \.storyMore>summary\{color:#e8efec/);
  assert.match(html, /story-zone-resume/);
  assert.match(html, /\.storyLibTools input\[type=search\]\{flex:1 1 150px!important/);
});
test('WS1030b Cai dat da dong y: quyen xuong cuoi, trang thai khong gia nut', () => {
  assert.ok(html.includes('ws1030status'));
  assert.ok(html.includes('ws1030moved'));
});
test('WS1030b Tro giup/Cong cu bo chu Anh va trang thai cut', () => {
  assert.ok(html.includes('het luot mien phi'));
  assert.ok(html.includes('Bạn chưa tìm gì. Gõ vài từ ở ô trên, ví dụ: mất mạng'));
  assert.ok(html.includes('bộ xử lý, bộ nhớ, ổ đĩa, mạng'));
  assert.ok(html.includes('thư mục thử an toàn'));
  assert.ok(html.includes('bấm để xem ở Công cụ'));
});
test('WS1030b moi script inline deu dung cu phap', async () => {
  const vm = await import('node:vm');
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  assert.ok(scripts.length > 10);
  for (const code of scripts) new vm.Script(code);
});
