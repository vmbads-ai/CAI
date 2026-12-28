// WS954: Addon Doc truyen chu. Tai dung phan mem/thu vien mo co san:
// - PDF: pdftotext (Poppler, GPL-2.0/3.0) neu may co san; khong co thi
//   trich chu tho tu stream PDF bang zlib cua Node (khong them phu thuoc).
// - EPUB/DOCX: dinh dang zip+XML chuan mo, giai nen bang zlib cua Node.
// - PRC/MOBI: PalmDOC (dinh dang mo, giai nen LZ77 chuan PalmDOC).
// - Link web: Jina Reader (r.jina.ai, khong key, toi da 20 luot/phut)
//   lay noi dung chinh loc quang cao/menu; Jina loi thi tai truc tiep
//   bang fetch cua Node. Ca hai duong deu chan SSRF/IP rieng truoc.
// Khong cai them goi, khong phinh goi chinh; file rieng tu chi xu ly local.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import dns from 'node:dns/promises';
import dnsCb from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { StringDecoder } from 'node:string_decoder';
import { normalizeIsbn, extractIsbn } from './product-story-visuals.mjs';
import { ocrFile, ocrFileSmart } from './product-ocr.mjs';

const execFileP = promisify(execFile);
export const READER_FORMATS = ['txt', 'md', 'epub', 'prc', 'mobi', 'pdf', 'docx', 'doc', 'html', 'htm', 'png', 'jpg', 'jpeg', 'webp'];
export const READER_COMPONENTS = {
  pdf: 'pdftotext (Poppler, GPL) neu co san, du phong trich stream PDF bang zlib Node',
  epub: 'zip+XML chuan EPUB, zlib Node',
  docx: 'zip+XML chuan OOXML, zlib Node',
  prc: 'PalmDOC/MOBI giai nen LZ77',
  mobi: 'PalmDOC/MOBI giai nen LZ77',
  doc: 'antiword/catdoc/LibreOffice neu may co san',
  web: 'Jina Reader r.jina.ai khong key (20 luot/phut) lay noi dung chinh, du phong fetch Node truc tiep, chan SSRF',
  txt: 'doc truc tiep UTF-8/UTF-16',
};
const MAX_BYTES = 80 * 1024 * 1024;
const MAX_TEXT = 4_000_000;

const cleanText = (t, max = MAX_TEXT) => String(t ?? '')
  .replace(/\r\n?/g, '\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, max);
const decodeEntities = (s) => String(s)
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
  .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&lt;/gi, '<')
  .replace(/&gt;/gi, '>').replace(/&quot;/gi, '"').replace(/&apos;/gi, "'");
export function htmlToText(html, { maxChars = MAX_TEXT } = {}) {
  let s = String(html ?? '');
  const main = s.match(/<article[\s\S]*?<\/article>/i) || s.match(/<main[\s\S]*?<\/main>/i);
  if (main) s = main[0];
  s = s.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<nav[\s\S]*?<\/nav>/gi, ' ').replace(/<footer[\s\S]*?<\/footer>/gi, ' ')
    .replace(/<header[\s\S]*?<\/header>/gi, ' ')
    .replace(/<\/(p|div|h[1-6]|li|br|tr)>/gi, '\n').replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');
  return cleanText(decodeEntities(s).split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n'), maxChars);
}

// WS1046: HTML lon (truyen vai chuc MB) xu ly theo lat nho, khong nap
// ca file thanh chuoi roi replace nhieu lan nhu htmlToText — ban cu
// ngam ~378MB RAM cho file 17,6MB, vuot tran 128MB cua monitor nen
// tien trinh bi giet giua chung (dien thoai bao mat ket noi) va chu
// bi cat cut o 4 trieu ky tu. Streamer nay giu trang thai qua cac
// lat: the mo/dong, script/style/nav/header/footer keo dai qua lat,
// thuc the &...; va dong chua het deu duoc giu lai cho lat sau.
const HTML_SKIP_TAGS = new Set(['script', 'style', 'nav', 'header', 'footer']);
const HTML_BREAK_TAGS = new Set(['p', 'div', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'li', 'tr']);
export function createHtmlTextStreamer() {
  let pending = '';
  let skip = null;
  let lineCarry = '';
  const cleanLines = (text, final) => {
    const lines = (lineCarry + text).split('\n');
    lineCarry = final ? '' : lines.pop();
    // Chi giai ma/gom khoang trang khi dong that su can (truyen dai
    // co chuc nghin dong, regex moi dong rat ton CPU duoi quota 10%).
    return lines.map((l) => {
      let t = l.includes('&') ? decodeEntities(l) : l;
      if (t.includes('  ') || t.includes('\t')) t = t.replace(/\s+/g, ' ');
      return t.trim();
    }).filter(Boolean).join('\n');
  };
  return {
    push(chunk, final = false) {
      // Con tro pos thay vi slice lien tuc (slice moi the la O(n^2)
      // sao chep trong lat 1MB, cham va ton RAM duoi CPUQuota 10%).
      const s = pending + String(chunk ?? '');
      pending = '';
      const out = [];
      let pos = 0;
      while (pos < s.length) {
        if (skip) {
          const re = new RegExp('</' + skip + '\\s*>', 'gi');
          re.lastIndex = pos;
          const close = re.exec(s);
          if (!close) {
            // Giu duoi co the la nua the dong o lat sau, bo phan con lai.
            pending = final ? '' : s.slice(-(skip.length + 4));
            pos = s.length;
            break;
          }
          pos = close.index + close[0].length;
          skip = null;
          continue;
        }
        const lt = s.indexOf('<', pos);
        if (lt < 0) {
          let end = s.length;
          if (!final) {
            const amp = s.lastIndexOf('&');
            if (amp >= pos && s.indexOf(';', amp) < 0 && s.length - amp <= 12) {
              pending = s.slice(amp);
              end = amp;
            }
          }
          out.push(s.slice(pos, end));
          pos = s.length;
          break;
        }
        if (lt > pos) { out.push(s.slice(pos, lt)); pos = lt; continue; }
        const gt = s.indexOf('>', pos);
        if (gt < 0) { pending = final ? '' : s.slice(pos); pos = s.length; break; }
        const tag = s.slice(pos, gt + 1);
        pos = gt + 1;
        const m = /^<\s*(\/?)\s*([a-zA-Z][a-zA-Z0-9]*)/.exec(tag);
        if (!m) continue;
        const name = m[2].toLowerCase();
        if (!m[1] && HTML_SKIP_TAGS.has(name) && !/\/>$/.test(tag)) {
          skip = name;
          continue;
        }
        if (name === 'br' || (m[1] && HTML_BREAK_TAGS.has(name))) out.push('\n');
      }
      const cleaned = cleanLines(out.join(''), final);
      return cleaned ? cleaned + '\n' : '';
    },
  };
}
export function htmlTitle(html) {
  const m = String(html ?? '').match(/<title[^>]*>([^<]+)<\/title>/i);
  return m ? decodeEntities(m[1]).replace(/\s+/g, ' ').trim().slice(0, 160) : '';
}

