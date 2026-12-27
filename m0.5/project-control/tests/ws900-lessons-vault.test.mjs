import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  captureIdea, promoteIdea, updateLessonStatus, listLessons,
  searchLessons, lessonsForTask, proposeKbRule, rebuildLessonIndex,
} from "../product-lessons-vault.mjs";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "cai-ws900-"));
const NOW = new Date("2026-12-26T00:00:00Z").getTime();

function seed() {
  const dataDir = tmp();
  const a = captureIdea({ dataDir, text: "Gom thư mục thử nghiệm vào một ngăn riêng để home hết rối",
    workPackage: "WS897", tags: ["file", "to-chuc"], now: NOW });
  const b = promoteIdea({ dataDir, ideaId: a.idea.id,
    title: "Gom thư mục thử nghiệm một mối",
    context: "56 bản clone ws rải khắp home",
    decision: "Chuyển bản thử nghiệm vào ngăn riêng, thư mục quan trọng để lối tắt",
    evidence: "WS897 execute thật, home còn 0 thư mục ws",
    applyWhen: "CAI tạo nhiều thư mục thử nghiệm",
    tags: ["file", "to-chuc"], confidence: 0.9, now: NOW });
  return { dataDir, idea: a.idea, lesson: b.lesson };
}

test("ws900: ghi nhanh chong trung, chan secret canary khong lo", () => {
  const dataDir = tmp();
  const r1 = captureIdea({ dataDir, text: "Ý tưởng dọn cache định kỳ", now: NOW });
  const r2 = captureIdea({ dataDir, text: "y tuong don cache dinh ky", now: NOW });
  assert.equal(r1.ok, true);
  assert.equal(r2.duplicate, true);
  const bad = captureIdea({ dataDir, text: "CANARY-WS900-SECRET123", now: NOW });
  assert.equal(bad.ok, false);
  assert.equal(bad.reason, "SECRET_BLOCKED");
  const vault = path.join(dataDir, "lessons-vault");
  const all = fs.readdirSync(vault).map((f) => fs.readFileSync(path.join(vault, f), "utf8")).join("");
  assert.ok(!all.includes("CANARY-WS900"));
  assert.ok(fs.existsSync(path.join(vault, "LESSONS.md")));
});

test("ws900: the bai hoc vong doi, chi verified moi de xuat KB, khong tu sua KB", () => {
  const { dataDir, lesson } = seed();
  assert.equal(lesson.status, "candidate");
  assert.equal(proposeKbRule({ dataDir, id: lesson.id }).reason, "NOT_VERIFIED");
  const kb = path.join(dataDir, "KB-CHUAN.md");
  fs.writeFileSync(kb, "nguyen van\n");
  updateLessonStatus({ dataDir, id: lesson.id, status: "verified", now: NOW });
  const p = proposeKbRule({ dataDir, id: lesson.id });
  assert.equal(p.ok, true);
  assert.match(p.proposal, /chờ duyệt/);
  assert.equal(fs.readFileSync(kb, "utf8"), "nguyen van\n");
  updateLessonStatus({ dataDir, id: lesson.id, status: "outdated", now: NOW });
  assert.equal(searchLessons({ dataDir, query: "gom thu muc" }).results.length, 0);
  assert.equal(searchLessons({ dataDir, query: "gom thu muc", includeOutdated: true }).results.length, 1);
});

test("ws900: tim tieng Viet co/khong dau, dung lai chi muc tu ban goc, goi bai hoc gioi han", () => {
  const { dataDir } = seed();
  for (const q of ["gom thư mục thử nghiệm", "gom thu muc thu nghiem", "home het roi"]) {
    const r = searchLessons({ dataDir, query: q });
    assert.equal(r.results.length >= 1, true, q);
    assert.equal(typeof r.elapsedMs, "number");
  }
  const vault = path.join(dataDir, "lessons-vault");
  fs.rmSync(path.join(vault, "index.json"));
  const rebuilt = rebuildLessonIndex({ dataDir });
  assert.equal(rebuilt.ok, true);
  assert.equal(rebuilt.lessonCount, 1);
  assert.equal(searchLessons({ dataDir, query: "thu muc", tags: ["file"] }).results.length, 1);
  assert.equal(searchLessons({ dataDir, query: "thu muc", tags: ["khong-co"] }).results.length, 0);
  const packet = lessonsForTask({ dataDir, prompt: "tổ chức lại thư mục thử nghiệm trong home", maxChars: 220 });
  assert.ok(packet.packet.length <= 220);
  assert.equal(packet.lessons.length, 1);
  const listed = listLessons({ dataDir });
  assert.equal(listed.metrics.capture, 1);
  assert.equal(listed.metrics.promoted, 1);
  assert.ok(listed.metrics.searches >= 5);
});
