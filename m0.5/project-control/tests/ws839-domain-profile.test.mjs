import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { canonicalProtectedPresent, CANONICAL_SKIP_REASON } from './helpers/ws608-protected-fixture.mjs';
const SKIP_CANONICAL = !canonicalProtectedPresent(); // WORK902: CLI snapshot gates on protected state (absent in clean clone)
import {
  DOMAIN_TAGS,
  WORK_PROFILES,
  evaluateProfile,
  lessonsForDomainText,
  parseLessons,
} from "../../../scripts/cai-work-snapshot.mjs";

const SCRIPT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../scripts/cai-work-snapshot.mjs",
);
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

const KB15_FIXTURE = [
  "| ID | Pattern | Loại |",
  "|---|---|---|",
  "| L-01 | Full suite đỏ trên cây chưa commit | PRECONDITION |",
  "| L-03 | Số census cũ chỉ sau vài giờ | ENVIRONMENT |",
  "| L-12 | Số trong handoff stale | CONFIGURATION |",
  "| L-14 | Vòng lặp hash tự tham chiếu | CONFIGURATION |",
  "| WS838 | dòng nhật ký không phải bài học | - |",
].join("\n");

test("parseLessons only accepts lesson rows L-xx", () => {
  const rows = parseLessons(KB15_FIXTURE);
  assert.deepEqual(rows.map((r) => r.id), ["L-01", "L-03", "L-12", "L-14"]);
  assert.match(rows[1].pattern, /census cũ/);
});

test("lessonsForDomainText retrieves tagged lessons per domain", () => {
  assert.deepEqual(lessonsForDomainText(KB15_FIXTURE, "census").map((r) => r.id), ["L-03"]);
  assert.deepEqual(lessonsForDomainText(KB15_FIXTURE, "clipboard").map((r) => r.id), ["L-12"]);
  assert.deepEqual(lessonsForDomainText(KB15_FIXTURE, "hash-manifest").map((r) => r.id), ["L-14"]);
  assert.throws(() => lessonsForDomainText(KB15_FIXTURE, "nope"), /unknown domain/);
  for (const ids of Object.values(DOMAIN_TAGS)) {
    for (const id of ids) assert.match(id, /^L-\d+$/);
  }
});

function fakeSnap(over = {}) {
  return {
    census: { tracked: 1312, staged: 0, modified: 13, reportsOnDisk: 667 },
    protected: { state: "ENVIRONMENT_VALID" },
    short: { bytes: 2465, sections: 7, firstLineOk: true },
    ...over,
  };
}

test("evaluateProfile docs gates on SHORT validity", () => {
  assert.equal(evaluateProfile(fakeSnap(), "docs").pass, true);
  const bad = fakeSnap({ short: { bytes: 3000, sections: 7, firstLineOk: true } });
  const res = evaluateProfile(bad, "docs");
  assert.equal(res.pass, false);
  assert.equal(res.checks.find((c) => c.name === "short-valid").pass, false);
});

test("evaluateProfile research/code gate on staged=0 and census presence", () => {
  assert.equal(evaluateProfile(fakeSnap(), "research").pass, true);
  assert.equal(evaluateProfile(fakeSnap(), "code").pass, true);
  const staged = evaluateProfile(fakeSnap({ census: { tracked: 1312, staged: 2, reportsOnDisk: 667 } }), "code");
  assert.equal(staged.pass, false);
  assert.throws(() => evaluateProfile(fakeSnap(), "bogus"), /unknown profile/);
  // WS842 adds the `closeout` profile (single end-of-WORK gate).
  assert.deepEqual(Object.keys(WORK_PROFILES).sort(), ["closeout", "code", "docs", "research"]);
});

test("CLI --domain census on real repo prints L-03; unknown domain exits 2", { skip: SKIP_CANONICAL && CANONICAL_SKIP_REASON }, () => {
  const ok = spawnSync(process.execPath, [SCRIPT, "--domain", "census"], { cwd: REPO_ROOT, encoding: "utf8" });
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /lessons domain hits=/);
  assert.match(ok.stdout, /L-03:/);
  const bad = spawnSync(process.execPath, [SCRIPT, "--domain", "nope"], { cwd: REPO_ROOT, encoding: "utf8" });
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /unknown domain/);
});

test("CLI --profile docs exits 0 on valid tree; unknown profile exits 2", { skip: SKIP_CANONICAL && CANONICAL_SKIP_REASON }, () => {
  const ok = spawnSync(process.execPath, [SCRIPT, "--profile", "docs"], { cwd: REPO_ROOT, encoding: "utf8" });
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /profile docs: PASS/);
  const bad = spawnSync(process.execPath, [SCRIPT, "--profile", "bogus"], { cwd: REPO_ROOT, encoding: "utf8" });
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /unknown profile/);
});