// --- Zip reader toi thieu (store + deflate), chuan ZIP mo. ---
export function unzipEntries(buf, { keep = null } = {}) {
  const entries = new Map();
  // WS967d: cap tong giai nen + so entry (zip bomb nhieu entry 64MB).
  let totalOut = 0; const MAX_TOTAL_OUT = 128 * 1024 * 1024; const MAX_ENTRIES = 2000;
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 66000); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('ZIP_KHONG_HOP_LE');
  const count = buf.readUInt16LE(eocd + 10);
  let off = buf.readUInt32LE(eocd + 16);
  for (let n = 0; n < count && n < MAX_ENTRIES && off + 46 <= buf.length; n++) {
    if (buf.readUInt32LE(off) !== 0x02014b50) break;
    const method = buf.readUInt16LE(off + 10);
    const compSize = buf.readUInt32LE(off + 20);
    const nameLen = buf.readUInt16LE(off + 28);
    const extraLen = buf.readUInt16LE(off + 30);
    const commentLen = buf.readUInt16LE(off + 32);
    const localOff = buf.readUInt32LE(off + 42);
    const name = buf.toString('utf8', off + 46, off + 46 + nameLen);
    if (keep && !keep(name)) { entries.set(name, null); }
    else if (localOff + 30 <= buf.length && buf.readUInt32LE(localOff) === 0x04034b50) {
      const lName = buf.readUInt16LE(localOff + 26);
      const lExtra = buf.readUInt16LE(localOff + 28);
      const start = localOff + 30 + lName + lExtra;
      const comp = buf.subarray(start, start + compSize);
      try {
        const data = method === 0 ? Buffer.from(comp)
          : method === 8 ? zlib.inflateRawSync(comp, { maxOutputLength: 64 * 1024 * 1024 }) : null;
        totalOut += data?.length ?? 0;
        if (totalOut > MAX_TOTAL_OUT) throw new Error('ZIP_TONG_QUA_LON');
        entries.set(name, data);
      } catch (e) {
        if (e.message === 'ZIP_TONG_QUA_LON') throw e;
        entries.set(name, null);
      }
    }
    off += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

function extractEpub(buf) {
  const zip = unzipEntries(buf, { keep: (n) => /\.(x?html?|opf|ncx|xml|jpe?g|png)$/i.test(n) });
  let title = '';
  let author = '';
  let isbn = null;
  let embeddedCover = null;
  const opfName = [...zip.keys()].find((k) => k.toLowerCase().endsWith('.opf'));
  let order = [...zip.keys()].filter((k) => /\.x?html?$/i.test(k)).sort();
  if (opfName && zip.get(opfName)) {
    const opf = zip.get(opfName).toString('utf8');
    const tm = opf.match(/<dc:title[^>]*>([^<]+)<\/dc:title>/i);
    if (tm) title = decodeEntities(tm[1]).trim();
    const am = opf.match(/<dc:creator[^>]*>([^<]+)<\/dc:creator>/i);
    if (am) author = decodeEntities(am[1]).trim().slice(0, 120);
    for (const im of opf.matchAll(/<dc:identifier[^>]*>([^<]+)<\/dc:identifier>/gi)) {
      const cand = normalizeIsbn(decodeEntities(im[1]).replace(/^urn:isbn:/i, ''));
      if (cand) { isbn = cand; break; }
    }
    // Bia nhung trong sach uu tien hon bia tra online.
    const coverMeta = opf.match(/<meta[^>]+name="cover"[^>]+content="([^"]+)"/i)
      || opf.match(/<meta[^>]+content="([^"]+)"[^>]+name="cover"/i);
    const manifestItems = [...opf.matchAll(/<item\b[^>]*>/gi)].map((m) => m[0]);
    const coverItem = manifestItems.find((it) => /properties="[^"]*cover-image/.test(it))
      || (coverMeta && manifestItems.find((it) => it.includes(`id="${coverMeta[1]}"`)));
    const hrefM = coverItem && coverItem.match(/href="([^"]+)"/i);
    if (hrefM) {
      const dir0 = path.posix.dirname(opfName);
      const cp = path.posix.normalize(path.posix.join(dir0 === '.' ? '' : dir0, decodeURIComponent(hrefM[1])));
      const coverBuf = zip.get(cp) || zip.get([...zip.keys()].find((k) => k.endsWith('/' + cp)));
      if (coverBuf && coverBuf.length <= 2 * 1024 * 1024) {
        const ext = coverBuf[0] === 0xff && coverBuf[1] === 0xd8 ? 'jpg'
          : coverBuf[0] === 0x89 && coverBuf[1] === 0x50 ? 'png' : null;
        if (ext) embeddedCover = { buffer: coverBuf, ext };
      }
    }
    const manifest = new Map();
    for (const m of opf.matchAll(/<item[^>]+id="([^"]+)"[^>]+href="([^"]+)"/gi)) manifest.set(m[1], m[2]);
    for (const m of opf.matchAll(/<item[^>]+href="([^"]+)"[^>]+id="([^"]+)"/gi)) manifest.set(m[2], m[1]);
    const spine = [...opf.matchAll(/<itemref[^>]+idref="([^"]+)"/gi)].map((m) => manifest.get(m[1])).filter(Boolean);
    const dir = path.posix.dirname(opfName);
    const resolved = spine.map((h) => {
      const p = path.posix.normalize(path.posix.join(dir === '.' ? '' : dir, decodeURIComponent(h)));
      return zip.has(p) ? p : [...zip.keys()].find((k) => k.endsWith('/' + p) || k === h);
    }).filter(Boolean);
    if (resolved.length) order = resolved;
  }
  const parts = order.map((k) => zip.get(k)).filter(Boolean).map((b) => htmlToText(b.toString('utf8'))).filter(Boolean);
  return { title, author, isbn, embeddedCover, text: cleanText(parts.join('\n\n')) };
}

function extractDocx(buf) {
  const zip = unzipEntries(buf);
  const doc = zip.get('word/document.xml');
  if (!doc) throw new Error('DOCX_KHONG_CO_NOI_DUNG');
  let xml = doc.toString('utf8');
  xml = xml.replace(/<w:p[\s>][\s\S]*?<\/w:p>/g, (p) => {
    const texts = [...p.matchAll(/<w:t[^>]*>([^<]*)<\/w:t>/g)].map((m) => decodeEntities(m[1])).join('');
    return texts ? texts + '\n' : '';
  });
  return { title: '', text: cleanText(xml.replace(/<[^>]+>/g, '')) };
}

// PalmDOC LZ77 giai nen (chuan mo PalmDOC/MOBI).
function palmdocDecompress(buf) {
  const out = [];
  let i = 0;
  while (i < buf.length) {
    const b = buf[i++];
    if (b === 0) out.push(0);
    else if (b >= 1 && b <= 8) { for (let k = 0; k < b && i < buf.length; k++) out.push(buf[i++]); }
    else if (b <= 0x7f) out.push(b);
    else if (b <= 0xbf) {
      if (i >= buf.length) break;
      const v = (b << 8) | buf[i++];
      const dist = (v >> 3) & 0x7ff;
      const len = (v & 7) + 3;
      for (let k = 0; k < len; k++) out.push(out[out.length - dist]);
    } else { out.push(0x20); out.push(b ^ 0x80); }
  }
  return Buffer.from(out);
}
function extractMobi(buf) {
  if (buf.length < 78) throw new Error('PRC_KHONG_HOP_LE');
  const nameLen = buf.readUInt8(0) ? 32 : 32;
  const title = buf.toString('latin1', 0, nameLen).replace(/\0.*$/, '').trim();
  const numRecords = buf.readUInt16BE(76);
  const offsets = [];
  for (let i = 0; i < numRecords; i++) offsets.push(buf.readUInt32BE(78 + i * 8));
  if (!offsets.length) throw new Error('PRC_KHONG_HOP_LE');
  const rec0 = buf.subarray(offsets[0], offsets[1] ?? buf.length);
  const compression = rec0.readUInt16BE(0);
  const textLength = rec0.readUInt32BE(4);
  const recordCount = rec0.readUInt16BE(8);
  const recordSize = rec0.readUInt16BE(10) || 4096;
  let encoding = 'utf8';
  if (rec0.length > 28 && rec0.toString('latin1', 16, 20) === 'MOBI') {
    const enc = rec0.readUInt32BE(28);
    if (enc === 1252) encoding = 'latin1';
  }
  const chunks = [];
  for (let r = 1; r <= recordCount && r < offsets.length; r++) {
    let rec = buf.subarray(offsets[r], offsets[r + 1] ?? buf.length);
    // MOBI trailing entries: bo byte cuoi theo co; cat theo recordSize khi giai nen.
    if (compression === 2) rec = palmdocDecompress(rec);
    chunks.push(rec.subarray(0, recordSize));
  }
  let raw = Buffer.concat(chunks).subarray(0, textLength);
  const text = raw.toString(encoding);
  return { title, text: /<html|<p[\s>]/i.test(text) ? htmlToText(text) : cleanText(text) };
}

