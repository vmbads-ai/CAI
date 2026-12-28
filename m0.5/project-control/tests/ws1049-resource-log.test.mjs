// WS1049: log tai nguyen nhe theo muc/tac vu — loc secret/noi dung,
// xoay vong chan dung luong, tong hop muc ton nhat + goi y tu so that,
// monitor ghi log quanh tac vu that va hien tong hop o /api/resources.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  sanitizeResourceEntry, appendResourceEntry, readResourceEntries,
  summarizeResourceLog, measureResourceTask, resourceLogPath,
} from '../../../tools/cai-monitor/cai-resource-log.mjs';
import { createMonitorServer } from '../../../tools/cai-monitor/cai-monitor.mjs';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ws1049-'));

test('ws1049 loc: chi so + nhan muc co dinh, bo noi dung/secret/duong dan', () => {
  const e = sanitizeResourceEntry({
    item: 'noi dung rieng cua nguoi dung', outcome: 'ok', duration_ms: 2000,
    cpu_ms: 1000, rss_peak_bytes: 50 * 1048576, tokens_in: 10, tokens_out: 5,
    prompt: 'bi mat', api_key: 'sk-xxx', path: '/home/ai/rieng', retries: 1,
  });
  assert.equal(e.item, 'khac');
  assert.equal(e.cpu_percent_avg, 50);
  const text = JSON.stringify(e);
  assert.ok(!/bi mat|sk-xxx|rieng/.test(text), text);
  assert.equal(sanitizeResourceEntry({ item: 'dich', duration_ms: -5 }).duration_ms, 0);
});

test('ws1049 xoay vong: tong dung luong bi chan, doc duoc ca file cu', () => {
  const dir = tmp();
  const file = path.join(dir, 'log.jsonl');
  for (let i = 0; i < 40; i += 1) {
    appendResourceEntry(file, { item: 'dich', duration_ms: 100, cpu_ms: 10 },
      { maxBytes: 600, keep: 3 });
  }
  const files = fs.readdirSync(dir).sort();
  assert.ok(files.length <= 3, files.join(','));
  const total = files.reduce((a, f) => a + fs.statSync(path.join(dir, f)).size, 0);
  assert.ok(total <= 600 * 3 + 400, `tong ${total} byte vuot tran xoay vong`);
  const entries = readResourceEntries(file);
  assert.ok(entries.length > 0 && entries.length < 40);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('ws1049 tong hop: muc ton nhat dung dau, goi y chi khi du mau/vuot nguong', () => {
  const mk = (item, patch) => sanitizeResourceEntry({ item, duration_ms: 1000, ...patch });
  const entries = [
    ...Array.from({ length: 3 }, () => mk('them-truyen',
      { cpu_ms: 900, rss_peak_bytes: 300 * 1048576, retries: 2, errors: 1, outcome: 'error' })),
    mk('dich', { cpu_ms: 10, tokens_in: 5, tokens_out: 5 }),
  ];
  const s = summarizeResourceLog(entries);
  assert.equal(s.source, 'measured');
  assert.equal(s.by_item[0].item, 'them-truyen');
  assert.equal(s.by_item[0].runs, 3);
  assert.equal(s.by_item[0].cpu_percent_avg, 90);
  assert.ok(s.suggestions.some((x) => /bộ nhớ đỉnh 300 MB/.test(x)), s.suggestions.join('|'));
  assert.ok(s.suggestions.some((x) => /thử lại 6 lần/.test(x)));
  assert.ok(!s.suggestions.some((x) => x.startsWith('Dịch')));
  // Tac vu vai ms CPU% vuot 100 do dung chung tien trinh: khong goi y sai.
  const tiny = summarizeResourceLog(Array.from({ length: 5 }, () => mk('tro-chuyen', { duration_ms: 3, cpu_ms: 5 })));
  assert.ok(!tiny.suggestions.some((x) => /CPU/.test(x)), tiny.suggestions.join('|'));
  assert.equal(summarizeResourceLog([]).source, 'unknown');
});

test('ws1049 do that quanh tac vu: thoi gian/CPU/RAM/dia co so, loi van ghi', async () => {
  const dir = tmp();
  const file = path.join(dir, 'log.jsonl');
  const { entry } = await measureResourceTask('dich', async () => {
    let x = 0; for (let i = 0; i < 200000; i += 1) x += i;
    return { x, __resource: { tokens_in: 7, tokens_out: 3, steps: 2 } };
  }, { logFile: file });
  assert.ok(entry.duration_ms >= 0 && entry.cpu_ms >= 0);
  assert.ok(entry.rss_peak_bytes > 0 && entry.rss_avg_bytes > 0);
  assert.equal(entry.tokens_in, 7);
  await assert.rejects(measureResourceTask('dich',
    async () => { throw new Error('hong gia'); }, { logFile: file }));
  const entries = readResourceEntries(file);
  assert.equal(entries.length, 2);
  assert.equal(entries[1].outcome, 'error');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('ws1049 monitor: tac vu that ghi log, /api/resources hien tong hop', async () => {
  const home = tmp();
  const server = createMonitorServer(process.cwd(), { desktopHome: home });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    await new Promise((r) => setTimeout(r, 300)); // cho nap module log
    const bad = await fetch(`${base}/api/translate`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text: '' }),
    });
    assert.ok(bad.status >= 200);
    await new Promise((r) => setTimeout(r, 200));
    const entries = readResourceEntries(resourceLogPath(home));
    assert.ok(entries.some((e) => e.item === 'dich'), JSON.stringify(entries));
    assert.ok(!JSON.stringify(entries).includes('text'));
    const res = await (await fetch(`${base}/api/resources`)).json();
    assert.ok(res.resource_log, 'thieu resource_log');
    assert.ok(res.resource_log.by_item.some((g) => g.item === 'dich'));
    const html = await (await fetch(`${base}/bat-dau`)).text();
    assert.ok(html.includes('Mục tốn nhất'), 'man tai nguyen chua co tong hop theo muc');
  } finally {
    await new Promise((r) => server.close(r));
    fs.rmSync(home, { recursive: true, force: true });
  }
});
