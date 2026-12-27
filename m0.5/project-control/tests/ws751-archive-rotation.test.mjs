// WS751: retention archive rotation thật, dry-run mặc định, apply chuyển cold/ không xóa.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { planRotation, rotateArchives } from "../archive-rotation.mjs";

function seed(t, n = 5) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cai-ws751-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (let i = 0; i < n; i++) {
    const name = `supervisor-state-202612${10 + i}T0000+07.tar.zst`;
    const body = `archive-${i}`;
    fs.writeFileSync(path.join(dir, name), body);
    const sha = crypto.createHash("sha256").update(body).digest("hex");
    fs.writeFileSync(path.join(dir, name.replace(".tar.zst", ".sha256")), `${sha}  ${name}\n`);
    const when = new Date(Date.now() - (n - i) * 86400000);
    fs.utimesSync(path.join(dir, name), when, when);
  }
  return dir;
}

test("WS751 dry-run: giữ 3 mới nhất, không chuyển file", (t) => {
  const dir = seed(t);
  const r = rotateArchives(dir, { keepPerGroup: 3 });
  assert.equal(r.ok, true); assert.equal(r.apply, false);
  assert.equal(r.keep.length, 3); assert.equal(r.rotate.length, 2);
  assert.equal(fs.existsSync(path.join(dir, "cold")), false);
});

test("WS751 apply: chuyển thừa sang cold/ + manifest/audit, rollback được, không xóa", (t) => {
  const dir = seed(t);
  const r = rotateArchives(dir, { keepPerGroup: 3, apply: true });
  assert.equal(r.ok, true, JSON.stringify(r.error || {}));
  assert.equal(r.moved.length, 2);
  for (const m of r.moved) {
    assert.equal(fs.existsSync(path.join(dir, m.name)), false);
    assert.equal(fs.existsSync(path.join(dir, "cold", m.name)), true);
    assert.equal(fs.existsSync(path.join(dir, "cold", m.name.replace(".tar.zst", ".sha256"))), true);
  }
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, "archive-rotation-manifest.json"), "utf8"));
  assert.equal(manifest.schema, "cai-archive-rotation-v1");
  assert.equal(manifest.moved.length, 2);
  const audit = fs.readFileSync(path.join(dir, "archive-rotation-audit.jsonl"), "utf8").trim().split("\n");
  assert.equal(audit.length, 1);
  assert.ok(JSON.parse(audit[0]).hash);
  const again = rotateArchives(dir, { keepPerGroup: 3, apply: true });
  assert.equal(again.moved.length, 0);
});

test("WS751 hash lệch: apply fail-closed, không chuyển", (t) => {
  const dir = seed(t);
  const oldest = fs.readdirSync(dir).filter(f => f.endsWith(".tar.zst")).sort()[0];
  fs.writeFileSync(path.join(dir, oldest.replace(".tar.zst", ".sha256")), "0".repeat(64) + "\n");
  const r = rotateArchives(dir, { keepPerGroup: 3, apply: true });
  assert.equal(r.ok, false); assert.equal(r.error.code, "HASH_NOT_VERIFIED");
  assert.equal(fs.existsSync(path.join(dir, oldest)), true);
});

test("WS751 policy sai + max-age giữ bản mới nhất", (t) => {
  const dir = seed(t, 2);
  assert.throws(() => planRotation(dir, { keepPerGroup: 0 }), /keepPerGroup/);
  const plan = planRotation(dir, { keepPerGroup: 3, maxAgeDays: 1, now: Date.now() + 30 * 86400000 });
  assert.equal(plan.keep.length, 1);
  assert.equal(plan.rotate.length, 1);
});
