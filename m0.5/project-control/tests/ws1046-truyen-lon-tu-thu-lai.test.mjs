// WS1046: truyen HTML lon qua dien thoai LAN — truoc day monitor nap
// ca file vao RAM (file 17,6MB ngam ~378MB, tran monitor 128MB) nen
// bi giet giua chung, dien thoai bao mat ket noi, bam Thu lai gui lai
// tu dau va chu bi cat o 4 trieu ky tu. Nay: tach theo lat, chunk
// theo offset gui lai khong nhan doi, job nho qua khoi dong lai,
// dien thoai tu thu lai/gui tiep, cong LAN co han cho ro rang.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { readFileSync } from 'node:fs';
import {
  createHtmlTextStreamer, extractStoryFileParts,
} from '../product-story-reader.mjs';
import { createMonitorServer, renderStartHtml }
  from '../../../tools/cai-monitor/cai-monitor.mjs';
import { createLanTestServer }
  from '../../../tools/cai-monitor/cai-lan-test.mjs';

const monitorSrc = readFileSync(
  new URL('../../../tools/cai-monitor/cai-monitor.mjs', import.meta.url), 'utf8');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'cai-ws1046-'));
const para = '<p>Ngày xưa ở làng nhỏ ven sông, người kể chuyện già ngồi '
  + 'dưới gốc đa kể chuyện dài cho lũ trẻ nghe mãi không hết.</p>\n';

function bigHtml(chapters, parasPerChapter) {
  let out = '<html><head><title>Truyện giả WS1046</title>'
    + '<style>body{color:red}</style><script>var biMat=1;</script></head>'
    + '<body><nav>menu khong doc</nav>\n';
  for (let c = 1; c <= chapters; c++) {
    out += `<h2>Chương ${c}</h2>\n` + para.repeat(parasPerChapter);
  }
  return out + '</body></html>';
}

test('WS1046 streamer: the/script/thuc the keo dai qua lat van dung', () => {
  const html = '<html><head><title>T</title><script>var x="</p>";'
    + 'x'.repeat(500) + '</script></head><body><nav>menu</nav>'
    + '<h2>Chương 1</h2><p>Lan &amp; Mai đi &lt;phố&gt; cũ.</p>'
    + '<style>.a{color:red}</style><p>Đoạn hai còn nữa.</p></body></html>';
  const st = createHtmlTextStreamer();
  let text = '';
  // Lat 37 ky tu: cat giua the, giua script, giua thuc the.
  for (let i = 0; i < html.length; i += 37) {
    text += st.push(html.slice(i, i + 37), i + 37 >= html.length);
  }
  assert.match(text, /Chương 1/);
  assert.match(text, /Lan & Mai đi <phố> cũ\./);
  assert.match(text, /Đoạn hai còn nữa\./);
  assert.doesNotMatch(text, /biMat|var x|menu|color:red/);
});

test('WS1046 HTML lon hon 4 trieu ky tu khong bi cat, chia phan deu', async () => {
  const html = bigHtml(60, 700); // ~5,4MB HTML, ~4,6 trieu ky tu chu
  const pieces = [];
  const r = await extractStoryFileParts('truyen-gia.html',
    Buffer.from(html, 'utf8'), { onPart: async (t) => pieces.push(t) });
  assert.equal(r.ok, true);
  assert.ok(r.chars > 4_000_000, `chu khong bi cat 4 trieu: ${r.chars}`);
  assert.ok(pieces.length > 5, `nhieu phan: ${pieces.length}`);
  assert.ok(pieces.every((p) => p.length <= 520_000));
  assert.match(pieces[pieces.length - 1], /Chương 60/);
  assert.doesNotMatch(pieces.join(''), /menu khong doc|biMat/);
});

test('WS1046 doc HTML tu file tren dia theo lat (buf null)', async () => {
  const dir = tmp();
  const file = path.join(dir, 'truyen.html');
  fs.writeFileSync(file, bigHtml(10, 300));
  let chars = 0;
  const r = await extractStoryFileParts('truyen.html', null, {
    filePath: file, onPart: async (t) => { chars += t.length; },
  });
  assert.equal(r.ok, true);
  assert.equal(r.title, 'Truyện giả WS1046');
  assert.ok(chars > 300_000);
});

