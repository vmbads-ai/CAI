// WS1030: Nghe truyen - muc luc chon duoc, tam dung dung han tien trinh,
// tat dieu khien noi tat han tieng, dieu khien noi/trang dong bo mot trang thai,
// nut nav Nghe truyen vao dung man doc-truyen (khong lac Cong cu).
import test from 'node:test';
import assert from 'node:assert/strict';
import { renderStartHtml } from '../../../tools/cai-monitor/cai-monitor.mjs';
const html = renderStartHtml('linux');

test('WS1030 mot trang thai player dung chung cho trang va thanh noi', () => {
  assert.match(html, /window\.caiStoryPlayer=window\.caiStoryPlayer\|\|\{state:'idle',session:0\}/);
  assert.match(html, /window\.caiStoryPause=function/);
  assert.match(html, /window\.caiStoryResume=function/);
  assert.match(html, /window\.caiStoryToggle=function/);
  assert.match(html, /caiStoryToggle\)window\.caiStoryToggle\(\)/);
});

test('WS1030 tam dung khong nhay doan: vong doc cho theo dong ho ctx va trang thai paused', () => {
  assert.match(html, /_waitPaused/);
  assert.match(html, /while\(_alive\(\)&&ctx\.currentTime<nextAt-0\.02\)/);
  assert.doesNotMatch(html, /setTimeout\(d,Math\.max\(0,\(nextAt-ctx\.currentTime\)\*1000\)\+80\)/);
});

test('WS1030 tat thanh noi/dung doc tat han moi nguon tieng', () => {
  assert.match(html, /st\.htmlAudio\.pause\(\)/);
  assert.match(html, /speechSynthesis\.cancel\(\)/);
  assert.match(html, /\(st\.sources\|\|\[\]\)\.forEach/);
  assert.match(html, /caiStoryPlayer\.session\+=1/);
  assert.match(html, /if\(!_alive\(\)\)break;if\(okFb\)/);
});

test('WS1030 muc luc: chon chuong la nhay toi, nut Muc luc mo dung vung chuong', () => {
  assert.match(html, /window\.caiStoryTocJump=/);
  assert.match(html, /storyToc'\)\.onchange=\(\)=>window\.caiStoryTocJump/);
  assert.match(html, /story-zone-chapters/);
  assert.match(html, /caiShowScreen\("doc-truyen"\)/);
});

test('WS1030 nav gan thang tung nut vao dung man', () => {
  assert.match(html, /\[\["giao-viec"\],\["viec-cua-toi"\],\["doc-truyen"\],\["cai-dat"\],\["tro-giup"\]\]/);
  assert.match(html, /b\.onclick=function\(\)\{window\.caiShowScreen\(x\[0\]\);\}/);
});