async function extractPdf(buf, tmpDir) {
  // Uu tien pdftotext (Poppler) co san tren may.
  try {
    const tmp = path.join(tmpDir || '/tmp', `cai-story-${crypto.randomBytes(6).toString('hex')}.pdf`);
    fs.mkdirSync(path.dirname(tmp), { recursive: true });
    fs.writeFileSync(tmp, buf);
    try {
      const { stdout } = await execFileP('pdftotext', ['-layout', '-enc', 'UTF-8', tmp, '-'],
        { maxBuffer: 32 * 1024 * 1024, timeout: 60000 });
      const text = cleanText(stdout);
      if (text.length > 40) return { title: '', text, component: 'pdftotext (Poppler)' };
    } finally { try { fs.unlinkSync(tmp); } catch { /* xoa tam */ } }
  } catch { /* du phong ben duoi */ }
  // Du phong: trich chu trong stream FlateDecode (Tj/TJ).
  const parts = [];
  const s = buf.toString('latin1');
  for (const m of s.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)) {
    let data;
    try { data = zlib.inflateSync(Buffer.from(m[1], 'latin1')); } catch { continue; }
    const content = data.toString('latin1');
    for (const t of content.matchAll(/\((?:\\.|[^()\\])*\)\s*Tj/g)) {
      parts.push(t[0].slice(1, t[0].lastIndexOf(')')).replace(/\\([()\\])/g, '$1'));
    }
    for (const t of content.matchAll(/\[((?:\\.|[^[\]\\])*)\]\s*TJ/g)) {
      for (const p of t[1].matchAll(/\((?:\\.|[^()\\])*\)/g)) parts.push(p[0].slice(1, -1).replace(/\\([()\\])/g, '$1'));
    }
  }
  const text = cleanText(parts.join(' '));
  if (text.length <= 40) {
    return { title: '', text: '', component: 'pdftotext/zlib',
      notice: 'PDF nay la anh/scan, chua trich duoc chu. Cai goi OCR trong Nang cao de CAI doc duoc ngay tren may.' };
  }
  return { title: '', text, component: 'trich stream PDF bang zlib Node' };
}

async function extractDoc(buf, tmpDir) {
  for (const [cmd, args] of [['antiword', []], ['catdoc', []]]) {
    try {
      const tmp = path.join(tmpDir || '/tmp', `cai-story-${crypto.randomBytes(6).toString('hex')}.doc`);
      fs.mkdirSync(path.dirname(tmp), { recursive: true });
      fs.writeFileSync(tmp, buf);
      try {
        const { stdout } = await execFileP(cmd, [...args, tmp], { maxBuffer: 32 * 1024 * 1024, timeout: 60000 });
        const text = cleanText(stdout);
        if (text.length > 40) return { title: '', text, component: cmd };
      } finally { try { fs.unlinkSync(tmp); } catch { /* xoa tam */ } }
    } catch { /* thu cong cu tiep */ }
  }
  return { title: '', text: '', component: 'antiword/catdoc',
    notice: 'File .doc cu can antiword/catdoc/LibreOffice tren may; may chua co. Hay luu lai thanh .docx hoac .txt roi mo lai.' };
}

export function detectFormat(name, buf) {
  const ext = path.extname(String(name ?? '')).toLowerCase().replace('.', '');
  if (READER_FORMATS.includes(ext)) return ext;
  if (buf?.subarray(0, 4).toString('latin1') === '%PDF') return 'pdf';
  if (buf?.[0] === 0x50 && buf?.[1] === 0x4b) return 'epub';
  return 'txt';
}

export async function extractStoryFile(name, buf, { tmpDir = null, ocrImpl = null, home = undefined, allowOnlineOcrPublic = false, onlineOcrImpl = null } = {}) {
  if (!Buffer.isBuffer(buf) || !buf.length) return { ok: false, reason: 'FILE_RONG', notice: 'File rong, chua doc duoc.' };
  if (buf.length > MAX_BYTES) return { ok: false, reason: 'FILE_QUA_LON', notice: 'File lon hon 80 MB, CAI chua mo duoc. Ban tach file hoac nen nho lai roi them lai.' };
  const format = detectFormat(name, buf);
  try {
    let r;
    if (format === 'txt' || format === 'md') {
      const enc = buf[0] === 0xff && buf[1] === 0xfe ? 'utf16le' : 'utf8';
      r = { title: '', text: cleanText(buf.toString(enc).replace(/^﻿/, '')) };
    } else if (format === 'html' || format === 'htm') {
      const html = buf.toString('utf8');
      r = { title: htmlTitle(html), text: htmlToText(html) };
    } else if (format === 'epub') r = extractEpub(buf);
    else if (format === 'docx') r = extractDocx(buf);
    else if (format === 'prc' || format === 'mobi') r = extractMobi(buf);
    else if (format === 'pdf') { r = await extractPdf(buf, tmpDir);
      if (!r.text) { const o = await ocrFileSmart(name, buf, { tmpDir, parserImpl: ocrImpl, allowOnlinePublic: allowOnlineOcrPublic, onlineImpl: onlineOcrImpl, ...(home ? { home } : {}) });
        r = o.ok ? { title: '', text: cleanText(o.text), component: o.component } : { title: '', text: '', component: 'OCR', notice: o.notice }; } }
    else if (['png', 'jpg', 'jpeg', 'webp'].includes(format)) {
      const o = await ocrFileSmart(name, buf, { tmpDir, parserImpl: ocrImpl, allowOnlinePublic: allowOnlineOcrPublic, onlineImpl: onlineOcrImpl, ...(home ? { home } : {}) });
      r = o.ok ? { title: '', text: cleanText(o.text), component: o.component } : { title: '', text: '', component: 'OCR', notice: o.notice }; }
    else if (format === 'doc') r = await extractDoc(buf, tmpDir);
    else r = { title: '', text: cleanText(buf.toString('utf8')) };
    const title = r.title || path.basename(String(name ?? 'Truyen'), path.extname(String(name ?? '')));
    if (!r.text) return { ok: false, format, title, reason: 'KHONG_CO_CHU', notice: r.notice || 'Khong trich duoc chu tu file nay.' };
    return { ok: true, format, title, author: r.author || '', isbn: r.isbn || extractIsbn(r.text),
      embeddedCover: r.embeddedCover || null, text: r.text, chars: r.text.length,
      component: r.component || READER_COMPONENTS[format] || format,
      notice: `Da mo ${format.toUpperCase()} bang ${r.component || READER_COMPONENTS[format] || format}: ${r.text.length} ky tu.` };
  } catch (e) {
    return { ok: false, format, reason: 'TRICH_LOI', notice: `Chua mo duoc file ${format.toUpperCase()} nay (${String(e?.message || e).slice(0, 80)}).` };
  }
}

