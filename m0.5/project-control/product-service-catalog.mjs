// WS960: noi CAI voi repo danh muc cong khai vmbads-ai/cai-catalog.
// Nguoi dung tu dong cap nhat: mo app + moi 6 gio tai catalog.json
// (IP cua nguoi dung, khong tai khoan, khong key), kiem chung truoc
// khi ap dung, loi thi giu ban tot cuoi, khong chan app.
//
// Nguyen tac cung (thiet ke CAI-CATALOG-CLIENT-AUTOUPDATE-2026-12-27,
// phan bien Edison GO co dieu kien):
// - Chi tin catalog ky Ed25519 bang khoa cong khai GHIM trong client
//   nay (key_id khop). Ban unsigned-dev/khong chu ky bi loai thang.
//   Khoa rieng chi o may chu du an, khong bao gio vao repo/chat.
//   Thu hoi/doi khoa = ban client moi ghim khoa moi; catalog khong
//   tu thu hoi khoa cua chinh no duoc.
// - Chong ha cap (version phai tang don dieu so voi ban da thay cao
//   nhat) + han dung (expires_at) chong dong bang ban cu, hoc tu TUF.
// - sha256 tren payload chuan hoa phai khop; chu ky tren cung payload.
// - Chi status=enabled moi duoc tu bat, va van phai qua cong cung
//   ZERO-PAYMENT kiem lai tai may: cost_class FREE/GIFTED/TRIAL,
//   card=false; PAID/DENY/UNKNOWN/can the thi khong bao gio tu bat
//   du catalog ghi enabled. candidate chi liet ke, deny tat han.
// - Nguoi dung tu tat dich vu nao thi thang catalog: cap nhat khong
//   bao gio bat lai dich vu nguoi dung da tat.
// - Cache ban tot cuoi trong thu muc du lieu nguoi dung (tach khoi
//   file chuong trinh), ghi nguyen tu tmp -> rename.
// - Chi tai tu dung 1 dia chi HTTPS ghim san, khong chuyen huong,
//   gioi han dung luong/thoi gian/so muc, ETag de khoi tai lai.
import fs from 'node:fs';
import path from 'node:path';
import { createHash, createPublicKey, verify as edVerify } from 'node:crypto';
import { checkPermission } from './product-resilience.mjs';

export const SERVICE_CATALOG_URL =
  'https://raw.githubusercontent.com/vmbads-ai/cai-catalog/main/catalog.json';
export const SERVICE_CATALOG_KEY_ID = 'cai-catalog-ededf8f334feb3af';
export const SERVICE_CATALOG_PUBLIC_KEY_PEM =
  '-----BEGIN PUBLIC KEY-----\n'
  + 'MCowBQYDK2VwAyEA8XsRArr9e5DsfTJT6DwkLj8nEQR9jNhQzFIxKGgdFHw=\n'
  + '-----END PUBLIC KEY-----\n';
export const SERVICE_CATALOG_REFRESH_MS = 6 * 60 * 60 * 1000;
export const SERVICE_CATALOG_MAX_BYTES = 512 * 1024;
export const SERVICE_CATALOG_TIMEOUT_MS = 10000;
const MAX_ENTRIES = 500;
const MAX_STRING = 2000;
const CACHE_FILE = 'service-catalog-cache.json';
const USER_FILE = 'service-catalog-user.json';
const AUTO_ENABLE_COST = new Set(['FREE', 'GIFTED', 'TRIAL']);

// Payload chuan hoa de bam/ky: khoa sap xep de quy, chi cac truong
// noi dung (khong gom sha256/signature/key_id). Ben ky dung cung
// quy uoc nay; doi quy uoc la doi schema.
export function canonicalCatalogPayload(catalog) {
  const canon = (v) => Array.isArray(v) ? v.map(canon)
    : v && typeof v === 'object'
      ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])]))
      : v;
  return JSON.stringify(canon({
    schema: catalog.schema, version: catalog.version,
    generated_at: catalog.generated_at, expires_at: catalog.expires_at,
    policy: catalog.policy, entries: catalog.entries,
  }));
}

const isPlainObject = (v) => v && typeof v === 'object' && !Array.isArray(v);
const shortString = (v, max = MAX_STRING) =>
  typeof v === 'string' && v.length <= max;

