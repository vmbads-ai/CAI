import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const monitor = readFileSync(new URL("../../../tools/cai-monitor/cai-monitor.mjs", import.meta.url), "utf8");
test("WS987 gui Tro chuyen khong goi addChat trong ham micro", () => {
  assert.match(monitor, /const caiAddChat=\(who,text\)=>/);
  assert.match(monitor, /caiAddChat\("me",text\);caiAddChat\("cai"/);
  assert.doesNotMatch(monitor, /persPost\(\{action:"chat",text\}\);addChat\(/);
});
test("WS987 script Doc truyen khong vo cu phap vi dau ngoac aria-label", () => {
  // WS997: innerHTML nhay don, aria-label="..." chuan thay &quot;.
  assert.match(monitor, /aria-label="Giọng đọc truyện miền Bắc Trung Nam"/);
  assert.doesNotMatch(monitor, /aria-label=&quot;Giọng đọc truyện/);
});
