import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { renderStartHtml, renderHtml } from "../../../tools/cai-monitor/cai-monitor.mjs";

// WS987: Ethan bao giao dien loan. Goc: panel Giong doc truyen (WS986) thoat
// ngoac kep sai trong chuoi innerHTML, script chia tab chet SyntaxError,
// moi man xep chong, tab chinh trang. Test nay bien dich MOI script tren
// trang nhu trinh duyet, bat loi cu phap truoc khi phat hanh.
function scriptsOf(html) {
  return [...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
}
test("WS987 moi script trang Bat dau bien dich duoc, khong SyntaxError", () => {
  const html = renderStartHtml("linux");
  const scripts = scriptsOf(html);
  assert.ok(scripts.length >= 5, `chi co ${scripts.length} script`);
  scripts.forEach((code, i) => {
    assert.doesNotThrow(() => new vm.Script(code), `script ${i} loi cu phap`);
  });
  // Panel giong doc truyen van con, aria-label dung ngoac don trong innerHTML
  assert.match(html, /storyVoiceRegion/);
  // Tab Doc truyen an that khi addon tat: CSS khong de thuoc tinh hidden
  assert.match(html, /\[hidden\]\{display:none!important\}/);
  assert.match(html, /aria-label="Giọng đọc truyện miền Bắc Trung Nam"/); // WS997 chuan hoa aria
});
test("WS987 script trang Monitor bien dich duoc", () => {
  for (const code of scriptsOf(renderHtml())) new vm.Script(code);
});
