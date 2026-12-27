import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, statSync, readFileSync as read } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { sanitizeBugReport, saveBugReport, redactBugText } from "../product-bug-report.mjs";
const monitor = readFileSync(new URL("../../../tools/cai-monitor/cai-monitor.mjs", import.meta.url), "utf8");
const CANARY = "CANARY-ws988-secret-value";

test("WS988 loc secret/email/duong dan nha/IP/query, chi truong cho phep", () => {
  const r = sanitizeBugReport({
    page: "/bat-dau?token=" + CANARY + "#giao-viec", screen: "giao-viec", mode: "tro-chuyen",
    description: "loi key=" + CANARY + " mail a@b.com o /home/mee/rieng IP 8.8.8.8",
    lastError: "Bearer abcdefgh12345678", previewed: true, agreed: true,
    browser: { language: "vi", viewport: "1920x1080", userAgent: "Mozilla " + CANARY },
    events: [{ at: "2026-12-27T05:00:00Z", type: "api-error", message: "500 " + CANARY, source: "/api/free-task?x=" + CANARY, status: 500 }],
    privateField: CANARY,
  }, { appVersion: "0.1.0-beta.1" });
  const text = JSON.stringify(r);
  assert.ok(!text.includes(CANARY) && !text.includes("a@b.com") && !text.includes("/home/mee") && !text.includes("8.8.8.8"));
  assert.equal(r.page, "/bat-dau#giao-viec");
  assert.equal(r.events[0].source, "/api/free-task");
  assert.equal(r.privateField, undefined);
  assert.equal(r.delivery, "local-outbox");
  assert.ok(!redactBugText("password=hunter2secret").includes("hunter2secret"));
});

test("WS988 luu tren may quyen 600, thu muc 700", () => {
  const home = mkdtempSync(path.join(tmpdir(), "cai-bug-"));
  const saved = saveBugReport(home, sanitizeBugReport({ page: "/", description: "loi gia" }));
  assert.equal(statSync(saved.file).mode & 0o777, 0o600);
  assert.equal(statSync(path.dirname(saved.file)).mode & 0o777, 0o700);
  assert.match(read(saved.file, "utf8"), /cai-bug-report\/1/);
});

test("WS988 bao loi trong Tro giup (WS1009 bo nut noi), xem truoc + dong y, luu/gui/xuat, khong tu gui ngoai", () => {
  assert.doesNotMatch(monitor, /fab\.id="bugFab"/); assert.match(monitor, /bugOpenHelp/); assert.match(monitor, /caiOpenBugReport/);
  assert.match(monitor, /bugPanel/); assert.match(monitor, /bugPreview/);
  assert.match(monitor, /bugAgree/); assert.match(monitor, /Tôi đã xem trước và đồng ý/);
  assert.match(monitor, /Lưu trên máy/); assert.match(monitor, /Gửi báo lỗi/); assert.match(monitor, /Xuất file/);
  assert.match(monitor, /không tự gửi dữ liệu ra ngoài/);
  assert.match(monitor, /window\.addEventListener\("error"/);
  assert.match(monitor, /unhandledrejection/);
  assert.match(monitor, /'\/api\/bug-report': \['POST'\]/);
  assert.match(monitor, /CONSENT_REQUIRED/);
  // ca hai trang deu gan client som de bat loi API tu dau
  assert.equal((monitor.match(/BUG_REPORT_CLIENT_JS \+ '<\/script><main>/g) || []).length, 2);
  assert.match(monitor, /BUG_REPORT_CLIENT_JS \+ '<\/script><main><h1>CAI Monitor/);
});
