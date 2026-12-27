import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import {
  registerCreatedPath, backfillRegistry, scanFileLifecycle,
  runFileLifecycle, restoreQuarantined, executeQuarantinePurge,
} from "../product-real-work.mjs";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "cai-ws899-"));
const mk = (home, rel, text = "x\n") => {
  const p = path.join(home, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, text);
  return p;
};
const git = (cwd, args) => execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8" });
const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date("2026-12-26T00:00:00Z").getTime();
const old = (p, days) => {
  const t = new Date(NOW - days * DAY);
  fs.utimesSync(p, t, t);
};

function seed() {
  const home = tmp();
  const repo = path.join(home, "linux-setup");
  fs.mkdirSync(path.join(repo, "docs"), { recursive: true });
  git(repo, ["init", "-q", "-b", "master"]);
  git(repo, ["config", "user.email", "t@t"]); git(repo, ["config", "user.name", "t"]);
  mk(repo, "docs/evidence.md", "reports\n");
  git(repo, ["add", "-A"]); git(repo, ["commit", "-qm", "init"]);
  git(repo, ["update-ref", "refs/remotes/origin/master", "HEAD"]);
  const hub = "CAI-sap-xep/gom-thu-muc-cai";
  // Clone thu nghiem sach, cu 60 ngay -> qua han 30 ngay.
  execFileSync("git", ["clone", "-q", repo, path.join(home, hub, "ban-thu-nghiem/ws608-old")]);
  old(path.join(home, hub, "ban-thu-nghiem/ws608-old"), 60);
  // Clone ban cu -> can nguoi, khong tu cach ly.
  execFileSync("git", ["clone", "-q", repo, path.join(home, hub, "ban-thu-nghiem/ws609-dirty")]);
  mk(home, `${hub}/ban-thu-nghiem/ws609-dirty/chua-commit.txt`, "moi\n");
  old(path.join(home, hub, "ban-thu-nghiem/ws609-dirty"), 60);
  mk(home, `${hub}/du-an-va-bao-cao/reports/r.md`, "bao cao\n");
  old(path.join(home, hub, "du-an-va-bao-cao/reports"), 400);
  mk(home, `${hub}/sao-luu/chatgpt_export_backup_20261220_2329/chat.txt`, "CANARY-WS899-SECRET\n");
  old(path.join(home, hub, "sao-luu/chatgpt_export_backup_20261220_2329"), 400);
  const stray = mk(home, `${hub}/linh-tinh/PASS`, "CANARY-WS899-SECRET\n");
  old(stray, 30);
  fs.symlinkSync(path.join(home, hub, "du-an-va-bao-cao/reports"), path.join(home, "reports"));
  mk(home, "linux-ops/ops.txt"); // rai o home, chua gom
  mk(home, "Documents/rieng.txt", "CANARY-WS899-SECRET\n");
  return { home, repo, hub };
}

test("ws899: cong tao dang ky so, noi dat chuan, khong khai bao vao tam, chan secret", () => {
  const { home, repo } = seed();
  const p = mk(home, "ws700-new/a.txt");
  const r = registerCreatedPath({ path: path.join(home, "ws700-new"), kind: "experiment",
    purpose: "thu nghiem WS700", workPackage: "WS700", homeDir: home, repoRoot: repo, now: NOW });
  assert.equal(r.ok, true, r.notice);
  assert.equal(r.entry.group, "ban-thu-nghiem");
  assert.equal(r.entry.retentionDays, 30);
  assert.match(r.standardPath, /ban-thu-nghiem\/ws700-new$/);
  assert.equal(r.compliant, false);
  const reg = JSON.parse(fs.readFileSync(
    path.join(home, "CAI-sap-xep/.cai-sap-xep/registry.json"), "utf8"));
  assert.equal(reg.entries.length, 1);
  assert.ok(!JSON.stringify(reg).includes("CANARY"));
  const undeclared = registerCreatedPath({ path: mk(home, "la.txt"),
    homeDir: home, repoRoot: repo, now: NOW });
  assert.equal(undeclared.entry.group, "tam");
  assert.equal(undeclared.entry.retentionDays, 7);
  const secret = registerCreatedPath({ path: p, kind: "experiment",
    purpose: "CANARY-WS899-SECRET", homeDir: home, repoRoot: repo, now: NOW });
  assert.equal(secret.ok, false);
  assert.equal(secret.reason, "SECRET_BLOCKED");
  const priv = registerCreatedPath({ path: mk(home, "sao-luu-rieng/x.txt"),
    value: "private", purpose: "rieng", homeDir: home, repoRoot: repo, now: NOW });
  assert.equal(priv.entry.retentionDays, null);
});

