import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const monitor = readFileSync(new URL('../../../tools/cai-monitor/cai-monitor.mjs', import.meta.url), 'utf8');
test('WS978 Tro chuyen gop vao Nhan cho CAI, Lam viec rieng, mic trong o nhap', () => {
  assert.doesNotMatch(monitor, /noi-chuyen|id="noi"|chatText|chatSend|file-web|Tệp và trang web/);
  assert.match(monitor, /id==="sap-xep"\|\|id==="keyEntry"\|\|id==="ocr-doc-chu"\)return"nang-cao"/); // WS991 sap xep o Nang cao
  assert.match(monitor, /id="modeChat" class="modeBtn active" role="tab" aria-selected="true">Trò chuyện/);
  assert.match(monitor, /id="modeTask"[^>]*>Làm việc/);
  const row = monitor.slice(monitor.indexOf('class="promptRow"'), monitor.indexOf('class="promptRow"') + 700);
  assert.ok(row.includes('id="freePrompt"') && row.includes('id="mic"') && row.includes('id="freeRun"'), 'mic phai nam trong cung hang o nhap');
  assert.ok(row.indexOf('id="mic"') < row.indexOf('id="freeRun"'));
});