// --- Link web: chan SSRF/IP rieng, gioi han dung luong + chuyen huong. ---
export function isPrivateIp(ip) {
  // WS967d: dong bo day du voi product-real-work (truoc chi bat vai tien
  // to IPv6: ::, fec0, NAT64/6to4/Teredo nhung IPv4 noi bo lot qua khi
  // DNS tra ve cac dia chi do).
  const str = String(ip ?? '').toLowerCase().replace(/^\[|\]$/g, '');
  if (net.isIPv4(str)) {
    const [a, b, c] = str.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254)
      || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
      || (a === 100 && b >= 64 && b <= 127)
      || (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19))
      || (a === 198 && b === 51 && c === 100) || (a === 203 && b === 0 && c === 113) || a >= 224
      || (a === 192 && b === 88 && c === 99) || (a === 192 && b === 31 && c === 196)
      || (a === 192 && b === 175 && c === 48)
      // WS999 red-team: dai dac biet IANA con thieu (AMT/AS112 anycast).
      || (a === 192 && b === 52 && c === 193) || (a === 192 && b === 12 && c === 109);
  }
  if (net.isIPv6(str)) {
    let t = str;
    const v4 = /(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(t);
    if (v4) {
      const hi = ((+v4[1] << 8) | +v4[2]).toString(16);
      const lo = ((+v4[3] << 8) | +v4[4]).toString(16);
      t = t.slice(0, v4.index) + hi + ':' + lo;
    }
    const [left, right] = t.split('::');
    const lg = left ? left.split(':').filter(Boolean) : [];
    const rg = right ? right.split(':').filter(Boolean) : [];
    const groups = t.includes('::')
      ? [...lg, ...Array(Math.max(0, 8 - lg.length - rg.length)).fill('0'), ...rg]
      : lg;
    if (groups.length !== 8) return true;
    const g = groups.map((x) => parseInt(x, 16));
    if (g.some((x) => !Number.isFinite(x))) return true;
    const embeddedV4 = [g[6] >> 8, g[6] & 255, g[7] >> 8, g[7] & 255].join('.');
    if (g.every((x) => x === 0)) return true;
    if (g.slice(0, 7).every((x) => x === 0) && g[7] === 1) return true;
    if ((g[0] & 0xffc0) === 0xfe80) return true;
    if ((g[0] & 0xffc0) === 0xfec0) return true;
    if (g[0] === 0x2001 && g[1] === 0x0000) return true;
    if (g[0] === 0x2001 && g[1] === 0x0002) return true;
    if (g[0] === 0x2001 && (g[1] & 0xfff0) === 0x0020) return true;
    if (g[0] === 0x5f00) return true;
    if ((g[0] & 0xfe00) === 0xfc00) return true;
    if ((g[0] & 0xff00) === 0xff00) return true;
    if (g[0] === 0x2001 && g[1] === 0x0db8) return true;
    if (g[0] === 0x0100 && g[1] === 0 && g[2] === 0 && g[3] === 0) return true;
    // WS999 red-team: AMT 2001:3::/32, AS112 2001:4:112::/48,
    // port-control 2001:1::/48, tai lieu 3fff::/20.
    if (g[0] === 0x2001 && g[1] === 0x0003) return true;
    if (g[0] === 0x2001 && g[1] === 0x0004 && g[2] === 0x0112) return true;
    if (g[0] === 0x2001 && g[1] === 0x0001) return true;
    if ((g[0] & 0xfff0) === 0x3ff0) return true;
    if (g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff) return isPrivateIp(embeddedV4);
    if (g[0] === 0x0064 && g[1] === 0xff9b) return isPrivateIp(embeddedV4);
    if (g[0] === 0x2002) return isPrivateIp([g[1] >> 8, g[1] & 255, g[2] >> 8, g[2] & 255].join('.'));
    return false;
  }
  return true;
}
export async function assertPublicUrl(raw) {
  let u;
  try { u = new URL(String(raw ?? '')); } catch { return { ok: false, reason: 'LINK_KHONG_HOP_LE' }; }
  if (!['http:', 'https:'].includes(u.protocol)) return { ok: false, reason: 'LINK_KHONG_HOP_LE' };
  if (u.username || u.password) return { ok: false, reason: 'LINK_CO_MAT_KHAU' };
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (host.includes('%')) return { ok: false, reason: 'LINK_NOI_BO' }; // zone id IPv6
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) return { ok: false, reason: 'LINK_NOI_BO' };
  if (net.isIP(host)) {
    if (isPrivateIp(host)) return { ok: false, reason: 'LINK_NOI_BO' };
  } else {
    const addrs = await dns.lookup(host, { all: true }).catch(() => []);
    if (!addrs.length || addrs.some((a) => isPrivateIp(a.address))) return { ok: false, reason: 'LINK_NOI_BO' };
  }
  return { ok: true, url: u };
}
// WS967d: tai that bang lookup ghim dia chi da kiem tra (nhu research):
// DNS tra cong khai luc kiem tra roi doi sang noi bo luc noi (rebinding)
// thi lookup o day chan truoc khi noi. fetchImpl tiem tu test giu nguyen.
function fetchPinned(url, { timeoutMs = 20000, maxBytes = 6 * 1024 * 1024, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const lookup = (hostname, options, callback) => {
      if (typeof options === 'function') { callback = options; options = {}; }
      dnsCb.lookup(hostname, { all: true, verbatim: true }, (err, addresses) => {
        if (err) return callback(err);
        if (!addresses.length || addresses.some((a) => isPrivateIp(a.address))) {
          const e = new Error('SSRF_DNS_PRIVATE'); e.code = 'SSRF_DNS_PRIVATE';
          return callback(e);
        }
        if (options && options.all) return callback(null, addresses);
        return callback(null, addresses[0].address, addresses[0].family);
      });
    };
    const lib = u.protocol === 'https:' ? https : http;
    const req = lib.request(u, { method: 'GET', lookup, timeout: timeoutMs,
      headers: { 'user-agent': 'CAI-story-reader/1.0', accept: 'text/html,text/plain', ...headers } }, (res) => {
      const chunks = []; let total = 0;
      res.on('data', (c) => { total += c.length;
        if (total > maxBytes) { req.destroy(); reject(new Error('TRANG_QUA_LON')); return; }
        chunks.push(c); });
      res.on('error', reject);
      res.on('end', () => { const buf = Buffer.concat(chunks);
        resolve({ status: res.statusCode, ok: res.statusCode >= 200 && res.statusCode < 300,
          headers: { get: (n) => res.headers[String(n).toLowerCase()] ?? null },
          arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length) }); });
    });
    req.on('timeout', () => { req.destroy(); reject(new Error('TIMEOUT')); });
    req.on('error', reject);
    req.end();
  });
}
async function extractStoryUrlDirect(raw, { fetchImpl = null } = {}) {
  let current = String(raw ?? '');
  for (let hop = 0; hop <= 3; hop++) {
    const checked = await assertPublicUrl(current);
    if (!checked.ok) return { ok: false, reason: checked.reason, notice: 'Link nay tro vao mang noi bo hoac khong hop le, CAI khong tai.' };
    let res;
    try {
      res = fetchImpl
        ? await fetchImpl(checked.url, { redirect: 'manual', signal: AbortSignal.timeout(20000),
          headers: { 'user-agent': 'CAI-story-reader/1.0', accept: 'text/html,text/plain' } })
        : await fetchPinned(checked.url);
    } catch { return { ok: false, reason: 'TAI_LOI', notice: 'Chua tai duoc link nay, kiem tra mang roi thu lai.' }; }
    if ([301, 302, 303, 307, 308].includes(res.status)) {
      const loc = res.headers.get('location');
      if (!loc) break;
      current = new URL(loc, checked.url).href;
      continue;
    }
    if (!res.ok) return { ok: false, reason: 'TAI_LOI', notice: `Trang tra loi ${res.status}, chua doc duoc.` };
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > 5 * 1024 * 1024) return { ok: false, reason: 'TRANG_QUA_LON', notice: 'Trang lon hon 5 MB, CAI chua tai.' };
    const html = buf.toString('utf8');
    const text = htmlToText(html);
    if (text.length < 80) return { ok: false, reason: 'KHONG_CO_CHU', notice: 'Trang nay it chu chinh, co the can dang nhap hoac chay JavaScript.' };
    return { ok: true, format: 'web', title: htmlTitle(html) || checked.url.hostname,
      text, chars: text.length, sourceUrl: checked.url.href, component: READER_COMPONENTS.web,
      notice: `Da tai noi dung chinh tu link: ${text.length} ky tu.` };
  }
  return { ok: false, reason: 'CHUYEN_HUONG_QUA_NHIEU', notice: 'Link chuyen huong qua nhieu lan, CAI dung tai.' };
}


