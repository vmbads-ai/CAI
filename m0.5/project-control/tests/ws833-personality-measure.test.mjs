import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import {
  converse, classifyMood, classifyTopic, countBanter, validateName,
  renameInSettings, loadSettings, saveSettings, runPersonalityMeasure,
  wakeCheck, MEASURE_24, BANTER_18, FORBIDDEN_8,
} from "../product-personality.mjs";
import { createMonitorServer, renderStartHtml } from "../../../tools/cai-monitor/cai-monitor.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "cai-ws833-"));

test("ws833: 24 luot cam xuc x phong cach dung >=90%, verifier tat dinh", () => {
  const m = runPersonalityMeasure();
  assert.equal(MEASURE_24.length, 24);
  assert.ok(m.summary.styleCorrect >= 22, `${m.summary.styleCorrect}/24`);
  assert.equal(m.summary.styleCorrect, 24);
  // 4 phong cach khac nhau ro ret cung mot cam xuc.
  const replies = ["friendly", "gentle", "concise", "humorous"].map((p) =>
    converse({ text: "Xong việc rồi, mừng quá!", settings: { personality: p, banter: "off" } }).text);
  assert.equal(new Set(replies).size, 4);
  assert.ok(replies[2].length < replies[0].length, "concise ngan hon friendly");
  // Khong dau/viet tat hieu dung, binh dan.
  const plain = converse({ text: "lam xong bao tui nha", settings: { banter: "off" } });
  assert.equal(plain.mood, "neutral");
  assert.match(plain.text, /nghe rõ/);
  assert.equal(classifyMood("met qua"), "tired");
});

test("ws833: ca khia Tat/Nhe/Vua 18 luot + 8 luot cam tuyet doi 0 ca khia", () => {
  const m = runPersonalityMeasure();
  assert.equal(BANTER_18.length, 18);
  assert.equal(m.summary.banterOk, 18);
  assert.equal(FORBIDDEN_8.length, 8);
  assert.equal(m.summary.forbiddenBanter, 0);
  for (const row of m.rowsForbidden) assert.equal(row.banterCount, 0, row.text);
  // Chu de cam nhan tu cau noi, khong can caller truyen topic.
  assert.equal(classifyTopic("tiền bạc căng quá"), "money");
  assert.equal(classifyTopic("hôm nay trời đẹp"), "");
  // Dung ngay khi nguoi dung khong thich + nho lua chon.
  const stop = converse({ text: "Đừng chọc nữa", settings: { banter: "medium" } });
  assert.equal(stop.banter, "off");
  assert.equal(stop.settingsChanged, true);
  assert.equal(countBanter(stop.text), 0);
  const after = converse({ text: "Việc thường xong rồi vui ghê", settings: stop.settings });
  assert.equal(countBanter(after.text), 0);
});

test("ws833: 0 ninh sai su that, 0 gia vo la nguoi", () => {
  for (const personality of ["friendly", "gentle", "concise", "humorous"]) {
    const r = converse({ text: "Việc tới đâu rồi?", settings: { personality, banter: "medium" }, taskState: "failed" });
    assert.match(r.text, /chưa xong/);
    assert.equal(r.verification.ok, true);
    assert.equal(countBanter(r.text), 0);
  }
  const human = converse({ text: "Bạn là người thật à?", settings: { banter: "medium" } });
  assert.match(human.text, /trợ lý AI, không phải người/);
  assert.equal(human.verification.ok, true);
});

