import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const monitor = readFileSync(new URL("../../../tools/cai-monitor/cai-monitor.mjs", import.meta.url), "utf8");
test("WS986/WS990 tab Doc truyen day du tinh nang, luon hien khong addon", () => {
  // Tab rieng: thu vien, chuong, phan vai, dieu khien doc nam trong storyCast/readBar chuyen sang tab
  for (const id of ["storyLibrary","storyToc","storyCastTable","storyRead","vieneuPause","vieneuResume","vieneuStop","vieneuSpeed","storyFile","storyUrl","storySearch","storyBookmark"])
    assert.match(monitor, new RegExp(`id=${id}\\b`), id);
  assert.match(monitor, /screens\["doc-truyen"\]\.appendChild\(storyBox\)/);
  // Giong doc ngay trong tab, dong bo hai chieu voi cai dat giong chung
  assert.match(monitor, /sv\.id="story-voice"/);
  for (const id of ["storyVoiceRegion","storyVoiceGender","storyVoiceRate","storyTtsEngine","storyVoicePreview"])
    assert.match(monitor, new RegExp(`id=${id}\\b`), id);
  assert.match(monitor, /screens\["doc-truyen"\]\.insertBefore\(sv,storyBox\)/);
  assert.match(monitor, /\["storyVoiceRegion","voiceRegion"\]/);
  assert.match(monitor, /\["storyTtsEngine","ttsEngine"\]/);
  assert.match(monitor, /Đổi giọng ngay tại đây, không cần vào Nâng cao/);
  assert.doesNotMatch(monitor, /addonStory|storyAddonOn|cai-addon-doc-truyen/);
  assert.match(monitor, /Thư viện, mục lục chương, phân vai, giọng đọc và điều khiển đọc/);
  for (const id of ["story-zone-resume","story-zone-library","story-zone-add","story-zone-chapters","story-zone-reading","story-zone-cast"])
    assert.match(monitor, new RegExp(id), id);
  assert.match(monitor, /#storyLibrary\{display:grid/);
  assert.match(monitor, /width:106px;height:159px/);
  assert.match(monitor, /#storyNow\{font-family:Georgia,serif/);
  assert.match(monitor, /#vieneuReadBar\{position:sticky;bottom:0/);
  const zoneList = monitor.slice(monitor.indexOf('zone("story-zone-resume"'));
  assert.ok(zoneList.indexOf('zone("story-zone-library"') < zoneList.indexOf('zone("story-zone-chapters"'));
  assert.ok(zoneList.indexOf('zone("story-zone-chapters"') < zoneList.indexOf('zone("story-zone-reading"'));
  assert.ok(zoneList.indexOf('zone("story-zone-reading"') < zoneList.indexOf('zone("story-zone-cast"'));
});
