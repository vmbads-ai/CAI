import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const monitor = readFileSync(new URL("../../../tools/cai-monitor/cai-monitor.mjs", import.meta.url), "utf8");
test("WS986 tab Doc truyen day du tinh nang, Nang cao chi bat/tat addon", () => {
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
  // Addon tat: vao thang #doc-truyen ve Tro chuyen, khong nhay vao Nang cao
  assert.match(monitor, /if\(id==="doc-truyen"&&!storyAddonOn\(\)\)id="giao-viec"/);
  assert.doesNotMatch(monitor, /id==="doc-truyen"&&!storyAddonOn\(\)\)id="cai-dat"/);
  // Nang cao chi bat/tat
  assert.match(monitor, /Ở đây chỉ bật\/tắt tiện ích/);
  assert.match(monitor, /Thư viện, mục lục chương, phân vai, giọng đọc và điều khiển đọc/);
});
