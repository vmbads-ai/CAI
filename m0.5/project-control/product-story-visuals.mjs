// WS970: Mat nhan vat DiceBear chay tren may + bia sach Open Library.
// - DiceBear @dicebear/core + @dicebear/lorelei 9.4.3 (ma MIT, kieu
//   Lorelei cua Lisa Wischofsky CC0 1.0, khong can ghi nguon nhung CAI
//   van ghi). Chay local/offline, seed la ma bam noi bo, khong gui ten
//   nhan vat ra ngoai. Thieu goi thi dung chu cai dau.
// - Open Library: chi tra khi them sach, co ISBN hoac ten+tac gia, khong
//   key, toi da 1 luot/giay, luu bia+thong tin tren may, khong tra lai
//   moi lan mo. Tat duoc trong giao dien; chi gui ISBN hoac ten+tac gia.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const AVATAR_ATTRIBUTION =
  'Mặt nhân vật tạo trên máy bằng DiceBear (mã MIT), kiểu Lorelei của Lisa Wischofsky, CC0 1.0.';
export const COVER_NOTICE =
  'Khi thêm sách, CAI có thể gửi ISBN (hoặc tên sách + tác giả) tới Open Library để tìm bìa, rồi lưu bìa trên máy. Tắt ô này thì CAI không gửi gì, dùng bìa chữ.';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const PALETTE = ['#0a7a5c', '#2563eb', '#9333ea', '#c2410c', '#be185d', '#0e7490', '#4d7c0f', '#b45309'];

// Seed noi bo: bam tu ma truyen + ten vai, khong lo ten ra ngoai.
export function characterSeed(storyHash, name) {
  return crypto.createHash('sha256')
    .update(`${String(storyHash ?? '')}:${String(name ?? '')}`).digest('hex').slice(0, 24);
}

export function initialsAvatarSvg(name, seed = '') {
  const words = String(name ?? '?').trim().split(/\s+/).filter(Boolean);
  const initials = (words.length > 1
    ? words[0][0] + words[words.length - 1][0] : (words[0] ?? '?').slice(0, 2)).toUpperCase();
  const n = parseInt(crypto.createHash('sha256').update(String(seed || name)).digest('hex').slice(0, 4), 16);
  const bg = PALETTE[n % PALETTE.length];
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96" role="img" aria-label="${esc(name)}">`
    + `<rect width="96" height="96" rx="48" fill="${bg}"/>`
    + `<text x="48" y="60" text-anchor="middle" font-family="sans-serif" font-size="34" fill="#fff">${esc(initials)}</text></svg>`;
}

const avatarCache = new Map();
let dicebearPromise = null;
async function loadDiceBear() {
  if (!dicebearPromise) {
    dicebearPromise = (async () => {
      const core = await import('@dicebear/core');
      const lorelei = await import('@dicebear/lorelei');
      return { createAvatar: core.createAvatar, style: lorelei.default ?? lorelei };
    })().catch(() => null);
  }
  return dicebearPromise;
}

// Mat co dinh theo vai; cache nhe trong bo nho + dia (toi da 500 file).
export async function characterAvatar({ storyHash = '', name = '', cacheDir = null } = {}) {
  const seed = characterSeed(storyHash, name);
  if (avatarCache.has(seed)) return avatarCache.get(seed);
  let svg = null;
  let source = 'initials';
  const file = cacheDir ? path.join(cacheDir, 'story-avatars', `${seed}.svg`) : null;
  if (file) {
    try { svg = fs.readFileSync(file, 'utf8'); source = 'dicebear-cache'; } catch { /* chua co */ }
  }
  if (!svg) {
    const db = await loadDiceBear();
    if (db?.createAvatar && db?.style) {
      try {
        svg = db.createAvatar(db.style, { seed, size: 96 }).toString();
        source = 'dicebear-local';
      } catch { svg = null; }
    }
  }
  if (!svg || !svg.startsWith('<svg')) { svg = initialsAvatarSvg(name, seed); source = 'initials'; }
  if (file && source === 'dicebear-local') {
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      if (fs.readdirSync(path.dirname(file)).length < 500) fs.writeFileSync(file, svg);
    } catch { /* cache loi khong chan doc */ }
  }
  const out = { seed, svg, source, attribution: AVATAR_ATTRIBUTION };
  if (avatarCache.size < 500) avatarCache.set(seed, out);
  return out;
}

