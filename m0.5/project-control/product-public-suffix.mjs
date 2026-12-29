// WS1071: hau to cong cong day du (Public Suffix List) ngoai tuyen.
//
// Du lieu: danh sach Mozilla Public Suffix List tu publicsuffix.org,
// ghim ban/hash trong product-public-suffix-data.mjs, giay phep
// MPL-2.0 (xem THIRD-PARTY-NOTICES.md). Luc chay KHONG goi mang;
// cap nhat bang scripts/cai-update-public-suffix.mjs khi can.
//
// REUSE/EXTEND/NEW/DEFER: REUSE tap hau to pho bien cu (WS1068) khong
// du (thieu private nhu github.io, wildcard/exception, hau to hiem);
// them dependency ngoai (tldts/psl) bi loai vi nang + them chuoi cung
// ung; NEW module nho tu sinh du lieu nen gzip, nap luoi khi kiem mien
// lan dau, chi Node built-ins. DEFER cap nhat tu dong luc chay (mang
// + rui ro thay doi im lang) — cap nhat co kiem chung bang script.
import { gunzipSync } from 'node:zlib';
import { domainToASCII } from 'node:url';
import { PUBLIC_SUFFIX_DATA_B64, PUBLIC_SUFFIX_META } from './product-public-suffix-data.mjs';

export { PUBLIC_SUFFIX_META };

let rules = null; // nap luoi: chi giai nen/phan tich khi kiem mien lan dau
function loadRules() {
  if (rules) return rules;
  const text = gunzipSync(Buffer.from(PUBLIC_SUFFIX_DATA_B64, 'base64')).toString('utf8');
  const exact = new Set();
  const wildcard = new Set(); // luu phan sau "*.": "*.kawasaki.jp" -> "kawasaki.jp"
  const exception = new Set(); // luu khong dau "!": "!city.kawasaki.jp" -> "city.kawasaki.jp"
  for (const line of text.split('\n')) {
    if (!line) continue;
    if (line.startsWith('*.')) wildcard.add(line.slice(2));
    else if (line.startsWith('!')) exception.add(line.slice(1));
    else exact.add(line);
  }
  rules = { exact, wildcard, exception };
  return rules;
}

// Chuan hoa host: thuong, bo dau cham cuoi, IDN unicode -> punycode.
// Tra null neu khong phai host hop le.
export function normalizeHost(host) {
  let h = String(host ?? '').trim().toLowerCase();
  if (!h) return null;
  if (h.includes('://')) {
    try { h = new URL(h).hostname.toLowerCase(); } catch { return null; }
  }
  h = h.replace(/^\[(.*)\]$/, '$1').replace(/\.$/, '');
  if (!h || /[\s/@:?#[\]\\]/.test(h)) return null;
  if (h.includes(':')) return h; // IPv6
  const ascii = domainToASCII(h);
  if (!ascii) return null;
  const labels = ascii.split('.');
  if (labels.some((l) => !/^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/.test(l))) return null;
  return ascii;
}

const isIpv4 = (h) => /^\d{1,3}(\.\d{1,3}){3}$/.test(h);

// Hau to cong cong cua host (vd "co.uk", "github.io"), null neu host la
// IP/ten cuc bo 1 nhan (localhost) — khong co hau to cong cong.
export function publicSuffix(host) {
  const h = normalizeHost(host);
  if (!h || h.includes(':') || isIpv4(h)) return null;
  const labels = h.split('.');
  if (labels.length < 2) return null;
  const { exact, wildcard, exception } = loadRules();
  // Luat ngoai le thang tat ca: !city.kawasaki.jp -> hau to kawasaki.jp
  for (let i = 0; i < labels.length - 1; i += 1) {
    const cand = labels.slice(i).join('.');
    if (exception.has(cand)) return labels.slice(i + 1).join('.');
  }
  let best = null; // luat khop dai nhat (so nhan)
  for (let i = 0; i < labels.length; i += 1) {
    const cand = labels.slice(i).join('.');
    if (exact.has(cand)) { best = cand; break; } // i nho nhat = dai nhat
    // Wildcard *.x khop khi cand = <1 nhan>.x
    if (i + 1 < labels.length && wildcard.has(labels.slice(i + 1).join('.'))) {
      best = cand; break;
    }
  }
  // Khong luat nao khop: luat mac dinh "*" cua PSL, hau to la nhan cuoi.
  return best ?? labels[labels.length - 1];
}

// Mien dang ky duoc (eTLD+1): example.co.uk, foo.github.io.
// Tra null neu host chinh la hau to cong cong (co.uk, github.io) hoac
// khong hop le. IP/localhost tra nguyen host (trang cuc bo kiem thu).
export function registrableDomain(host) {
  const h = normalizeHost(host);
  if (!h) return null;
  if (h.includes(':') || isIpv4(h) || !h.includes('.')) return h;
  const suffix = publicSuffix(h);
  const labels = h.split('.');
  const suffixLabels = suffix ? suffix.split('.').length : 0;
  if (labels.length <= suffixLabels) return null;
  return labels.slice(-(suffixLabels + 1)).join('.');
}

// Cung mien dang ky that, fail-closed khi mot ben la hau to cong cong.
export function sameRegistrableDomain(a, b) {
  const ra = registrableDomain(a);
  const rb = registrableDomain(b);
  return ra !== null && rb !== null && ra === rb;
}
