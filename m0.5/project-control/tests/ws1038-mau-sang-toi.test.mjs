// WS1038: mau sang/toi dong bo, o nhap gon, Cong viec theo nhom.
import test from 'node:test';
import assert from 'node:assert/strict';
import { renderStartHtml } from '../../../tools/cai-monitor/cai-monitor.mjs';
const html = renderStartHtml('linux');
test('WS1038 mot bo token mau cho sang va toi', () => {
  assert.match(html, /WS1038 mau sang\/toi dong bo/);
  assert.ok(html.includes('html[data-theme=dark]{--cai-bg:#101613'));
  assert.ok(html.includes(':root:not([data-theme=light])'));
  assert.ok(html.includes('body{background:var(--cai-bg)!important;color:var(--cai-text)!important}'));
});
test('WS1038 bieu tuong doc ben phai, khong chu huong dan', () => {
  assert.ok(html.includes('.composerBox>.composerBtns{grid-column:2'));
  assert.ok(html.includes('flex-direction:column'));
  assert.ok(html.includes('.composerBtns .ws1030lab,#micHint{display:none!important}'));
  assert.ok(html.includes('aria-label="Chạm để trò chuyện qua lại'));
});
test('WS1038 thu ngay nho, goi y khac theo che do', () => {
  assert.ok(html.includes('#suggestRow .suggestChip{min-height:32px'));
  assert.ok(html.includes('Giải thích đơn giản'));
  assert.ok(html.includes('Dọn thư mục Tải xuống'));
  assert.ok(html.includes("var mode=task?'task':'chat'"));
});
test('WS1038 viec gan day xuong cuoi, bo nhan khong gian lam viec', () => {
  assert.ok(html.includes("sc.appendChild(strip)"));
  assert.ok(html.includes("work.appendChild(hist)"));
  assert.ok(html.includes('.navGroup{display:none!important}'));
});
test('WS1038 Cong viec 4 nhom the gon, chi tiet gap', () => {
  for (const g of ['Cần duyệt', 'Đang làm', 'Đang chờ', 'Đã xong']) assert.ok(html.includes(g), g);
  assert.ok(html.includes('workBoard'));
  assert.ok(html.includes("sum.textContent='Chi tiết'"));
  assert.ok(html.includes('workMoreFold'));
});
test('WS1038 linh vat trong o chat, nho khi nhap, giam chuyen dong', () => {
  assert.ok(html.includes('composerBox.mascot-mini .mascot{width:34px'));
  assert.ok(html.includes('prefers-reduced-motion:reduce'));
  assert.ok(html.includes('bấm để nhận gợi ý trò chuyện'));
});
test('WS1038 the lam tiep theo sau ket qua', () => {
  assert.ok(html.includes('nextStepChat'));
  assert.ok(html.includes('Làm tiếp theo'));
  assert.ok(html.includes('chưa chạy ngay'));
});
test('WS1038 trang thai nghe ro', () => {
  assert.ok(html.includes('listenBar'));
  assert.ok(html.includes('sửa được trước khi gửi'));
});
test('WS1038 moi script inline dung cu phap', async () => {
  const vm = await import('node:vm');
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  assert.ok(scripts.length > 10);
  for (const s of scripts) new vm.Script(s);
});
