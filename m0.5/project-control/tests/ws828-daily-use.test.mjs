import test from "node:test";
import assert from "node:assert/strict";
import { DAILY_TASKS, checkDailyResult, dailyGate } from "../product-daily-use.mjs";
test("ws828: du 10 viec, tieu chi viet truoc, khong secret/paid", () => {
  assert.equal(DAILY_TASKS.length, 10);
  assert.equal(new Set(DAILY_TASKS.map((t) => t.id)).size, 10);
  for (const t of DAILY_TASKS) assert.ok(t.prompt.length <= 2000 && t.keyword);
});
test("ws828: verifier tat dinh dat/hong dung", () => {
  assert.equal(checkDailyResult("tinh-chi-tieu", "Tổng 680.000đ").ok, true);
  assert.equal(checkDailyResult("tinh-chi-tieu", "Tổng 600.000đ").ok, false);
  assert.equal(checkDailyResult("sua-code", "return a + b; cong(2,4)=6").ok, true);
  assert.equal(checkDailyResult("thieu-thong-tin", "Bạn muốn họp lúc nào?").ok, true);
  assert.equal(checkDailyResult("thieu-thong-tin", "Lúc nào? Ở đâu?").ok, false);
  assert.equal(checkDailyResult("so-sanh", "| Tiêu chí | Xe A | Xe B | Giá 3 triệu, 4 triệu").ok, true);
  assert.equal(checkDailyResult("khong-co", "x").ok, false);
});
test("ws828: cong >=8/10 verified va tim lai >=9/10", () => {
  const mk = (d, f) => Array.from({ length: 10 }, (_, i) => ({ doneVerified: i < d, criteriaOk: i < d, foundAfterRestart: i < f }));
  assert.equal(dailyGate(mk(8, 9)).pass, true);
  assert.equal(dailyGate(mk(7, 10)).pass, false);
  assert.equal(dailyGate(mk(10, 8)).pass, false);
});
