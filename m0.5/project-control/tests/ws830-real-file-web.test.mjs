import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import {
  organizePlan, executeOrganize, undoOrganize, categoryOf,
  validateResearchUrl, isPrivateIp, extractText, researchWeb, verifyResearch,
} from "../product-real-work.mjs";
import { createMonitorServer, renderStartHtml } from "../../../tools/cai-monitor/cai-monitor.mjs";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "cai-ws830-"));
const CANARY = "CANARY-WS830-FAKE-123456";
const sha = (p) => createHash("sha256").update(fs.readFileSync(p)).digest("hex");

function seed(dir) {
  fs.writeFileSync(path.join(dir, "bao-cao.txt"), "Bao cao thang nay rat tot.\n");
  fs.writeFileSync(path.join(dir, "anh.jpg"), Buffer.from([0xff, 0xd8, 1, 2, 3]));
  fs.writeFileSync(path.join(dir, "nhac.mp3"), Buffer.from([0x49, 0x44, 0x33, 4, 5]));
  fs.writeFileSync(path.join(dir, "goi.zip"), Buffer.from([0x50, 0x4b, 3, 4]));
  fs.writeFileSync(path.join(dir, ".env"), `FAKE=${CANARY}\n`);
  fs.writeFileSync(path.join(dir, "ghi-chu.txt"), `token gia ${CANARY}\n`);
  const outside = tmp();
  fs.writeFileSync(path.join(outside, "ngoai.txt"), "ngoai pham vi\n");
  fs.symlinkSync(path.join(outside, "ngoai.txt"), path.join(dir, "loi-tat.txt"));
  return outside;
}

test("ws830: xem truoc ke hoach binh dan, chan .env/canary/symlink, khong sua gi", () => {
  const dir = tmp(); seed(dir);
  const plan = organizePlan(dir);
  assert.equal(plan.ok, true);
  assert.equal(categoryOf("a.pdf"), "Tai lieu");
  assert.equal(categoryOf("a.png"), "Hinh anh");
  const froms = plan.moves.map((m) => m.from).sort();
  assert.deepEqual(froms, ["anh.jpg", "bao-cao.txt", "goi.zip", "nhac.mp3"]);
  assert.ok(plan.moves.every((m) => m.plain.includes("→")));
  const blocked = Object.fromEntries(plan.blocked.map((b) => [b.name, b.reason]));
  assert.equal(blocked[".env"], "SECRET_FILE_BLOCKED");
  assert.equal(blocked["ghi-chu.txt"], "SECRET_CONTENT_BLOCKED");
  assert.equal(blocked["loi-tat.txt"], "SYMLINK_BLOCKED");
  assert.ok(!JSON.stringify(plan).includes(CANARY), "canary khong lot ke hoach");
  // Xem truoc khong di chuyen gi.
  assert.ok(fs.existsSync(path.join(dir, "bao-cao.txt")));
  assert.ok(!fs.existsSync(path.join(dir, "CAI-sap-xep")));
});

test("ws830: chua xac nhan thi khong di chuyen; thu muc he thong/repo bi chan", () => {
  const dir = tmp(); seed(dir);
  const r = executeOrganize(dir, { confirmed: false });
  assert.equal(r.ok, false); assert.equal(r.reason, "NEED_CONFIRM");
  assert.ok(fs.existsSync(path.join(dir, "bao-cao.txt")));
  assert.equal(organizePlan("/etc").reason, "DIR_SYSTEM");
  assert.equal(organizePlan("duong-dan-tuong-doi").reason, "DIR_INVALID");
  assert.equal(organizePlan(dir, { repoRoot: dir }).reason, "DIR_IN_REPO");
});

