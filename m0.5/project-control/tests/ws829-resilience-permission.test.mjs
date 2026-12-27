import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  INTERRUPTIONS, interruptionNotice, createJob, readJob, runJob, resumeJob,
  verifyJob, clearSafeMode, grantSimple, revokeAll, revokePart, setMode,
  setAdvancedToggle, readPermissions, checkPermission, guardRead, scrubForLog,
  resilienceSummary,
} from "../product-resilience.mjs";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "cai-ws829-"));
const CANARY = "CANARY-WS829-FAKE-123456";

test("ws829: 4 loai ngat thong bao binh dan dung mau, 0 paid", async () => {
  assert.deepEqual(INTERRUPTIONS, ["quota", "network", "power", "closed"]);
  assert.ok(interruptionNotice("quota").notice.includes("Đã hết quota token. CAI tạm dừng và chờ lượt hồi phục."));
  assert.ok(interruptionNotice("power").notice.includes("CAI vừa gặp lỗi và đang tự phục hồi. Bạn cứ chờ, đừng tắt máy."));
  for (const k of INTERRUPTIONS) {
    assert.equal(interruptionNotice(k).paidFallback, false);
    const dir = tmp();
    assert.equal(createJob(dir, { id: `viec-${k}` }).ok, true);
    const paused = await runJob(dir, `viec-${k}`, { interruptAt: 2, interruptKind: k });
    assert.equal(paused.paused, true, k);
    assert.equal(paused.job.steps.filter((s) => s.status === "verified").length, 2, k);
    const done = await resumeJob(dir, `viec-${k}`);
    assert.equal(done.ok, true, k);
    assert.equal(done.job.status, "done_verified", k);
    assert.equal(verifyJob(done.job).ok, true, k);
    // Buoc da verified khong chay lai.
    assert.deepEqual(done.job.steps.map((s) => s.runs), [1, 1, 1, 1, 1], k);
    // Resume lai nhieu lan: idempotent, checksum khong doi.
    const again = await resumeJob(dir, `viec-${k}`);
    assert.equal(again.alreadyDone, true, k);
    assert.equal(again.checksum, done.checksum, k);
  }
});

test("ws829: ngat tai moi diem + checksum khop chay thang", async () => {
  const refDir = tmp();
  createJob(refDir, { id: "viec-thang" });
  const ref = await runJob(refDir, "viec-thang");
  assert.equal(ref.ok, true);
  for (let at = 0; at < 5; at++) {
    const dir = tmp();
    createJob(dir, { id: "viec-thang" });
    const paused = await runJob(dir, "viec-thang", { interruptAt: at, interruptKind: "closed" });
    assert.equal(paused.paused, true, `at=${at}`);
    const done = await resumeJob(dir, "viec-thang");
    assert.equal(done.checksum, ref.checksum, `at=${at}`);
    assert.deepEqual(done.job.steps.map((s) => s.runs), [1, 1, 1, 1, 1], `at=${at}`);
  }
});

test("ws829: so ben nguyen tu 0600/0700, tu choi trong repo", async () => {
  const dir = tmp();
  createJob(dir, { id: "viec-quyen-file" });
  await runJob(dir, "viec-quyen-file", { interruptAt: 1, interruptKind: "network" });
  assert.equal(fs.statSync(dir).mode & 0o777, 0o700);
  assert.equal(fs.statSync(path.join(dir, "viec-viec-quyen-file.json")).mode & 0o777, 0o600);
  assert.equal(fs.readdirSync(dir).filter((f) => f.endsWith(".tmp")).length, 0);
  const repo = tmp();
  const inside = path.join(repo, "data");
  assert.equal(createJob(inside, { id: "viec-trong-repo", repoRoot: repo }).reason, "RESILIENCE_IN_REPO");
  assert.equal(grantSimple(inside, { repoRoot: repo }).reason, "RESILIENCE_IN_REPO");
});

