import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const monitor = readFileSync(new URL("../../../tools/cai-monitor/cai-monitor.mjs", import.meta.url), "utf8");
test("WS981 Doc truyen tab rieng chi khi bat addon, mac dinh tat", () => {
  assert.match(monitor, /id="addon"><h2>Tiện ích mở rộng \(addon\)<\/h2>/);
  assert.match(monitor, /<input type="checkbox" id="addonStory" aria-label="Bật tiện ích Đọc truyện">/);
  assert.doesNotMatch(monitor, /id="addonStory"[^>]*checked/);
  assert.match(monitor, /\["doc-truyen","Đọc truyện","📖"/);
  assert.match(monitor, /id==="addon"\|\|id==="giong-cai-dat"[^}]*return"cai-dat"/);
  assert.match(monitor, /localStorage\.getItem\("cai-addon-doc-truyen"\)==="1"/);
  assert.match(monitor, /storyNavBtn\.hidden=!on/);
  assert.match(monitor, /if\(id==="doc-truyen"&&!storyAddonOn\(\)\)id="giao-viec"/);
  assert.match(monitor, /screens\["doc-truyen"\]\.appendChild\(storyBox\)/);
  assert.match(monitor, /localStorage\.setItem\("cai-addon-doc-truyen",addonStory\.checked\?"1":"0"\)/);
});
