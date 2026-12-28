// WS1004: OCR tren may cho CAI noi chung (khong chi Doc truyen).
// Dung LiteParse (Apache-2.0) + model OCRia-nano-1.5 (OpenRAIL sua doi,
// hop phi thuong mai/personal; doanh thu >2 trieu USD can giay phep rieng)
// dang tuy chon tai rieng: ban chinh khong nang them, thieu goi thi bao ro
// cach cai, khong gia vo. File khong roi may, khong key, khong gui mang
// khi doc; chi luc cai moi tai goi tu npm + model tu nguon chinh thuc.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { pathToFileURL } from 'node:url';
import { vlmRunOcr } from './product-noreg-providers.mjs';

const execFileP = promisify(execFile);
export const OCR_PACKAGE = '@llamaindex/liteparse';
export const OCR_PACKAGE_VERSION = '2.26.0';
export const OCR_MODEL = 'ocria-nano';
export const OCR_FORMATS = ['pdf', 'png', 'jpg', 'jpeg', 'webp', 'tiff', 'bmp', 'docx', 'xlsx', 'pptx'];
export const OCR_MAX_BYTES = 30 * 1024 * 1024;
export const OCR_TIMEOUT_MS = 180000;

// Thu muc goi tuy chon: ~/.local/share/cai/ocr (cai bang nut trong Nang cao
// hoac tay). CAI_OCR_DIR ghi de cho test/may rieng.
export function ocrDir(home = os.homedir()) {
  return process.env.CAI_OCR_DIR || path.join(home, '.local', 'share', 'cai', 'ocr');
}
export function ocrModelDir(home = os.homedir()) {
  return path.join(home, '.cache', 'liteparse', 'models', OCR_MODEL);
}

function pkgEntry(dir) {
  const p = path.join(dir, 'node_modules', '@llamaindex', 'liteparse', 'dist', 'lib.js');
  return fs.existsSync(p) ? p : null;
}

export function ocrStatus(home = os.homedir()) {
  const dir = ocrDir(home);
  const entry = pkgEntry(dir);
  const model = fs.existsSync(path.join(ocrModelDir(home), 'manifest.json'));
  const ready = Boolean(entry && model);
  return {
    ok: true, ready, packageInstalled: Boolean(entry), modelInstalled: model,
    package: `${OCR_PACKAGE}@${OCR_PACKAGE_VERSION}`, model: 'OCRia-nano-1.5',
    notice: ready
      ? 'Đọc chữ từ ảnh/PDF scan (OCR) đã sẵn sàng trên máy này, file không rời máy.'
      : 'Chưa cài gói đọc chữ từ ảnh/PDF scan (khoảng 140 MB tải một lần). Bấm Cài OCR trong Nâng cao khi có mạng; chưa cài thì CAI vẫn đọc PDF có chữ như cũ.',
  };
}

// Cai goi + model vao thu muc rieng, khong script cai dat (--ignore-scripts),
// ghim dung phien ban da xet ma. Chi chay khi nguoi dung bam nut/dong y.
export async function installOcr(home = os.homedir(), { execImpl = execFileP } = {}) {
  const dir = ocrDir(home);
  fs.mkdirSync(dir, { recursive: true });
  const pkgJson = path.join(dir, 'package.json');
  if (!fs.existsSync(pkgJson)) fs.writeFileSync(pkgJson, '{"private":true}\n');
  await execImpl('npm', ['install', '--ignore-scripts', '--no-audit', '--no-fund',
    `${OCR_PACKAGE}@${OCR_PACKAGE_VERSION}`],
    { cwd: dir, timeout: 600000, maxBuffer: 16 * 1024 * 1024 });
  const cli = path.join(dir, 'node_modules', '@llamaindex', 'liteparse', 'dist', 'cli.js');
  await execImpl(process.execPath, [cli, 'models', 'pull', OCR_MODEL],
    { cwd: dir, timeout: 900000, maxBuffer: 16 * 1024 * 1024,
      env: { ...process.env, HOME: home } });
  return ocrStatus(home);
}

let parserCache = null;
async function loadParser(home) {
  const entry = pkgEntry(ocrDir(home));
  if (!entry) return null;
  if (!parserCache || parserCache.entry !== entry) {
    const mod = await import(pathToFileURL(entry).href);
    parserCache = { entry, parser: new mod.LiteParse({}) };
  }
  return parserCache.parser;
}

