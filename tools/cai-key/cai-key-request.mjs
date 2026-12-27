#!/usr/bin/env node
// WS861/WS865: yeu cau nhap mot hoac nhieu key — mot form tu hien tren may.
// Dung: node tools/cai-key/cai-key-request.mjs <provider...> [--wait giay]
//       node tools/cai-key/cai-key-request.mjs --providers a,b,c [--wait giay]
// Muse/CAI chay lenh nay qua SSH; agent trong phien Ethan bat mot form
// nhieu o an chu, hoac trang Bat dau hien form du phong. Lenh nay khong
// nhan/khong in key.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { deriveKeyProvider, requestKeyEntries, readKeyResult } from '../../m0.5/project-control/product-key-entry.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const dir = process.env.CAI_KEY_DIR || path.join(ROOT, '.cai-agy-bridge');
const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const waitSec = Math.min(900, Math.max(0, Number(opt('--wait')) || 0));
const optionValues = new Set(['--wait', '--label', '--env-var', '--env-file', '--providers']
  .map((name) => opt(name)).filter((value) => value !== undefined));
const providers = [
  ...args.filter((a) => !a.startsWith('--') && !optionValues.has(a)),
  ...(opt('--providers') ? opt('--providers').split(',') : []),
].flatMap((a) => a.split(',')).map((a) => a.trim()).filter(Boolean);

if (!providers.length || providers.some((provider) => !deriveKeyProvider(provider))) {
  console.error('Ten provider khong hop le: chu thuong/so/gach ngang, 2-32 ky tu. Nhieu provider cach nhau bang dau phay hoac khoang trang.');
  process.exit(2);
}
if (providers.length > 1 && (opt('--label') || opt('--env-var') || opt('--env-file'))) {
  console.error('--label/--env-var/--env-file chi dung khi nhap mot provider.');
  process.exit(2);
}

let req;
try {
  req = requestKeyEntries({
    dir,
    providers: providers.length === 1
      ? [{ provider: providers[0], label: opt('--label'), envVar: opt('--env-var'), envFile: opt('--env-file') }]
      : providers,
  });
} catch {
  console.error('Yeu cau nhap key khong hop le: toi da 20 provider, khong trung provider/file/bien moi truong.');
  process.exit(2);
}
console.log(`Da yeu cau nhap ${req.providers.length} key (${req.label}): mot form se hien tren may (hop thoai hoac trang Bat dau).`);
if (waitSec > 0) {
  const deadline = Date.now() + waitSec * 1000;
  const timer = setInterval(() => {
    const r = readKeyResult({ dir });
    if (r && r.id === req.id) {
      clearInterval(timer);
      if (r.status === 'saved') {
        const saved = r.providers.filter((x) => x.status === 'saved').map((x) => x.provider);
        const skipped = r.providers.filter((x) => x.status === 'skipped').map((x) => x.provider);
        console.log(`Da luu ${saved.length || req.providers.length} key local quyen 600${saved.length ? `: ${saved.join(', ')}` : ''}.${skipped.length ? ` Bo qua o trong: ${skipped.join(', ')}.` : ''}`);
      } else {
        console.log('Ethan da bo qua, khong luu gi.');
      }
      process.exit(r.status === 'saved' ? 0 : 1);
    }
    if (Date.now() > deadline) {
      clearInterval(timer);
      console.log('Chua nhap key trong thoi gian cho; yeu cau con han 15 phut.');
      process.exit(3);
    }
  }, 1000);
}
