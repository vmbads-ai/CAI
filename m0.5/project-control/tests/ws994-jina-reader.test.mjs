// WS994: Jina Reader (r.jina.ai, khong key, 20 luot/phut) lay noi dung
// chinh tu link truyen, loc quang cao/menu, fallback tai truc tiep.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { extractStoryUrl, markdownToStoryText, jinaRateOk, resetJinaRateWindow, jinaOnlyUrl }
  from '../product-story-reader.mjs';

const story = 'Lan noi: "Xin chao the gioi, hom nay doc truyen phan vai." Minh cuoi dap lai that vui ve.';
const jinaMd = [
  'Title: Truyen Mau - Chuong 1', '',
  'URL Source: http://93.184.216.34/truyen/chuong-1', '',
  'Markdown Content:',
  'Menu', 'Trang chủ', 'Quảng cáo',
  '![bia](http://93.184.216.34/bia.jpg)',
  '# Chương 1: Mở đầu',
  story.repeat(3),
  '[Chương tiếp](http://93.184.216.34/truyen/chuong-2)',
  'Chia sẻ',
].join('\n');
const res = (status, body) => ({ status, ok: status >= 200 && status < 300,
  headers: { get: () => null },
  arrayBuffer: async () => new TextEncoder().encode(body).buffer });

test('WS994 markdown Jina loc quang cao/menu/anh, giu chuong va noi dung', () => {
  const { title, text } = markdownToStoryText(jinaMd);
  assert.equal(title, 'Truyen Mau - Chuong 1');
  assert.match(text, /Chương 1: Mở đầu/);
  assert.match(text, /Xin chao the gioi/);
  assert.doesNotMatch(text, /Quảng cáo|Trang chủ|bia\.jpg|Chia sẻ/);
});

test('WS994 link truyen di qua r.jina.ai truoc, bao ro gui link ra ngoai', async () => {
  resetJinaRateWindow();
  const seen = [];
  const r = await extractStoryUrl('http://93.184.216.34/truyen/chuong-1', {
    fetchImpl: async (url) => { seen.push(String(url)); return res(200, jinaMd); },
  });
  assert.equal(r.ok, true);
  assert.equal(r.via, 'jina');
  assert.equal(seen.length, 1);
  assert.ok(seen[0].startsWith('https://r.jina.ai/http://93.184.216.34/'));
  assert.match(r.notice, /Jina Reader/);
  assert.match(r.text, /Chương 1/);
});

test('WS994 Jina loi thi fallback tai truc tiep tu trang', async () => {
  resetJinaRateWindow();
  const html = `<html><head><title>Truyen Web</title></head><body><nav>menu</nav><article><p>${story.repeat(3)}</p></article></body></html>`;
  const r = await extractStoryUrl('http://93.184.216.34/truyen/chuong-1', {
    fetchImpl: async (url) => String(url).includes('r.jina.ai') ? res(500, 'err') : res(200, html),
  });
  assert.equal(r.ok, true);
  assert.equal(r.via, 'direct');
  assert.match(r.text, /Xin chao/);
  assert.match(r.notice, /Jina Reader chua lay duoc/);
});

test('WS994 tat Jina thi khong gui link ra ngoai; link noi bo chan truoc Jina', async () => {
  resetJinaRateWindow();
  const seen = [];
  const html = `<html><body><article><p>${story.repeat(3)}</p></article></body></html>`;
  const r = await extractStoryUrl('http://93.184.216.34/truyen', {
    useJina: false,
    fetchImpl: async (url) => { seen.push(String(url)); return res(200, html); },
  });
  assert.equal(r.ok, true);
  assert.ok(seen.every((u) => !u.includes('r.jina.ai')));
  let called = 0;
  const blocked = await extractStoryUrl('http://localhost:49380/', {
    fetchImpl: async () => { called++; return res(200, jinaMd); },
  });
  assert.equal(blocked.ok, false);
  assert.equal(called, 0);
});

test('WS994 gioi han 20 luot/phut: vuot thi fallback, khong goi Jina nua', async () => {
  resetJinaRateWindow();
  let jinaCalls = 0;
  const html = `<html><body><article><p>${story.repeat(3)}</p></article></body></html>`;
  const fetchImpl = async (url) => {
    if (String(url).includes('r.jina.ai')) { jinaCalls++; return res(200, jinaMd); }
    return res(200, html);
  };
  for (let i = 0; i < 20; i++) await extractStoryUrl('http://93.184.216.34/truyen', { fetchImpl });
  assert.equal(jinaCalls, 20);
  assert.equal(jinaRateOk(), false);
  const r = await extractStoryUrl('http://93.184.216.34/truyen', { fetchImpl });
  assert.equal(jinaCalls, 20);
  assert.equal(r.via, 'direct');
  resetJinaRateWindow();
});

test('WS994 giao dien co o tich Jina va thong bao gui link', () => {
  const mon = fs.readFileSync(path.join(process.cwd(), 'tools/cai-monitor/cai-monitor.mjs'), 'utf8');
  assert.match(mon, /id=storyJina checked/);
  assert.match(mon, /CAI gửi liên kết tới Jina Reader/); // WS1017 chu binh dan hien tai
  assert.match(mon, /useJina: input\.useJina !== false/);
});

test('WS994 ten mien cong khai bi DNS may chan chi di Jina, ten noi bo chan han', () => {
  assert.ok(jinaOnlyUrl('https://truyenfull.vn/truyen/chuong-1'));
  assert.equal(jinaOnlyUrl('http://localhost:49380/'), null);
  assert.equal(jinaOnlyUrl('http://192.168.1.1/truyen'), null);
  assert.equal(jinaOnlyUrl('https://may.local/truyen'), null);
  assert.equal(jinaOnlyUrl('https://user:pass@truyen.example.com/'), null);
});
