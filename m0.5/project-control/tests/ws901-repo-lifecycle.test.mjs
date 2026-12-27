import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import {
  repoLifecycleScan, buildRepoCleanupPlan, executeRepoCleanup, restoreRepoQuarantined,
} from "../product-real-work.mjs";

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date("2026-12-26T00:00:00Z").getTime();
const git = (cwd, args) => execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8" });
const mk = (root, rel, text = "x\n") => {
  const p = path.join(root, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, text);
  return p;
};
const old = (p, days) => { const t = new Date(NOW - days * DAY); fs.utimesSync(p, t, t); };

function seed() {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "cai-ws901-"));
  git(repo, ["init", "-q", "-b", "master"]);
  git(repo, ["config", "user.email", "t@t"]); git(repo, ["config", "user.name", "t"]);
  mk(repo, ".gitignore", ".cai-vm/\n.local-trial/\n.venv/\nnode_modules/\ncai-work-436-benchmark/\n.cai-repo-lifecycle/\n");
  mk(repo, "src/app.mjs", "export const x = 1;\n");
  mk(repo, "reports/evidence.md", "CANARY-WS901-SECRET\n");
  mk(repo, "docs/guide.md", "huong dan\n");
  git(repo, ["add", "-A"]); git(repo, ["commit", "-qm", "init"]);
  // Anh VM cu (dot da dong) + anh VM dang chay (proc gia) + anh moi.
  const vmOld = mk(repo, ".cai-vm/ws871-ubuntu/disk.qcow2", "v".repeat(4096));
  old(path.join(repo, ".cai-vm/ws871-ubuntu"), 60); old(vmOld, 60);
  mk(repo, ".cai-vm/ws886-windows/disk.qcow2", "w".repeat(2048));
  old(path.join(repo, ".cai-vm/ws886-windows"), 60);
  mk(repo, ".cai-vm/ws999-new/disk.qcow2", "n".repeat(1024));
  mk(repo, ".local-trial/models/model.gguf", "m".repeat(8192));
  const venv = mk(repo, ".venv/lib/pkg.py", "p".repeat(1024));
  old(path.join(repo, ".venv"), 10); old(venv, 10);
  const bench = mk(repo, "cai-work-436-benchmark/result.json", "{}\n");
  old(path.join(repo, "cai-work-436-benchmark"), 90); old(bench, 90);
  mk(repo, "cai-home-inventory.sh", "# tam\n");
  mk(repo, "docs/WS898-HOME-INDEX.md", "muc luc\n");
  // /proc gia: tien trinh 9999 dang dung anh windows.
  const proc = fs.mkdtempSync(path.join(os.tmpdir(), "cai-ws901-proc-"));
  fs.mkdirSync(path.join(proc, "9999"), { recursive: true });
  fs.symlinkSync(path.join(repo, ".cai-vm/ws886-windows"), path.join(proc, "9999/cwd"));
  fs.writeFileSync(path.join(proc, "9999/cmdline"),
    `qemu\0-drive\0file=${path.join(repo, ".cai-vm/ws886-windows/disk.qcow2")}\0`);
  fs.writeFileSync(path.join(proc, "9999/stat"), "9999 (qemu) S 1 0 0");
  return { repo, proc };
}
const opts = (proc) => ({ now: NOW, procRoot: proc, selfPid: 424242 });

test("ws901: quet phan loai, tracked/reports khong bao gio ung vien, VM dang dung bi chan", () => {
  const { repo, proc } = seed();
  const r = repoLifecycleScan(repo, opts(proc));
  assert.equal(r.ok, true, r.notice);
  const by = Object.fromEntries(r.items.map((i) => [i.path, i]));
  assert.equal(by["src"].candidate, false);
  assert.equal(by["src"].recommendation, "giu-lau");
  assert.equal(by["reports"].recommendation, "giu-lau");
  assert.equal(by["reports"].candidate, false);
  assert.equal(by[".cai-vm/ws871-ubuntu"].recommendation, "cach-ly");
  assert.equal(by[".cai-vm/ws871-ubuntu"].candidate, true);
  assert.equal(by[".cai-vm/ws871-ubuntu"].batch, "ws871");
  assert.equal(by[".cai-vm/ws886-windows"].busy, true);
  assert.equal(by[".cai-vm/ws886-windows"].candidate, false);
  assert.equal(by[".cai-vm/ws999-new"].recommendation, "can-quyet");
  assert.equal(by[".venv"].recommendation, "xet-xoa");
  assert.equal(by[".venv"].regenerable, true);
  assert.equal(by["cai-work-436-benchmark"].recommendation, "cach-ly");
  assert.equal(by[".local-trial"].recommendation, "can-quyet");
  assert.equal(by["cai-home-inventory.sh"].recommendation, "can-quyet");
  assert.equal(by["docs/WS898-HOME-INDEX.md"].recommendation, "can-quyet");
  assert.ok(r.metrics.candidateBytes > 0);
  assert.ok(r.metrics.vmBytes >= 4096 + 2048 + 1024);
  assert.ok(!JSON.stringify(r).includes("CANARY-WS901-SECRET"), "canary khong lo");
});

