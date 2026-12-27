#!/usr/bin/env node
// Lam moi khoi trang thai dong trong docs/CAI-HANDOFF.md va quet secret.
// Khong doc/in key, khong goi mang. Dung: node scripts/cai-handoff-snapshot.mjs [--check]
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const file = join(root, 'docs', 'CAI-HANDOFF.md');
const checkOnly = process.argv.includes('--check');

const SECRET_PATTERNS = [
  /\bsk-[A-Za-z0-9_-]{16,}/,
  /\bgnk-[A-Za-z0-9_-]{8,}/,
  /\bste-[A-Za-z0-9_-]{8,}/,
  /\bBearer\s+[A-Za-z0-9._-]{16,}/,
  /\b[A-Z][A-Z0-9_]*_API_KEY\s*=\s*(?!<|\$)[^\s<]{8,}/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\bghp_[A-Za-z0-9]{20,}/,
  /\bgithub_pat_[A-Za-z0-9_]{20,}/,
];

function git(args) {
  try {
    return execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  } catch {
    return '';
  }
}

if (!existsSync(file)) {
  console.error('HANDOFF_MISSING docs/CAI-HANDOFF.md');
  process.exit(1);
}

let text = readFileSync(file, 'utf8');
for (const pattern of SECRET_PATTERNS) {
  if (pattern.test(text)) {
    console.error(`HANDOFF_SECRET_PATTERN ${pattern.source}`);
    process.exit(1);
  }
}
if (checkOnly) {
  console.log('HANDOFF_OK secret-scan sach');
  process.exit(0);
}

const now = new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' }).slice(0, 16);
// Uu tien origin/master: 'master' local co the cu hoac trung ten tag cu.
const masterRef = git(['rev-parse', '--verify', '-q', 'origin/master']) ? 'origin/master' : 'master';
const master = git(['rev-parse', '--short', masterRef]) || git(['rev-parse', '--short', 'HEAD']);
const subject = git(['log', '-1', '--format=%s', masterRef]);
const branches = git(['for-each-ref', '--sort=-committerdate', '--format=%(refname:short) %(objectname:short)', 'refs/remotes/origin/cai'])
  .split('\n')
  .filter(Boolean)
  .slice(0, 12);

const block = [
  '<!-- CAI-HANDOFF-DYNAMIC:START -->',
  `- Ảnh chụp lúc: ${now} +07 (Asia/Ho_Chi_Minh)`,
  `- Master: \`${master}\`${subject ? ` (${subject})` : ''}`,
  '- Nhánh `cai/*` trên origin (12 nhánh mới nhất):',
  ...branches.map((b) => `  - \`${b.replace('origin/', '')}\``),
  '<!-- CAI-HANDOFF-DYNAMIC:END -->',
].join('\n');

const re = /<!-- CAI-HANDOFF-DYNAMIC:START -->[\s\S]*?<!-- CAI-HANDOFF-DYNAMIC:END -->/;
if (!re.test(text)) {
  console.error('HANDOFF_DYNAMIC_BLOCK_MISSING');
  process.exit(1);
}
text = text.replace(re, block);
for (const pattern of SECRET_PATTERNS) {
  if (pattern.test(text)) {
    console.error(`HANDOFF_SECRET_PATTERN ${pattern.source}`);
    process.exit(1);
  }
}
writeFileSync(file, text);
console.log(`HANDOFF_UPDATED master=${master} branches=${branches.length} secret-scan sach`);