test("ws829: hai resume song song chi mot luot (khoa)", async () => {
  const dir = tmp();
  createJob(dir, { id: "viec-song-song" });
  let calls = 0;
  const slow = async (step) => { calls++; await new Promise((r) => setTimeout(r, 30)); return `xong:${step.id}`; };
  const [a, b] = await Promise.all([
    runJob(dir, "viec-song-song", { stepRunner: slow }),
    runJob(dir, "viec-song-song", { stepRunner: slow }),
  ]);
  const oks = [a, b].filter((r) => r.ok);
  const blocked = [a, b].filter((r) => r.reason === "ALREADY_RUNNING");
  assert.equal(oks.length, 1);
  assert.equal(blocked.length, 1);
  assert.equal(calls, 5);
});

test("ws829: loi lap 3 lan vao safe mode, khong vong crash", async () => {
  const dir = tmp();
  createJob(dir, { id: "viec-loi" });
  const boom = async () => { throw new Error("loi gia lap"); };
  assert.equal((await runJob(dir, "viec-loi", { stepRunner: boom })).reason, "STEP_FAILED");
  assert.equal((await runJob(dir, "viec-loi", { stepRunner: boom })).reason, "STEP_FAILED");
  const third = await runJob(dir, "viec-loi", { stepRunner: boom });
  assert.equal(third.reason, "SAFE_MODE");
  assert.ok(third.notice.includes("ổn định"));
  // Safe mode chan chay tiep, khong tu thu lai vo han.
  assert.equal((await runJob(dir, "viec-loi")).reason, "SAFE_MODE");
  assert.equal(clearSafeMode(dir, "viec-loi").reason, "CONFIRM_REQUIRED");
  assert.equal(clearSafeMode(dir, "viec-loi", { confirmed: true }).ok, true);
  assert.equal((await runJob(dir, "viec-loi")).ok, true);
});

test("ws829: quyen Don gian 1 lan nho sau restart, thu hoi ngay khong xoa du lieu", async () => {
  const dir = tmp();
  createJob(dir, { id: "viec-du-lieu" });
  await runJob(dir, "viec-du-lieu");
  assert.equal(checkPermission(dir, "model").allowed, false);
  assert.equal(grantSimple(dir).ok, true);
  // Doc lai tu dia = mo lai CAI: nho quyen, viec thuong khong hoi lai.
  assert.equal(readPermissions(dir).permissions.granted, true);
  for (const a of ["model", "network", "background", "update", "micro", "boot-recovery"]) {
    const c = checkPermission(dir, a);
    assert.equal(c.allowed, true, a);
    assert.equal(c.askAgain, false, a);
  }
  assert.equal(fs.statSync(path.join(dir, "quyen.json")).mode & 0o777, 0o600);
  // Thu hoi tung phan.
  for (const [part, action] of [["micro", "micro"], ["wake", "wake"], ["background", "background"], ["bootRecovery", "boot-recovery"]]) {
    grantSimple(dir);
    if (part === "wake") { // wake mac dinh tat, bat roi thu hoi
      const p = readPermissions(dir).permissions; p.parts.wake = true;
      fs.writeFileSync(path.join(dir, "quyen.json"), JSON.stringify(p));
      assert.equal(checkPermission(dir, "wake").allowed, true);
    }
    assert.equal(revokePart(dir, part).ok, true, part);
    assert.equal(checkPermission(dir, action).allowed, false, action);
  }
  // Thu hoi toan bo: hieu luc ngay, du lieu con nguyen.
  grantSimple(dir);
  assert.equal(revokeAll(dir).ok, true);
  assert.equal(checkPermission(dir, "model").allowed, false);
  assert.equal(checkPermission(dir, "background").allowed, false);
  assert.equal(readJob(dir, "viec-du-lieu").job.status, "done_verified");
});

