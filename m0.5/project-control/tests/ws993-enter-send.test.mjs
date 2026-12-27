import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const monitor = fs.readFileSync(new URL('../../../tools/cai-monitor/cai-monitor.mjs', import.meta.url), 'utf8');
test('ws993: co o tich Enter de gui, mac dinh tich, nho lua chon', () => {
  assert.match(monitor, /id="enterSend" aria-label="Enter để gửi" checked> Enter để gửi/);
  assert.match(monitor, /localStorage\.getItem\("cai-enter-send"\)!=="0"/);
  assert.match(monitor, /localStorage\.setItem\("cai-enter-send",enterSendBox\.checked\?"1":"0"\)/);
});
test('ws993: tich thi Enter gui Shift+Enter xuong dong, bo tich Enter xuong dong Ctrl+Enter gui', () => {
  assert.match(monitor, /e\.ctrlKey\|\|e\.metaKey\|\|\(enterSendBox\.checked&&!e\.shiftKey\)/);
  assert.match(monitor, /e\.isComposing/);
});