// Kiem chung 1 catalog (da parse JSON). Tra {ok} hoac {ok:false,
// reason}. Khong dung gi tu catalog truoc khi qua het cac cong nay.
export function verifyServiceCatalog(catalog, {
  nowMs = Date.now(), highestSeenVersion = 0,
  publicKeyPem = SERVICE_CATALOG_PUBLIC_KEY_PEM,
  keyId = SERVICE_CATALOG_KEY_ID,
} = {}) {
  const deny = (reason) => ({ ok: false, reason });
  if (!isPlainObject(catalog)) return deny('CATALOG_NOT_OBJECT');
  if (catalog.schema !== 'cai-catalog/1') return deny('CATALOG_SCHEMA');
  if (!Number.isSafeInteger(catalog.version) || catalog.version <= 0) {
    return deny('CATALOG_VERSION');
  }
  // Chong ha cap: ban moi phai moi hon ban cao nhat da thay.
  if (catalog.version < highestSeenVersion) return deny('CATALOG_DOWNGRADE');
  const generatedMs = Date.parse(catalog.generated_at);
  const expiresMs = Date.parse(catalog.expires_at);
  if (!Number.isFinite(generatedMs) || !Number.isFinite(expiresMs)) {
    return deny('CATALOG_DATES');
  }
  if (generatedMs > nowMs + 24 * 60 * 60 * 1000) return deny('CATALOG_FROM_FUTURE');
  if (expiresMs <= nowMs) return deny('CATALOG_EXPIRED');
  if (expiresMs <= generatedMs) return deny('CATALOG_DATES');
  const policy = catalog.policy;
  if (!isPlainObject(policy) || policy.zero_payment !== true
      || policy.never_auto_enable_candidate !== true
      || policy.hard_gates_win !== true) return deny('CATALOG_POLICY');
  if (!Array.isArray(catalog.entries) || catalog.entries.length > MAX_ENTRIES) {
    return deny('CATALOG_ENTRIES');
  }
  const seen = new Set();
  for (const e of catalog.entries) {
    if (!isPlainObject(e)) return deny('CATALOG_ENTRY');
    if (!shortString(e.id, 100) || !/^[a-z0-9][a-z0-9-]*$/.test(e.id)) {
      return deny('CATALOG_ENTRY_ID');
    }
    if (seen.has(e.id)) return deny('CATALOG_ENTRY_DUPLICATE');
    seen.add(e.id);
    if (!shortString(e.name, 200) || !shortString(e.kind, 50)) {
      return deny('CATALOG_ENTRY');
    }
    if (!['enabled', 'candidate', 'deny'].includes(e.status)) {
      return deny('CATALOG_ENTRY_STATUS');
    }
    // card=null nghia la chua ro (muc cho xet duyet): cho ghi, nhung
    // cong cung chi tu bat khi card === false chac chan.
    if (!shortString(e.cost_class, 20)
        || (typeof e.card !== 'boolean' && e.card !== null)) {
      return deny('CATALOG_ENTRY');
    }
    for (const k of ['signup', 'data_class', 'limits', 'reason_vi']) {
      if (e[k] !== undefined && e[k] !== null && !shortString(e[k])) {
        return deny('CATALOG_ENTRY');
      }
    }
    if (e.sources !== undefined
        && (!Array.isArray(e.sources) || e.sources.length > 20
          || e.sources.some((s) => !shortString(s, 500)))) {
      return deny('CATALOG_ENTRY');
    }
  }
  // Chu ky: chi Ed25519 bang khoa ghim, dung key_id. unsigned-dev,
  // thieu chu ky, sai khoa deu loai (fail-closed).
  if (catalog.signature_alg !== 'ed25519') return deny('CATALOG_UNSIGNED');
  if (catalog.key_id !== keyId) return deny('CATALOG_KEY_ID');
  if (!shortString(catalog.signature, 200) || !shortString(catalog.sha256, 100)) {
    return deny('CATALOG_UNSIGNED');
  }
  const payload = canonicalCatalogPayload(catalog);
  const digest = createHash('sha256').update(payload).digest('hex');
  if (digest !== catalog.sha256) return deny('CATALOG_SHA256');
  let signatureOk = false;
  try {
    signatureOk = edVerify(null, Buffer.from(payload, 'utf8'),
      createPublicKey(publicKeyPem),
      Buffer.from(catalog.signature, 'base64'));
  } catch { signatureOk = false; }
  if (!signatureOk) return deny('CATALOG_SIGNATURE');
  return { ok: true, version: catalog.version };
}

