import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const monitor = readFileSync(new URL("../../../tools/cai-monitor/cai-monitor.mjs", import.meta.url), "utf8");
test("WS984 bo hoan toan dong chu tren dau, khong thay chu khac", () => {
  assert.doesNotMatch(monitor, /Muốn CAI làm gì cho bạn|heroTitle|heroPhrases|Hôm nay thế nào\?|Có chuyện gì vui không\?|Bạn muốn bắt đầu từ đâu\?/);
  assert.doesNotMatch(monitor, /class="hero"/);
  assert.match(monitor, /<h1>CAI<\/h1>/);
  assert.match(monitor, /placeholder="Nhắn cho CAI…"/);
});