// --- ISBN: nhan dien + kiem chu so kiem tra. ---
export function normalizeIsbn(raw) {
  const s = String(raw ?? '').replace(/[^0-9Xx]/g, '').toUpperCase();
  if (s.length === 13 && /^97[89]/.test(s)) {
    let sum = 0;
    for (let i = 0; i < 12; i++) sum += Number(s[i]) * (i % 2 ? 3 : 1);
    return (10 - (sum % 10)) % 10 === Number(s[12]) ? s : null;
  }
  if (s.length === 10) {
    let sum = 0;
    for (let i = 0; i < 9; i++) sum += Number(s[i]) * (10 - i);
    const check = (11 - (sum % 11)) % 11;
    return (check === 10 ? 'X' : String(check)) === s[9] ? s : null;
  }
  return null;
}
export function extractIsbn(text) {
  const head = String(text ?? '').slice(0, 20000);
  for (const m of head.matchAll(/ISBN(?:-1[03])?\s*:?\s*([0-9][0-9\- ]{8,16}[0-9Xx])/gi)) {
    const isbn = normalizeIsbn(m[1]);
    if (isbn) return isbn;
  }
  for (const m of head.matchAll(/\b97[89][0-9\- ]{10,16}\b/g)) {
    const isbn = normalizeIsbn(m[0]);
    if (isbn) return isbn;
  }
  return null;
}

