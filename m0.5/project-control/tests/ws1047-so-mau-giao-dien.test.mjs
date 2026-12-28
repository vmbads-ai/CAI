// WS1047: so tung man voi mau chuan, mot he token khoang cach/chu/nut/chuyen dong.
import test from 'node:test';
import assert from 'node:assert/strict';
import { renderStartHtml } from '../../../tools/cai-monitor/cai-monitor.mjs';
const html = renderStartHtml('linux');
test('WS1047 mot he token: luoi 4/8, bo goc, chuyen dong 160ms, giam chuyen dong', () => {
  assert.ok(html.includes('WS1047 so mau'));
  assert.ok(html.includes('--sp4:16px'));
  assert.ok(html.includes('--motion:160ms cubic-bezier(.2,0,0,1)'));
  assert.ok(html.includes('@media(prefers-reduced-motion:reduce){.screen{animation:none!important}'));
  assert.ok(html.includes('button:active:not(:disabled){transform:scale(.98)}'));
});
test('WS1047 thang chu + vung bam 44 + o nhap 48', () => {
  assert.ok(html.includes('.screenHead h2,.screen>h2{font-size:1.75rem'));
  assert.ok(html.includes('button{min-height:44px'));
  assert.ok(html.includes('input,select,textarea{min-height:48px'));
  assert.ok(html.includes('input[type=checkbox],input[type=radio]{width:24px;height:24px'));
});
test('WS1047 hang Dich khong cat o 360, chip goi y mo dan', () => {
  assert.ok(html.includes('#trBar{flex-wrap:wrap!important'));
  assert.ok(html.includes('#suggestRow .suggestChip{min-height:40px!important'));
  assert.ok(html.includes('mask-image:linear-gradient(90deg,#000 92%,transparent)'));
});
test('WS1047 Cong cu co tim tren cung, Cai dat segmented ro trang thai', () => {
  assert.ok(html.includes("inp.id='toolSearch47'"));
  assert.ok(html.includes('.advTabs .advTab[aria-selected=true]'));
  assert.ok(html.includes('#kbFind{background:color-mix'));
  assert.ok(!html.includes("q.placeholder='Ví dụ: het quota'"));
});
test('WS1047 nut khong ten duoc gan ten, tuong phan Nghe truyen toi', () => {
  assert.ok(html.includes('function fixNames47()'));
  assert.ok(html.includes('html[data-theme=dark] #storyAddToggle{background:#0a6b50!important}'));
  assert.ok(html.includes('#storyAddHint,.addingErr,.storyOpenErr{color:var(--cai-danger)!important'));
});
test('WS1047 tim Cong cu khop tung tu, bo tu noi (vi du goi y phai ra ket qua)', () => {
  assert.ok(html.includes("toks.every"));
  assert.ok(html.includes("'trong'"));
});
test('WS1047 tim Cong cu loc ca the muc OCR, khong chi luoi dau', () => {
  assert.ok(html.includes(".toolGrid button, section.card"));
});
test('WS1047 tim Cong cu tach tu bang khoang trang that trong HTML render', () => {
  assert.ok(html.includes('split(/\\s+/)'));
});
