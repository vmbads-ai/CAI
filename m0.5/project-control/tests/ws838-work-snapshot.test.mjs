import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { canonicalProtectedPresent, CANONICAL_SKIP_REASON } from './helpers/ws608-protected-fixture.mjs';
// WORK899 env-aware: canonical-protected assertions run where protected set exists (WS619 pattern).
const SKIP_CANONICAL = !canonicalProtectedPresent();
import {
  buildSnapshot,
  parseStatusPorcelain,
  scanStaleInDir,
  shortMetrics,
  shortValid,
} from "../../../scripts/cai-work-snapshot.mjs";

const SCRIPT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../scripts/cai-work-snapshot.mjs",
);
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

test("parseStatusPorcelain counts staged/modified/untracked", () => {
  const text = [
    "M  staged.js",
    " M modified.js",
    "MM both.js",
    "?? new dir/",
    " A added.js",
  ].join("\n");
  const parsed = parseStatusPorcelain(text);
  assert.deepEqual(parsed.staged, ["staged.js", "both.js"]);
  assert.deepEqual(parsed.modified, ["modified.js", "both.js"]);
  assert.deepEqual(parsed.untracked, ["new dir/"]);
});

test("shortMetrics + shortValid enforce 2500B / 7 sections / title", () => {
  const body = ["# CAI CHATGPT HANDOFF — COMPACT (TEST)", ""];
  for (let i = 1; i <= 7; i += 1) body.push(`## ${i}. S${i}`, "- x", "");
  const ok = shortMetrics(Buffer.from(body.join("\n"), "utf8"));
  assert.equal(shortValid(ok), true);
  assert.equal(ok.sections, 7);
  const big = shortMetrics(Buffer.from(body.join("\n") + "x".repeat(3000), "utf8"));
  assert.equal(shortValid(big), false);
  const few = shortMetrics(Buffer.from("# CAI CHATGPT HANDOFF\n## 1. Only\n", "utf8"));
  assert.equal(shortValid(few), false);
});

test("scanStaleInDir finds literal pattern hits with line numbers", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cai-snapshot-stale-"));
  fs.writeFileSync(path.join(dir, "a.md"), "one\nold MANIFEST-OLD here\n");
  fs.writeFileSync(path.join(dir, "b.txt"), "MANIFEST-OLD in txt ignored\n");
  const hits = scanStaleInDir(dir, ["MANIFEST-OLD"]);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].file, "a.md");
  assert.equal(hits[0].line, 2);
  assert.deepEqual(scanStaleInDir(dir, []), []);
});

test("hashFiles via buildSnapshot on fixture root without git fails closed", () => {
  // buildSnapshot requires a git root; fixture without .git must throw (not fake numbers).
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cai-snapshot-nogit-"));
  assert.throws(() => buildSnapshot(dir, {}));
});

test("real repo snapshot: HEAD shape, census sane, protected VALID", { skip: SKIP_CANONICAL && CANONICAL_SKIP_REASON }, () => {
  const snap = buildSnapshot(REPO_ROOT, {});
  assert.match(snap.head, /^[0-9a-f]{40}$/);
  assert.equal(snap.branch, "master");
  assert.ok(snap.census.tracked >= 1300);
  assert.equal(snap.census.staged, 0);
  // Both census definitions present and labeled; on-disk >= git (ignored *.bak-* inflates on-disk).
  assert.ok(snap.census.reportsOnDisk >= snap.census.reportsTracked);
  assert.ok(snap.census.reportsUntrackedOnDisk >= snap.census.reportsUntrackedGit);
  assert.equal(snap.protected.state, "ENVIRONMENT_VALID");
  assert.equal(snap.short !== null, true);
});

test("CLI --json --files emits machine rows; missing file exits 2", { skip: SKIP_CANONICAL && CANONICAL_SKIP_REASON }, () => {
  const rel = "reports/CAI-KNOWLEDGE-BASE/CAI-CHATGPT-HANDOFF-SHORT.md";
  const ok = spawnSync(process.execPath, [SCRIPT, "--json", "--check-short", "--files", rel], {
    cwd: REPO_ROOT,
    encoding: "utf8",
  });
  assert.equal(ok.status, 0, ok.stderr);
  const parsed = JSON.parse(ok.stdout);
  const row = parsed.fileHashes.find((f) => f.path === rel);
  assert.ok(row);
  const disk = fs.readFileSync(path.join(REPO_ROOT, rel));
  assert.equal(row.bytes, disk.length);
  assert.equal(row.sha256, crypto.createHash("sha256").update(disk).digest("hex"));

  const bad = spawnSync(process.execPath, [SCRIPT, "--files", "no-such-file.md"], {
    cwd: REPO_ROOT,
    encoding: "utf8",
  });
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /cannot hash missing file/);
});

test("CLI text output contains snapshot lines", { skip: SKIP_CANONICAL && CANONICAL_SKIP_REASON }, () => {
  const r = spawnSync(process.execPath, [SCRIPT], { cwd: REPO_ROOT, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^HEAD [0-9a-f]{40} \(master\)/m);
  assert.match(r.stdout, /protected ENVIRONMENT_VALID/);
  assert.match(r.stdout, /SHORT bytes=/);
});