// WS994: Jina Reader lay noi dung chinh tu link truyen (Ethan yeu cau).
// Khong key, gioi han phia Jina 20 luot/phut: CAI tu dem cua so 60 giay,
// vuot thi bo qua Jina va tai truc tiep. Link van qua assertPublicUrl
// (chan mang noi bo/mat khau) TRUOC khi gui ra ngoai; chi gui link, khong
// gui file/noi dung tren may. Loi/het luot/rong -> fallback duong cu.
export const JINA_READER_BASE = 'https://r.jina.ai/';
const jinaHits = [];
export function jinaRateOk(now = Date.now()) {
  while (jinaHits.length && now - jinaHits[0] >= 60000) jinaHits.shift();
  return jinaHits.length < 20;
}
export function resetJinaRateWindow() { jinaHits.length = 0; }
const NAV_LINE = /^(menu|trang chu|home|dang nhap|dang ky|quang cao|advertisement|ads|cookie|subscribe|dang ky nhan tin|theo doi|chia se|share|facebook|twitter|youtube|tiktok|chuong tiep|chuong truoc|next chapter|previous chapter|muc luc|danh sach chuong|tim kiem|search|lien he|gioi thieu)$/i;
const stripMarks = (t) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D');
export function markdownToStoryText(md) {
  const raw = String(md ?? '');
  const titleM = raw.match(/^Title:\s*(.+)$/m);
  let body = raw;
  const cut = body.indexOf('Markdown Content:');
  if (cut >= 0) body = body.slice(cut + 'Markdown Content:'.length);
  body = body
    .replace(/\[!\[[^\]]*\]\([^)]*\)\]\([^)]*\)/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\((?:https?:|mailto:)[^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
  const lines = [];
  for (const line0 of body.split('\n')) {
    let line = line0.replace(/^\s{0,3}#{1,6}\s+/, '').replace(/^\s*>\s?/, '')
      .replace(/\*\*([^*]+)\*\*/g, '$1').replace(/__([^_]+)__/g, '$1')
      .replace(/\*([^*\n]+)\*/g, '$1').replace(/`([^`]+)`/g, '$1')
      .replace(/\s+/g, ' ').trim();
    if (!line) { lines.push(''); continue; }
    if (/^(-{3,}|\*{3,}|_{3,}|\|?[\s:|-]+\|)$/.test(line)) continue;
    const plain = stripMarks(line).toLowerCase();
    const isChapter = /^(chuong|chapter|phan|tap|quyen)\s+\d+/i.test(plain);
    if (!isChapter && NAV_LINE.test(plain)) continue;
    if (!isChapter && line.length < 40 && /(quang cao|advertisement|cookie)/i.test(plain)) continue;
    if (lines.length && lines[lines.length - 1] === line) continue;
    lines.push(line);
  }
  const text = cleanText(lines.join('\n'));
  const headM = text.match(/^(?:chuong|chapter)\s+\d+[^\n]*/im);
  return { title: (titleM ? titleM[1].trim() : (headM ? headM[0].trim() : '')).slice(0, 160), text };
}
async function extractViaJina(checkedUrl, fetchImpl) {
  if (!jinaRateOk()) return null;
  jinaHits.push(Date.now());
  let target = JINA_READER_BASE + checkedUrl.href;
  for (let hop = 0; hop <= 2; hop++) {
    const res = fetchImpl
      ? await fetchImpl(target, { redirect: 'manual', signal: AbortSignal.timeout(30000),
        headers: { 'user-agent': 'CAI-story-reader/1.0', accept: 'text/plain' } })
      : await fetchPinned(target, { timeoutMs: 30000, headers: { accept: 'text/plain' } });
    if ([301, 302, 303, 307, 308].includes(res.status)) {
      const loc = res.headers.get('location');
      if (!loc) return null;
      const next = new URL(loc, target);
      if (next.hostname !== 'r.jina.ai') return null;
      target = next.href; continue;
    }
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > 6 * 1024 * 1024) return null;
    const md = buf.toString('utf8');
    if (/target url returned error|403 forbidden|429 too many|rate limit/i.test(md.slice(0, 600))) return null;
    const { title, text } = markdownToStoryText(md);
    if (text.length < 80) return null;
    return { ok: true, format: 'web', via: 'jina', title: title || checkedUrl.hostname,
      text, chars: text.length, sourceUrl: checkedUrl.href, component: READER_COMPONENTS.web,
      notice: `Da gui link toi Jina Reader (r.jina.ai) de lay noi dung chinh: ${text.length} ky tu, quang cao/menu da loc.` };
  }
  return null;
}
// Ten mien cong khai bi DNS tren may chan (tra dia chi noi bo) van gui
// duoc cho Jina: Jina tai tu may chu cua Jina, khong cham mang cua nguoi
// dung. Chi ap dung khi bat Jina; tai truc tiep van chan nhu cu. Ten noi
// bo that (localhost/.local/.internal), IP noi bo, link co mat khau: chan han.
export function jinaOnlyUrl(raw) {
  let u;
  try { u = new URL(String(raw ?? '')); } catch { return null; }
  if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password) return null;
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host.includes('.') || host.includes('%') || net.isIP(host)) return null;
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) return null;
  return u;
}
export async function extractStoryUrl(raw, { fetchImpl = null, useJina = true } = {}) {
  const checked = await assertPublicUrl(raw);
  if (!checked.ok) {
    const jinaOnly = useJina && checked.reason === 'LINK_NOI_BO' ? jinaOnlyUrl(raw) : null;
    if (jinaOnly) {
      try {
        const j = await extractViaJina(jinaOnly, fetchImpl);
        if (j) { j.notice += ' (Trang bi DNS tren may chan nen CAI khong tai truc tiep.)'; return j; }
      } catch { /* roi xuong bao chan */ }
    }
    return { ok: false, reason: checked.reason, notice: 'Link nay tro vao mang noi bo hoac khong hop le, CAI khong tai.' };
  }
  if (useJina) {
    try { const j = await extractViaJina(checked.url, fetchImpl); if (j) return j; } catch { /* fallback duong cu */ }
  }
  const direct = await extractStoryUrlDirect(raw, { fetchImpl });
  if (direct.ok) {
    direct.via = 'direct';
    if (useJina) direct.notice += ' (Jina Reader chua lay duoc nen CAI tai truc tiep tu trang.)';
  }
  return direct;
}

// --- Thu vien truyen local: danh sach + noi dung + danh dau chuong. ---
function libFile(dir) { return path.join(dir, 'story-library.json'); }
function textFile(dir, id) { return path.join(dir, 'story-texts', `${id}.txt`); }
export function loadLibrary(dir) {
  try { return JSON.parse(fs.readFileSync(libFile(dir), 'utf8')) ?? []; } catch { return []; }
}
function saveLibrary(dir, items) {
  fs.mkdirSync(dir, { recursive: true });
  const tmp = `${libFile(dir)}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(items, null, 1));
  fs.renameSync(tmp, libFile(dir));
}
export function addToLibrary(dir, { title, format, text, sourceUrl = null, component = null,
  author = '', isbn = null, coverBuffer = null, coverExt = null, coverSource = null }) {
  const id = crypto.createHash('sha256').update(String(text)).digest('hex').slice(0, 16);
  fs.mkdirSync(path.join(dir, 'story-texts'), { recursive: true });
  fs.writeFileSync(textFile(dir, id), String(text));
  let coverFile = null;
  if (coverBuffer && ['jpg', 'png'].includes(coverExt) && coverBuffer.length <= 2 * 1024 * 1024) {
    fs.mkdirSync(path.join(dir, 'story-covers'), { recursive: true });
    coverFile = `${id}.${coverExt}`;
    fs.writeFileSync(path.join(dir, 'story-covers', coverFile), coverBuffer);
  }
  const items = loadLibrary(dir).filter((x) => x.id !== id);
  const item = { id, title: String(title || 'Truyen').slice(0, 160), format, chars: String(text).length,
    author: String(author || '').slice(0, 120), isbn: normalizeIsbn(isbn),
    coverFile, coverSource: coverFile ? (coverSource || 'embedded') : null,
    sourceUrl, component, bookmarks: [], addedAt: new Date().toISOString() };
  items.unshift(item);
  saveLibrary(dir, items.slice(0, 200));
  return item;
}
export function openFromLibrary(dir, id) {
  const item = loadLibrary(dir).find((x) => x.id === id);
  if (!item) return null;
  const partFiles = libraryPartFiles(dir, id);
  if (partFiles.length) {
    try { return { ...item, text: partFiles.map((f) => fs.readFileSync(f, 'utf8')).join('\n\n') }; }
    catch { return null; }
  }
  try { return { ...item, text: fs.readFileSync(textFile(dir, id), 'utf8') }; } catch { return null; }
}
export function removeFromLibrary(dir, id) {
  const old = loadLibrary(dir).find((x) => x.id === id);
  const items = loadLibrary(dir).filter((x) => x.id !== id);
  saveLibrary(dir, items);
  try { fs.unlinkSync(textFile(dir, id)); } catch { /* da xoa */ }
  try { fs.rmSync(path.join(dir, 'story-texts', path.basename(String(id))), { recursive: true, force: true }); } catch { /* da xoa */ }
  if (old?.coverFile) {
    try { fs.unlinkSync(path.join(dir, 'story-covers', path.basename(old.coverFile))); } catch { /* da xoa */ }
  }
  return { ok: true, items };
}
export function toggleBookmark(dir, id, bookmark) {
  const items = loadLibrary(dir);
  const item = items.find((x) => x.id === id);
  if (!item) return { ok: false };
  item.bookmarks = Array.isArray(item.bookmarks) ? item.bookmarks : [];
  const key = `${bookmark.chapter}:${bookmark.segmentIndex}`;
  const idx = item.bookmarks.findIndex((b) => `${b.chapter}:${b.segmentIndex}` === key);
  if (idx >= 0) item.bookmarks.splice(idx, 1);
  else item.bookmarks.push({ chapter: bookmark.chapter ?? 1, segmentIndex: bookmark.segmentIndex ?? 0,
    label: String(bookmark.label ?? '').slice(0, 120), at: new Date().toISOString() });
  saveLibrary(dir, items);
  return { ok: true, bookmarks: item.bookmarks };
}
// Muc luc chuong + tim trong truyen tren segments da phan vai.
export function chapterToc(segments) {
  // WS1036: nhan muc luc kem ten chuong neu co, ke ca khi tieu de
  // khong phai doan dau cua chuong; chuong trung so (quyen moi) van
  // co muc rieng theo thu tu xuat hien.
  const toc = [];
  let cur = null;
  (segments ?? []).forEach((s, i) => {
    if (!cur || s.chapter !== cur.chapter || s.kind === 'chapter') {
      if (cur && s.chapter === cur.chapter && s.kind === 'chapter'
          && cur.label === `Chương ${s.chapter}`) {
        cur.label = s.text.slice(0, 90); return;
      }
      if (cur && s.chapter === cur.chapter && s.kind !== 'chapter') return;
      cur = { chapter: s.chapter, segmentIndex: i,
        label: s.kind === 'chapter' ? s.text.slice(0, 90) : `Chương ${s.chapter}` };
      toc.push(cur);
    }
  });
  return toc;
}
// WS1036: luu muc luc da tu lap vao muc thu vien de lan sau mo nhanh.
export function saveLibraryToc(dir, id, toc) {
  const items = loadLibrary(dir);
  const item = items.find((x) => x.id === id);
  if (!item || !Array.isArray(toc) || !toc.length) return { ok: false };
  item.toc = toc.slice(0, 5000).map((t) => ({ chapter: t.chapter,
    segmentIndex: t.segmentIndex, label: String(t.label ?? '').slice(0, 120) }));
  saveLibrary(dir, items);
  return { ok: true, toc: item.toc };
}
export function searchStory(segments, query, limit = 30) {
  const q = String(query ?? '').trim().toLowerCase();
  if (!q) return [];
  const out = [];
  (segments ?? []).forEach((s, i) => {
    if (out.length < limit && s.text.toLowerCase().includes(q)) {
      out.push({ segmentIndex: i, chapter: s.chapter, speaker: s.speaker, text: s.text.slice(0, 180) });
    }
  });
  return out;
}

// Bia sach dang data URI de giao dien hien ngay, doc tu may (khong mang).
export function coverDataUri(dir, item) {
  if (!item?.coverFile) return null;
  try {
    const buf = fs.readFileSync(path.join(dir, 'story-covers', path.basename(item.coverFile)));
    if (buf.length > 2 * 1024 * 1024) return null;
    const mime = item.coverFile.endsWith('.png') ? 'image/png' : 'image/jpeg';
    return `data:${mime};base64,${buf.toString('base64')}`;
  } catch { return null; }
}

// --- WS1009: nhap sach lon theo phan cau truc, khong bao loi chi vi
// kich thuoc. Chia theo chuong/entry/trang/doan, khong cat byte tuy
// tien. Xu ly tuan tu tung phan (tran RAM tung phan), mot phan loi thi
// ghi lai va tiep phan sau, huy duoc giua chung, van mot cuon thu vien.
export const PART_MAX_CHARS = 500_000;
export const MAX_IMPORT_BYTES = 512 * 1024 * 1024;
const cleanPart = (t) => String(t ?? '')
  .replace(/\r\n?/g, '\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
// Chia van ban tai ranh gioi chuong/doan; doan don le qua dai thi chia
// tai cau. Khong bao gio cat giua tu neu con ranh gioi nao dung duoc.
export function splitTextParts(text, maxChars = PART_MAX_CHARS) {
  const src = cleanPart(text);
  if (!src) return [];
  if (src.length <= maxChars) return [src];
  const paras = src.split(/\n{2,}|\n(?=(?:Chuong|Chương|Chapter|Hồi|Quyển|Phần)\s+\d)/i);
  const parts = [];
  let cur = '';
  const push = () => { if (cur.trim()) parts.push(cur.trim()); cur = ''; };
  for (const para of paras) {
    let p = para;
    while (p.length > maxChars) {
      const room = maxChars - cur.length - 2;
      if (room < 1000) { push(); continue; }
      let cut = p.lastIndexOf('. ', room);
      if (cut < room * 0.5) cut = p.lastIndexOf(' ', room);
      if (cut < 100) cut = room;
      cur = cur ? cur + '\n\n' + p.slice(0, cut + 1) : p.slice(0, cut + 1);
      p = p.slice(cut + 1).trim();
      push();
    }
    if (cur && cur.length + p.length + 2 > maxChars) push();
    cur = cur ? cur + '\n\n' + p : p;
  }
  push();
  return parts;
}
// Muc luc zip tu buffer: chi doc bang trung tam, giai nen tung entry
// khi can (khong nap toan bo sach vao RAM cung luc).
export function zipIndex(buf) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 66000); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('ZIP_KHONG_HOP_LE');
  const count = buf.readUInt16LE(eocd + 10);
  let off = buf.readUInt32LE(eocd + 16);
  const entries = [];
  let totalOut = 0;
  for (let n = 0; n < count && off + 46 <= buf.length; n++) {
    if (buf.readUInt32LE(off) !== 0x02014b50) break;
    const nameLen = buf.readUInt16LE(off + 28);
    const extraLen = buf.readUInt16LE(off + 30);
    const commentLen = buf.readUInt16LE(off + 32);
    const entry = {
      name: buf.toString('utf8', off + 46, off + 46 + nameLen),
      method: buf.readUInt16LE(off + 10),
      compSize: buf.readUInt32LE(off + 20),
      outSize: buf.readUInt32LE(off + 24),
      localOff: buf.readUInt32LE(off + 42),
    };
    totalOut += entry.outSize;
    entries.push(entry);
    off += 46 + nameLen + extraLen + commentLen;
  }
  return { entries, totalOut };
}
function inflateEntry(buf, entry, maxOut = 64 * 1024 * 1024) {
  const { localOff } = entry;
  if (localOff + 30 > buf.length || buf.readUInt32LE(localOff) !== 0x04034b50) {
    throw new Error('ENTRY_HONG');
  }
  const start = localOff + 30 + buf.readUInt16LE(localOff + 26) + buf.readUInt16LE(localOff + 28);
  const comp = buf.subarray(start, start + entry.compSize);
  if (entry.method === 0) return Buffer.from(comp);
  if (entry.method === 8) return zlib.inflateRawSync(comp, { maxOutputLength: maxOut });
  throw new Error('ENTRY_NEN_LA');
}
const zipBombCheck = (idx, bufLen) => idx.entries.length > 5000
  || idx.totalOut > MAX_IMPORT_BYTES
  || (idx.totalOut > 64 * 1024 * 1024 && idx.totalOut > Math.max(bufLen, 1) * 200);