test("ws899: backfill + quet phat hien rai/qua han/mo coi/trung, chi doc", () => {
  const { home, repo } = seed();
  const bf = backfillRegistry(home, { repoRoot: repo, now: NOW });
  assert.equal(bf.ok, true, bf.notice);
  assert.ok(bf.added >= 5);
  // Muc mo coi: dang ky roi xoa dia.
  const ghost = mk(home, "tam-ghost.txt");
  registerCreatedPath({ path: ghost, kind: "cache", purpose: "cache",
    homeDir: home, repoRoot: repo, now: NOW });
  fs.unlinkSync(ghost);
  // Trung ten+dung luong.
  const d1 = mk(home, "dup-a/same.txt", "12345");
  const d2 = mk(home, "dup-b/same.txt", "12345");
  registerCreatedPath({ path: d1, kind: "temp", purpose: "a", homeDir: home, repoRoot: repo, now: NOW });
  registerCreatedPath({ path: d2, kind: "temp", purpose: "b", homeDir: home, repoRoot: repo, now: NOW });
  const regFile = path.join(home, "CAI-sap-xep/.cai-sap-xep/registry.json");
  const before = fs.readFileSync(regFile, "utf8");
  const scan = scanFileLifecycle(home, { repoRoot: repo, now: NOW,
    config: { scatteredThreshold: 0, tempBudgetBytes: 1 } });
  assert.equal(scan.ok, true, scan.notice);
  assert.ok(scan.scattered.includes("linux-ops"));
  assert.equal(scan.metrics.scatteredOverThreshold, true);
  assert.equal(scan.metrics.tempOverBudget, true);
  const expiredNames = scan.expired.map((e) => e.name);
  assert.ok(expiredNames.includes("ws608-old"), expiredNames.join(","));
  assert.ok(expiredNames.includes("PASS"));
  assert.ok(!expiredNames.includes("ws609-dirty"), "clone ban phai can nguoi");
  assert.ok(!expiredNames.includes("reports"), "bang chung giu lau");
  assert.ok(!expiredNames.some((n) => n.startsWith("chatgpt")), "rieng tu khong qua han");
  assert.ok(scan.needsHuman.some((n) => n.name === "ws609-dirty"));
  assert.ok(scan.orphaned.some((o) => o.name === "tam-ghost.txt"));
  assert.ok(scan.duplicates.some((d) => d.name === "same.txt"));
  assert.match(scan.summary, /Quét vòng đời/);
  assert.ok(!JSON.stringify(scan).includes("CANARY"));
  assert.equal(fs.readFileSync(regFile, "utf8"), before, "quet khong ghi so");
  assert.equal(fs.existsSync(path.join(home, "CAI-sap-xep/cach-ly")), false);
});

