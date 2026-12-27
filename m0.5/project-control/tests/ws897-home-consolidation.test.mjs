import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  homeConsolidationPlan, executeHomeConsolidation, undoHomeConsolidation,
} from "../product-real-work.mjs";
import { createMonitorServer } from "../../../tools/cai-monitor/cai-monitor.mjs";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "cai-ws897-"));
const mk = (home, rel, text = "x\n") => {
  const p = path.join(home, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, text);
  return p;
};

function seedHome() {
  const home = tmp();
  mk(home, "ws608-sim-full/a.txt");
  mk(home, "ws669-final-clone/a.txt");
  mk(home, "ws700-busy/a.txt");
  mk(home, "PASS"); mk(home, "os"); mk(home, "install_chrome.sh");
  mk(home, "ai-collab/a.txt");
  mk(home, "reports/a.txt");
  mk(home, "linux-setup-hwlab/a.txt");
  mk(home, "chatgpt_export_backup_20261220_2329/a.txt");
  mk(home, "linux-ops/a.txt");
  // Dich cua linux-ops da co san: phai chan, khong ghi de.
  mk(home, "CAI-sap-xep/gom-thu-muc-cai/du-an-va-bao-cao/linux-ops/cu.txt", "cu\n");
  // Ung vien la symlink: phai chan.
  const outside = tmp();
  fs.symlinkSync(outside, path.join(home, "ai-system"));
  // Ca nhan / an / he thong / repo: giu nguyen tuyet doi.
  mk(home, "Documents/rieng.txt", "rieng\n");
  mk(home, "Games/game.txt");
  mk(home, ".secrets/keep.txt", "khong doc\n");
  mk(home, ".ssh/keep.txt", "khong doc\n");
  mk(home, "linux-setup/package.json", "{}\n");
  mk(home, "Projects/muse-desk-tool/a.txt");
  mk(home, "bin/fix-lan");
  mk(home, "scripts/x.sh");
  // /proc gia: mot tien trinh dang dung cwd trong ws700-busy.
  const proc = tmp();
  fs.mkdirSync(path.join(proc, "4242"));
  fs.symlinkSync(path.join(home, "ws700-busy"), path.join(proc, "4242", "cwd"));
  return { home, proc, repoRoot: path.join(home, "linux-setup") };
}

test("ws897: preview phan loai dung danh sach chot, chan symlink/dich trung/dang dung, khong sua gi", () => {
  const { home, proc, repoRoot } = seedHome();
  const plan = homeConsolidationPlan(home, { repoRoot, procRoot: proc });
  assert.equal(plan.ok, true, plan.notice);
  const byFrom = Object.fromEntries(plan.moves.map((m) => [m.from, m]));
  assert.deepEqual(Object.keys(byFrom).sort(), [
    "PASS", "ai-collab", "chatgpt_export_backup_20261220_2329",
    "install_chrome.sh", "linux-setup-hwlab", "os", "reports",
    "ws608-sim-full", "ws669-final-clone",
  ]);
  assert.equal(byFrom["ws608-sim-full"].group, "ban-thu-nghiem");
  assert.equal(byFrom["ws608-sim-full"].symlinkBack, false);
  assert.equal(byFrom["PASS"].group, "linh-tinh");
  assert.equal(byFrom["ai-collab"].group, "du-an-va-bao-cao");
  assert.equal(byFrom["ai-collab"].symlinkBack, true);
  assert.equal(byFrom["chatgpt_export_backup_20261220_2329"].group, "sao-luu");
  assert.ok(byFrom["reports"].to.startsWith("CAI-sap-xep/gom-thu-muc-cai/"));
  const blocked = Object.fromEntries(plan.blocked.map((b) => [b.name, b.reason]));
  assert.equal(blocked["ai-system"], "SYMLINK_BLOCKED");
  assert.equal(blocked["linux-ops"], "DEST_EXISTS");
  assert.equal(blocked["ws700-busy"], "IN_USE");
  const skipped = plan.skipped.map((s) => s.name);
  for (const keep of ["Documents", "Games", ".secrets", ".ssh", "linux-setup", "Projects", "bin", "scripts"]) {
    assert.ok(skipped.includes(keep), `giu nguyen ${keep}`);
  }
  // Preview chi doc.
  assert.ok(fs.existsSync(path.join(home, "ws608-sim-full", "a.txt")));
  assert.ok(!fs.existsSync(path.join(home, "CAI-sap-xep", ".cai-sap-xep")));
});

