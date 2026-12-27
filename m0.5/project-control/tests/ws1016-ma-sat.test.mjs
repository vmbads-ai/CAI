// WS1016: ma sat anh WS1015 (panel Phan vai che, Nghe tiep trong thua, the sach cat chu).
import test from 'node:test';
import assert from 'node:assert/strict';
import { renderStartHtml } from '../../../tools/cai-monitor/cai-monitor.mjs';
const html = renderStartHtml('linux');
test('WS1016 panel Phan vai chi hien khi da mo sach va bam mo', () => {
  assert.match(html, /#story-zone-cast\.castSheet\{display:none!important\}/);
  assert.match(html, /body\.caiStoryOpened #story-zone-cast\.castSheet\.castOpen\{display:block!important;bottom:9\.5rem/);
  assert.match(html, /__caiStoryOpened/);
});
test('WS1016 Nghe tiep an dong trong va nut Them thua khi co sach', () => {
  assert.match(html, /#story-zone-resume\.hasBook \.emptyHint,#story-zone-resume\.hasBook \.resumeAddDup\{display:none!important\}/);
  assert.match(html, /classList\.toggle\('hasBook',hasBook\)/);
});
test('WS1016 the sach khong cat ten phan tram thoi gian', () => {
  assert.match(html, /#storyLibrary \.attachChip span\{display:block!important;-webkit-line-clamp:unset!important;overflow:visible!important/);
  assert.match(html, /#storyLibrary \.storyProg\{display:block;overflow:visible/);
  assert.match(html, /grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
});