test("ws899: run gom+cach ly khong xoa, khoi phuc duoc, purge can duyet+du han+ghi so", () => {
  const { home, repo, hub } = seed();
  const noConfirm = runFileLifecycle(home, { repoRoot: repo, now: NOW });
  assert.equal(noConfirm.ok, false);
  const run = runFileLifecycle(home, { confirmed: true, repoRoot: repo, now: NOW });
  assert.equal(run.ok, true, run.notice);
  assert.ok(run.consolidated.some((m) => m.from === "linux-ops"));
  assert.equal(fs.existsSync(path.join(home, hub, "du-an-va-bao-cao/linux-ops/ops.txt")), true);
  const qNames = run.quarantined.map((q) => q.name);
  assert.ok(qNames.includes("ws608-old"), qNames.join(","));
  assert.ok(qNames.includes("PASS"));
  assert.ok(!qNames.includes("ws609-dirty"));
  assert.equal(fs.existsSync(path.join(home, hub, "ban-thu-nghiem/ws608-old")), false);
  const wsQ = run.quarantined.find((q) => q.name === "ws608-old");
  assert.equal(fs.existsSync(path.join(home, wsQ.quarantinePath)), true);
  // Khoi phuc mot muc.
  const passQ = run.quarantined.find((q) => q.name === "PASS");
  const restored = restoreQuarantined(home, [passQ.id], { repoRoot: repo });
  assert.equal(restored.ok, true, restored.notice);
  assert.equal(fs.existsSync(path.join(home, hub, "linh-tinh/PASS")), true);
  // Purge chua du 30 ngay cach ly -> chan.
  const early = executeQuarantinePurge(home,
    { approvedIds: [wsQ.id], repoRoot: repo, now: NOW + 10 * DAY });
  assert.equal(early.purged.length, 0);
  assert.equal(early.blocked.length, 1);
  assert.equal(fs.existsSync(path.join(home, wsQ.quarantinePath)), true);
  // Khong duyet -> khong xoa.
  const noApproval = executeQuarantinePurge(home, { repoRoot: repo, now: NOW + 40 * DAY });
  assert.equal(noApproval.ok, false);
  // Duyet sai ma -> chan.
  const wrong = executeQuarantinePurge(home,
    { approvedIds: ["lc-khong-co"], repoRoot: repo, now: NOW + 40 * DAY });
  assert.equal(wrong.purged.length, 0);
  // Du han + duyet dung -> xoa that + ghi so.
  const purge = executeQuarantinePurge(home,
    { approvedIds: [wsQ.id], repoRoot: repo, now: NOW + 40 * DAY });
  assert.equal(purge.ok, true, purge.notice);
  assert.equal(purge.purged.length, 1);
  assert.ok(purge.freedBytes > 0);
  assert.equal(fs.existsSync(path.join(home, wsQ.quarantinePath)), false);
  const reg = JSON.parse(fs.readFileSync(
    path.join(home, "CAI-sap-xep/.cai-sap-xep/registry.json"), "utf8"));
  assert.equal(reg.purged.length, 1);
  assert.equal(reg.purged[0].name, "ws608-old");
  assert.match(reg.purged[0].sha256, /^[0-9a-f]{64}$/);
  assert.ok(!JSON.stringify(reg).includes("CANARY"));
  // Rieng tu khong purge ke ca khi bi dua vao cach ly gia + duyet.
  const quarFile = path.join(home, "CAI-sap-xep/.cai-sap-xep/quarantine.json");
  const quar = JSON.parse(fs.readFileSync(quarFile, "utf8"));
  fs.mkdirSync(path.join(home, "CAI-sap-xep/cach-ly/lc-private-chat"), { recursive: true });
  fs.writeFileSync(path.join(home, "CAI-sap-xep/cach-ly/lc-private-chat/x.txt"), "rieng\n");
  quar.items.push({ id: "lc-private", name: "chat", group: "sao-luu", value: "private",
    originalPath: "chat", quarantinePath: "CAI-sap-xep/cach-ly/lc-private-chat",
    bytes: 6, quarantinedAt: new Date(NOW).toISOString(),
    purgeAfter: new Date(NOW).toISOString(), reason: "test", status: "quarantined" });
  fs.writeFileSync(quarFile, JSON.stringify(quar));
  const privPurge = executeQuarantinePurge(home,
    { approvedIds: ["lc-private"], repoRoot: repo, now: NOW + 40 * DAY });
  assert.equal(privPurge.purged.length, 0);
  assert.equal(fs.existsSync(path.join(home, "CAI-sap-xep/cach-ly/lc-private-chat/x.txt")), true);
});

test("ws899: monitor API scan-lifecycle chi doc, view-only chan run/purge", async () => {
  const { home, repo } = seed();
  const { createMonitorServer } = await import("../../../tools/cai-monitor/cai-monitor.mjs");
  const server = createMonitorServer(repo, { historyDir: tmp(), resilienceDir: tmp(), desktopHome: home });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = async (body) => (await fetch(`${base}/api/organize`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  })).json();
  try {
    const scan = await post({ action: "scan-lifecycle", dir: home });
    assert.equal(scan.ok, true, scan.notice);
    assert.ok(scan.metrics.scattered >= 1);
    await post({ action: "view-only" }).catch(() => {});
    const res = await fetch(`${base}/api/resilience`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "view-only" }),
    });
    assert.equal((await res.json()).ok, true);
    const blockedRun = await post({ action: "run-lifecycle", dir: home, confirmed: true });
    assert.equal(blockedRun.reason, "VIEW_ONLY");
    const blockedPurge = await post({ action: "purge-quarantine", dir: home, approvedIds: ["x"] });
    assert.equal(blockedPurge.reason, "VIEW_ONLY");
    const scanAgain = await post({ action: "scan-lifecycle", dir: home });
    assert.equal(scanAgain.ok, true, "quet chi doc van dung o view-only");
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
