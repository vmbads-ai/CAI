// WS954: addon doc truyen chu da dinh dang, file mau tu tao.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { extractStoryFile, extractStoryUrl, assertPublicUrl, htmlToText,
  addToLibrary, loadLibrary, openFromLibrary, toggleBookmark, chapterToc, searchStory }
  from '../product-story-reader.mjs';

function zipStore(files) {
  const locals = []; const centrals = []; let off = 0;
  for (const [name, data] of Object.entries(files)) {
    const nameBuf = Buffer.from(name); const body = Buffer.from(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4);
    local.writeUInt32LE(body.length, 18); local.writeUInt32LE(body.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    locals.push(local, nameBuf, body);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6);
    central.writeUInt32LE(body.length, 20); central.writeUInt32LE(body.length, 24);
    central.writeUInt16LE(nameBuf.length, 28); central.writeUInt32LE(off, 42);
    centrals.push(central, nameBuf);
    off += 30 + nameBuf.length + body.length;
  }
  const centralBuf = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(Object.keys(files).length, 8);
  eocd.writeUInt16LE(Object.keys(files).length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12); eocd.writeUInt32LE(off, 16);
  return Buffer.concat([...locals, centralBuf, eocd]);
}
const story = 'Chuong 1: Mo dau. Lan noi: "Xin chao the gioi, hom nay doc truyen phan vai." Minh cuoi dap lai that vui.';

test('WS954 txt/epub/docx trich duoc chu va tieu de', async () => {
  const txt = await extractStoryFile('truyen.txt', Buffer.from(story));
  assert.equal(txt.ok, true); assert.match(txt.text, /Xin chao/);
  const epub = await extractStoryFile('truyen.epub', zipStore({
    'META-INF/container.xml': '<container/>',
    'OEBPS/content.opf': '<package><metadata><dc:title>Truyen Mau</dc:title></metadata><manifest><item id="c1" href="c1.xhtml"/></manifest><spine><itemref idref="c1"/></spine></package>',
    'OEBPS/c1.xhtml': `<html><body><h1>Chuong 1</h1><p>${story}</p></body></html>`,
  }));
  assert.equal(epub.ok, true); assert.equal(epub.title, 'Truyen Mau'); assert.match(epub.text, /Xin chao/);
  const docx = await extractStoryFile('truyen.docx', zipStore({
    'word/document.xml': `<w:document><w:body><w:p><w:r><w:t>${story}</w:t></w:r></w:p></w:body></w:document>`,
  }));
  assert.equal(docx.ok, true); assert.match(docx.text, /Xin chao/);
});

test('WS954 pdf co chu trich duoc, pdf anh bao OCR chua ho tro', async () => {
  const stream = zlib.deflateSync(Buffer.from(`BT /F1 12 Tf (${story}) Tj ET`));
  const pdf = Buffer.concat([Buffer.from('%PDF-1.4\n1 0 obj<</Length 999>>stream\n'), stream, Buffer.from('\nendstream endobj\n%%EOF')]);
  const r = await extractStoryFile('truyen.pdf', pdf, { tmpDir: os.tmpdir() });
  assert.equal(r.ok, true); assert.match(r.text, /Xin chao/);
  const blank = await extractStoryFile('anh.pdf', Buffer.from('%PDF-1.4\n%%EOF'), { tmpDir: os.tmpdir() });
  assert.equal(blank.ok, false); assert.match(blank.notice, /OCR|khong co chu/i);
});

test('WS954 prc/mobi PalmDOC trich duoc chu', async () => {
  const text = Buffer.from(`<html><body><p>${story}</p></body></html>`);
  const rec0 = Buffer.alloc(16);
  rec0.writeUInt16BE(1, 0); rec0.writeUInt32BE(text.length, 4);
  rec0.writeUInt16BE(1, 8); rec0.writeUInt16BE(4096, 10);
  const header = Buffer.alloc(78 + 16);
  header.write('Truyen PRC', 0, 'latin1');
  header.writeUInt16BE(2, 76);
  const off0 = header.length; const off1 = off0 + rec0.length;
  header.writeUInt32BE(off0, 78); header.writeUInt32BE(off1, 86);
  const r = await extractStoryFile('truyen.prc', Buffer.concat([header, rec0, text]));
  assert.equal(r.ok, true); assert.match(r.text, /Xin chao/);
});

test('WS954 link web chan SSRF va trich noi dung chinh', async () => {
  assert.equal((await assertPublicUrl('http://127.0.0.1:49380/')).ok, false);
  assert.equal((await assertPublicUrl('http://192.168.1.1/')).ok, false);
  assert.equal((await assertPublicUrl('file:///etc/passwd')).ok, false);
  const blocked = await extractStoryUrl('http://localhost:49380/');
  assert.equal(blocked.ok, false);
  const text = htmlToText(`<html><head><title>Truyen Web</title></head><body><nav>menu</nav><article><p>${story.repeat(3)}</p></article><footer>chan</footer></body></html>`);
  assert.match(text, /Xin chao/); assert.doesNotMatch(text, /menu|chan/);
});

test('WS954 thu vien, danh dau, muc luc, tim trong truyen', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cai-story-'));
  const item = addToLibrary(dir, { title: 'Truyen Mau', format: 'txt', text: story });
  assert.equal(loadLibrary(dir).length, 1);
  assert.match(openFromLibrary(dir, item.id).text, /Xin chao/);
  const bm = toggleBookmark(dir, item.id, { chapter: 1, segmentIndex: 2, label: 'Doan hay' });
  assert.equal(bm.bookmarks.length, 1);
  const segments = [
    { text: 'Chuong 1: Mo dau', chapter: 1, kind: 'chapter', speaker: 'Nguoi dan' },
    { text: 'Xin chao the gioi', chapter: 1, kind: 'dialogue', speaker: 'Lan' },
    { text: 'Chuong 2: Tiep theo', chapter: 2, kind: 'chapter', speaker: 'Nguoi dan' },
  ];
  assert.equal(chapterToc(segments).length, 2);
  assert.equal(searchStory(segments, 'xin chao')[0].segmentIndex, 1);
  fs.rmSync(dir, { recursive: true, force: true });
});