test("ws901: ke hoach tong dung luong dung, execute can duyet dung id, cach ly khoi phuc duoc", () => {
  const { repo, proc } = seed();
  const plan = buildRepoCleanupPlan(repo, opts(proc));
  assert.equal(plan.ok, true);
  const sum = plan.candidates.reduce((s, c) => s + c.bytes, 0);
  assert.equal(plan.totalBytes, sum);
  assert.ok(plan.candidates.every((c) => !c.tracked && !c.busy));
  const vm = plan.candidates.find((c) => c.path === ".cai-vm/ws871-ubuntu");
  const src = plan.candidates.find((c) => c.path === "src");
  assert.equal(src, undefined);
  // Chua xac nhan / chua duyet thi khong lam gi.
  assert.equal(executeRepoCleanup(repo, { approvedIds: [vm.id], ...opts(proc) }).ok, false);
  assert.equal(executeRepoCleanup(repo, { confirmed: true, ...opts(proc) }).ok, false);
  assert.ok(fs.existsSync(path.join(repo, ".cai-vm/ws871-ubuntu/disk.qcow2")));
  // Duyet id tracked gia + id VM that: tracked bi chan, VM vao cach ly.
  const scan = repoLifecycleScan(repo, opts(proc));
  const srcItem = scan.items.find((i) => i.path === "src");
  const busyItem = scan.items.find((i) => i.path === ".cai-vm/ws886-windows");
  const r = executeRepoCleanup(repo, {
    approvedIds: [vm.id, srcItem.id, busyItem.id], confirmed: true, ...opts(proc),
  });
  assert.equal(r.ok, true, r.notice);
  assert.equal(r.quarantined.length, 1);
  assert.equal(r.blocked.length, 2);
  assert.ok(!fs.existsSync(path.join(repo, ".cai-vm/ws871-ubuntu")));
  assert.ok(fs.existsSync(path.join(repo, "src/app.mjs")), "ma nguon nguyen ven");
  assert.ok(fs.existsSync(path.join(repo, ".cai-vm/ws886-windows/disk.qcow2")), "VM dang chay nguyen ven");
  const back = restoreRepoQuarantined(repo, [vm.id]);
  assert.equal(back.ok, true, back.notice);
  assert.ok(fs.existsSync(path.join(repo, ".cai-vm/ws871-ubuntu/disk.qcow2")));
});

test("ws901: cache tai tao chi xoa thang khi duyet ro, mac dinh cach ly", () => {
  const { repo, proc } = seed();
  const plan = buildRepoCleanupPlan(repo, opts(proc));
  const venv = plan.candidates.find((c) => c.path === ".venv");
  const r1 = executeRepoCleanup(repo, { approvedIds: [venv.id], confirmed: true, ...opts(proc) });
  assert.equal(r1.quarantined.length, 1);
  assert.equal(r1.deleted.length, 0);
  restoreRepoQuarantined(repo, [venv.id]);
  const r2 = executeRepoCleanup(repo, {
    approvedIds: [venv.id], confirmed: true, allowRegenerableDelete: true, ...opts(proc),
  });
  assert.equal(r2.deleted.length, 1);
  assert.ok(r2.freedBytes > 0);
  assert.ok(!fs.existsSync(path.join(repo, ".venv")));
  const state = JSON.parse(fs.readFileSync(
    path.join(repo, ".cai-repo-lifecycle/quarantine.json"), "utf8"));
  assert.equal(state.purged.length, 1);
  assert.ok(state.purged[0].sha256);
});
