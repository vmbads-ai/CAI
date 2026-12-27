import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const HQ = ['01-bat-dau-linux.png', '02-giao-viec-linux.png', '03-lich-su-linux.png',
  '04-viec-do-quyen-linux.png', '05-sap-xep-web-linux.png', '06-toi-bi-ket-linux.png',
  '07-tro-giup-kb-linux.png', '17-giao-viec-tu-do-linux.png', '18-giong-noi-linux.png',
  '20-may-cua-toi-linux.png', '22-sap-xep-file-web-linux.png',
  '23-tinh-cach-doi-ten-linux.png', 'bat-dau-linux.png'];

function pngSize(file) {
  const buf = fs.readFileSync(file);
  assert.equal(buf.subarray(1, 4).toString(), 'PNG', file);
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20), bytes: buf.length };
}

test('ws913 anh huong dan chup lai 2x tu giao dien that, rong >=2000px', () => {
  for (const name of HQ) {
    const { width, height, bytes } = pngSize(path.join(ROOT, 'docs/user/images', name));
    assert.ok(width >= 2000, `${name} width=${width}`);
    assert.ok(height >= 300, `${name} height=${height}`);
    assert.ok(bytes > 20000, `${name} bytes=${bytes}`);
  }
});

test('ws913 script chup anh HQ cach ly, khong secret/paid/model', () => {
  const src = fs.readFileSync(path.join(ROOT, 'scripts/cai-guide-images-hq.mjs'), 'utf8');
  assert.match(src, /deviceScaleFactor: 2/);
  assert.match(src, /127\.0\.0\.1/);
  assert.doesNotMatch(src, /api[_-]?key|Authorization|process\.env\.[A-Z_]*KEY/i);
});
