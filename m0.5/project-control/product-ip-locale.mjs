// WS1002: doan quoc gia/mui gio/ngon ngu mac dinh theo IP qua ip-api.com
// (khong key, tran 45 luot/phut). Chi la mac dinh sua duoc: nguoi dung tat
// hoac sua tay bat cu luc nao, sua tay khong bi do lai ghi de. Ban mien phi
// khong co HTTPS nen TUYET DOI khong dung ket qua cho quyet dinh bao mat,
// quyen, thanh toan hay khoa dich vu. Khong luu dia chi IP.
import fs from 'node:fs';
import path from 'node:path';

export const IP_LOCALE_CACHE_MS = 24 * 60 * 60 * 1000;
export const IP_LOCALE_MIN_INTERVAL_MS = 60 * 1000;
const ENDPOINT = 'http://ip-api.com/json/?fields=status,message,country,countryCode,timezone';

// Ngon ngu pho bien theo ma quoc gia; khong ro thi de trong, khong doan bua.
const LANGUAGE_BY_COUNTRY = {
  VN: 'vi', US: 'en', GB: 'en', AU: 'en', CA: 'en', JP: 'ja', KR: 'ko',
  CN: 'zh', TW: 'zh', HK: 'zh', TH: 'th', ID: 'id', MY: 'ms', PH: 'en',
  SG: 'en', IN: 'en', FR: 'fr', DE: 'de', ES: 'es', IT: 'it', PT: 'pt',
  BR: 'pt', RU: 'ru', NL: 'nl', PL: 'pl', TR: 'tr', SA: 'ar', AE: 'ar',
};

export function deriveLanguage(countryCode) {
  return LANGUAGE_BY_COUNTRY[String(countryCode ?? '').toUpperCase()] ?? '';
}

export function ipLocaleConfigFile(home) {
  return path.join(home, '.local', 'share', 'cai', 'ip-locale.json');
}

const cleanText = (v, n) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, n);

export function validateIpLocaleFields(input = {}) {
  const country = cleanText(input.country, 80);
  const countryCode = cleanText(input.countryCode, 2).toUpperCase();
  const timezone = cleanText(input.timezone, 64);
  const language = cleanText(input.language, 8).toLowerCase();
  if (countryCode && !/^[A-Z]{2}$/.test(countryCode)) throw new Error('Mã quốc gia chưa đúng');
  if (timezone) {
    try { new Intl.DateTimeFormat('en', { timeZone: timezone }); }
    catch { throw new Error('Múi giờ chưa đúng'); }
  }
  if (language && !/^[a-z]{2,3}(-[a-z]{2})?$/.test(language)) throw new Error('Ngôn ngữ chưa đúng');
  return { country, countryCode, timezone, language };
}

export function loadIpLocale(home) {
  try {
    const raw = JSON.parse(fs.readFileSync(ipLocaleConfigFile(home), 'utf8'));
    const fields = validateIpLocaleFields(raw);
    return {
      enabled: raw?.enabled !== false,
      manual: raw?.manual === true,
      ...fields,
      language: fields.language || deriveLanguage(fields.countryCode),
      source: raw?.manual === true ? 'manual' : (fields.country || fields.timezone ? 'ip-api' : 'none'),
      updatedAt: typeof raw?.updatedAt === 'string' ? raw.updatedAt : '',
      lastAttemptAt: typeof raw?.lastAttemptAt === 'string' ? raw.lastAttemptAt : '',
    };
  } catch {
    return { enabled: true, manual: false, country: '', countryCode: '', timezone: '', language: '', source: 'none', updatedAt: '', lastAttemptAt: '' };
  }
}

function writeIpLocale(home, cfg) {
  const file = ipLocaleConfigFile(home);
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = file + '.tmp';
  // Chi ghi truong cho phep; khong bao gio ghi IP/query tu ip-api.
  const { enabled, manual, country, countryCode, timezone, language, updatedAt, lastAttemptAt } = cfg;
  fs.writeFileSync(tmp, JSON.stringify({ enabled, manual, country, countryCode, timezone, language, updatedAt, lastAttemptAt }, null, 2) + '\n', { mode: 0o600 });
  fs.renameSync(tmp, file);
  try { fs.chmodSync(file, 0o600); } catch { /* fs khong ho tro quyen */ }
  return loadIpLocale(home);
}

