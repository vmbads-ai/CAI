import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const monitor = readFileSync(new URL("../../../tools/cai-monitor/cai-monitor.mjs", import.meta.url), "utf8");
test("WS981/WS990 Doc truyen la tinh nang luon, tab rieng luon hien, khong bat/tat addon", () => {
  assert.doesNotMatch(monitor, /id="addon"/);
  assert.doesNotMatch(monitor, /addonStory/);
  assert.doesNotMatch(monitor, /cai-addon-doc-truyen/);
  assert.doesNotMatch(monitor, /storyAddonOn/);
  assert.doesNotMatch(monitor, /Tiện ích mở rộng \(addon\)/);
  assert.match(monitor, /\["doc-truyen","Nghe truyện","📖"/);
  assert.match(monitor, /screens\["doc-truyen"\]\.appendChild\(storyBox\)/);
});
