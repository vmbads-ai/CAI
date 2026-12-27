import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const monitor = readFileSync(new URL("../../../tools/cai-monitor/cai-monitor.mjs", import.meta.url), "utf8");
test("WS982 o nhap ro vien nen placeholder ngan, bo Bạn muốn nói gì", () => {
  assert.doesNotMatch(monitor, /Bạn muốn nói gì/);
  assert.match(monitor, /#freePrompt\{border:2px solid #8fb3a2!important;background:#f2f7f4!important;border-radius:16px/);
  assert.match(monitor, /#freePrompt::placeholder\{color:#4c6156/);
  assert.match(monitor, /#freePrompt:focus\{border-color:var\(--accent\)!important/);
  assert.match(monitor, /placeholder="Nhắn cho CAI…"/);
  assert.match(monitor, /task:\["modeTask","Việc cần làm…"/);
});