// Trich sach thanh tung phan tuan tu. onPart(text, {index,total,label})
// duoc goi va cho xong moi sang phan ke (RAM chi giu mot phan).
// signal.aborted -> dung sach, tra cancelled. Phan loi -> failedParts,
// van tiep cac phan con lai.
export async function extractStoryFileParts(name, buf, {
  onPart = null, onTotal = null, signal = null, maxPartChars = PART_MAX_CHARS, tmpDir = null, onlyParts = null, allowOnlineOcrPublic = false, onlineOcrImpl = null, ocrImpl = null, home = undefined, filePath = null,
} = {}) {
  // WS1046: file tren dia (filePath) doc theo lat cho txt/html, khong
  // nap ca file vao RAM cua monitor (tran 128MB). Dinh dang khac can
  // truy cap ngau nhien (zip...) moi doc ca buffer nhu cu.
  let size = Buffer.isBuffer(buf) ? buf.length : 0;
  if (!size && filePath) {
    try { size = fs.statSync(filePath).size; } catch { size = 0; }
  }
  if (!size) {
    return { ok: false, reason: 'FILE_RONG', notice: 'File rỗng, chưa đọc được.' };
  }
  if (size > MAX_IMPORT_BYTES) {
    return { ok: false, reason: 'FILE_QUA_LON_AN_TOAN',
      notice: 'File lớn hơn mức an toàn 512 MB nên CAI chưa nhập được. Bạn kiểm tra lại file, có thể file bị hỏng hoặc chứa dữ liệu thừa.' };
  }
  const readHead = () => {
    if (Buffer.isBuffer(buf)) return buf.subarray(0, 65536);
    const fd = fs.openSync(filePath, 'r');
    try {
      const b = Buffer.alloc(Math.min(65536, size));
      const n = fs.readSync(fd, b, 0, b.length, 0);
      return b.subarray(0, n);
    } finally { fs.closeSync(fd); }
  };
  const format = detectFormat(name, readHead());
  if (!Buffer.isBuffer(buf) && !['txt', 'md', 'html', 'htm'].includes(format)) {
    buf = fs.readFileSync(filePath);
  }
  // Doc file theo lat byte; fn tra false de dung som (huy).
  const eachSlice = async (step, fn) => {
    if (Buffer.isBuffer(buf)) {
      for (let at = 0; at < buf.length; at += step) {
        if (await fn(buf.subarray(at, Math.min(buf.length, at + step)),
          at + step >= buf.length) === false) return;
      }
      return;
    }
    const fd = fs.openSync(filePath, 'r');
    try {
      let at = 0;
      while (at < size) {
        const b = Buffer.alloc(Math.min(step, size - at));
        const n = fs.readSync(fd, b, 0, b.length, at);
        if (!n) break;
        at += n;
        if (await fn(b.subarray(0, n), at >= size) === false) return;
      }
    } finally { fs.closeSync(fd); }
  };
  const failedParts = [];
  let partIndex = 0;
  let chars = 0;
  let title = '';
  let author = '';
  let isbn = null;
  let embeddedCover = null;
  const emit = async (text, label) => {
    for (const piece of splitTextParts(text, maxPartChars)) {
      if (signal?.aborted) return false;
      const idx = partIndex++;
      if (onlyParts && !onlyParts.includes(idx)) continue;
      chars += piece.length;
      if (onPart) await onPart(piece, { index: idx, label });
      // WS1046: nhuong event loop giua cac phan de monitor van tra
      // loi dien thoai (hoi tien trinh) trong luc nhap sach lon.
      await new Promise((r) => setImmediate(r));
    }
    return !signal?.aborted;
  };
  try {
    if (format === 'txt' || format === 'md') {
      const head = readHead();
      const enc = head[0] === 0xff && head[1] === 0xfe ? 'utf16le' : 'utf8';
      // WS1046: giai ma theo lat 2MB tai ranh gioi doan, StringDecoder
      // giu ky tu bi cat giua lat; khong nap chuoi khong lo.
      if (onTotal) onTotal(Math.max(1, Math.ceil(size / maxPartChars)));
      let carry = '';
      const decoder = new StringDecoder(enc);
      await eachSlice(1024 * 1024, async (slice, isLast) => {
        if (signal?.aborted) return false;
        let chunk = carry + decoder.write(slice);
        carry = '';
        if (!isLast) {
          const cut = chunk.lastIndexOf('\n\n');
          if (cut > 0) { carry = chunk.slice(cut + 2); chunk = chunk.slice(0, cut); }
        }
        return emit(chunk.replace(/^\uFEFF/, ''), 'Nội dung');
      });
      if (carry && !signal?.aborted) await emit(carry, 'Nội dung');
    } else if (format === 'html' || format === 'htm') {
      title = htmlTitle(readHead().toString('utf8'));
      if (onTotal) onTotal(Math.max(1, Math.ceil(size / maxPartChars)));
      // WS1046: lat 1MB qua streamer, gom ~1 phan roi moi emit; RAM
      // chi giu vai MB du file lon den dau, chu khong bi cat 4 trieu.
      const streamer = createHtmlTextStreamer();
      const decoder = new StringDecoder('utf8');
      let batch = '';
      await eachSlice(1024 * 1024, async (slice, isLast) => {
        if (signal?.aborted) return false;
        batch += streamer.push(decoder.write(slice), isLast);
        if (isLast) batch += streamer.push(decoder.end(), true);
        if (batch.length >= Math.min(maxPartChars, 250000) || isLast) {
          const ready = batch;
          batch = '';
          if (ready) return emit(ready, 'Nội dung');
        }
        return true;
      });
    } else if (format === 'epub' || format === 'docx') {
      const idx = zipIndex(buf);
      if (zipBombCheck(idx, buf.length)) {
        return { ok: false, format, reason: 'ZIP_KHONG_AN_TOAN',
          notice: 'File nén này phình ra bất thường khi mở nên CAI chặn để bảo vệ máy. Bạn kiểm tra lại nguồn file nhé.' };
      }
      const byName = new Map(idx.entries.map((e) => [e.name, e]));
      if (format === 'docx') {
        const doc = byName.get('word/document.xml');
        if (!doc) throw new Error('DOCX_KHONG_CO_NOI_DUNG');
        const xml = inflateEntry(buf, doc).toString('utf8');
        const paras = [];
        for (const m of xml.matchAll(/<w:p[\s>][\s\S]*?<\/w:p>/g)) {
          const t = [...m[0].matchAll(/<w:t[^>]*>([^<]*)<\/w:t>/g)]
            .map((x) => decodeEntities(x[1])).join('');
          if (t) paras.push(t);
        }
        await emit(paras.join('\n'), 'Nội dung');
      } else {
        const opfEntry = idx.entries.find((e) => e.name.toLowerCase().endsWith('.opf'));
        let order = idx.entries.filter((e) => /\.x?html?$/i.test(e.name))
          .map((e) => e.name).sort();
        if (opfEntry) {
          const opf = inflateEntry(buf, opfEntry).toString('utf8');
          title = decodeEntities(opf.match(/<dc:title[^>]*>([^<]+)<\/dc:title>/i)?.[1] ?? '').trim();
          author = decodeEntities(opf.match(/<dc:creator[^>]*>([^<]+)<\/dc:creator>/i)?.[1] ?? '')
            .trim().slice(0, 120);
          for (const im of opf.matchAll(/<dc:identifier[^>]*>([^<]+)<\/dc:identifier>/gi)) {
            const cand = normalizeIsbn(decodeEntities(im[1]).replace(/^urn:isbn:/i, ''));
            if (cand) { isbn = cand; break; }
          }
          const manifest = new Map();
          for (const m of opf.matchAll(/<item[^>]+id="([^"]+)"[^>]+href="([^"]+)"/gi)) manifest.set(m[1], m[2]);
          for (const m of opf.matchAll(/<item[^>]+href="([^"]+)"[^>]+id="([^"]+)"/gi)) manifest.set(m[2], m[1]);
          const dir = path.posix.dirname(opfEntry.name);
          const resolved = [...opf.matchAll(/<itemref[^>]+idref="([^"]+)"/gi)]
            .map((m) => manifest.get(m[1])).filter(Boolean)
            .map((h) => {
              const p = path.posix.normalize(path.posix.join(dir === '.' ? '' : dir, decodeURIComponent(h)));
              return byName.has(p) ? p : idx.entries.find((e) => e.name.endsWith('/' + p) || e.name === h)?.name;
            }).filter(Boolean);
          if (resolved.length) order = resolved;
          const coverEntry = idx.entries.find((e) => /cover[^/]*\.(jpe?g|png)$/i.test(e.name)
            && e.outSize <= 2 * 1024 * 1024);
          if (coverEntry) {
            try {
              const cb = inflateEntry(buf, coverEntry, 2 * 1024 * 1024);
              const ext = cb[0] === 0xff && cb[1] === 0xd8 ? 'jpg' : cb[0] === 0x89 && cb[1] === 0x50 ? 'png' : null;
              if (ext) embeddedCover = { buffer: cb, ext };
            } catch { /* bia loi thi bo qua, sach van doc */ }
          }
        }
        if (onTotal) onTotal(order.length);
        for (const entryName of order) {
          if (signal?.aborted) break;
          const entry = byName.get(entryName);
          if (!entry) { failedParts.push({ label: entryName, reason: 'THIEU_PHAN' }); continue; }
          try {
            const raw = inflateEntry(buf, entry).toString('utf8');
            if (raw.length > 2 * 1024 * 1024) {
              // WS1046: chuong XHTML khong lo cung di theo lat.
              const streamer = createHtmlTextStreamer();
              let batch = '';
              for (let at = 0; at < raw.length; at += 1024 * 1024) {
                const last = at + 1024 * 1024 >= raw.length;
                batch += streamer.push(raw.slice(at, at + 1024 * 1024), last);
                if (batch.length >= maxPartChars || last) {
                  if (batch) await emit(batch, entryName);
                  batch = '';
                }
              }
            } else {
              const text = htmlToText(raw, { maxChars: Infinity });
              if (text) await emit(text, entryName);
            }
          } catch {
            failedParts.push({ label: entryName, reason: 'PHAN_HONG' });
          }
        }
      }
    } else if (format === 'prc' || format === 'mobi') {
      if (buf.length < 78) throw new Error('PRC_KHONG_HOP_LE');
      title = buf.toString('latin1', 0, 32).replace(/\0.*$/, '').trim();
      const numRecords = buf.readUInt16BE(76);
      const offsets = [];
      for (let i = 0; i < numRecords; i++) offsets.push(buf.readUInt32BE(78 + i * 8));
      const rec0 = buf.subarray(offsets[0], offsets[1] ?? buf.length);
      const compression = rec0.readUInt16BE(0);
      const encryption = rec0.length >= 14 ? rec0.readUInt16BE(12) : 0;
      if (encryption !== 0) {
        return { ok: false, format, reason: 'SACH_CO_KHOA_DRM',
          notice: 'Sách này có khóa bản quyền (DRM) nên CAI không mở được. Bạn dùng bản sách không khóa hoặc đọc bằng ứng dụng của nơi bán sách nhé.' };
      }
      const recordCount = rec0.readUInt16BE(8);
      const recordSize = rec0.readUInt16BE(10) || 4096;
      let encoding = 'utf8';
      if (rec0.length > 28 && rec0.toString('latin1', 16, 20) === 'MOBI'
        && rec0.readUInt32BE(28) === 1252) encoding = 'latin1';
      if (onTotal) onTotal(Math.max(1, Math.ceil(recordCount * recordSize / maxPartChars)));
      let pending = '';
      for (let r = 1; r <= recordCount && r < offsets.length; r++) {
        if (signal?.aborted) break;
        try {
          let rec = buf.subarray(offsets[r], offsets[r + 1] ?? buf.length);
          if (compression === 2) rec = palmdocDecompress(rec);
          pending += rec.subarray(0, recordSize).toString(encoding);
        } catch {
          failedParts.push({ label: `record ${r}`, reason: 'PHAN_HONG' });
          continue;
        }
        if (pending.length >= maxPartChars) {
          const cut = pending.lastIndexOf('\n\n', maxPartChars);
          const head = cut > 0 ? pending.slice(0, cut) : pending;
          pending = cut > 0 ? pending.slice(cut + 2) : '';
          await emit(/<html|<p[\s>]/i.test(head) ? htmlToText(head) : head, `Phần ${r}`);
        }
      }
      if (pending && !signal?.aborted) {
        await emit(/<html|<p[\s>]/i.test(pending) ? htmlToText(pending) : pending, 'Phần cuối');
      }
    } else if (format === 'pdf') {
      let r = await extractPdf(buf, tmpDir);
      if (!r.text) {
        const o = await ocrFileSmart(name, buf, { tmpDir, parserImpl: ocrImpl,
          allowOnlinePublic: allowOnlineOcrPublic, onlineImpl: onlineOcrImpl,
          ...(home ? { home } : {}) });
        if (!o.ok) return { ok: false, format, reason: 'KHONG_CO_CHU',
          notice: o.notice || r.notice || 'Chưa trích được chữ từ PDF này.' };
        r = { text: o.text, component: o.component };
      }
      // pdftotext ngan trang bang \f: chia theo trang truoc, doan sau.
      for (const page of r.text.split('\f')) {
        if (signal?.aborted) break;
        if (page.trim()) await emit(page, 'Trang');
      }
    } else {
      const r = await extractStoryFile(name, buf, { tmpDir, allowOnlineOcrPublic, onlineOcrImpl, ocrImpl, home });
      if (!r.ok) return r;
      title = r.title; author = r.author ?? ''; isbn = r.isbn ?? null;
      embeddedCover = r.embeddedCover ?? null;
      await emit(r.text, 'Nội dung');
    }
  } catch (e) {
    return { ok: false, format, reason: 'TRICH_LOI', failedParts,
      notice: `Chưa mở được file ${format.toUpperCase()} này. File có thể bị hỏng, bạn thử tải lại bản khác nhé.` };
  }
  const cancelled = !!signal?.aborted;
  if (!cancelled && partIndex === 0) {
    return { ok: false, format, reason: 'KHONG_CO_CHU', failedParts,
      notice: 'Không trích được chữ từ file này.' };
  }
  return { ok: !cancelled, cancelled, format,
    title: title || path.basename(String(name ?? 'Truyen'), path.extname(String(name ?? ''))),
    author, isbn, embeddedCover, parts: partIndex, chars, failedParts,
    notice: cancelled ? 'Đã hủy nhập sách.'
      : failedParts.length
        ? `Đã nhập ${partIndex} phần. Có ${failedParts.length} phần bị hỏng nên bỏ qua, phần còn lại vẫn đọc được.`
        : `Đã nhập sách thành ${partIndex} phần, ${chars} ký tự.` };
}

