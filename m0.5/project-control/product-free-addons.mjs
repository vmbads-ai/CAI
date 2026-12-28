// WS1028: catalog addon dich vu mien phi khong dang ky (goi 1).
// Nguyen tac: muc gui du lieu ra ngoai tat mac dinh, bat khi can,
// chi du lieu cong khai, het luot/loi thi bao loi thuong, khong
// fallback tra phi. Muc tren may bat san. Candidate chi xem, deny an.
const V = '2026-12-28'; const R = '2027-01-27';
const e = (id, name, categoryVi, capabilityVi, o = {}) => ({
  id, name, categoryVi, capabilityVi, kind: o.kind ?? 'addon',
  signup: o.signup ?? 'none', card: o.card ?? false,
  costClass: o.costClass ?? 'FREE', dataLeavingVi: o.dataLeavingVi ?? 'Không có dữ liệu rời máy',
  limits: o.limits ?? null, sourceUrl: o.sourceUrl ?? null,
  verifiedAt: V, reviewAt: R, health: o.health ?? 'unknown',
  defaultOn: o.defaultOn ?? false, status: o.status ?? 'enabled',
  fallbackGroup: o.fallbackGroup ?? null, fallbackOrder: o.fallbackOrder ?? null,
  reasonVi: o.reasonVi ?? null, local: o.local ?? false,
});
export const FREE_ADDON_ENTRIES = [
  e('local-ocr', 'Đọc chữ trong ảnh/tài liệu trên máy', 'Trên máy', 'OCR ảnh và PDF scan ngay trên máy', { local: true, defaultOn: true, limits: 'Gói tải riêng, không tốn lượt' }),
  e('local-qr', 'Tạo mã QR trên máy', 'Tiện ích trên máy', 'Tạo nội dung mã QR, không gửi đi đâu', { local: true, defaultOn: true }),
  e('local-units', 'Đổi đơn vị trên máy', 'Tiện ích trên máy', 'Đổi độ dài, khối lượng, nhiệt độ, dung lượng', { local: true, defaultOn: true }),
  e('local-time', 'Giờ và ngày trên máy', 'Tiện ích trên máy', 'Đổi múi giờ, tính ngày', { local: true, defaultOn: true }),
  e('frankfurter', 'Frankfurter', 'Tiền & đơn vị', 'Tỷ giá tham khảo, không dùng giao dịch', { dataLeavingVi: 'Mã tiền tệ bạn tra', limits: 'Không key; dùng bản v2', sourceUrl: 'https://frankfurter.dev/', fallbackGroup: 'fx', fallbackOrder: 1 }),
  e('wikimedia', 'Wikipedia/Wikimedia', 'Đọc web & tra cứu', 'Tra bài viết và dữ liệu công khai', { dataLeavingVi: 'Từ khóa/tên bài công khai', sourceUrl: 'https://www.mediawiki.org/wiki/API:Main_page', fallbackGroup: 'lookup', fallbackOrder: 1 }),
  e('open-library', 'Open Library', 'Đọc web & tra cứu', 'Tra sách, tác giả, bìa sách', { dataLeavingVi: 'Tên sách/tác giả/ISBN công khai', sourceUrl: 'https://openlibrary.org/developers/api', fallbackGroup: 'books', fallbackOrder: 1 }),
  e('nager-date', 'Ngày lễ theo nước', 'Tin & dữ liệu công khai', 'Xem ngày lễ công khai theo nước/năm', { dataLeavingVi: 'Mã nước và năm', sourceUrl: 'https://date.nager.at/', fallbackGroup: 'holidays', fallbackOrder: 1 }),
  e('npm-registry', 'npm', 'Cho người làm phần mềm', 'Xem thông tin gói phần mềm công khai, không tự cài', { dataLeavingVi: 'Tên gói công khai', sourceUrl: 'https://github.com/npm/registry/blob/main/docs/REGISTRY-API.md', fallbackGroup: 'packages', fallbackOrder: 1 }),
  e('pypi', 'PyPI', 'Cho người làm phần mềm', 'Xem thông tin gói Python công khai, không tự cài', { dataLeavingVi: 'Tên gói công khai', sourceUrl: 'https://docs.pypi.org/api/', fallbackGroup: 'packages', fallbackOrder: 2 }),
  e('usgs-earthquake', 'USGS động đất', 'Tin & dữ liệu công khai', 'Xem dữ liệu động đất công khai', { status: 'candidate', dataLeavingVi: 'Không gửi nội dung của bạn', sourceUrl: 'https://earthquake.usgs.gov/fdsnws/event/1/', reasonVi: 'Chỉ để xem, chưa bật mặc định' }),
  e('met-norway', 'MET Norway', 'Thời tiết & nơi chốn', 'Dự báo thời tiết dự phòng', { status: 'candidate', dataLeavingVi: 'Tọa độ nơi bạn chọn', sourceUrl: 'https://api.met.no/weatherapi/locationforecast/2.0/documentation', fallbackGroup: 'weather', fallbackOrder: 2, reasonVi: 'Dự phòng cho Open-Meteo, chỉ xem' }),
];
// Xep lai muc cu theo phan bien Edison/Sunny: khong giu enabled theo thoi quen.
export const ADDON_RECLASSIFY = {
  'ai-horde-anonymous': { status: 'candidate', optIn: true, categoryVi: 'Viết & trò chuyện', dataLeavingVi: 'Nội dung bạn gửi có thể được máy tình nguyện xem', reasonVi: 'Chỉ dùng nội dung công khai, chưa tự bật' },
  'kilo-anonymous': { status: 'candidate', optIn: true, categoryVi: 'Viết & trò chuyện', dataLeavingVi: 'Nội dung bạn gửi có thể bị ghi lại', reasonVi: 'Chỉ dùng nội dung công khai, chưa tự bật' },
  'ovh-anonymous': { status: 'candidate', optIn: true, categoryVi: 'Viết & trò chuyện', dataLeavingVi: 'Nội dung bạn gửi rời máy', reasonVi: 'Chỉ dùng nội dung công khai, chưa tự bật' },
  'edge-tts': { status: 'candidate', optIn: true, categoryVi: 'Đọc thành tiếng', dataLeavingVi: 'Đoạn chữ đọc rời máy', reasonVi: 'Đường gọi chưa chính thức, ưu tiên giọng trên máy' },
  'gtts': { status: 'candidate', optIn: true, categoryVi: 'Đọc thành tiếng', dataLeavingVi: 'Đoạn chữ đọc rời máy', reasonVi: 'Đường gọi chưa chính thức, ưu tiên giọng trên máy' },
  'jina-reader': { categoryVi: 'Đọc web & tra cứu', dataLeavingVi: 'Địa chỉ trang công khai bạn mở', limits: '20 lượt/phút' },
  'mymemory': { categoryVi: 'Dịch', dataLeavingVi: 'Đoạn ngắn công khai bạn dịch', limits: 'Khoảng 5.000 ký tự/ngày, hết tự đổi tuyến' },
  'apertium': { status: 'candidate', optIn: true, categoryVi: 'Dịch', dataLeavingVi: 'Đoạn ngắn công khai bạn dịch', reasonVi: 'Tuyến dự phòng, cặp ngôn ngữ giới hạn' },
  'open-meteo': { categoryVi: 'Thời tiết & nơi chốn', dataLeavingVi: 'Tọa độ nơi bạn chọn', fallbackGroup: 'weather', fallbackOrder: 1 },
  'pollinations-image': { categoryVi: 'Ảnh', dataLeavingVi: 'Mô tả ảnh bạn nhập', limits: '1 ảnh/45 giây, tối đa 768×768' },
};
const CATEGORY_BY_KIND = { llm: 'Viết & trò chuyện', tts: 'Đọc thành tiếng', ocr: 'Ảnh & tài liệu', search: 'Đọc web & tra cứu', image: 'Ảnh', weather: 'Thời tiết & nơi chốn', translate: 'Dịch', 'web-read': 'Đọc web & tra cứu' };
// WS1028 du lieu hu/het han: muc ngoai may het han kiem chung
// (reviewAt/review_at da qua) tu ha chi xem, xet duyet lai moi
// nang, khong tu bat lai du nguoi dung tung bat. Muc tren may
// khong gui du lieu ra ngoai nen khong bi ha vi han nay.
export function isReviewExpired(sv, nowMs = Date.now()) {
  if (sv?.local) return false;
  const reviewAt = sv?.reviewAt ?? sv?.review_at ?? null;
  const ms = reviewAt ? Date.parse(reviewAt) : NaN;
  return Number.isFinite(ms) && ms <= nowMs;
}
export function decorateService(sv, userEnabled = [], nowMs = Date.now()) {
  const over = ADDON_RECLASSIFY[sv.id] ?? {};
  const reviewExpired = isReviewExpired({ ...sv, ...over }, nowMs);
  const status = reviewExpired ? 'candidate' : (over.status ?? sv.status);
  let state = sv.state;
  if (reviewExpired && state !== 'off-by-user' && state !== 'denied') {
    state = 'listed-only';
  } else if (state !== 'off-by-user' && state !== 'denied') {
    if (status === 'candidate') state = (over.optIn && userEnabled.includes(sv.id)) ? 'on' : over.optIn ? 'off-default' : 'listed-only';
    else if (sv.addon && !sv.local && !userEnabled.includes(sv.id)) state = 'off-default';
    else if (status === 'enabled') state = sv.state === 'blocked-hard-gate' ? state : 'on';
  }
  return { ...sv, ...over, status, state, enabled: state === 'on',
    categoryVi: over.categoryVi ?? sv.categoryVi ?? CATEGORY_BY_KIND[sv.kind] ?? (sv.signup && sv.signup !== 'none' ? 'Cần tài khoản của bạn' : 'Chỉ xem'),
    capabilityVi: sv.capabilityVi ?? null,
    dataLeavingVi: over.dataLeavingVi ?? sv.dataLeavingVi ?? (sv.signup && sv.signup !== 'none' ? 'Nội dung gửi tới dịch vụ của tài khoản bạn' : 'Nội dung cần xử lý rời máy'),
    verifiedAt: sv.verifiedAt ?? sv.verified_at ?? V,
    reviewAt: sv.reviewAt ?? sv.review_at ?? R, reviewExpired,
    reasonVi: reviewExpired
      ? 'Đã hết hạn kiểm chứng, tạm chỉ xem tới khi xét duyệt lại.'
      : (over.reasonVi ?? sv.reasonVi ?? null),
    health: reviewExpired ? 'review-expired' : (sv.health ?? 'unknown'),
    defaultOn: sv.defaultOn ?? false,
    local: sv.local ?? false, sourceUrl: sv.sourceUrl ?? null };
}
export function mergeAddonServices(catalogServices, userEnabled = [], nowMs = Date.now()) {
  const byId = new Map(catalogServices.map((s) => [s.id, s]));
  for (const a of FREE_ADDON_ENTRIES) {
    if (!byId.has(a.id)) byId.set(a.id, { ...a, addon: true, state: a.status === 'candidate' ? 'listed-only' : 'off-default' });
  }
  return [...byId.values()].map((s) => decorateService(s, userEnabled, nowMs))
    .filter((s) => s.state !== 'denied');
}
// Tien ich tren may
export function convertUnit(value, from, to) {
  const table = { m: ['length', 1], km: ['length', 1000], cm: ['length', 0.01], mi: ['length', 1609.344], kg: ['mass', 1], g: ['mass', 0.001], lb: ['mass', 0.45359237], l: ['volume', 1], ml: ['volume', 0.001] };
  if (from === 'c' || from === 'f') {
    if (!['c', 'f'].includes(to) || !Number.isFinite(value)) return null;
    return from === to ? value : from === 'c' ? value * 9 / 5 + 32 : (value - 32) * 5 / 9;
  }
  const a = table[from]; const b = table[to];
  if (!a || !b || a[0] !== b[0] || !Number.isFinite(value)) return null;
  return value * a[1] / b[1];
}
export function qrPayload(text) {
  const t = String(text ?? '').trim();
  if (!t || t.length > 1024) return { ok: false, reasonVi: 'Nội dung mã QR trống hoặc quá dài.' };
  return { ok: true, payload: t, local: true };
}
// Goi dich vu cong khai: allowlist host co dinh, timeout, tran dung luong.
const HOSTS = new Set(['api.frankfurter.dev', 'vi.wikipedia.org', 'en.wikipedia.org', 'openlibrary.org', 'date.nager.at', 'registry.npmjs.org', 'pypi.org', 'earthquake.usgs.gov', 'api.met.no']);
export async function fetchPublicAddon(url, { fetchImpl = fetch, timeoutMs = 8000, maxBytes = 262144 } = {}) {
  let u; try { u = new URL(url); } catch { return { ok: false, reasonVi: 'Địa chỉ dịch vụ không hợp lệ.' }; }
  if (u.protocol !== 'https:' || !HOSTS.has(u.hostname)) return { ok: false, reasonVi: 'Dịch vụ này chưa được phép gọi.' };
  try {
    const r = await fetchImpl(u, { signal: AbortSignal.timeout(timeoutMs), headers: { accept: 'application/json', 'user-agent': 'CAI/1.0 (noncommercial; public data)' }, redirect: 'error' });
    if (r.status === 429) return { ok: false, state: 'quota', reasonVi: 'Hết lượt hôm nay, thử lại sau.' };
    if (!r.ok) return { ok: false, state: 'error', reasonVi: 'Tạm không dùng được, thử lại sau.' };
    const text = await r.text();
    if (text.length > maxBytes) return { ok: false, reasonVi: 'Dữ liệu trả về quá lớn.' };
    return { ok: true, data: JSON.parse(text) };
  } catch { return { ok: false, state: 'error', reasonVi: 'Tạm không dùng được, thử lại sau.' }; }
}
const enc = encodeURIComponent;
export const ADDON_CALLS = {
  frankfurter: (o, f) => fetchPublicAddon(`https://api.frankfurter.dev/v2/rates?base=${enc(o.base ?? 'USD')}&quotes=${enc(o.quote ?? 'VND')}`, f),
  wikimedia: (o, f) => fetchPublicAddon(`https://${o.lang === 'en' ? 'en' : 'vi'}.wikipedia.org/w/api.php?action=query&prop=extracts&explaintext=1&format=json&titles=${enc(o.title ?? '')}`, f),
  'open-library': (o, f) => fetchPublicAddon(`https://openlibrary.org/search.json?limit=5&q=${enc(o.q ?? '')}`, f),
  'nager-date': (o, f) => fetchPublicAddon(`https://date.nager.at/api/v3/PublicHolidays/${Number(o.year) || new Date().getFullYear()}/${enc(String(o.country ?? 'VN').slice(0, 2).toUpperCase())}`, f),
  'npm-registry': (o, f) => fetchPublicAddon(`https://registry.npmjs.org/${enc(o.name ?? '')}/latest`, f),
  pypi: (o, f) => fetchPublicAddon(`https://pypi.org/pypi/${enc(o.name ?? '')}/json`, f),
};
