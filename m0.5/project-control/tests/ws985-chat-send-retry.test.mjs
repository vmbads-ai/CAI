import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const monitor = readFileSync(new URL("../../../tools/cai-monitor/cai-monitor.mjs", import.meta.url), "utf8");
test("WS985 tab Tro chuyen + gui tu thu lai khi monitor khoi dong lai", () => {
  assert.match(monitor, /💬 Trò chuyện/);
  assert.doesNotMatch(monitor, /💬 Nhắn cho CAI/);
  assert.match(monitor, /placeholder=\"Trò chuyện…\"/);
  assert.match(monitor, /const persPost=async\(body\)=>\{for\(let i=0;i<3;i\+\+\)/);
  assert.match(monitor, /setTimeout\(res,700\*\(i\+1\)\)/);
  assert.match(monitor, /getElementById\("freeRun"\)\.click\(\)/);
});