export function saveIpLocaleSettings(home, { enabled, manualFields, resetManual } = {}) {
  const cur = loadIpLocale(home);
  const next = { ...cur, enabled: enabled === undefined ? cur.enabled : enabled === true };
  if (resetManual === true) {
    next.manual = false;
  } else if (manualFields && typeof manualFields === 'object') {
    Object.assign(next, validateIpLocaleFields({ ...cur, ...manualFields }));
    if (!next.language) next.language = deriveLanguage(next.countryCode);
    next.manual = true;
    next.updatedAt = new Date().toISOString();
  }
  return writeIpLocale(home, next);
}

export async function refreshIpLocale(home, { fetchImpl = globalThis.fetch, now = Date.now(), force = false } = {}) {
  const cur = loadIpLocale(home);
  if (!cur.enabled) return { ...ipLocaleStatus(home), ok: false, reason: 'disabled' };
  if (cur.manual) return { ...ipLocaleStatus(home), ok: false, reason: 'manual' };
  const updatedMs = Date.parse(cur.updatedAt || '');
  if (!force && Number.isFinite(updatedMs) && now - updatedMs < IP_LOCALE_CACHE_MS && (cur.country || cur.timezone)) {
    return { ok: true, reason: 'cache', ...ipLocaleStatus(home) };
  }
  const attemptMs = Date.parse(cur.lastAttemptAt || '');
  if (!force && Number.isFinite(attemptMs) && now - attemptMs < IP_LOCALE_MIN_INTERVAL_MS) {
    return { ...ipLocaleStatus(home), ok: false, reason: 'too-soon' };
  }
  const attempted = { ...cur, lastAttemptAt: new Date(now).toISOString() };
  try {
    const res = await fetchImpl(ENDPOINT, {
      headers: { accept: 'application/json' },
      signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(4000) : undefined,
    });
    if (!res || res.ok === false) throw new Error('ip-api lỗi');
    const data = await res.json();
    if (data?.status !== 'success') throw new Error('ip-api không trả kết quả');
    const fields = validateIpLocaleFields(data);
    if (!fields.country && !fields.timezone) throw new Error('ip-api rỗng');
    const saved = writeIpLocale(home, {
      ...attempted, ...fields,
      language: deriveLanguage(fields.countryCode),
      manual: false,
      updatedAt: new Date(now).toISOString(),
    });
    return { ok: true, reason: 'fetched', ...statusOf(saved) };
  } catch {
    // Loi mang: giu nguyen mac dinh cu, chi ghi moc thu de khong goi lien tuc.
    writeIpLocale(home, attempted);
    return { ...ipLocaleStatus(home), ok: false, reason: 'fetch-failed' };
  }
}

function statusOf(cfg) {
  const has = Boolean(cfg.country || cfg.timezone || cfg.language);
  return {
    ok: true,
    enabled: cfg.enabled,
    manual: cfg.manual,
    country: cfg.country,
    countryCode: cfg.countryCode,
    timezone: cfg.timezone,
    language: cfg.language,
    source: cfg.source,
    updatedAt: cfg.updatedAt,
    notice: !cfg.enabled
      ? 'Đang tắt đoán theo mạng. CAI không gọi ip-api.com; bạn vẫn sửa tay được.'
      : cfg.manual
        ? 'Đang dùng lựa chọn bạn sửa tay. CAI không tự ghi đè khi đo lại theo mạng.'
        : has
          ? `Mặc định hiện tại: ${cfg.country || cfg.countryCode || 'chưa rõ quốc gia'} · ${cfg.timezone || 'chưa rõ múi giờ'} · ${cfg.language || 'chưa rõ ngôn ngữ'}. Chỉ là mặc định sửa được, không dùng cho bảo mật.`
          : 'Chưa có mặc định theo mạng. Bấm Đo lại theo mạng, hoặc sửa tay bên dưới.',
  };
}

export function ipLocaleStatus(home) {
  return statusOf(loadIpLocale(home));
}
