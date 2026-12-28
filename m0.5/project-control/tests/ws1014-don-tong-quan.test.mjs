// WS1014: don ma chet man Tong quan (Ethan chot bo han, mo thang Tro chuyen).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { renderStartHtml } from '../../../tools/cai-monitor/cai-monitor.mjs';
const monitor = readFileSync(new URL('../../../tools/cai-monitor/cai-monitor.mjs', import.meta.url), 'utf8');
const html = renderStartHtml('linux');
test('WS1014 khong con dinh nghia man Tong quan trong nguon trang', () => {
  assert.doesNotMatch(html, /Tổng quan/);
  assert.doesNotMatch(monitor, /mkScreen\("tong-quan"|navBtn\("tong-quan"|screen-tong-quan|homePrompt|homeCard|homeQuick|homeMode|homeSend|homeHands|homeMic|homeVoiceRow/);
});
test('WS1014 hash/bookmark cu #tong-quan chuyen Tro chuyen, mac dinh Tro chuyen', () => {
  assert.match(html, /id==='tong-quan'\|\|!id\)id='giao-viec'/);
  assert.match(html, /startHash==='tong-quan'\)window\.caiShowScreen\('giao-viec'\)/);
  assert.match(html, /allIds\.indexOf\(start\)>=0\|\|start==="nang-cao"/); // WS1031
});
test('WS1014 viec dang do van o dau Tro chuyen, nav khong nut Tong quan', () => {
  assert.match(html, /homeRecent\.id="homeRecent"/);
  assert.match(html, /chatRecentStrip/);
  assert.doesNotMatch(html, /data-screen="tong-quan"|data-screen=\"tong-quan\"/);
});
