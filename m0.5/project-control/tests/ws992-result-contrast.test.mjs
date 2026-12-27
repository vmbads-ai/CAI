import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const monitor = readFileSync(new URL("../../../tools/cai-monitor/cai-monitor.mjs", import.meta.url), "utf8");
function lum(hex) {
  const c = hex.slice(1).match(/../g).map((x) => parseInt(x, 16) / 255)
    .map((x) => x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4);
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
function ratio(a, b) {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}
test("WS992 o ket qua va bong bong chat tuong phan ro sang toi", () => {
  // Mau chu phai ghi ro, khong ke thua mau than trang (goc loi: chu trang tren bong trang o nen toi)
  assert.match(monitor, /\.chatBubble\{[^}]*background:#fff;color:#102018/);
  assert.match(monitor, /#resultBox\{background:#eef5f1;color:#102018/);
  assert.match(monitor, /html\[data-theme=dark\] #resultBox\{background:#101914;color:#f4f8f5/);
  assert.match(monitor, /html\[data-theme=dark\] \.chatBubble\{background:#223129;color:#f4f8f5/);
  assert.match(monitor, /html\[data-theme=light\] #resultBox\{background:#eef5f1;color:#102018/);
  assert.match(monitor, /html\[data-theme=light\] \.chatBubble\{background:#fff;color:#102018/);
  assert.match(monitor, /#resultBox pre\{background:transparent\}/);
  for (const [fg, bg] of [["#102018", "#eef5f1"], ["#102018", "#ffffff"], ["#40584b", "#eef5f1"],
    ["#f4f8f5", "#101914"], ["#f4f8f5", "#223129"], ["#c2d4c9", "#101914"], ["#ffffff", "#0a6b50"]]) {
    assert.ok(ratio(fg, bg) >= 4.5, `${fg} tren ${bg} chi ${ratio(fg, bg).toFixed(2)}`);
  }
});