// --- Cai dat tra bia online (mac dinh bat, tat duoc). ---
function settingsFile(dir) { return path.join(dir, 'story-visual-settings.json'); }
export function loadVisualSettings(dir) {
  try {
    const s = JSON.parse(fs.readFileSync(settingsFile(dir), 'utf8'));
    return { onlineCoverLookup: s.onlineCoverLookup !== false };
  } catch { return { onlineCoverLookup: true }; }
}
export function saveVisualSettings(dir, settings) {
  fs.mkdirSync(dir, { recursive: true });
  const out = { onlineCoverLookup: settings?.onlineCoverLookup !== false };
  const tmp = `${settingsFile(dir)}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(out));
  fs.renameSync(tmp, settingsFile(dir));
  return out;
}

// --- Open Library: 1 luot/giay, cache dia, chi khi them sach. ---
let lastCallAt = 0;
let queue = Promise.resolve();
function throttle(now, sleep) {
  const run = async () => {
    const wait = Math.max(0, lastCallAt + 1000 - now());
    if (wait) await sleep(wait);
    lastCallAt = now();
  };
  queue = queue.then(run, run);
  return queue;
}
const UA = 'CAI-DocSach/1.0 (noncommercial local reader; cover lookup on add only)';
async function fetchLimited(url, { fetchImpl, now, sleep, accept }) {
  await throttle(now, sleep);
  return fetchImpl(url, {
    redirect: 'follow', signal: AbortSignal.timeout(15000),
    headers: { 'user-agent': UA, accept },
  });
}
function imageExt(buf) {
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8) return 'jpg';
  if (buf.length > 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  return null;
}

// Tra ve {ok, coverBuffer, coverExt, meta, source, notice} hoac ok:false.
// Khong nem loi: mat mang/khong co bia thi giao dien dung bia chu.
export async function lookupOpenLibraryCover(
  { isbn = null, title = '', author = '', enabled = true, cacheDir = null,
    fetchImpl = fetch, now = Date.now, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {},
) {
  const cleanIsbn = normalizeIsbn(isbn);
  const cleanTitle = String(title ?? '').trim().slice(0, 160);
  const cleanAuthor = String(author ?? '').trim().slice(0, 120);
  if (!enabled) return { ok: false, reason: 'TAT_TRA_ONLINE', notice: 'Đã tắt tra bìa online, CAI dùng bìa chữ.' };
  if (!cleanIsbn && !(cleanTitle && cleanAuthor)) {
    return { ok: false, reason: 'THIEU_THONG_TIN', notice: 'Sách chưa có ISBN hoặc tên + tác giả, CAI dùng bìa chữ.' };
  }
  const cacheKey = crypto.createHash('sha256')
    .update(cleanIsbn ?? `${cleanTitle}|${cleanAuthor}`.toLowerCase()).digest('hex').slice(0, 24);
  const metaFile = cacheDir ? path.join(cacheDir, 'story-covers', `${cacheKey}.json`) : null;
  if (metaFile) {
    try {
      const meta = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
      if (meta.coverFile) {
        const coverBuffer = fs.readFileSync(path.join(path.dirname(metaFile), meta.coverFile));
        return { ok: true, coverBuffer, coverExt: meta.coverExt, meta, source: 'openlibrary-cache',
          notice: 'Bìa lấy từ bộ nhớ trên máy, không gọi mạng lại.' };
      }
      if (meta.notFound) return { ok: false, reason: 'KHONG_CO_BIA', source: 'openlibrary-cache',
        notice: 'Open Library chưa có bìa cho sách này, CAI dùng bìa chữ.' };
    } catch { /* chua cache */ }
  }
  try {
    let coverUrl = null;
    let meta = { isbn: cleanIsbn, title: cleanTitle, author: cleanAuthor };
    if (cleanIsbn) {
      const res = await fetchLimited(`https://openlibrary.org/isbn/${cleanIsbn}.json`,
        { fetchImpl, now, sleep, accept: 'application/json' });
      if (res.ok) {
        const j = await res.json().catch(() => null);
        if (j) meta = { ...meta, title: j.title || cleanTitle,
          author: cleanAuthor, publishDate: j.publish_date ?? null,
          publishers: Array.isArray(j.publishers) ? j.publishers.slice(0, 3) : [] };
      }
      coverUrl = `https://covers.openlibrary.org/b/isbn/${cleanIsbn}-M.jpg?default=false`;
    } else {
      const q = new URLSearchParams({ title: cleanTitle, author: cleanAuthor, limit: '1',
        fields: 'title,author_name,cover_i,first_publish_year,isbn' });
      const res = await fetchLimited(`https://openlibrary.org/search.json?${q}`,
        { fetchImpl, now, sleep, accept: 'application/json' });
      const j = res.ok ? await res.json().catch(() => null) : null;
      const doc = j?.docs?.[0];
      if (!doc?.cover_i) throw Object.assign(new Error('KHONG_CO_BIA'), { notFound: true });
      meta = { ...meta, title: doc.title || cleanTitle,
        author: doc.author_name?.[0] || cleanAuthor, firstPublishYear: doc.first_publish_year ?? null };
      coverUrl = `https://covers.openlibrary.org/b/id/${doc.cover_i}-M.jpg?default=false`;
    }
    const cres = await fetchLimited(coverUrl, { fetchImpl, now, sleep, accept: 'image/jpeg,image/png' });
    if (!cres.ok) throw Object.assign(new Error('KHONG_CO_BIA'), { notFound: cres.status === 404 });
    const coverBuffer = Buffer.from(await cres.arrayBuffer());
    const coverExt = coverBuffer.length <= 2 * 1024 * 1024 ? imageExt(coverBuffer) : null;
    if (!coverExt) throw Object.assign(new Error('BIA_KHONG_HOP_LE'), { notFound: true });
    if (metaFile) {
      fs.mkdirSync(path.dirname(metaFile), { recursive: true });
      const coverFile = `${cacheKey}.${coverExt}`;
      fs.writeFileSync(path.join(path.dirname(metaFile), coverFile), coverBuffer);
      fs.writeFileSync(metaFile, JSON.stringify({ ...meta, coverFile, coverExt, fetchedAt: new Date(now()).toISOString() }));
    }
    return { ok: true, coverBuffer, coverExt, meta, source: 'openlibrary',
      notice: 'Đã tìm thấy bìa trên Open Library và lưu trên máy.' };
  } catch (e) {
    if (metaFile && e?.notFound) {
      try {
        fs.mkdirSync(path.dirname(metaFile), { recursive: true });
        fs.writeFileSync(metaFile, JSON.stringify({ isbn: cleanIsbn, title: cleanTitle, notFound: true, fetchedAt: new Date(now()).toISOString() }));
      } catch { /* bo qua */ }
      return { ok: false, reason: 'KHONG_CO_BIA', notice: 'Open Library chưa có bìa cho sách này, CAI dùng bìa chữ.' };
    }
    return { ok: false, reason: 'TRA_LOI', error: String(e?.message || e).slice(0,120), notice: 'Chưa tra được bìa (mạng hoặc Open Library bận), CAI dùng bìa chữ.' };
  }
}

// Bia chu khi khong co bia that.
export function letterCoverSvg(title) {
  const letter = (String(title ?? 'S').trim()[0] ?? 'S').toUpperCase();
  const n = parseInt(crypto.createHash('sha256').update(String(title)).digest('hex').slice(0, 4), 16);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 160" role="img" aria-label="${esc(title)}">`
    + `<rect width="120" height="160" rx="8" fill="${PALETTE[n % PALETTE.length]}"/>`
    + `<text x="60" y="98" text-anchor="middle" font-family="sans-serif" font-size="64" fill="#fff">${esc(letter)}</text></svg>`;
}
