// WS801: Bun/Rust helper + local embedding/rerank evaluated from real
// usage data -> DEFER (see docs/WS801-EVIDENCE.md). Legacy slice:
// plugin hash literals consolidated into plugin-pin.json single source.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const pin = JSON.parse(fs.readFileSync(path.join(ROOT, "vendor-model-fallback/plugin-pin.json"), "utf8"));
test("WS801 plugin-pin is single source for live hashes", () => {
  for (const [name, hash] of Object.entries(pin.files)) {
    const actual = crypto.createHash("sha256").update(fs.readFileSync(path.join(ROOT, "vendor-model-fallback", name))).digest("hex");
    assert.equal(actual, hash, name);
  }
  for (const f of ["ws697-plugin-verification.test.mjs", "ws699-live-activation-readiness.test.mjs"]) {
    const src = fs.readFileSync(path.join(ROOT, "m0.5/project-control/tests", f), "utf8");
    assert.ok(src.includes("plugin-pin.json"), f + " reads pin");
    assert.ok(!src.includes(pin.files["index.js"]), f + " no hardcoded live hash");
    assert.ok(!src.includes(pin.files["fallback-chain.json"]), f + " no hardcoded chain hash");
  }
});
test("WS801 DEFER record carries reopening conditions", () => {
  const ev = fs.readFileSync(path.join(ROOT, "docs/WS801-EVIDENCE.md"), "utf8");
  for (const k of ["DEFER", "Bun", "Rust", "embedding", "Mo lai khi"]) assert.ok(ev.includes(k), k);
});