// Doc chu tu file scan/anh/PDF khong chu. Tra {ok,text,markdown,pages,ms}
// hoac {ok:false,reason,notice} loi thuong, khong nem ra ngoai.
export async function ocrFile(name, buf, { home = os.homedir(), tmpDir = null,
  parserImpl = null, timeoutMs = OCR_TIMEOUT_MS } = {}) {
  if (!Buffer.isBuffer(buf) || !buf.length)
    return { ok: false, reason: 'FILE_RONG', notice: 'File rỗng, chưa đọc được.' };
  if (buf.length > OCR_MAX_BYTES)
    return { ok: false, reason: 'FILE_QUA_LON', notice: 'File lớn hơn 30 MB, CAI chưa đọc OCR được.' };
  const ext = path.extname(String(name ?? '')).toLowerCase().replace('.', '') || 'pdf';
  if (!OCR_FORMATS.includes(ext))
    return { ok: false, reason: 'DINH_DANG_CHUA_HO_TRO',
      notice: `CAI chưa đọc OCR được file .${ext}. Hãy dùng PDF, ảnh (PNG/JPG) hoặc Word/Excel/PowerPoint.` };
  const st = ocrStatus(home);
  if (!parserImpl && !st.ready)
    return { ok: false, reason: 'CHUA_CAI_OCR', notice: st.notice };
  const dir = tmpDir || fs.mkdtempSync(path.join(os.tmpdir(), 'cai-ocr-'));
  const tmp = path.join(dir, `cai-ocr-${crypto.randomBytes(6).toString('hex')}.${ext}`);
  const t0 = Date.now();
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(tmp, buf);
    const parser = parserImpl || await loadParser(home);
    var ownParser = !parserImpl;
    const result = await Promise.race([
      parser.parse(tmp),
      new Promise((_, rej) => { const t = setTimeout(() => rej(new Error('OCR_TIMEOUT')), timeoutMs); t.unref?.(); }),
    ]);
    const pages = Array.isArray(result?.pages) ? result.pages : [];
    const text = pages.map((p) => String(p?.text ?? '')).join('\n\n').trim();
    const markdown = pages.map((p) => String(p?.markdown ?? '')).join('\n\n').trim();
    if (!text) return { ok: false, reason: 'KHONG_CO_CHU',
      notice: 'OCR không thấy chữ nào trong file này. Ảnh mờ hoặc trang trống thì CAI chịu.' };
    return { ok: true, text, markdown: markdown || text, pages: pages.length,
      chars: text.length, ms: Date.now() - t0, component: 'LiteParse + OCRia-nano-1.5 (trên máy)',
      notice: `Đã đọc OCR ${pages.length} trang, ${text.length} ký tự, ngay trên máy này.` };
  } catch (e) {
    const timeout = String(e?.message || e).includes('OCR_TIMEOUT');
    return { ok: false, reason: timeout ? 'OCR_QUA_LAU' : 'OCR_LOI',
      notice: timeout ? 'Đọc OCR quá lâu nên CAI dừng để khỏi treo máy. Thử file ít trang hơn nhé.'
        : 'Chưa đọc OCR được file này. File có thể hỏng hoặc khóa mật khẩu.' };
  } finally {
    if (ownParser) { try { parserCache?.parser?.close?.(); } catch {} parserCache = null; }
    try { fs.unlinkSync(tmp); } catch { /* xoa tam */ }
  }
}

// WS1027: OCR tren may truoc; chi khi tren may chua doc duoc VA
// nguoi dung da dong y ro tai lieu cong khai (allowOnlinePublic)
// moi gui VLM Run an danh du phong. Mac dinh tat: file rieng tu
// khong bao gio roi may.
export async function ocrFileSmart(name, buf, { allowOnlinePublic = false,
  onlineImpl = null, ...rest } = {}) {
  const local = await ocrFile(name, buf, rest);
  if (local.ok || !allowOnlinePublic) return local;
  const online = onlineImpl
    ? await onlineImpl(name, buf)
    : await vlmRunOcr({ name, buf, dataClass: 'public', consent: true });
  return online?.ok ? { ...online, fallback_used: true,
    local_reason: local.reason } : { ...local,
    online_reason: online?.reason ?? 'VLM_OCR_ALL_FAILED',
    notice: `${local.notice} ${online?.notice ?? ''}`.trim() };
}
