// WS970: DiceBear local + Open Library cover (mock, khong mang that).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import {
  characterAvatar, characterSeed, initialsAvatarSvg, normalizeIsbn, extractIsbn,
  lookupOpenLibraryCover, loadVisualSettings, saveVisualSettings, letterCoverSvg,
} from '../product-story-visuals.mjs';
import { extractStoryFile, addToLibrary, loadLibrary, coverDataUri, removeFromLibrary } from '../product-story-reader.mjs';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ws970-'));
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 7), Buffer.from([0xff, 0xd9])]);

test('avatar co dinh theo vai, seed khong chua ten, cache dia', async () => {
  const dir = tmp();
  const a = await characterAvatar({ storyHash: 'abc', name: 'Lan', cacheDir: dir });
  const b = await characterAvatar({ storyHash: 'abc', name: 'Lan', cacheDir: dir });
  const c = await characterAvatar({ storyHash: 'abc', name: 'Minh', cacheDir: dir });
  assert.equal(a.svg, b.svg);
  assert.notEqual(a.svg, c.svg);
  assert.ok(a.svg.startsWith('<svg'));
  assert.ok(!a.seed.includes('Lan'));
  assert.equal(a.seed, characterSeed('abc', 'Lan'));
  assert.ok(['dicebear-local', 'dicebear-cache', 'initials'].includes(a.source));
  if (a.source.startsWith('dicebear')) {
    assert.ok(fs.existsSync(path.join(dir, 'story-avatars', `${a.seed}.svg`)));
  }
  assert.match(initialsAvatarSvg('Nguyễn Văn An'), /NA/);
});

test('ISBN kiem chu so, trich tu text', () => {
  assert.equal(normalizeIsbn('978-0-14-032872-1'), '9780140328721');
  assert.equal(normalizeIsbn('9780140328722'), null);
  assert.equal(normalizeIsbn('0-306-40615-2'), '0306406152');
  assert.equal(extractIsbn('Trang bia ISBN 978-0-14-032872-1 ban in 2020'), '9780140328721');
  assert.equal(extractIsbn('khong co ma sach'), null);
});

test('Open Library mock: tra 1 lan, cache, khong goi lai; tat thi khong gui', async () => {
  const dir = tmp();
  let calls = 0;
  const urls = [];
  const fetchImpl = async (url) => {
    calls += 1; urls.push(String(url));
    if (String(url).includes('openlibrary.org/isbn/')) {
      return { ok: true, status: 200, json: async () => ({ title: 'Matilda', publish_date: '1988' }) };
    }
    return { ok: true, status: 200, arrayBuffer: async () => JPG };
  };
  let t = 1_000_000;
  const now = () => t;
  const sleep = async (ms) => { t += ms; };
  const r1 = await lookupOpenLibraryCover({ isbn: '9780140328721', cacheDir: dir, fetchImpl, now, sleep });
  assert.equal(r1.ok, true);
  assert.equal(r1.coverExt, 'jpg');
  assert.equal(calls, 2);
  assert.ok(urls.every((u) => u.includes('9780140328721')));
  const r2 = await lookupOpenLibraryCover({ isbn: '9780140328721', cacheDir: dir, fetchImpl, now, sleep });
  assert.equal(r2.ok, true);
  assert.equal(r2.source, 'openlibrary-cache');
  assert.equal(calls, 2, 'cache thi khong goi mang lai');
  const off = await lookupOpenLibraryCover({ isbn: '9780140328721', enabled: false, fetchImpl, now, sleep });
  assert.equal(off.ok, false);
  assert.equal(calls, 2, 'tat tra online thi khong gui gi');
  const lack = await lookupOpenLibraryCover({ title: 'Chi co ten', fetchImpl, now, sleep });
  assert.equal(lack.reason, 'THIEU_THONG_TIN');
  assert.equal(calls, 2);
});

