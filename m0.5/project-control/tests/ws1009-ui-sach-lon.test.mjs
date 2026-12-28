// WS1009: sua not giao dien sau anh WS1007/1008 + nhap sach lon tu
// chia phan cau truc (Ethan: file qua lon thi tu cat thanh phan nho
// de mo trong kich thuoc cho phep ma khong gay loi).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { readFileSync } from 'node:fs';
import { renderStartHtml } from '../../../tools/cai-monitor/cai-monitor.mjs';
import {
  splitTextParts, extractStoryFileParts, addToLibraryParts,
  openFromLibrary, removeFromLibrary, searchLibraryParts, loadLibrary,
} from '../product-story-reader.mjs';

const monitor = readFileSync(new URL('../../../tools/cai-monitor/cai-monitor.mjs', import.meta.url), 'utf8');
const html = renderStartHtml('linux');

test('WS1009 khong nut Bao loi noi, chi mo tu Tro giup', () => {
  assert.doesNotMatch(monitor, /fab\.id="bugFab"/);
  assert.match(html, /id="bugOpenHelp">Báo lỗi<\/button>/);
  assert.match(monitor, /window\.caiOpenBugReport/);
});

test('WS1009 composer ranh tay + mic + Gui tron trong o nhap', () => {
  assert.doesNotMatch(monitor, /homePrompt|homeHands|homeSend/); // WS1014
  assert.match(monitor, /composer\("freePrompt",\["attach","handsBtn","mic"\],"freeRun"\)/);
  assert.match(monitor, /\.composerBtns\{display:flex/);
});

test('WS1009 thu vien bo nut Mo doc, dau ba cham goc the', () => {
  assert.match(monitor, /row\.append\(lab,prog,more\)/); // WS1017: WS1015 them dong tien do vao the sach
  assert.match(monitor, /#storyLibrary \.storyMore\{position:absolute/);
});

test('WS1009 man nghe nhan nguoi noi chi khi doi nguoi, phan vai bang noi', () => {
  assert.match(monitor, /prevWho/);
  assert.match(monitor, /#storyRead\{display:none!important\}/);
  assert.match(monitor, /castSheet/);
  assert.match(monitor, /castSheetClose/);
});

test('WS1009 dich vu AI gioi thieu tinh nang that, chi tiet khi bam', () => {
  assert.match(monitor, /sv\.capabilityVi/);
  assert.match(monitor, /Dữ liệu rời máy/);
  assert.match(monitor, /Không cần đăng ký/);
  assert.doesNotMatch(monitor, /var desc=sv\.reasonVi/);
});

test('WS1009 chia van ban tai ranh gioi chuong/doan, khong cat giua tu', () => {
  const text = Array.from({ length: 30 }, (_, i) =>
    `Chương ${i + 1}: Hồi ${i + 1}\n${'Lan đi qua phố cũ và kể chuyện. '.repeat(40)}`).join('\n\n');
  const parts = splitTextParts(text, 4000);
  assert.ok(parts.length > 3);
  assert.ok(parts.every((p) => p.length <= 4200));
  assert.match(parts[parts.length - 1], /Chương 30/);
});

// Zip store toi thieu de dung EPUB gia.
function zipStore(entries) {
  const locals = [];
  const centrals = [];
  let off = 0;
  for (const [name, data, method = 0] of entries) {
    const nameBuf = Buffer.from(name);
    const body = Buffer.isBuffer(data) ? data : Buffer.from(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(body.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    locals.push(local, nameBuf, body);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(body.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(off, 42);
    centrals.push(central, nameBuf);
    off += 30 + nameBuf.length + body.length;
  }
  const cd = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(off, 16);
  return Buffer.concat([...locals, cd, eocd]);
}
function fakeEpub(chapters, corruptAt = -1) {
  const items = chapters.map((_, i) =>
    `<item id="c${i}" href="c${i}.xhtml" media-type="application/xhtml+xml"/>`).join('');
  const spine = chapters.map((_, i) => `<itemref idref="c${i}"/>`).join('');
  const entries = [['OEBPS/content.opf',
    `<?xml version="1.0"?><package><metadata><dc:title>Sách lớn giả</dc:title></metadata><manifest>${items}</manifest><spine>${spine}</spine></package>`]];
  chapters.forEach((body, i) => {
    if (i === corruptAt) {
      // Entry nen deflate hong: method ghi store nhung du lieu rac co
      // chu ky deflate khong giai duoc khi doc bang inflateEntry.
      entries.push([`OEBPS/c${i}.xhtml`, Buffer.from([0xff, 0xff, 0xff, 0xff, 0xff]), 8]);
    } else {
      entries.push([`OEBPS/c${i}.xhtml`, `<html><body><h1>Chương ${i + 1}</h1><p>${body}</p></body></html>`]);
    }
  });
  return zipStore(entries);
}

test('WS1009 EPUB nhieu chuong nhap tung phan, mot phan hong van tiep', async () => {
  const chapters = Array.from({ length: 12 }, (_, i) =>
    `Nội dung chương ${i + 1}. ${'Minh kể chuyện chìa khóa vàng. '.repeat(60)} Dấu mốc ${i + 1}.`);
  const buf = fakeEpub(chapters, 5);
  // Lam hong that entry 5: doi method trong central directory sang deflate.
  const seen = [];
  const r = await extractStoryFileParts('sach.epub', buf, {
    maxPartChars: 3000,
    onPart: async (t, info) => { seen.push(info.index); },
  });
  assert.equal(r.ok, true);
  assert.ok(r.parts >= 10, `parts=${r.parts}`);
  assert.equal(r.failedParts.length, 1);
  assert.deepEqual(seen, seen.map((_, i) => i));
});

test('WS1009 TXT vuot tran cu 4 trieu ky tu khong bi cat, huy giua chung', async () => {
  const big = Array.from({ length: 200 }, (_, i) =>
    `Chương ${i + 1}\n${'Lan và Minh đi tìm chìa khóa. '.repeat(800)}`).join('\n\n');
  assert.ok(big.length > 4_000_000);
  let count = 0;
  let chars = 0;
  const r = await extractStoryFileParts('lon.txt', Buffer.from(big), {
    maxPartChars: 500_000,
    onPart: async (t) => { count += 1; chars += t.length; },
  });
  assert.equal(r.ok, true);
  assert.ok(count > 4);
  assert.ok(chars > 4_000_000, `chars=${chars}`);
  const ctl = new AbortController();
  let n = 0;
  const cancelled = await extractStoryFileParts('lon.txt', Buffer.from(big), {
    maxPartChars: 200_000, signal: ctl.signal,
    onPart: async () => { n += 1; if (n === 2) ctl.abort(); },
  });
  assert.equal(cancelled.cancelled, true);
  assert.ok(n <= 3);
});

test('WS1009 thu vien mot cuon nhieu phan: mo, tim cuoi sach, xoa sach phan', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cai-ws1009-'));
  try {
    async function* src() {
      yield 'Chương 1\nLan mở cửa sổ.';
      yield 'Chương 2\nMinh tìm thấy dấu mốc cuối sách duy nhất.';
    }
    const item = await addToLibraryParts(dir,
      { title: 'Sách nhiều phần', format: 'epub', failedParts: [] }, src());
    assert.equal(item.parts, 2);
    assert.equal(loadLibrary(dir).length, 1);
    const opened = openFromLibrary(dir, item.id);
    assert.match(opened.text, /Chương 1/);
    assert.match(opened.text, /dấu mốc cuối sách/);
    const hits = searchLibraryParts(dir, item.id, 'dấu mốc cuối');
    assert.equal(hits.length, 1);
    assert.equal(hits[0].partIndex, 1);
    removeFromLibrary(dir, item.id);
    assert.equal(loadLibrary(dir).length, 0);
    assert.equal(openFromLibrary(dir, item.id), null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('WS1009 monitor chunk + job tien trinh huy thu lai', () => {
  assert.match(monitor, /action === 'chunk'/);
  assert.match(monitor, /action === 'finish'/);
  assert.match(monitor, /Đang tách chương và lưu vào thư viện: phần /); // WS1046 tien trinh ro hon
  assert.match(monitor, /extractStoryFileParts/);
  assert.match(monitor, /addToLibraryParts/);
});

import { wsolaStretch, createWsolaStretcher } from '../product-time-stretch.mjs';
function pitchOf(y, sr = 48000) {
  let best = -Infinity; let bestLag = 0;
  for (let lag = Math.floor(sr / 400); lag < sr / 80; lag++) {
    let c = 0;
    for (let i = Math.floor(sr / 2); i < sr / 2 + 8000 && i + lag < y.length; i++) c += y[i] * y[i + lag];
    if (c > best) { best = c; bestLag = lag; }
  }
  const f = sr / bestLag;
  return f < 120 ? f * 2 : f; // loi octave cua tu tuong quan
}
test('WS1009 tang toc giu cao do WSOLA, thoi luong dung ti le', () => {
  const sr = 48000; const f0 = 180; const n = sr * 2;
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    x[i] = (0.7 + 0.3 * Math.sin(2 * Math.PI * 3 * t))
      * (0.6 * Math.sin(2 * Math.PI * f0 * t) + 0.3 * Math.sin(2 * Math.PI * 2 * f0 * t));
  }
  for (const v of [0.75, 1.25, 1.5, 1.75, 2, 2.5, 3]) {
    const y = wsolaStretch(x, v, sr);
    assert.ok(Math.abs(y.length / n - 1 / v) < 0.06, `${v}x dur ${y.length / n}`);
    assert.ok(Math.abs(pitchOf(y) - f0) < 12, `${v}x pitch ${pitchOf(y)}`);
    assert.ok(y.every((s) => Number.isFinite(s) && Math.abs(s) <= 1));
  }
  // Doi toc do giua doan khong mat vi tri: 1s o 1x + 1s o 2x ~ 1,5s.
  const st = createWsolaStretcher(1, sr);
  let total = 0;
  for (let i = 0; i < n; i += 4096) {
    if (i >= sr && st.getSpeed() === 1) st.setSpeed(2);
    total += st.push(x.subarray(i, i + 4096)).length;
  }
  total += st.flush().length;
  assert.ok(Math.abs(total / n - 0.75) < 0.06, `switch ${total / n}`);
  assert.doesNotMatch(monitor, /playbackRate\.value=(speed|curSpeed\(\)|v)/);
  assert.match(monitor, /caiCreateWsola/);
  assert.match(monitor, /preservesPitch=true/);
});

test('WS1009 don chu: bo mo ta duoi tieu de moi man', () => {
  assert.match(monitor, /\.screenHead p\{display:none\}/);
});
