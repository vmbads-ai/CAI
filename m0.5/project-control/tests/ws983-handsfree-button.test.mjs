import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const monitor = readFileSync(new URL("../../../tools/cai-monitor/cai-monitor.mjs", import.meta.url), "utf8");
test("WS983 ranh tay nut rieng ngoai o nhap, bat tat ro trang thai", () => {
  assert.match(monitor, /id="handsBtn" class="modeBtn handsBtn" aria-pressed="false"/);
  assert.match(monitor, /aria-label="Bật rảnh tay">🎧/); // WS1005 icon trong o nhap
  assert.match(monitor, /Tắt rảnh tay \(đang bật\)/);
  assert.doesNotMatch(monitor, /<option value="hands">/);
  assert.match(monitor, /handsBtn\.onclick=/);
  assert.match(monitor, /caiSetHandsUI/);
  assert.match(monitor, /\.handsBtn\[aria-pressed="true"\]/);
  // nut nam trong hang che do, truoc o nhap freePrompt
  assert.ok(monitor.indexOf('id="handsBtn"') < monitor.indexOf('id="freePrompt"'));
});