async function monitorHarness(t) {
  const dir = tmp();
  const server = createMonitorServer(process.cwd(), {
    personalityDir: dir, historyDir: tmp(), resilienceDir: tmp(),
    voiceTools: { root: '/none', espeak: null, piper: null,
      whisper: null, ffmpeg: null },
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  await fetch(`${base}/api/resilience`, { method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'grant' }) });
  const post = async (body) => (await fetch(
    `${base}/api/voice-native/story-import`, { method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body) })).json();
  return { dir, base, post };
}

test('WS1046 chunk gui lai khong nhan doi, thieu phan bao cho gui tiep', async (t) => {
  const { post } = await monitorHarness(t);
  const html = bigHtml(8, 200);
  const buf = Buffer.from(html, 'utf8');
  const CH = 100_000;
  const total = Math.ceil(buf.length / CH);
  const uploadId = 'up-ws1046test';
  const sendChunk = (i) => post({ action: 'chunk', uploadId,
    name: 'truyen.html', index: i, total, offset: i * CH,
    base64: buf.subarray(i * CH, (i + 1) * CH).toString('base64') });
  // Gui phan 1 truoc khi co phan 0: bi bao thieu, receivedBytes=0.
  const early = await sendChunk(1);
  assert.equal(early.ok, false);
  assert.equal(early.reason, 'THIEU_PHAN_TRUOC');
  assert.equal(early.receivedBytes, 0);
  for (let i = 0; i < total; i++) {
    const r = await sendChunk(i);
    assert.equal(r.ok, true, `phan ${i}`);
    // Gui lai cung phan (mat phan hoi): khong nhan doi du lieu.
    const again = await sendChunk(i);
    assert.equal(again.ok, true);
    assert.equal(again.receivedBytes, Math.min(buf.length, (i + 1) * CH));
  }
  const st = await post({ action: 'upload-status', uploadId });
  assert.equal(st.receivedBytes, buf.length, 'du file, khong thua byte nao');
  const job = await post({ action: 'finish', uploadId, name: 'truyen.html' });
  assert.equal(job.ok, true);
  // Finish gui lai tra cung job, khong chay hai luot.
  const job2 = await post({ action: 'finish', uploadId, name: 'truyen.html' });
  assert.equal(job2.jobId, job.jobId);
  let done = null;
  for (let i = 0; i < 100 && !done; i++) {
    const s = await post({ action: 'status', jobId: job.jobId });
    if (s.state === 'done') done = s;
    else if (s.state === 'error') assert.fail(JSON.stringify(s.result));
    else await new Promise((r) => setTimeout(r, 100));
  }
  assert.ok(done, 'nhap xong');
  assert.equal(done.result.ok, true);
  assert.ok(done.result.chars > 150_000);
});

test('WS1046 monitor khoi dong lai giua chung van nhap tiep tu meta tren dia', async (t) => {
  const { dir, post } = await monitorHarness(t);
  // Gia lap: lan nhap truoc bi giet sau khi tai du file, chi con
  // file tam + meta tren dia, job trong RAM khong con.
  const impDir = path.join(dir, 'story-imports');
  fs.mkdirSync(impDir, { recursive: true });
  fs.writeFileSync(path.join(impDir, 'up-khoi-dong-lai.bin'), bigHtml(6, 200));
  fs.writeFileSync(path.join(impDir, 'job-khoi-dong-lai.json'),
    JSON.stringify({ jobId: 'job-khoi-dong-lai',
      uploadId: 'up-khoi-dong-lai', name: 'truyen.html',
      allowOnlineOcrPublic: false, state: 'running', result: null }));
  let done = null;
  for (let i = 0; i < 100 && !done; i++) {
    const s = await post({ action: 'status', jobId: 'job-khoi-dong-lai' });
    if (s.state === 'done') done = s;
    else if (s.state === 'error') assert.fail(JSON.stringify(s));
    else await new Promise((r) => setTimeout(r, 100));
  }
  assert.ok(done && done.result.ok, 'tu nhap tiep va xong sau khoi dong lai');
});

test('WS1046 dien thoai tu thu lai, gui tiep phan thieu, tien trinh ro', () => {
  const html = renderStartHtml('linux');
  assert.match(html, /tự thử lại lần/);
  assert.match(html, /phần truyện đã gửi vẫn giữ nguyên, bạn không cần bấm gì/);
  assert.match(html, /action:'upload-status'/);
  assert.match(html, /offset:i\*CH/);
  assert.match(html, /THIEU_PHAN_TRUOC/);
  assert.match(html, /Đang gửi truyện lên máy tính: phần/);
  assert.match(html, /không gửi lại từ đầu/);
  assert.match(html, /f\.size>2\*1024\*1024/);
  assert.doesNotMatch(monitorSrc, /120 \* 1024 \* 1024/);
});

