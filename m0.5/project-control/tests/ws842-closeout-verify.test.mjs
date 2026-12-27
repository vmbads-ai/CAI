import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { canonicalProtectedPresent, CANONICAL_SKIP_REASON } from './helpers/ws608-protected-fixture.mjs';
// WORK899 env-aware: canonical-protected assertions run where protected set exists (WS619 pattern).
const SKIP_CANONICAL = !canonicalProtectedPresent();
import {
  WORK_PROFILES,
  evaluateProfile,
  parseManifestHashRows,
  sha256Of,
  verifyManifestRows,
} from "../../../scripts/cai-work-snapshot.mjs";

const SCRIPT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../scripts/cai-work-snapshot.mjs",
);
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

const MANIFEST_FIXTURE = [
  "| File | SHA-256 | Bytes |",
  "|---|---|---|",
  "| `reports/a.md` | `aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa` | 10 |",
  "| `reports/b.md` | `bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb` | 20 |",
  "| `reports/SELF.md` (file này) | *không tự chứa* — đăng ký ở KB 06 | — |",
  "| `reports/short.md` | `abc123` | 5 |",
].join("\n");

test("parseManifestHashRows keeps only full-hash rows, skips self/short rows", () => {
  const rows = parseManifestHashRows(MANIFEST_FIXTURE);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.map((r) => r.path), ["reports/a.md", "reports/b.md"]);
  assert.equal(rows[0].bytes, 10);
});

test("verifyManifestRows reports MATCH / CHANGED / MISSING per row", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ws842-"));
  try {
    fs.mkdirSync(path.join(dir, "reports"), { recursive: true });
    const good = Buffer.from("hello manifest");
    fs.writeFileSync(path.join(dir, "reports/a.md"), good);
    fs.writeFileSync(path.join(dir, "reports/b.md"), "tampered content");
    const rows = [
      { path: "reports/a.md", sha256: sha256Of(good), bytes: good.length },
      { path: "reports/b.md", sha256: "b".repeat(64), bytes: 20 },
      { path: "reports/gone.md", sha256: "c".repeat(64), bytes: 1 },
    ];
    const out = verifyManifestRows(dir, rows);
    assert.deepEqual(out.map((r) => r.status), ["MATCH", "CHANGED", "MISSING"]);
    assert.equal(out[0].actualBytes, good.length);
    assert.equal(out[2].actualSha256, null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function fakeSnap(over = {}) {
  return {
    census: { tracked: 1312, staged: 0, modified: 13, reportsOnDisk: 679 },
    protected: { state: "ENVIRONMENT_VALID" },
    short: { bytes: 2483, sections: 7, firstLineOk: true },
    ...over,
  };
}

test("closeout profile gates on all four snapshot checks", () => {
  assert.deepEqual([...WORK_PROFILES.closeout].sort(), [
    "census-present",
    "nothing-staged",
    "protected-valid",
    "short-valid",
  ]);
  assert.equal(evaluateProfile(fakeSnap(), "closeout").pass, true);
  const staged = fakeSnap({ census: { tracked: 1312, staged: 1, modified: 13, reportsOnDisk: 679 } });
  assert.equal(evaluateProfile(staged, "closeout").pass, false);
  const badShort = fakeSnap({ short: { bytes: 2600, sections: 7, firstLineOk: true } });
  assert.equal(evaluateProfile(badShort, "closeout").pass, false);
});

test("CLI --profile closeout PASS on real tree; --verify-manifest WS841 MATCH exit 0; missing manifest exit 2", { skip: SKIP_CANONICAL && CANONICAL_SKIP_REASON }, () => {
  const ok = spawnSync(process.execPath, [SCRIPT, "--profile", "closeout"], { cwd: REPO_ROOT, encoding: "utf8" });
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /profile closeout: PASS/);

  const mv = spawnSync(
    process.execPath,
    [SCRIPT, "--verify-manifest", "reports/CAI-WORK-841-DIFF-AND-MANIFEST.md"],
    { cwd: REPO_ROOT, encoding: "utf8" },
  );
  assert.equal(mv.status, 0, mv.stderr);
  assert.match(mv.stdout, /manifest_verify .*rows=5 match=5 changed=0 missing=0/);

  const gone = spawnSync(process.execPath, [SCRIPT, "--verify-manifest", "reports/NOPE.md"], { cwd: REPO_ROOT, encoding: "utf8" });
  assert.equal(gone.status, 2);
  assert.match(gone.stderr, /manifest not found/);
});

test("CLI combined one-invocation closeout carries hashes + stale + profile together", { skip: SKIP_CANONICAL && CANONICAL_SKIP_REASON }, () => {
  const r = spawnSync(
    process.execPath,
    [
      SCRIPT,
      "--check-short",
      "--profile",
      "closeout",
      "--files",
      "reports/CAI-WORK-842-EXECUTION-LOG.md",
      "--stale",
      "c672150e85d5",
    ],
    { cwd: REPO_ROOT, encoding: "utf8" },
  );
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /file_hashes \(markdown rows\):/);
  assert.match(r.stdout, /profile closeout: PASS/);
  assert.match(r.stdout, /stale_scan hits=0:/);
});
