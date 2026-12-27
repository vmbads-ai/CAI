import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { searchKb, contrastRatio, auditAccessibilityHtml, KB_ENTRIES } from "../product-kb-access.mjs";
import { renderHtml, renderStartHtml } from "../../../tools/cai-monitor/cai-monitor.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

// WS877: 30 cau tim tieng Viet khong dau/co dau/sai dau/viet tat thuong gap.
// Truoc khi sua: "cai dat" ra go-cai-dat, "nhap key"/"nhap nhieu key mot lan"
// khong ra muc nao, "sao luu"/"backup khoi phuc" ra muc sai.
export const WS877_QUERIES = [
  ["cai dat", "cai-linux"], ["cài đặt CAI trên Linux", "cai-linux"],
  ["nhap key", "nhap-key"], ["nhập chìa khóa", "nhap-key"],
  ["toi bi ket", "toi-bi-ket"], ["tôi bị kẹt", "toi-bi-ket"],
  ["sao luu", "sao-luu"], ["sao lưu dữ liệu", "sao-luu"],
  ["het quota", "het-quota"], ["hết quota token", "het-quota"],
  ["doi ten", "doi-ten"], ["đổi tên trợ lý", "doi-ten"],
  ["mat mang", "mat-mang"], ["mất mạng wifi", "mat-mang"],
  ["hoan tac", "hoan-tac"], ["khoi phuc du lieu", "sao-luu"],
  ["go cai dat", "go-cai-dat"], ["cap nhat", "cap-nhat-quay-lui"],
  ["quay lui ban cu", "cap-nhat-quay-lui"], ["chu to", "chu-to-tuong-phan-nhe"],
  ["tat micro", "tat-micro"], ["giao viec", "giao-viec"],
  ["sap xep file", "sap-xep-file-web"], ["may cham", "may-cham-day-dia"],
  ["cai windows", "cai-windows"], ["tim ket qua cu", "tim-ket-qua-cu"],
  ["loi thuong gap", "loi-thuong-gap"], ["khong tim thay", "khong-tim-thay"],
  ["nhap nhieu key mot lan", "nhap-key"], ["backup khoi phuc", "sao-luu"],
];

test("ws877: 30 cau tim khong dau/co dau dung muc dau (top3 bat buoc)", () => {
  assert.ok(WS877_QUERIES.length >= 20);
  for (const [q, expect] of WS877_QUERIES) {
    const r = searchKb(q, 3);
    assert.equal(r.ok, true, q);
    assert.ok(r.results.slice(0, 3).some((e) => e.id === expect), `${q} -> ${expect} trong top3`);
    assert.equal(r.results[0].id, expect, `${q} dung muc dau`);
  }
  // Co dau va khong dau cung ket qua chinh.
  for (const [a, b] of [["cai dat", "cài đặt"], ["nhap key", "nhập key"],
    ["sao luu", "sao lưu"], ["het quota", "hết quota"], ["toi bi ket", "tôi bị kẹt"]]) {
    assert.equal(searchKb(a).results[0].id, searchKb(b).results[0].id, `${a} = ${b}`);
  }
});

test("ws877: link tai lieu docs/user khong gay, anh tung buoc co alt", () => {
  const dir = path.join(ROOT, "docs/user");
  let links = 0, imgs = 0;
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".md"))) {
    const s = fs.readFileSync(path.join(dir, f), "utf8");
    for (const m of s.matchAll(/(!?)\[([^\]]*)\]\(([^)\s]+)\)/g)) {
      const [, bang, alt, target] = m;
      if (/^https?:|^#|^mailto:/.test(target)) continue;
      links += 1;
      assert.ok(fs.existsSync(path.resolve(dir, target.split("#")[0])), `${f} -> ${target}`);
      if (bang) { imgs += 1; assert.ok(alt.trim().length >= 8, `${f} anh ${target} thieu alt`); }
    }
  }
  assert.ok(links >= 40 && imgs >= 30, `links ${links} imgs ${imgs}`);
  for (const e of KB_ENTRIES) assert.ok(e.alt.length >= 20, `${e.id} alt`);
});

test("ws877: trang Bat dau + monitor chinh dat audit tro nang tinh, tuong phan AA", () => {
  for (const [name, html] of [["bat-dau", renderStartHtml("linux")], ["monitor", renderHtml()]]) {
    const audit = auditAccessibilityHtml(html);
    assert.deepEqual(audit.issues, [], `${name}: ${audit.issues}`);
    assert.ok(html.includes(":focus-visible"), `${name} vong sang Tab`);
    assert.ok(html.includes('name="viewport"'), `${name} viewport phong 200%`);
  }
  assert.ok(renderHtml().includes('href="/bat-dau"'), "monitor co lien ket ban phim toi trang Bat dau");
  // Chu chinh: Bat dau den tren trang; monitor #eee tren #111; link/small monitor.
  assert.ok(contrastRatio("#000000", "#ffffff") >= 4.5);
  assert.ok(contrastRatio("#eeeeee", "#111111") >= 4.5, "monitor chu chinh");
  assert.ok(contrastRatio("#8ecbff", "#111111") >= 4.5, "monitor link");
  assert.ok(contrastRatio("#aaaaaa", "#111111") >= 4.5, "monitor chu nho");
  assert.ok(contrastRatio("#ffffff", "#c0392b") >= 4.5, "nut dang nghe");
});

test.skip("ws877: evidence ghi bang cau tim + cach do tro nang + gioi han [WS959: report/evidence da loai khoi cay hien tai, con trong lich su Git]", () => {
  const ev = fs.readFileSync(path.join(ROOT, "docs/WS877-EVIDENCE.md"), "utf8");
  for (const needle of ["cai dat", "nhap key", "sao luu", "30/30", "Chromium headless",
    "200%", "Tab", "alt", "Gioi han"]) assert.ok(ev.includes(needle), needle);
});
