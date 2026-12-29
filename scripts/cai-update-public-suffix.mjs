// Cap nhat / canh han du lieu Public Suffix List (WS1071/WS1073) tu
// nguon chinh thuc duy nhat
// https://publicsuffix.org/list/public_suffix_list.dat
// (Mozilla, MPL-2.0). Chay tay khi can lam moi; luc chay CAI khong
// goi mang. Script fail-closed: thieu luat chuan/so luong bat thuong
// thi khong ghi de du lieu cu.
//
// Canh han (WS1073, EXTEND script nay, khong module moi):
//   node scripts/cai-update-public-suffix.mjs --check
// Kiem tuoi ban PSL tu metadata da ghi, KHONG mang, khong ghi file.
// Nguong 90 ngay: PSL Mozilla doi thuong xuyen (hau to moi/private
// doi chu), ban qua cu co the xep sai mien dang ky — ranh gioi an
// toan cua tu dang nhap/hop thu dang ky — nen can lam moi theo quy;
// 90 ngay du thua de khong canh bao lien tuc ma van bat kip thay doi.
// Ma thoat: 0 con han (PSL_OK; con <=14 ngay in them PSL_WARN),
// 1 qua han (PSL_STALE, can chay lai script cap nhat),
// 2 metadata thieu/hong hoac tham so sai (PSL_META_INVALID,
// fail-closed: khong coi la con han).
// Tham so kiem thu: --now=YYYY-MM-DD, --max-age-days=N, --data=<file>.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { domainToASCII } from 'node:url';
import { fileURLToPath, pathToFileURL } from 'node:url';

const SOURCE_URL = 'https://publicsuffix.org/list/public_suffix_list.dat';
const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)),
  '..', 'm0.5', 'project-control', 'product-public-suffix-data.mjs');
const REQUIRED = ['co.uk', 'com.vn', 'github.io', '*.kawasaki.jp', '!city.kawasaki.jp'];
const PSL_MAX_AGE_DAYS = 90;
const PSL_WARN_WITHIN_DAYS = 14;
const DAY_MS = 24 * 60 * 60 * 1000;

// Ngay YYYY-MM-DD hop le -> ms UTC nua dem, sai -> null (fail-closed,
// khong de Date tu sua ngay hong nhu 2026-02-31 thanh thang 3).
function parseDay(text) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(text ?? ''));
  if (!m) return null;
  const ms = Date.UTC(+m[1], +m[2] - 1, +m[3]);
  const d = new Date(ms);
  if (d.getUTCFullYear() !== +m[1] || d.getUTCMonth() !== +m[2] - 1
    || d.getUTCDate() !== +m[3]) return null;
  return ms;
}

// Xet metadata PSL: tra {ok, stale, ageDays, ...} hoac
// {ok:false, reason}. Thieu/hong bat ky truong nao deu khong ok.
function checkPublicSuffixMeta(meta, { nowMs, maxAgeDays }) {
  const bad = (reason) => ({ ok: false, stale: false, reason });
  if (!meta || typeof meta !== 'object') return bad('thieu PUBLIC_SUFFIX_META');
  if (meta.sourceUrl !== SOURCE_URL) return bad('sourceUrl khong phai nguon chinh thuc');
  if (meta.license !== 'MPL-2.0') return bad('license khong phai MPL-2.0');
  const versionDay = /^(\d{4}-\d{2}-\d{2})_/.exec(String(meta.version ?? ''))?.[1];
  const versionMs = parseDay(versionDay);
  if (versionMs === null) return bad('version khong co ngay hop le');
  if (!/^[0-9a-f]{40}$/.test(String(meta.commit ?? ''))) return bad('commit hong');
  if (!/^[0-9a-f]{64}$/.test(String(meta.sourceSha256 ?? ''))) return bad('sourceSha256 hong');
  if (!Number.isInteger(meta.ruleCount) || meta.ruleCount < 9000) {
    return bad('ruleCount bat thuong');
  }
  for (const field of ['wildcardCount', 'exceptionCount']) {
    if (!Number.isInteger(meta[field]) || meta[field] <= 0
      || meta[field] >= meta.ruleCount) return bad(`${field} bat thuong`);
  }
  const fetchedMs = parseDay(meta.fetchedAt);
  if (fetchedMs === null) return bad('fetchedAt khong hop le');
  if (fetchedMs < versionMs) return bad('fetchedAt truoc ngay ban PSL');
  if (versionMs > nowMs) return bad('ban PSL o tuong lai so voi ngay kiem');
  const ageDays = Math.floor((nowMs - versionMs) / DAY_MS);
  return {
    ok: true,
    stale: ageDays > maxAgeDays,
    warnSoon: !!(ageDays <= maxAgeDays && maxAgeDays - ageDays <= PSL_WARN_WITHIN_DAYS),
    ageDays,
    maxAgeDays,
    version: meta.version,
    fetchedAt: meta.fetchedAt,
    ruleCount: meta.ruleCount,
  };
}

