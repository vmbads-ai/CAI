// WS1027: VLM Run OCR an danh du phong tai lieu cong khai, sau
// OCR tren may. Khong dong y/rieng tu/model paid thi chan truoc
// mang; het luot khong paid fallback.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { vlmRunOcr, vlmOcrText, VLM_OCR_MODELS }
  from '../product-noreg-providers.mjs';
import { ocrFileSmart } from '../product-ocr.mjs';
import { extractStoryFile } from '../product-story-reader.mjs';

const PNG = Buffer.from('fake-png-bytes');
function fakeFetch(calls, handler) {
  return async (url, opts) => {
    calls.push({ url, opts, body: JSON.parse(opts.body) });
    return handler(calls.length, opts);
  };
}
const okRes = (content) => ({ ok: true, status: 200,
  headers: { get: () => null },
  json: async () => ({ choices: [{ message: { content } }],
    usage: { cost: 0.001 } }) });

test('ws1027 chua dong y/rieng tu/model paid: chan truoc mang', async () => {
  let calls = 0;
  const fetchImpl = async () => { calls++; throw new Error('no'); };
  for (const args of [
    { name: 'a.png', buf: PNG },
    { name: 'a.png', buf: PNG, consent: true, dataClass: 'private' },
    { name: 'a.png', buf: PNG, consent: true, dataClass: 'filtered' },
    { name: 'a.png', buf: PNG, consent: true,
      model: 'google/gemini-3.5-flash-lite' },
    { name: 'a.exe', buf: PNG, consent: true },
    { name: 'a.png', buf: Buffer.alloc(11 * 1024 * 1024), consent: true },
  ]) {
    const r = await vlmRunOcr({ ...args, fetchImpl });
    assert.equal(r.ok, false, JSON.stringify(args.model ?? args.dataClass));
    assert.equal(r.paid_fallback, false);
  }
  assert.equal(calls, 0);
  assert.ok(!VLM_OCR_MODELS.some((m) => /gemini|paid/i.test(m)));
});

test('ws1027 anh cong khai: Bearer vlmrun, dung dau, 0 USD nguoi dung', async () => {
  const calls = [];
  const r = await vlmRunOcr({ name: 'trang.png', buf: PNG, consent: true,
    fetchImpl: fakeFetch(calls, () => okRes('Xin chào Việt Nam')) });
  assert.equal(r.ok, true);
  assert.match(r.text, /Xin chào Việt Nam/);
  assert.equal(r.cost_usd, 0);
  assert.equal(r.anonymous_spend_usd, 0.001);
  assert.equal(calls[0].opts.headers.authorization, 'Bearer vlmrun');
  assert.ok(calls[0].opts.headers['user-agent'].length > 3);
  assert.equal(calls[0].body.model, 'paddlepaddle/paddleocr-vl-1.8');
  assert.equal(calls[0].body.messages[0].content[1].type, 'image_url');
});

test('ws1027 pdf: document_url, tran 20 trang, boc the page', async () => {
  const calls = [];
  const content = '<document npages="2">'
    + '<page id="0" format="markdown">Trang một</page>'
    + '<page id="1" format="markdown">Trang hai</page></document>';
  const r = await vlmRunOcr({ name: 'sach.pdf', buf: PNG, consent: true,
    fetchImpl: fakeFetch(calls, () => okRes(content)) });
  assert.equal(r.ok, true);
  assert.equal(r.pages, 2);
  assert.match(r.text, /Trang một\n\nTrang hai/);
  assert.equal(calls[0].body.document_max_pages, 20);
  assert.equal(calls[0].body.messages[0].content[1].type, 'document_url');
  assert.deepEqual(vlmOcrText('chữ thường'), { text: 'chữ thường', pages: 1 });
});

test('ws1027 429 het luot dung ngay, 5xx doi model du phong', async () => {
  const calls429 = [];
  const r429 = await vlmRunOcr({ name: 'a.png', buf: PNG, consent: true,
    fetchImpl: fakeFetch(calls429, () => ({ ok: false, status: 429,
      headers: { get: () => null }, json: async () => ({}) })) });
  assert.equal(r429.ok, false);
  assert.equal(r429.reason, 'VLM_OCR_RATE_LIMITED');
  assert.equal(calls429.length, 1);
  const calls = [];
  const r = await vlmRunOcr({ name: 'a.png', buf: PNG, consent: true,
    fetchImpl: fakeFetch(calls, (n) => n === 1
      ? { ok: false, status: 502, headers: { get: () => null },
          json: async () => ({}) }
      : okRes('Đọc được rồi')) });
  assert.equal(r.ok, true);
  assert.equal(r.model, 'vlm-run/ocr:auto');
  assert.equal(calls.length, 2);
});

test('ws1027 tren may truoc, chua tick thi khong gui ra ngoai', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'cai-ws1027-'));
  let onlineCalls = 0;
  const onlineImpl = async () => { onlineCalls++;
    return { ok: true, text: 'Chữ từ VLM Run', pages: 1, chars: 14,
      component: 'VLM Run OCR ẩn danh (dự phòng công khai)',
      notice: 'Đã đọc OCR dự phòng.' }; };
  const off = await ocrFileSmart('trang.png', PNG, { home, onlineImpl });
  assert.equal(off.ok, false);
  assert.equal(onlineCalls, 0);
  const on = await ocrFileSmart('trang.png', PNG,
    { home, onlineImpl, allowOnlinePublic: true });
  assert.equal(on.ok, true);
  assert.equal(on.fallback_used, true);
  assert.equal(onlineCalls, 1);
  const story = await extractStoryFile('trang.png', PNG,
    { home, allowOnlineOcrPublic: true, onlineOcrImpl: onlineImpl });
  assert.equal(story.ok, true);
  assert.match(story.text, /VLM Run/);
  const storyOff = await extractStoryFile('trang.png', PNG,
    { home, onlineOcrImpl: onlineImpl });
  assert.equal(storyOff.ok, false);
  assert.equal(onlineCalls, 2);
});

test('ws1027 monitor co o tick cong khai mac dinh tat', () => {
  const mon = fs.readFileSync(new URL(
    '../../../tools/cai-monitor/cai-monitor.mjs', import.meta.url), 'utf8');
  assert.match(mon, /id=storyOcrOnline/);
  assert.doesNotMatch(mon, /id=storyOcrOnline[^>]*checked/);
  assert.match(mon, /allowOnlineOcrPublic: input\.allowOnlineOcrPublic === true/);
  assert.match(mon, /VLM Run ẩn danh/);
});