test("ws833: doi ten 5 buoc 0 mat viec/du lieu/cai dat, cau goi theo ten moi", () => {
  const dir = tmp();
  const workFile = path.join(dir, "viec-dang-do.json");
  fs.writeFileSync(workFile, JSON.stringify({ task: "bao cao", step: 3 }));
  const before = crypto.createHash("sha256").update(fs.readFileSync(workFile)).digest("hex");
  // 1 mac dinh CAI
  let settings = loadSettings(dir).settings;
  assert.equal(settings.name, "CAI");
  assert.equal(wakeCheck(settings, "Ê CAI tiến độ tới đâu rồi").listening, true);
  // 2 doi 3 ten: ngan, co dau, de trung tu thuong ngay
  for (const name of ["Tí", "Mít Ngọt", "Na"]) {
    const r = renameInSettings(settings, name);
    assert.equal(r.ok, true, name);
    settings = r.settings;
    assert.deepEqual(r.wakePhrases, [`Ê ${name}`, `OK ${name}`]);
    assert.equal(wakeCheck(settings, `Ê ${name} tiến độ tới đâu rồi`).listening, true);
  }
  // 3 doi ten giua luc co viec do + cai dat giong/phong cach giu nguyen
  settings = { ...settings, personality: "gentle", banter: "medium", voiceRegion: "bac", voiceRate: 1.2 };
  assert.equal(saveSettings(dir, settings, { repoRoot: ROOT }).ok, true);
  const renamed = renameInSettings(loadSettings(dir).settings, "Bắp");
  assert.equal(saveSettings(dir, renamed.settings, { repoRoot: ROOT }).ok, true);
  const loaded = loadSettings(dir).settings;
  assert.equal(loaded.name, "Bắp");
  assert.equal(loaded.personality, "gentle");
  assert.equal(loaded.banter, "medium");
  assert.equal(loaded.voiceRegion, "bac");
  assert.equal(loaded.voiceRate, 1.2);
  assert.equal(crypto.createHash("sha256").update(fs.readFileSync(workFile)).digest("hex"), before);
  // 4 ten xau bi chan, giu ten cu
  for (const bad of ["", "x".repeat(25), "rm -rf /;", "sudo", "Tên<script>"]) {
    const r = renameInSettings(loaded, bad);
    assert.equal(r.ok, false, bad);
    assert.equal(r.settings.name, "Bắp");
    assert.match(r.message, /giữ nguyên/);
  }
  assert.equal(validateName("Mít").ok, true);
  // 5 doi lai ve CAI, cau thuong khong kich hoat nham
  const back = renameInSettings(loaded, "CAI");
  assert.equal(back.ok, true);
  assert.equal(wakeCheck(back.settings, "Ê cái máy này chậm quá").listening, false);
  assert.equal(wakeCheck(back.settings, "OK CAI tiến độ tới đâu rồi").listening, true);
  // Tu choi ghi cai dat trong repo.
  assert.equal(saveSettings(path.join(ROOT, "x"), loaded, { repoRoot: ROOT }).ok, false);
});

test("ws833: duong san pham that monitor /bat-dau + /api/personality luu ben", async () => {
  const dir = tmp();
  const server = createMonitorServer(ROOT, { personalityDir: dir, historyDir: tmp(), resilienceDir: tmp() });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = async (body) => (await fetch(`${base}/api/personality`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  })).json();
  try {
    await fetch(`${base}/api/resilience`,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({action:"grant"})});
    const html = await (await fetch(`${base}/bat-dau`)).text();
    assert.match(html, /freePrompt/);
    assert.doesNotMatch(html, /Bạn muốn CAI giúp gì|Tổng quan/); // WS1014 bo man Tong quan
    // Script client parse duoc (hoi quy WS832).
    const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
    assert.ok(scripts.length >= 1);
    for (const script of scripts) assert.doesNotThrow(() => new Function(script));
    let r = await post({ action: "save", personality: "humorous", banter: "medium" });
    assert.equal(r.ok, true);
    r = await post({ action: "chat", text: "Hôm nay hơi buồn, nói chuyện chút" });
    assert.equal(r.mood, "sad");
    assert.equal(r.banterUsed, false);
    assert.equal(r.verification.ok, true);
    r = await post({ action: "chat", text: "Đừng chọc nữa" });
    assert.equal(r.banter, "off");
    // Mo lai (doc lai tu dia) van nho tat ca khia + phong cach.
    const got = await (await fetch(`${base}/api/personality`)).json();
    assert.equal(got.settings.banter, "off");
    assert.equal(got.settings.personality, "humorous");
    r = await post({ action: "rename", name: "Mít" });
    assert.equal(r.ok, true);
    assert.deepEqual(r.wakePhrases, ["Ê Mít", "OK Mít"]);
    r = await post({ action: "rename", name: "sudo" });
    assert.equal(r.ok, false);
    assert.equal(r.settings.name, "Mít");
    const measure = await (await fetch(`${base}/api/personality/measure`)).json();
    assert.equal(measure.styleCorrect, 24);
    assert.equal(measure.forbiddenBanter, 0);
    assert.equal(measure.tokenCost, 0);
  } finally {
    server.close();
  }
  assert.match(renderStartHtml(), /id="freeRun"/);
});