test('Open Library loi mang / khong bia -> bia chu, khong nem loi', async () => {
  const dir = tmp();
  const boom = async () => { throw new Error('offline'); };
  const r = await lookupOpenLibraryCover({ isbn: '9780140328721', cacheDir: dir, fetchImpl: boom, sleep: async () => {} });
  assert.equal(r.ok, false);
  assert.match(r.notice, /bìa chữ/);
  const notFound = async (url) => String(url).includes('openlibrary.org/isbn/')
    ? { ok: false, status: 404, json: async () => ({}) }
    : { ok: false, status: 404, arrayBuffer: async () => Buffer.alloc(0) };
  const r2 = await lookupOpenLibraryCover({ isbn: '0306406152', cacheDir: dir, fetchImpl: notFound, sleep: async () => {} });
  assert.equal(r2.reason, 'KHONG_CO_BIA');
  assert.match(letterCoverSvg('Truyện Kiều'), />T</);
});

test('cai dat tat tra online luu ben', () => {
  const dir = tmp();
  assert.equal(loadVisualSettings(dir).onlineCoverLookup, true);
  saveVisualSettings(dir, { onlineCoverLookup: false });
  assert.equal(loadVisualSettings(dir).onlineCoverLookup, false);
});

function zipStore(entries) {
  const chunks = []; const central = []; let offset = 0;
  for (const [name, data] of entries) {
    const nameBuf = Buffer.from(name); const crc = zlib.crc32 ? zlib.crc32(data) : 0;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4);
    local.writeUInt32LE(crc >>> 0, 14); local.writeUInt32LE(data.length, 18); local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    chunks.push(local, nameBuf, data);
    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0); cen.writeUInt16LE(20, 4); cen.writeUInt16LE(20, 6);
    cen.writeUInt32LE(crc >>> 0, 16); cen.writeUInt32LE(data.length, 20); cen.writeUInt32LE(data.length, 24);
    cen.writeUInt16LE(nameBuf.length, 28); cen.writeUInt32LE(offset, 42);
    central.push(cen, nameBuf);
    offset += 30 + nameBuf.length + data.length;
  }
  const cenBuf = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(entries.length, 8); eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cenBuf.length, 12); eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...chunks, cenBuf, eocd]);
}

test('EPUB: bia nhung + ISBN + tac gia; thu vien luu/xoa bia', async () => {
  const opf = `<?xml version="1.0"?><package><metadata>
    <dc:title>Truyen Mau</dc:title><dc:creator>Tac Gia Mau</dc:creator>
    <dc:identifier>urn:isbn:9780140328721</dc:identifier><meta name="cover" content="cover-img"/>
    </metadata><manifest>
    <item id="cover-img" href="cover.jpg" media-type="image/jpeg"/>
    <item id="c1" href="c1.xhtml" media-type="application/xhtml+xml"/></manifest>
    <spine><itemref idref="c1"/></spine></package>`;
  const epub = zipStore([
    ['OEBPS/content.opf', Buffer.from(opf)],
    ['OEBPS/cover.jpg', JPG],
    ['OEBPS/c1.xhtml', Buffer.from('<html><body><p>Chuong 1. Lan noi: xin chao ca nha, hom nay troi dep.</p></body></html>')],
  ]);
  const r = await extractStoryFile('truyen.epub', epub, {});
  assert.equal(r.ok, true);
  assert.equal(r.isbn, '9780140328721');
  assert.equal(r.author, 'Tac Gia Mau');
  assert.equal(r.embeddedCover.ext, 'jpg');
  const dir = tmp();
  const item = addToLibrary(dir, { ...r, coverBuffer: r.embeddedCover.buffer, coverExt: 'jpg', coverSource: 'embedded' });
  assert.equal(item.coverSource, 'embedded');
  assert.ok(coverDataUri(dir, item).startsWith('data:image/jpeg;base64,'));
  assert.equal(loadLibrary(dir)[0].isbn, '9780140328721');
  removeFromLibrary(dir, item.id);
  assert.equal(coverDataUri(dir, item), null);
});