test('WS1046 cong LAN: monitor treo thi 502 loi thuong de tu thu lai', async (t) => {
  const upstream = http.createServer(() => { /* treo, khong tra loi */ });
  await new Promise((r) => upstream.listen(0, '127.0.0.1', r));
  const gate = createLanTestServer({ code: 'MA-WS1046',
    upstreamPort: upstream.address().port, upstreamTimeoutMs: 300 });
  await new Promise((r) => gate.listen(0, '127.0.0.1', r));
  t.after(() => { gate.close(); upstream.close(); });
  const base = `http://127.0.0.1:${gate.address().port}`;
  const entry = await fetch(base + '/__lan/vao?ma=MA-WS1046',
    { redirect: 'manual' });
  const cookie = entry.headers.get('set-cookie');
  const started = Date.now();
  const res = await fetch(base + '/api/voice-native/story-import', {
    method: 'POST', headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'upload-status', uploadId: 'up-x' }),
  });
  assert.equal(res.status, 502);
  assert.ok(Date.now() - started < 5000, 'khong treo vo han');
  const body = await res.json();
  assert.match(body.notice, /tự thử lại/);
  assert.match(body.notice, /phần đã gửi vẫn giữ nguyên/);
});

test('WS1046 parser theo lat cho cung hash/segment nhu parse ca chuoi', async () => {
  const { createStoryCastParser, parseStoryCast, storyHash } =
    await import('../product-story-cast.mjs');
  const text = '  Chương 1: Mở đầu.\nLan nói: "Chào   bạn!"\n'
    + '— Ừ, chào Lan — Minh đáp.\n\nChương 2\nĐoạn cuối   còn nữa.  ';
  const whole = parseStoryCast(text);
  const segs = [];
  const parser = createStoryCastParser({ onSegment: (s) => segs.push(s) });
  for (let i = 0; i < text.length; i += 13) parser.push(text.slice(i, i + 13));
  const meta = parser.finish();
  assert.equal(meta.hash, storyHash(text));
  assert.equal(meta.hash, whole.hash);
  assert.deepEqual(segs.map((s) => [s.text, s.speaker, s.chapter, s.index]),
    whole.segments.map((s) => [s.text, s.speaker, s.chapter, s.index]));
});

test('WS1046 mo truyen lon nhieu phan chi tra cua so chuong', async (t) => {
  const { dir, base } = await monitorHarness(t);
  const rd = await import('../product-story-reader.mjs');
  const html = bigHtml(40, 400); // ~2,4MB HTML, >1,5 trieu ky tu chu
  const pieces = [];
  const extracted = await rd.extractStoryFileParts('truyen.html',
    Buffer.from(html, 'utf8'), { onPart: async (x) => pieces.push(x) });
  const item = await rd.addToLibraryParts(dir, extracted, pieces);
  assert.ok(item.chars > 1_500_000);
  const open = async (body) => (await fetch(
    `${base}/api/voice-native/story-library`, { method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body) })).json();
  const r = await open({ action: 'open-window', id: item.id, segmentIndex: 0 });
  assert.equal(r.ok, true);
  assert.equal(r.large, true);
  assert.ok(r.totalSegments > 10000, `tong doan ${r.totalSegments}`);
  assert.ok(r.segments.length <= 1200, 'chi cua so, khong ca cuon');
  assert.equal(r.windowStart, 0);
  assert.match(r.segments[1].text, /Chương 1/);
  assert.ok(r.toc.length >= 40, `muc luc ${r.toc.length}`);
  // Nhay toi chuong cuoi: cua so chua dung chuong do.
  const lastToc = r.toc[r.toc.length - 1];
  const r2 = await open({ action: 'open-window', id: item.id,
    segmentIndex: lastToc.segmentIndex });
  assert.equal(r2.windowStart, lastToc.segmentIndex);
  assert.match(r2.segments[0].text, /Chương 40/);
  const found = await open({ action: 'search', id: item.id, query: 'gốc đa' });
  assert.ok(found.hits.length > 0 && found.hits.length <= 30);
});
