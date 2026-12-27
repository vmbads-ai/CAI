// WS802+WS803: 6 approval-broker legacy test files (REVIEW since WS795) verified
// manually green and wired into the suite; proxy security-tests frozen
// because m0.5/proxy/src/proxy.js was never tracked. Mock-only, tmp dirs,
// no network, no real secret; does not activate approval broker/WebAuthn/D2.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const BROKER = [
  ["m0.5/approval-broker/tests/security-tests.js", 11],
  ["m0.5/approval-broker/tests/r28-r29-security-tests.js", 10],
  ["m0.5/approval-broker/tests/r33-r35-security-tests.js", 11],
  ["m0.5/approval-broker/tests/r47-sprint-security-tests.js", 15],
  ["m0.5/approval-broker/tests/r30-integrity-tests.js", 8],
  ["m0.5/approval-broker/tests/run-tests.js", 9],
];
test("WS802/WS803 broker legacy tests run green (64 mock tests)", () => {
  for (const [rel, expected] of BROKER) {
    const r = spawnSync(process.execPath, [path.join(ROOT, rel)], { encoding: "utf8", timeout: 60000 });
    assert.equal(r.status, 0, rel + " exit " + r.status + " " + (r.stderr || "").slice(-400));
    const passed = (r.stdout.match(/^PASS/gm) || []).length;
    assert.equal(passed, expected, rel + " pass count");
    assert.ok(!/^FAIL/m.test(r.stdout), rel + " no FAIL");
  }
});
test("WS802 proxy security-tests frozen until proxy src restored", () => {
  const rel = "m0.5/proxy/tests/security-tests.js";
  const src = fs.readFileSync(path.join(ROOT, rel), "utf8");
  assert.ok(src.includes("WS802 FROZEN"), "frozen marker present");
  assert.ok(!fs.existsSync(path.join(ROOT, "m0.5/proxy/src/proxy.js")),
    "proxy src appeared: re-review and unfreeze WS802 instead of silent run");
});
