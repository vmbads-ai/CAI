import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  KB_ENTRIES, KB_SCENARIOS, searchKb, contrastRatio, auditAccessibilityHtml,
} from "../product-kb-access.mjs";
import { createMonitorServer, renderStartHtml } from "../../../tools/cai-monitor/cai-monitor.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

test("ws832: KB tim khong dau/tu doi thuong 10 tinh huong dung muc dau >=8/10", () => {
  let top1 = 0;
  for (const sc of KB_SCENARIOS) {
    const r = searchKb(sc.query);
    assert.equal(r.ok, true, sc.query);
    if (r.results[0]?.id === sc.expect) top1 += 1;
    assert.ok(r.results.slice(0, 3).some((e) => e.id === sc.expect), `${sc.query} trong top3`);
  }
  assert.ok(top1 >= 8, `top1 ${top1}/10`);
  // Co dau, viet tat/dong nghia, go thieu cuoi tu deu ra dung muc.
  assert.equal(searchKb("hết quota").results[0].id, "het-quota");
  assert.equal(searchKb("undo").results[0].id, "hoan-tac");
  assert.equal(searchKb("tat mic").results[0].id, "tat-micro");
  assert.equal(searchKb("khoi phuc").ok, true);
  assert.equal(searchKb("").reason, "EMPTY_QUERY");
  assert.equal(searchKb("xyzqqq").reason, "NO_MATCH");
});

test("ws832: moi muc KB co dap an 4 phan, tai lieu va anh that kem mo ta thay the", () => {
  assert.ok(KB_ENTRIES.length >= 12);
  for (const e of KB_ENTRIES) {
    for (const part of ["Việc này để làm gì", "Bạn cần làm", "Xong bạn sẽ thấy", "Nếu bị lỗi"]) {
      assert.ok(e.answer.includes(part), `${e.id} thieu ${part}`);
    }
    assert.ok(fs.existsSync(path.join(ROOT, e.doc)), `${e.id} doc ${e.doc}`);
    const img = path.join(ROOT, "docs/user", e.image);
    assert.ok(fs.existsSync(img), `${e.id} anh ${e.image}`);
    const head = fs.readFileSync(img).subarray(0, 8);
    assert.deepEqual([...head], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], `${e.id} PNG that`);
    assert.ok(fs.statSync(img).size > 10000, `${e.id} anh du lon`);
    assert.ok(e.alt.length >= 20, `${e.id} alt`);
  }
  // Sau anh muc chinh phan biet + anh tro giup KB.
  const imgs = new Set(KB_ENTRIES.map((e) => e.image));
  assert.ok(imgs.size >= 7, `anh phan biet ${imgs.size}`);
});

test("ws832: tuong phan WCAG AA va kiem tra nhan aria trang bat dau", () => {
  assert.ok(contrastRatio("#000000", "#ffffff") >= 20);
  assert.ok(contrastRatio("#ffffff", "#c0392b") >= 4.5, "nut dang nghe");
  assert.ok(contrastRatio("#111111", "#ffffff") >= 4.5, "chu chinh");
  assert.equal(contrastRatio("do", "#ffffff"), null);
  const html = renderStartHtml("linux");
  const audit = auditAccessibilityHtml(html);
  assert.deepEqual(audit.issues, []);
  assert.ok(audit.buttons >= 20 && audit.liveRegions >= 3);
  // Muc tim tro giup + neo anh tung muc + nut bam toi thieu 44px + phong 200%.
  for (const id of ["kbSearch", "kbFind", "kbResults", "bat-dau", "giao-viec",
    "lich-su", "viec-do", "sap-xep", "bi-ket", "tro-giup"]) {
    assert.ok(html.includes(`id="${id}"`), `thieu id ${id}`);
  }
  assert.ok(html.includes("min-height:44px"));
  assert.ok(html.includes("max-width:100%"));
  // WS861 (Ethan 2026-12-25): dung mot o key an, chi hien khi co yeu cau.
  assert.equal((html.match(/type="password"/g) || []).length, 3, "o key du phong an + key API tra phi WS963 + DSN Sentry WS994 trong Nang cao");
  assert.match(html, /id="keyEntry"[^>]*hidden/, "o key an mac dinh");
  // Hoi quy P0 WS832: script trang phai parse duoc (truoc day \\n trong chuoi
  // client thanh xuong dong that, moi nut /bat-dau chet trong trinh duyet that).
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  assert.ok(scripts.length >= 1);
  for (const script of scripts) assert.doesNotThrow(() => new Function(script));
});

test("ws832: monitor /api/kb tim khong dau, /bat-dau co muc tro giup, API cu nguyen", async () => {
  const server = createMonitorServer(ROOT, { historyDir: fs.mkdtempSync("/tmp/cai-ws832-h-"),
    resilienceDir: fs.mkdtempSync("/tmp/cai-ws832-r-") });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const kb = await (await fetch(`${base}/api/kb?q=${encodeURIComponent("het quota")}`)).json();
    assert.equal(kb.ok, true);
    assert.equal(kb.results[0].id, "het-quota");
    assert.ok(kb.results[0].alt.length >= 20);
    const empty = await (await fetch(`${base}/api/kb`)).json();
    assert.equal(empty.reason, "EMPTY_QUERY");
    const page = await (await fetch(`${base}/bat-dau`)).text();
    assert.ok(page.includes("Tìm trợ giúp") && page.includes("gõ không dấu cũng được"));
    const hist = await (await fetch(`${base}/api/history?q=`)).json();
    assert.ok(Array.isArray(hist.entries), "API lich su cu nguyen");
  } finally { server.close(); }
});

test("ws832: huong dan nguoi dung co anh tung muc kem chu thich/mo ta thay the", () => {
  const doc = fs.readFileSync(path.join(ROOT, "docs/user/TRO-GIUP-MOT-CUA.md"), "utf8");
  for (const img of ["01-bat-dau-linux.png", "02-giao-viec-linux.png", "03-lich-su-linux.png",
    "04-viec-do-quyen-linux.png", "05-sap-xep-web-linux.png", "06-toi-bi-ket-linux.png",
    "07-tro-giup-kb-linux.png"]) {
    assert.ok(doc.includes(`images/${img}`), img);
  }
  assert.ok((doc.match(/!\[.+\]\(images\//g) ?? []).length >= 7, "mo ta thay the tung anh");
  assert.ok(doc.includes("không dấu") && doc.includes("Tab") && doc.includes("200%"));
  const kb = fs.readFileSync(path.join(ROOT, "docs/user/TRO-GIUP-MOT-CUA.md"), "utf8");
  assert.ok(kb.includes("#tim-tro-giup-de-tiep-can"));
});