// Cong cung tai may: catalog ghi enabled chua du. PAID/DENY/UNKNOWN
// hoac can the thi khong tu bat, bat ke chu ky dung.
export function entryPassesHardGate(entry) {
  return AUTO_ENABLE_COST.has(entry?.cost_class) && entry?.card === false;
}

// Trang thai hieu luc tung dich vu: nguoi dung tat thang tat ca;
// deny tat han; candidate chi xem; enabled + qua cong cung moi bat.
export function effectiveServiceStates(catalog, userDisabled = []) {
  const disabled = new Set(Array.isArray(userDisabled) ? userDisabled : []);
  return (catalog?.entries ?? []).map((e) => {
    let state;
    if (disabled.has(e.id)) state = 'off-by-user';
    else if (e.status === 'deny') state = 'denied';
    else if (e.status === 'candidate') state = 'listed-only';
    else if (!entryPassesHardGate(e)) state = 'blocked-hard-gate';
    else state = 'on';
    return {
      id: e.id, name: e.name, kind: e.kind, status: e.status,
      costClass: e.cost_class, card: e.card, signup: e.signup ?? null,
      limits: e.limits ?? null, reasonVi: e.reason_vi ?? null,
      state, enabled: state === 'on',
    };
  });
}

function writeJsonAtomic(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.tmp`;
  const fd = fs.openSync(tmp, 'w', 0o600);
  try {
    fs.writeSync(fd, JSON.stringify(data, null, 2) + '\n');
    fs.fsyncSync(fd);
  } finally { fs.closeSync(fd); }
  fs.renameSync(tmp, file);
}
function readJson(file) {
  try {
    const v = JSON.parse(fs.readFileSync(file, 'utf8'));
    return isPlainObject(v) ? v : null;
  } catch { return null; }
}
export function readServiceCatalogCache(dir) {
  return readJson(path.join(dir, CACHE_FILE));
}
export function readServiceCatalogUser(dir) {
  const u = readJson(path.join(dir, USER_FILE));
  return { disabled: Array.isArray(u?.disabled)
    ? u.disabled.filter((x) => typeof x === 'string') : [] };
}
// Nguoi dung bat/tat 1 dich vu. Tat thi ghi ben va thang catalog;
// bat lai chi go khoi danh sach tat (van phai qua cong cung/catalog).
export function setServiceUserDisabled(dir, id, disabled) {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(String(id ?? ''))) {
    return { ok: false, reason: 'SERVICE_ID' };
  }
  const user = readServiceCatalogUser(dir);
  const set = new Set(user.disabled);
  if (disabled) set.add(id); else set.delete(id);
  writeJsonAtomic(path.join(dir, USER_FILE), { disabled: [...set].sort() });
  return { ok: true, disabled: [...set].sort() };
}

const plainTime = (ms) => {
  const d = new Date(ms);
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())} ${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()}`;
};

// Trang thai hien thi chu pho thong cho muc Nang cao.
export function serviceCatalogStatus(dir, { nowMs = Date.now() } = {}) {
  const cache = readServiceCatalogCache(dir);
  const user = readServiceCatalogUser(dir);
  const catalog = cache?.catalog ?? null;
  const services = catalog
    ? effectiveServiceStates(catalog, user.disabled) : [];
  const expired = catalog
    ? Date.parse(catalog.expires_at) <= nowMs : false;
  let notice;
  if (!catalog) {
    notice = 'Danh mục dịch vụ: chưa tải được lần nào, CAI vẫn dùng '
      + 'các dịch vụ có sẵn trong máy và sẽ thử lại sau.';
  } else if (expired) {
    notice = 'Danh mục dịch vụ: bản đang giữ đã cũ, CAI không tự bật '
      + 'thêm dịch vụ mới và sẽ thử cập nhật lại sau.';
  } else {
    notice = `Danh mục dịch vụ: đã cập nhật lúc ${plainTime(cache.appliedAtMs)}.`;
  }
  return {
    ok: true, paidFallback: false, notice,
    updatedAt: cache?.appliedAtMs
      ? new Date(cache.appliedAtMs).toISOString() : null,
    version: catalog?.version ?? null, expired,
    lastCheckAt: cache?.checkedAtMs
      ? new Date(cache.checkedAtMs).toISOString() : null,
    lastResult: cache?.lastResult ?? null,
    services,
    enabled: services.filter((s) => s.enabled).map((s) => s.id),
  };
}