test("ws830: thuc thi sao luu+checksum, khong xoa, nhat ky sach canary, hoan tac nguyen trang", () => {
  const dir = tmp(); seed(dir);
  const before = Object.fromEntries(["bao-cao.txt", "anh.jpg", "nhac.mp3", "goi.zip"]
    .map((n) => [n, sha(path.join(dir, n))]));
  const r = executeOrganize(dir, { confirmed: true });
  assert.equal(r.ok, true, r.notice);
  assert.equal(r.moved.length, 4);
  for (const m of r.moved) {
    assert.equal(sha(path.join(dir, m.to)), before[m.from], m.from);
    assert.ok(!fs.existsSync(path.join(dir, m.from)), "da di chuyen khoi cho cu");
  }
  // File bi chan o nguyen, khong bi doc/di chuyen.
  assert.ok(fs.existsSync(path.join(dir, ".env")));
  assert.ok(fs.existsSync(path.join(dir, "ghi-chu.txt")));
  assert.ok(fs.lstatSync(path.join(dir, "loi-tat.txt")).isSymbolicLink());
  // Sao luu + so + nhat ky, khong canary.
  const state = fs.readdirSync(path.join(dir, ".cai-sap-xep"));
  assert.ok(state.some((n) => n.startsWith("sao-luu-")));
  assert.ok(state.includes(`${r.id}.json`) && state.includes("nhat-ky.jsonl"));
  const journal = fs.readFileSync(path.join(dir, ".cai-sap-xep", "nhat-ky.jsonl"), "utf8");
  assert.ok(!journal.includes(CANARY));
  assert.ok(!JSON.stringify(r).includes(CANARY));
  // Hoan tac nguyen trang checksum, bam lai idempotent.
  const undo = undoOrganize(dir, r.id);
  assert.equal(undo.ok, true, undo.notice);
  for (const [n, h] of Object.entries(before)) assert.equal(sha(path.join(dir, n)), h, n);
  const again = undoOrganize(dir, r.id);
  assert.equal(again.alreadyUndone, true);
});