test("ws897: execute can confirmed, symlink-back dung, manifest du, undo tron ven", () => {
  const { home, proc, repoRoot } = seedHome();
  const no = executeHomeConsolidation(home, { confirmed: false, repoRoot, procRoot: proc });
  assert.equal(no.ok, false); assert.equal(no.reason, "NEED_CONFIRM");
  assert.ok(fs.existsSync(path.join(home, "ws608-sim-full")));

  const done = executeHomeConsolidation(home, { confirmed: true, repoRoot, procRoot: proc });
  assert.equal(done.ok, true, done.notice);
  assert.equal(done.moved.length, 9);
  const hub = path.join(home, "CAI-sap-xep", "gom-thu-muc-cai");
  // Chuyen han, khong loi tat cho cu.
  assert.ok(!fs.existsSync(path.join(home, "ws608-sim-full")));
  assert.ok(fs.existsSync(path.join(hub, "ban-thu-nghiem", "ws608-sim-full", "a.txt")));
  assert.ok(!fs.existsSync(path.join(home, "PASS")));
  assert.ok(fs.existsSync(path.join(hub, "linh-tinh", "PASS")));
  // Chuyen + loi tat cho cu tro dung dich.
  assert.ok(fs.lstatSync(path.join(home, "ai-collab")).isSymbolicLink());
  assert.equal(fs.readlinkSync(path.join(home, "ai-collab")),
    path.join(hub, "du-an-va-bao-cao", "ai-collab"));
  assert.ok(fs.existsSync(path.join(home, "ai-collab", "a.txt")));
  assert.ok(fs.lstatSync(path.join(home, "chatgpt_export_backup_20261220_2329")).isSymbolicLink());
  // Bi chan / ca nhan / an khong dung.
  assert.ok(fs.existsSync(path.join(home, "linux-ops", "a.txt")));
  assert.equal(fs.readFileSync(path.join(hub, "du-an-va-bao-cao", "linux-ops", "cu.txt"), "utf8"), "cu\n");
  assert.ok(fs.existsSync(path.join(home, "ws700-busy", "a.txt")));
  assert.equal(fs.readFileSync(path.join(home, "Documents", "rieng.txt"), "utf8"), "rieng\n");
  assert.ok(fs.existsSync(path.join(home, ".secrets", "keep.txt")));
  assert.ok(fs.existsSync(path.join(home, "linux-setup", "package.json")));
  // Manifest trong CAI-sap-xep/.cai-sap-xep du de undo.
  const manifestFile = path.join(home, "CAI-sap-xep", ".cai-sap-xep", `${done.id}.json`);
  const manifest = JSON.parse(fs.readFileSync(manifestFile, "utf8"));
  assert.equal(manifest.status, "done");
  assert.equal(manifest.moves.length, 9);

  const undo = undoHomeConsolidation(home, done.id, { repoRoot });
  assert.equal(undo.ok, true, undo.notice);
  assert.ok(fs.existsSync(path.join(home, "ws608-sim-full", "a.txt")));
  assert.ok(fs.existsSync(path.join(home, "PASS")));
  assert.ok(!fs.lstatSync(path.join(home, "ai-collab")).isSymbolicLink());
  assert.ok(fs.existsSync(path.join(home, "ai-collab", "a.txt")));
  assert.ok(!fs.lstatSync(path.join(home, "chatgpt_export_backup_20261220_2329")).isSymbolicLink());
  assert.ok(!fs.existsSync(path.join(hub, "ban-thu-nghiem", "ws608-sim-full")));
  const again = undoHomeConsolidation(home, done.id, { repoRoot });
  assert.equal(again.ok, true); assert.equal(again.alreadyUndone, true);
});

test("ws897: home he thong/repo bi chan; id undo sai bi chan", () => {
  const { home, repoRoot } = seedHome();
  assert.equal(homeConsolidationPlan("/etc").reason, "DIR_SYSTEM");
  assert.equal(homeConsolidationPlan(repoRoot, { repoRoot }).reason, "DIR_IN_REPO");
  assert.equal(undoHomeConsolidation(home, "../etc", { repoRoot }).reason, "ID_INVALID");
  assert.equal(undoHomeConsolidation(home, "gom-home-khong-co", { repoRoot }).reason, "NOT_FOUND");
});

test("ws897: monitor API preview-home/execute-home, view-only chan execute-home", async () => {
  const { home, repoRoot } = seedHome();
  const histDir = tmp(); const resDir = tmp();
  const server = createMonitorServer(repoRoot, { historyDir: histDir, resilienceDir: resDir });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = async (p, body) => (await fetch(base + p, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  })).json();
  try {
    await post("/api/resilience", { action: "grant" });
    const plan = await post("/api/organize", { action: "preview-home", dir: home });
    assert.equal(plan.ok, true, plan.notice);
    assert.ok(plan.moves.some((m) => m.from === "ws608-sim-full"));
    const noConfirm = await post("/api/organize", { action: "execute-home", dir: home });
    assert.equal(noConfirm.reason, "NEED_CONFIRM");
    await post("/api/resilience", { action: "view-only" });
    const blocked = await post("/api/organize", { action: "execute-home", dir: home, confirmed: true });
    assert.equal(blocked.reason, "VIEW_ONLY");
    assert.ok(fs.existsSync(path.join(home, "ws608-sim-full", "a.txt")));
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