// Tai + kiem chung + ap dung. Moi loi (mang/quyen/kiem chung) giu
// ban tot cuoi, khong nem loi ra ngoai, khong chan app.
export async function refreshServiceCatalog({
  dir, permissionDir = dir, fetchImpl = fetch, nowMs = Date.now(),
  force = false, timeoutMs = SERVICE_CATALOG_TIMEOUT_MS,
  publicKeyPem = SERVICE_CATALOG_PUBLIC_KEY_PEM,
  keyId = SERVICE_CATALOG_KEY_ID,
} = {}) {
  const cache = readServiceCatalogCache(dir);
  const keep = (reason, notice) => {
    // Ghi nhan lan kiem tra hong nhung giu nguyen catalog tot cuoi.
    if (cache) {
      try {
        writeJsonAtomic(path.join(dir, CACHE_FILE),
          { ...cache, checkedAtMs: nowMs, lastResult: reason });
      } catch { /* giu ban cu trong bo nho */ }
    }
    return { ok: false, reason, keptLastGood: Boolean(cache?.catalog),
      notice, status: serviceCatalogStatus(dir, { nowMs }) };
  };
  if (!force && cache?.checkedAtMs
      && nowMs - cache.checkedAtMs < SERVICE_CATALOG_REFRESH_MS) {
    return { ok: true, reason: 'CATALOG_FRESH', skipped: true,
      status: serviceCatalogStatus(dir, { nowMs }) };
  }
  for (const action of ['network', 'update']) {
    let perm;
    try { perm = checkPermission(permissionDir, action); }
    catch { perm = { allowed: false, reason: 'PERMISSION_ERROR' }; }
    if (!perm.allowed) {
      return keep(`CATALOG_${perm.reason}`,
        'Bạn đang tắt quyền mạng/cập nhật nên CAI không kiểm tra danh mục dịch vụ.');
    }
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  let text; let etag = null;
  try {
    const headers = { 'user-agent': 'cai-service-catalog' };
    if (cache?.etag) headers['if-none-match'] = cache.etag;
    const res = await fetchImpl(SERVICE_CATALOG_URL, {
      signal: ctrl.signal, redirect: 'error', headers,
    });
    if (res?.status === 304) {
      if (cache) {
        writeJsonAtomic(path.join(dir, CACHE_FILE),
          { ...cache, checkedAtMs: nowMs, lastResult: 'NOT_MODIFIED' });
      }
      return { ok: true, reason: 'CATALOG_NOT_MODIFIED',
        status: serviceCatalogStatus(dir, { nowMs }) };
    }
    if (!res?.ok) return keep(`CATALOG_HTTP_${res?.status ?? 'ERR'}`,
      'Chưa tải được danh mục dịch vụ, CAI giữ nguyên bản tốt gần nhất.');
    etag = res.headers?.get?.('etag') ?? null;
    text = await res.text();
  } catch (e) {
    return keep(e?.name === 'AbortError' ? 'CATALOG_TIMEOUT' : 'CATALOG_NETWORK',
      'Chưa tải được danh mục dịch vụ, CAI giữ nguyên bản tốt gần nhất.');
  } finally { clearTimeout(timer); }
  if (typeof text !== 'string'
      || Buffer.byteLength(text, 'utf8') > SERVICE_CATALOG_MAX_BYTES) {
    return keep('CATALOG_OVERSIZE',
      'Danh mục dịch vụ tải về không an toàn nên CAI giữ nguyên bản tốt gần nhất.');
  }
  let catalog;
  try { catalog = JSON.parse(text); } catch {
    return keep('CATALOG_PARSE',
      'Danh mục dịch vụ tải về không đọc được nên CAI giữ nguyên bản tốt gần nhất.');
  }
  const highestSeen = Math.max(cache?.catalog?.version ?? 0,
    cache?.highestSeenVersion ?? 0);
  const verdict = verifyServiceCatalog(catalog, {
    nowMs, highestSeenVersion: highestSeen, publicKeyPem, keyId,
  });
  if (!verdict.ok) {
    return keep(verdict.reason,
      'Danh mục dịch vụ mới chưa qua kiểm tra an toàn nên CAI giữ nguyên bản tốt gần nhất.');
  }
  const next = {
    catalog, etag, appliedAtMs: nowMs, checkedAtMs: nowMs,
    highestSeenVersion: Math.max(highestSeen, catalog.version),
    lastResult: 'APPLIED',
  };
  writeJsonAtomic(path.join(dir, CACHE_FILE), next);
  return { ok: true, reason: 'CATALOG_APPLIED', version: catalog.version,
    status: serviceCatalogStatus(dir, { nowMs }) };
}
