import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import {
  homeConsolidationPlan, homeConsolidationIndex,
  renderHomeConsolidationIndex, writeHomeConsolidationIndex,
} from "../product-real-work.mjs";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "cai-ws898-"));
const mk = (home, rel, text = "x\n") => {
  const p = path.join(home, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, text);
  return p;
};
const git = (cwd, args) => execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8" });

function seed() {
  const home = tmp();
  const repo = path.join(home, "linux-setup");
  fs.mkdirSync(path.join(repo, "docs"), { recursive: true });
  git(repo, ["init", "-q", "-b", "master"]);
  git(repo, ["config", "user.email", "t@t"]); git(repo, ["config", "user.name", "t"]);
  mk(repo, "docs/evidence.md", "reports ws608-sim-full reports\n");
  git(repo, ["add", "-A"]); git(repo, ["commit", "-qm", "init"]);
  git(repo, ["update-ref", "refs/remotes/origin/master", "HEAD"]);
  const hub = "CAI-sap-xep/gom-thu-muc-cai";
  // Clone sach, moc trong master (clone tu repo).
  execFileSync("git", ["clone", "-q", repo, path.join(home, hub, "ban-thu-nghiem/ws608-sim-full")]);
  // Clone ban: them file chua commit.
  execFileSync("git", ["clone", "-q", repo, path.join(home, hub, "ban-thu-nghiem/ws609-dirty")]);
  mk(home, `${hub}/ban-thu-nghiem/ws609-dirty/chua-commit.txt`, "moi\n");
  mk(home, `${hub}/du-an-va-bao-cao/reports/r.md`, "bao cao\n");
  mk(home, `${hub}/du-an-va-bao-cao/ai-collab/a.txt`);
  mk(home, `${hub}/du-an-va-bao-cao/linux-setup-hwlab/vm/disk.img`, "0".repeat(5000));
  mk(home, `${hub}/du-an-va-bao-cao/linux-setup-hwlab/src/a.txt`);
  mk(home, `${hub}/sao-luu/chatgpt_export_backup_20261220_2329/chat.txt`, "CANARY-WS898-SECRET\n");
  mk(home, `${hub}/linh-tinh/PASS`, "CANARY-WS898-SECRET\n");
  fs.symlinkSync(path.join(home, hub, "du-an-va-bao-cao/reports"), path.join(home, "reports"));
  mk(home, "linux-ops/ops.txt"); // chua gom
  mk(home, "Documents/rieng.txt", "CANARY-WS898-SECRET\n");
  return { home, repo };
}

test("ws898: index phan loai/khuyen nghi dung, dirty giu tam, khong lo canary", () => {
  const { home, repo } = seed();
  const idx = homeConsolidationIndex(home, { repoRoot: repo });
  assert.equal(idx.ok, true, idx.notice);
  const by = Object.fromEntries(idx.items.map((i) => [i.name, i]));
  assert.equal(by["ws608-sim-full"].keep, "xet-xoa");
  assert.equal(by["ws608-sim-full"].git.inMaster, true);
  assert.equal(by["ws608-sim-full"].git.dirtyFiles, 0);
  assert.equal(by["ws609-dirty"].keep, "giu-tam");
  assert.ok(by["ws609-dirty"].git.dirtyFiles >= 1);
  assert.equal(by["reports"].keep, "giu-lau");
  assert.equal(by["reports"].docsMentions, 2);
  assert.equal(by["ai-collab"].keep, "giu-lau");
  assert.equal(by["chatgpt_export_backup_20261220_2329"].keep, "giu-rieng-tu");
  assert.equal(by["PASS"].keep, "xet-xoa");
  assert.equal(by["linux-ops"].status, "chua-gom");
  assert.equal(by["linux-setup-hwlab"].keep, "xet-rieng");
  assert.equal(by["linux-setup-hwlab"].children[0].name, "vm");
  assert.ok(!by["Documents"]);
  assert.equal(idx.wsSummary.count, 2);
  assert.equal(idx.wsSummary.dirty, 1);
  const md = renderHomeConsolidationIndex(idx);
  assert.ok(md.includes("Mục lục tra cứu"));
  assert.ok(md.includes("linux-setup-hwlab"));
  assert.ok(!JSON.stringify(idx).includes("CANARY-WS898-SECRET"));
  assert.ok(!md.includes("CANARY-WS898-SECRET"));
});

test("ws898: write index ghi markdown atomic vao docs du an", () => {
  const { home, repo } = seed();
  const out = path.join(repo, "docs/WS898-HOME-INDEX.md");
  const r = writeHomeConsolidationIndex(home, { repoRoot: repo, outPath: out });
  assert.equal(r.ok, true, r.notice);
  assert.deepEqual(r.notConsolidated, ["linux-ops"]);
  const md = fs.readFileSync(out, "utf8");
  assert.ok(md.includes("ws609-dirty"));
  assert.ok(!md.includes("CANARY-WS898-SECRET"));
});

test("ws898: cwd cua tien trinh cha khong chan gom (linux-ops), tien trinh khac van chan", () => {
  const home = tmp();
  mk(home, "linux-ops/a.txt");
  mk(home, "ws700-busy/a.txt");
  const proc = tmp();
  // self=1000, cha=999 dang dung cwd trong linux-ops; 4242 la tien trinh khac.
  for (const [pid, ppid, cwd] of [
    ["1000", "999", home], ["999", "1", path.join(home, "linux-ops")],
    ["4242", "1", path.join(home, "ws700-busy")],
  ]) {
    fs.mkdirSync(path.join(proc, pid));
    fs.writeFileSync(path.join(proc, pid, "stat"), `${pid} (node) S ${ppid} 0 0\n`);
    fs.symlinkSync(cwd, path.join(proc, pid, "cwd"));
  }
  const plan = homeConsolidationPlan(home, { procRoot: proc, selfPid: 1000 });
  assert.equal(plan.ok, true, plan.notice);
  assert.ok(plan.moves.some((m) => m.from === "linux-ops"), "linux-ops phai duoc gom");
  assert.ok(plan.blocked.some((b) => b.name === "ws700-busy" && b.reason === "IN_USE"));
});
