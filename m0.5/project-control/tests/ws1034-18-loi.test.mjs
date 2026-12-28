// WS1034: sua 18 nhom loi test that 6 tab (du lieu gia).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { renderStartHtml } from '../../../tools/cai-monitor/cai-monitor.mjs';
const html = renderStartHtml('linux');
const src = fs.readFileSync(new URL('../../../tools/cai-monitor/cai-monitor.mjs', import.meta.url), 'utf8');
test('WS1034 trang tren trang + dieu huong + tieu de', () => {
  assert.match(html, /WS1034 sua 18 nhom/);
  assert.match(html, /details>summary\{[^}]*color:#17352a|details>summary,\.advToggle/);
  assert.ok(html.includes("aria-current"));
  assert.ok(html.includes("document.title='CAI — '"));
});
test('WS1034 Cong viec/Cong cu trang thai khop', () => {
  assert.ok(html.includes('một việc của CAI'));
  assert.ok(html.includes('Đã đo xong tình trạng máy'));
  assert.ok(html.includes('Chưa kết luận được vì chưa đo xong máy'));
});
test('WS1034 OCR co chon file va duong doc that', () => {
  assert.ok(html.includes('id="ocrFile"'));
  assert.ok(html.includes('Đọc chữ từ file này'));
  assert.ok(src.includes("input.action === 'read'"));
  assert.ok(src.includes('ocrFileSmart'));
});
test('WS1034 khoa che, quyen ro, nut trong co phan hoi', () => {
  assert.ok(html.includes("k.type='password'"));
  assert.ok(html.includes('ws1034sel'));
  assert.ok(html.includes('Bạn gõ điều muốn hỏi'));
  assert.ok(html.includes('Bạn gõ vài từ cần trợ giúp'));
});
test('WS1034 con lai: truyen/cai dat/tro giup/sap xep', () => {
  assert.ok(html.includes('Không tìm thấy truyện nào khớp'));
  assert.ok(html.includes('svcSearch'));
  assert.ok(html.includes("b.textContent='Tìm'"));
  assert.ok(html.includes('prev.disabled=!dir.value.trim()'));
});
test('WS1034 moi script inline dung cu phap', async () => {
  const vm = await import('node:vm');
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  assert.ok(scripts.length > 10);
  for (const code of scripts) new vm.Script(code);
});