async function runCheck(args) {
  let nowMs = parseDay(new Date().toISOString().slice(0, 10));
  let maxAgeDays = PSL_MAX_AGE_DAYS;
  let dataPath = OUT;
  for (const arg of args) {
    if (arg.startsWith('--now=')) {
      nowMs = parseDay(arg.slice('--now='.length));
      if (nowMs === null) throw new Error(`--now khong hop le: ${arg}`);
    } else if (arg.startsWith('--max-age-days=')) {
      maxAgeDays = Number(arg.slice('--max-age-days='.length));
      if (!Number.isInteger(maxAgeDays) || maxAgeDays < 1 || maxAgeDays > 3650) {
        throw new Error(`--max-age-days khong hop le: ${arg}`);
      }
    } else if (arg.startsWith('--data=')) {
      dataPath = path.resolve(arg.slice('--data='.length));
    } else {
      throw new Error(`tham so la: ${arg}`);
    }
  }
  let meta;
  try {
    ({ PUBLIC_SUFFIX_META: meta } = await import(pathToFileURL(dataPath).href));
  } catch (err) {
    console.error(`PSL_META_INVALID reason=khong nap duoc du lieu PSL (${err.code ?? err.message})`);
    return 2;
  }
  const result = checkPublicSuffixMeta(meta, { nowMs, maxAgeDays });
  if (!result.ok) {
    console.error(`PSL_META_INVALID reason=${result.reason}`);
    return 2;
  }
  const line = `version=${result.version} ageDays=${result.ageDays} `
    + `maxAgeDays=${result.maxAgeDays} fetchedAt=${result.fetchedAt} rules=${result.ruleCount}`;
  if (result.stale) {
    console.error(`PSL_STALE ${line} action=chay: node scripts/cai-update-public-suffix.mjs roi kiem lai --check`);
    return 1;
  }
  if (result.warnSoon) {
    console.error(`PSL_WARN sap qua han PSL ${line} action=len lich chay script cap nhat PSL`);
  }
  console.log(`PSL_OK ${line}`);
  return 0;
}

async function runUpdate() {
  const res = await fetch(SOURCE_URL);
  if (!res.ok) throw new Error(`tai PSL loi HTTP ${res.status}`);
  const raw = Buffer.from(await res.arrayBuffer());
  const text = raw.toString('utf8');
  const version = text.match(/^\/\/ VERSION: (.+)$/m)?.[1]?.trim();
  const commit = text.match(/^\/\/ COMMIT: ([0-9a-f]+)$/m)?.[1]?.trim();
  if (!version || !commit) throw new Error('PSL thieu VERSION/COMMIT, dung');
  if (!text.includes('BEGIN ICANN DOMAINS') || !text.includes('BEGIN PRIVATE DOMAINS')) {
    throw new Error('PSL thieu muc ICANN/PRIVATE, dung');
  }
  const rules = new Set();
  for (const line of text.split('\n')) {
    const rule = line.trim();
    if (!rule || rule.startsWith('//')) continue;
    const prefix = rule.startsWith('*.') ? '*.' : rule.startsWith('!') ? '!' : '';
    const body = rule.slice(prefix.length);
    const ascii = domainToASCII(body.toLowerCase());
    if (!ascii || ascii.split('.').some((l) => !/^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/.test(l))) {
      throw new Error(`luat PSL khong hop le: ${rule}`);
    }
    rules.add(prefix + ascii);
  }
  const sorted = [...rules].sort();
  if (sorted.length < 9000) throw new Error(`PSL qua it luat: ${sorted.length}`);
  for (const need of REQUIRED) {
    if (!rules.has(need)) throw new Error(`PSL thieu luat chuan ${need}, dung`);
  }
  const payload = gzipSync(Buffer.from(sorted.join('\n'), 'utf8'), { level: 9 });
  const b64 = payload.toString('base64').replace(/(.{100})/g, '$1\n').trimEnd();
  const meta = {
    sourceUrl: SOURCE_URL,
    version,
    commit,
    sourceSha256: crypto.createHash('sha256').update(raw).digest('hex'),
    ruleCount: sorted.length,
    wildcardCount: sorted.filter((r) => r.startsWith('*.')).length,
    exceptionCount: sorted.filter((r) => r.startsWith('!')).length,
    fetchedAt: new Date().toISOString().slice(0, 10),
    license: 'MPL-2.0',
  };
  const body = `// Du lieu Public Suffix List sinh tu dong boi
// scripts/cai-update-public-suffix.mjs — dung sua tay.
// Nguon: ${SOURCE_URL} (Mozilla Public Suffix List, MPL-2.0;
// xem THIRD-PARTY-NOTICES.md). Ban ${version}, commit ${commit}.
// Gom ca muc ICANN va PRIVATE (vd github.io), IDN da doi punycode,
// nen gzip+base64, giai nen luoi khi kiem mien lan dau (WS1071).
export const PUBLIC_SUFFIX_META = ${JSON.stringify(meta, null, 2)};
export const PUBLIC_SUFFIX_DATA_B64 = \`
${b64}
\`.replace(/\\s+/g, '');
`;
  fs.writeFileSync(OUT, body);
  console.log(`PSL_OK version=${version} rules=${sorted.length} file=${body.length}B gzip=${payload.length}B`);
}

const argv = process.argv.slice(2);
if (argv[0] === '--check') {
  try {
    process.exitCode = await runCheck(argv.slice(1));
  } catch (err) {
    console.error(`PSL_META_INVALID reason=${err.message}`);
    process.exitCode = 2;
  }
} else if (argv.length === 0) {
  await runUpdate();
} else {
  console.error(`PSL_META_INVALID reason=tham so la: ${argv.join(' ')} (dung --check de canh han, khong tham so de cap nhat)`);
  process.exitCode = 2;
}
