// CAI-WORK-860-R1 — extension runtime / message channel / auth-surface tests.
// Các lỗi đã gặp thật trên Brave: AUTH_REQUIRED, context invalidated,
// "Cannot read properties of undefined (reading 'sendMessage')", unhandled
// rejection trong content.js. Tests này khóa các bảo vệ ở tầng source +
// manifest; phần browser E2E thật do Owner thực hiện và được ghi riêng.
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";

const EXT = new URL("../../../extensions/chatgpt-opencode/", import.meta.url);
const read = (name) => readFileSync(new URL(name, EXT), "utf8");
const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
const count = (s, re) => (s.match(re) || []).length;

test("AC2: manifest khai báo content script ISOLATED, version 0.1.4, quyền thu hẹp localhost", () => {
  const m = JSON.parse(read("manifest.json"));
  assert.equal(m.manifest_version, 3);
  assert.equal(m.version, "0.1.4");
  assert.equal(m.content_scripts.length, 1);
  assert.equal(m.content_scripts[0].world, "ISOLATED");
  assert.deepEqual(m.content_scripts[0].js, ["content.js"]);
  assert.equal(m.background.service_worker, "background.js");
  assert.equal(m.background.type, "module");
  // không wildcard, không host_permissions ngoài localhost
  for (const hp of m.host_permissions) {
    assert.ok(/^https?:\/\/(127\.0\.0\.1|localhost)\/\*$/.test(hp), hp);
  }
  for (const p of m.permissions) assert.notEqual(p, "*");
  assert.deepEqual(m.permissions, ["storage"]);
});

test("AC3: content.js có guard context-invalidated, không còn sendMessage trần ngoài helper", () => {
  const src = stripComments(read("content.js"));
  assert.ok(src.includes("ctxAlive"), "thiếu ctxAlive guard");
  assert.ok(src.includes("CONTEXT_INVALIDATED"), "thiếu thông báo context-invalidated cho Owner");
  assert.ok(src.includes("chrome?.runtime?.id"), "phải kiểm tra runtime.id sau invalidation");
  // đúng một điểm gọi sendMessage duy nhất (trong helper đã bắt lỗi)
  assert.equal(count(src, /chrome\.runtime\.sendMessage/g), 1);
  assert.ok(src.includes("NO_RESPONSE"));
  // handler gửi có try/finally để không thành unhandled rejection
  assert.ok(src.includes("finally"));
});

test("AC4: popup.js cùng guard; background.js trả lời an toàn qua safeRespond + return true", () => {
  const popup = stripComments(read("popup.js"));
  assert.ok(popup.includes("ctxAlive"));
  assert.ok(popup.includes("CONTEXT_INVALIDATED"));
  assert.equal(count(popup, /chrome\.runtime\.sendMessage/g), 1);

  const bg = stripComments(read("background.js"));
  assert.ok(bg.includes("safeRespond"));
  assert.equal(count(bg, /sendResponse\(/g), 1, "sendResponse chỉ được gọi trong safeRespond");
  assert.ok(/addListener\([\s\S]*?return true;/.test(bg) || bg.includes("return true;"));
  // ba action đều qua cùng đường xử lý lỗi
  for (const a of ["sendWorkOrder", "getStatus", "getResult"]) assert.ok(bg.includes(a), a);
});

test("AC8: nút Gửi bị khóa trong lúc đang gửi (chống double-click trùng)", () => {
  const src = stripComments(read("content.js"));
  assert.ok(src.includes("btn.disabled = true"));
  assert.ok(src.includes("btn.disabled = false"));
});

test("AC5/AC6 (bề mặt): Options giữ token dạng password, không hardcode credential trong source", () => {
  const html = read("options.html");
  assert.ok(/id="token"[^>]*type="password"/.test(html), "ô token phải là password input");
  for (const name of ["background.js", "content.js", "popup.js", "options.js"]) {
    const src = stripComments(read(name));
    // không literal token/password dài dạng gán cứng (trừ placeholder/ô nhập)
    assert.doesNotMatch(src, /(token|password)\s*[:=]\s*["'][A-Za-z0-9_\-]{16,}["']/i, name);
  }
});

test("AC10: không thêm runtime mới (timer/spawn/listen/polling) vào extension", () => {
  for (const name of ["background.js", "content.js", "popup.js", "options.js"]) {
    const src = stripComments(read(name));
    for (const bad of ["setInterval", "setTimeout(", "child_process", "createServer", ".listen(", "WebSocket"]) {
      // background.js dùng setTimeout hợp lệ cho AbortController timeout — cho phép đúng chỗ đó
      if (name === "background.js" && bad === "setTimeout(") continue;
      assert.equal(src.includes(bad), false, `${name} chứa ${bad}`);
    }
  }
});