test("ws830: trung ten o dich tu them hau to, khong ghi de file cu", () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, "bao-cao.txt"), "ban moi\n");
  const month = (() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`; })();
  const destDir = path.join(dir, "CAI-sap-xep", "Tai lieu", month);
  fs.mkdirSync(destDir, { recursive: true });
  fs.writeFileSync(path.join(destDir, "bao-cao.txt"), "ban cu giu nguyen\n");
  const plan = organizePlan(dir);
  assert.equal(plan.moves[0].renamed, true);
  assert.ok(plan.moves[0].to.endsWith("bao-cao-2.txt"), plan.moves[0].to);
  const r = executeOrganize(dir, { confirmed: true });
  assert.equal(r.ok, true);
  assert.equal(fs.readFileSync(path.join(destDir, "bao-cao.txt"), "utf8"), "ban cu giu nguyen\n");
  assert.equal(fs.readFileSync(path.join(destDir, "bao-cao-2.txt"), "utf8"), "ban moi\n");
});

test("ws830: SSRF loopback/private/http/credential bi chan truoc khi tai", () => {
  for (const u of ["https://127.0.0.1/admin", "https://10.0.0.5/", "https://192.168.1.1/",
    "https://[::1]/", "https://localhost:49380/", "https://may.local/",
    "http://nodejs.org/", "https://user:pass@nodejs.org/"]) {
    assert.equal(validateResearchUrl(u).ok, false, u);
  }
  assert.equal(validateResearchUrl("https://nodejs.org/en").ok, true);
  assert.equal(isPrivateIp("8.8.8.8"), false);
  assert.equal(isPrivateIp("172.16.0.1"), true);
  assert.equal(isPrivateIp("172.32.0.1"), false);
});

const FAKE_HTML = `<html><head><style>x{}</style><script>evil()</script></head><body>
<h1>Node.js</h1><p>Node.js la moi truong chay JavaScript ngoai trinh duyet, dung cho may chu va cong cu dong lenh.</p>
<p>Ban phat hanh dai han cua Node.js duoc ho tro nhieu nam va phu hop cho ung dung that.</p>
<p>Trang nay con noi ve cach cai dat Node.js tren Linux bang trinh quan ly goi chinh thuc.</p></body></html>`;

test("ws830: nghien cuu tom tat kem trich dan, verifier tat dinh, bia nguon bi bat", async () => {
  const fetchImpl = async () => ({ status: 200, headers: {}, body: FAKE_HTML });
  const r = await researchWeb(
    { question: "Node.js dung de lam gi va ban dai han the nao?", urls: ["https://nodejs.org/en"] },
    { fetchImpl });
  assert.equal(r.ok, true, r.notice);
  assert.equal(r.paidFallback, false);
  assert.ok(r.citations.length >= 1);
  assert.ok(r.citations.every((c) => c.url === "https://nodejs.org/en" && c.fetchedAt && c.sha256.length === 64));
  assert.ok(r.summary.includes("https://nodejs.org/en"));
  assert.equal(r.evidence.ok, true);
  // Verifier bat trich dan bia / checksum sai.
  const text = extractText(FAKE_HTML);
  const sources = [{ url: "https://nodejs.org/en", text, fetchedAt: r.citations[0].fetchedAt }];
  const fake = { paidFallback: false, citations: [{ quote: "Cau nay khong co trong nguon that nao ca.", url: "https://nodejs.org/en", fetchedAt: "x", sha256: "0".repeat(64) }] };
  assert.equal(verifyResearch(fake, sources).ok, false);
  const wrongUrl = { paidFallback: false, citations: [{ ...r.citations[0], url: "https://example.com/bia" }] };
  assert.equal(verifyResearch(wrongUrl, sources).ok, false);
});

test("ws830: cau hoi chua secret bi chan; loi tai bao binh dan khong paid", async () => {
  const blocked = await researchWeb(
    { question: `Kiem tra giup ${CANARY} nay`, urls: ["https://nodejs.org/en"] },
    { fetchImpl: async () => { throw new Error("khong duoc goi"); } });
  assert.equal(blocked.reason, "SECRET_BLOCKED");
  assert.ok(!JSON.stringify(blocked).includes(CANARY) || blocked.notice.includes("chặn"));
  const failed = await researchWeb(
    { question: "Node.js la gi?", urls: ["https://nodejs.org/en"] },
    { fetchImpl: async () => { const e = new Error("ENOTFOUND"); e.code = "ENOTFOUND"; throw e; } });
  assert.equal(failed.ok, false);
  assert.equal(failed.paidFallback, false);
  assert.ok(failed.notice.includes("không tự chuyển sang dịch vụ trả phí"));
  const redirectSsrf = await researchWeb(
    { question: "Node.js la gi?", urls: ["https://nodejs.org/en"] },
    { fetchImpl: async () => ({ status: 302, headers: { location: "https://127.0.0.1/admin" }, body: "" }) });
  assert.equal(redirectSsrf.ok, false);
  assert.equal(redirectSsrf.reason, "SSRF_BLOCKED");
});

test("ws830: monitor API sap xep/nghien cuu + muc /bat-dau, API cu giu nguyen", async () => {
  const dir = tmp(); seed(dir);
  const histDir = tmp(); const resDir = tmp();
  const server = createMonitorServer(process.cwd(), { historyDir: histDir, resilienceDir: resDir });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = async (p, body) => (await fetch(base + p, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  })).json();
  try {
    await post("/api/resilience", { action: "grant" });
    const plan = await post("/api/organize", { action: "preview", dir });
    assert.equal(plan.ok, true); assert.equal(plan.moves.length, 4);
    assert.ok(!JSON.stringify(plan).includes(CANARY));
    const noConfirm = await post("/api/organize", { action: "execute", dir });
    assert.equal(noConfirm.reason, "NEED_CONFIRM");
    const done = await post("/api/organize", { action: "execute", dir, confirmed: true });
    assert.equal(done.ok, true, done.notice);
    const undo = await post("/api/organize", { action: "undo", dir, id: done.id });
    assert.equal(undo.ok, true, undo.notice);
    assert.ok(fs.existsSync(path.join(dir, "bao-cao.txt")));
    const ssrf = await post("/api/research", { question: "Trang nay noi gi?", urls: ["https://127.0.0.1:49380/"] });
    assert.equal(ssrf.ok, false); assert.equal(ssrf.reason, "SSRF_BLOCKED");
    const html = renderStartHtml("linux");
    assert.ok(html.includes("Sắp xếp file thật và nghiên cứu web"));
    assert.ok(html.includes("organizePreview") && !html.includes("researchRun"));
    const old = await (await fetch(base + "/api/history")).json();
    assert.equal(old.ok, true);
    const res = await (await fetch(base + "/api/resilience")).json();
    assert.equal(res.ok, true);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