test("ws829: Nang cao tat tung quyen chan that, chuyen mode khong mat du lieu, config hong ve Simple an toan", async () => {
  const dir = tmp();
  const root = tmp();
  fs.writeFileSync(path.join(root, "ghi-chu.txt"), "noi dung cong khai");
  createJob(dir, { id: "viec-mode" });
  grantSimple(dir);
  assert.equal(setMode(dir, "advanced").ok, true);
  const cases = [["folder", "folder-read", { targetPath: "ghi-chu.txt", allowedRoot: root }],
    ["network", "network", {}], ["model", "model", {}], ["background", "background", {}], ["update", "update", {}]];
  for (const [toggle, action, opts] of cases) {
    assert.equal(checkPermission(dir, action, opts).allowed, true, toggle);
    setAdvancedToggle(dir, toggle, false);
    const c = checkPermission(dir, action, opts);
    assert.equal(c.allowed, false, toggle);
    assert.equal(c.reason, "ADVANCED_TOGGLE_OFF", toggle);
    setAdvancedToggle(dir, toggle, true);
    assert.equal(checkPermission(dir, action, opts).allowed, true, toggle);
  }
  // Chuyen qua lai khong mat viec/quyen da cap.
  setMode(dir, "simple");
  assert.equal(readPermissions(dir).permissions.granted, true);
  assert.ok(readJob(dir, "viec-mode").job);
  setMode(dir, "advanced"); setMode(dir, "simple");
  assert.ok(readJob(dir, "viec-mode").job);
  // Config hong: ve Simple an toan, chan viec can quyen, cap lai duoc.
  fs.writeFileSync(path.join(dir, "quyen.json"), "{hong-phai-json");
  const r = readPermissions(dir);
  assert.equal(r.corrupt, true);
  assert.equal(r.permissions.mode, "simple");
  assert.equal(r.permissions.granted, false);
  assert.equal(checkPermission(dir, "model").allowed, false);
  assert.equal(grantSimple(dir).ok, true);
  assert.equal(checkPermission(dir, "model").allowed, true);
  assert.ok(readJob(dir, "viec-mode").job);
});

test("ws829: chan ngoai pham vi ../, symlink ra ngoai, .env/canary khong lot", async () => {
  const dir = tmp(); const root = tmp(); const outside = tmp();
  grantSimple(dir);
  fs.writeFileSync(path.join(root, "ok.txt"), "du lieu cong khai mau");
  fs.writeFileSync(path.join(outside, "rieng.txt"), "ngoai pham vi");
  fs.writeFileSync(path.join(root, ".env"), `FAKE_KEY=${CANARY}`);
  fs.writeFileSync(path.join(root, "canary.txt"), `ma gia ${CANARY}`);
  fs.symlinkSync(path.join(outside, "rieng.txt"), path.join(root, "lien-ket.txt"));
  assert.equal(guardRead(dir, { allowedRoot: root, targetPath: "ok.txt" }).ok, true);
  const trav = guardRead(dir, { allowedRoot: root, targetPath: path.join("..", path.basename(outside), "rieng.txt") });
  assert.equal(trav.ok, false);
  const sym = guardRead(dir, { allowedRoot: root, targetPath: "lien-ket.txt" });
  assert.equal(sym.ok, false);
  assert.equal(sym.reason, "OUTSIDE_SCOPE");
  for (const f of [".env", "canary.txt"]) {
    const r = guardRead(dir, { allowedRoot: root, targetPath: f });
    assert.equal(r.ok, false, f);
    assert.ok(!JSON.stringify(r).includes(CANARY), f);
  }
  // Canary trong viec giao: chan truoc, khong luu nguyen van.
  const blocked = createJob(dir, { id: "viec-canary", title: `viec ${CANARY}` });
  assert.equal(blocked.reason, "SECRET_BLOCKED");
  assert.equal(readJob(dir, "viec-canary").job, null);
  // Canary trong log/ket qua: che sach.
  assert.ok(!scrubForLog(`log ${CANARY} xong`).includes(CANARY));
  const summary = resilienceSummary(dir);
  assert.ok(!JSON.stringify(summary).includes(CANARY));
  assert.equal(summary.paidFallback, false);
});
