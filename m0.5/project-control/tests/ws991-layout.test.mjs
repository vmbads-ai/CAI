import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const monitor = readFileSync(new URL("../../../tools/cai-monitor/cai-monitor.mjs", import.meta.url), "utf8");
test("WS991 bo cuc khoa hoc: nhom menu, uu tien nguoi moi, bo hop Cong cu khac", () => {
  assert.match(monitor, /navGroup/);
  assert.match(monitor, /Dùng hằng ngày/);
  assert.doesNotMatch(monitor, /navGroups=\{[^}]*Máy của bạn/); // WS1005
  assert.match(monitor, /navSpacer/);
  assert.match(monitor, /screenOrder/);
  assert.match(monitor, /"viec-cua-toi":\["viec-lich","viec-do","lich-su"\]/);
  assert.match(monitor, /"nang-cao":\["may-cua-toi","tai-nguyen"/); // WS1005
  assert.match(monitor, /"tro-giup":\["tro-giup","ho-tro","bi-ket"\]/);
  assert.match(monitor, /if\(id==="bi-ket"\)return"tro-giup"/);
  assert.match(monitor, /groupHead/);
  assert.match(monitor, /Quyền của bạn/);
  assert.match(monitor, /h\.hidden=true/);
  assert.match(monitor, /class="toolChips"/);
  assert.match(monitor, /data-tool="repair"/);
  assert.match(monitor, /data-tool="web"/);
  assert.doesNotMatch(monitor, /modeMore|Công cụ khác/);
  assert.match(monitor, /nang-cao/); assert.match(monitor, /Dịch vụ AI và khóa kết nối/);
});

// WS1003: giao dien hien dai toi gian, sach, khong roi cho nguoi moi.
function lum1003(hex) {
  const c = hex.slice(1).match(/../g).map((x) => parseInt(x, 16) / 255)
    .map((x) => x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4);
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
function ratio1003(a, b) {
  const [hi, lo] = [lum1003(a), lum1003(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}
test("WS1003 nut Viec hay lam het trang tren trang, tuong phan >=4.5 sang toi", () => {
  assert.match(monitor, /\.toolChip\{color:#17352a;background:#eef3f0/);
  assert.match(monitor, /html\[data-theme=dark\] \.toolChip[^{]*\{color:#e8efec;background:#26322c/);
  assert.match(monitor, /\.toolChip\.active\{background:var\(--accent\);color:#fff/);
  assert.match(monitor, /\.toolChip:focus-visible/);
  assert.match(monitor, /\.toolChip\{[^}]*min-height:44px/);
  for (const [fg, bg] of [["#17352a", "#eef3f0"], ["#ffffff", "#0a7a5c"], ["#e8efec", "#26322c"],
    ["#b3261e", "#ffffff"], ["#ff9d94", "#1a231e"], ["#54655c", "#ffffff"], ["#9db4a8", "#121a16"]]) {
    assert.ok(ratio1003(fg, bg) >= 4.5, `${fg} tren ${bg} chi ${ratio1003(fg, bg).toFixed(2)}`);
  }
});
test("WS1003 khong chu undefined/thuat ngu kho tren man nguoi dung", () => {
  assert.doesNotMatch(monitor, /Đang làm trực tiếp|nhịp tim|token vào|token ra|Cầu agy|Blocker:|Heartbeat:/);
  assert.match(monitor, /t==="undefined"/); // loc chu undefined tu du lieu may
  assert.match(monitor, /Chi tiết kỹ thuật/);
  assert.doesNotMatch(monitor, /Chua mo duoc|Mo doc|Khong tim thay|Bam Tai giong/);
});
test("WS1003 man dau: toi da 3 goi y bam thu, huong dan trang thai trong", () => {
  assert.equal((monitor.match(/class="suggestChip"/g) || []).length, 3);
  assert.match(monitor, /Thử ngay:/);
  assert.match(monitor, /hasResult/);
  assert.match(monitor, /Chưa có câu trả lời nào\. Gõ điều bạn muốn ở ô dưới/);
  assert.match(monitor, /Chưa có truyện nào trong thư viện/);
  assert.match(monitor, /Chưa có yêu cầu nào/);
});
test("WS1003 nut xoa nguy hiem tach rieng, mau canh bao, xac nhan hau qua", () => {
  assert.match(monitor, /id="historyDeleteAll" class="dangerBtn"/);
  assert.match(monitor, /id="upDeleteKey" class="dangerBtn"/);
  assert.match(monitor, /\.dangerBtn\{background:#fff;color:#b3261e/);
  assert.match(monitor, /không khôi phục được\. Việc và file trên máy không bị xóa/);
  assert.match(monitor, /Xóa truyện/);
  assert.match(monitor, /dangerRow/);
});
test("WS1003 nut Bao loi goc tren, khong de nut gui; bo bieu tuong but", () => {
  assert.match(monitor, /body #bugFab\{top:14px;right:14px;bottom:auto!important/);
  assert.match(monitor, /body #bugPanel\{top:66px/);
  assert.doesNotMatch(monitor, /"✎"|✍ Đang chép/);
  assert.match(monitor, /\["giao-viec","Trò chuyện","💬",/);
});
