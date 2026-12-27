import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const monitor = readFileSync(new URL('../../../tools/cai-monitor/cai-monitor.mjs', import.meta.url), 'utf8');
test('WS980 Nang cao thu gon mac dinh, nut xo/thu, nho trang thai', () => {
  assert.match(monitor, /advToggle/);
  assert.match(monitor, /Xem thêm: /);
  assert.match(monitor, /Thu gọn: /);
  assert.match(monitor, /aria-expanded/);
  assert.match(monitor, /localStorage\.getItem\(key\)==="1"/);
  assert.match(monitor, /localStorage\.setItem\(key,open\?"1":"0"\)/);
  assert.match(monitor, /sec\.id==="bat-dau"\|\|sec\.id==="keyEntry"/);
  assert.match(monitor, /id="optionsToggle" aria-label="Nâng cao, cài đặt giọng"[^>]*>⚙<\/button>/);
  assert.match(monitor, /getElementById\("giong-cai-dat"\)/);
});
