// WS1042: mau giao dien chuan + kiem theo nhiem vu nguoi moi.
import test from 'node:test';
import assert from 'node:assert/strict';
import { renderStartHtml } from '../../../tools/cai-monitor/cai-monitor.mjs';
const html = renderStartHtml('linux');
test('WS1042 lam tiep theo chi sau ket qua that, khong lay chu chao', () => {
  assert.ok(!html.includes("rb.textContent.trim())last=rb.textContent"));
  assert.ok(html.includes('if(!last)chatRow.hidden=true'));
  assert.ok(html.includes("querySelector('.chatRow.me')"));
});
test('WS1042 Cong viec trong van hien 4 nhom', () => {
  assert.ok(html.includes('if(b&&!b.children.length)window.caiWorkBoardRender({})'));
});
test('WS1042 mot thang chu, chip goi y mot dong', () => {
  assert.ok(html.includes('WS1042 mau chuan'));
  assert.ok(html.includes('#freePrompt{font-size:1rem!important'));
  assert.ok(html.includes('.nextStepCard small{display:none}'));
  assert.ok(html.includes('border-radius:999px;padding:.45rem .8rem'));
});
