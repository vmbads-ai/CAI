// Cap nhat du lieu Public Suffix List (WS1071) tu nguon chinh thuc
// duy nhat https://publicsuffix.org/list/public_suffix_list.dat
// (Mozilla, MPL-2.0). Chay tay khi can lam moi; luc chay CAI khong
// goi mang. Script fail-closed: thieu luat chuan/so luong bat thuong
// thi khong ghi de du lieu cu.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { domainToASCII } from 'node:url';
import { fileURLToPath } from 'node:url';

const SOURCE_URL = 'https://publicsuffix.org/list/public_suffix_list.dat';
const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)),
  '..', 'm0.5', 'project-control', 'product-public-suffix-data.mjs');
const REQUIRED = ['co.uk', 'com.vn', 'github.io', '*.kawasaki.jp', '!city.kawasaki.jp'];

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