// Ghi sach nhieu phan vao thu vien: moi phan mot file, mot muc sach.
// partSource la async iterable (hoac mang) de khong giu ca sach trong RAM.
export async function addToLibraryParts(dir, meta, partSource) {
  const tmpId = `tmp-${crypto.randomBytes(6).toString('hex')}`;
  const tmpDir = path.join(dir, 'story-texts', tmpId);
  fs.mkdirSync(tmpDir, { recursive: true });
  const hash = crypto.createHash('sha256');
  let chars = 0;
  let count = 0;
  try {
    for await (const piece of partSource) {
      const text = String(piece ?? '');
      if (!text) continue;
      hash.update(text);
      chars += text.length;
      count += 1;
      fs.writeFileSync(path.join(tmpDir, `part-${String(count).padStart(4, '0')}.txt`), text);
    }
  } catch (e) {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    throw e;
  }
  const id = hash.digest('hex').slice(0, 16);
  const finalDir = path.join(dir, 'story-texts', id);
  fs.rmSync(finalDir, { recursive: true, force: true });
  fs.renameSync(tmpDir, finalDir);
  let coverFile = null;
  if (meta.coverBuffer && ['jpg', 'png'].includes(meta.coverExt)
    && meta.coverBuffer.length <= 2 * 1024 * 1024) {
    fs.mkdirSync(path.join(dir, 'story-covers'), { recursive: true });
    coverFile = `${id}.${meta.coverExt}`;
    fs.writeFileSync(path.join(dir, 'story-covers', coverFile), meta.coverBuffer);
  }
  const items = loadLibrary(dir).filter((x) => x.id !== id);
  const item = { id, title: String(meta.title || 'Truyen').slice(0, 160),
    format: meta.format, chars, parts: count,
    failedParts: meta.failedParts ?? [],
    author: String(meta.author || '').slice(0, 120), isbn: normalizeIsbn(meta.isbn),
    coverFile, coverSource: coverFile ? (meta.coverSource || 'embedded') : null,
    sourceUrl: meta.sourceUrl ?? null, component: meta.component ?? null,
    bookmarks: [], addedAt: new Date().toISOString() };
  items.unshift(item);
  saveLibrary(dir, items.slice(0, 200));
  return item;
}
export function libraryPartFiles(dir, id) {
  const partsDir = path.join(dir, 'story-texts', path.basename(String(id)));
  try {
    return fs.readdirSync(partsDir).filter((f) => /^part-\d+\.txt$/.test(f)).sort()
      .map((f) => path.join(partsDir, f));
  } catch { return []; }
}
// Tim xuyen cac phan ma khong nap ca sach: doc tung phan, tra vi tri
// phan + ky tu trong phan de giao dien nhay dung doan.
export function searchLibraryParts(dir, id, query, limit = 30) {
  const q = String(query ?? '').trim().toLowerCase();
  if (!q) return [];
  const out = [];
  const files = libraryPartFiles(dir, id);
  files.forEach((file, partIndex) => {
    if (out.length >= limit) return;
    const text = fs.readFileSync(file, 'utf8');
    const lower = text.toLowerCase();
    let at = lower.indexOf(q);
    while (at >= 0 && out.length < limit) {
      out.push({ partIndex, charIndex: at,
        text: text.slice(Math.max(0, at - 60), at + q.length + 120) });
      at = lower.indexOf(q, at + q.length);
    }
  });
  return out;
}
