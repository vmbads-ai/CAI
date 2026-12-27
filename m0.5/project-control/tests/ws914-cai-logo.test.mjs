// WS914: logo CAI chat luong cao dua vao san pham (README/huong dan/tien ich).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const pngSize = (p) => {
  const b = fs.readFileSync(path.join(ROOT, p));
  assert.equal(b.subarray(1, 4).toString(), 'PNG');
  return [b.readUInt32BE(16), b.readUInt32BE(20)];
};

test('WS914 logo SVG vector sach, co aria-label va mau thuong hieu', () => {
  const svg = read('docs/user/images/cai-logo.svg');
  assert.match(svg, /viewBox="0 0 1024 1024"/);
  assert.match(svg, /aria-label="Logo CAI/);
  assert.match(svg, /#2ee6a8/i);
  assert.match(svg, /#ffc24b/i);
  assert.ok(!/<script|href=/.test(svg), 'SVG logo khong script/link ngoai');
});

test('WS914 PNG logo/icon dung kich thuoc', () => {
  for (const s of [16, 32, 48, 128]) {
    assert.deepEqual(pngSize(`tools/cai-browser-extension/icon${s}.png`), [s, s]);
  }
});

test('WS914 logo gan vao README, huong dan, popup va manifest tien ich', () => {
  assert.match(read('README.md'), /cai-logo\.svg" alt="Logo CAI"/);
  assert.ok(read('docs/user/HUONG-DAN-BAT-DAU.md').includes('images/cai-logo.svg'));
  assert.match(read('tools/cai-browser-extension/popup.html'), /icon128\.png" alt="Logo CAI"/);
  const manifest = JSON.parse(read('tools/cai-browser-extension/manifest.json'));
  assert.equal(manifest.icons['128'], 'icon128.png');
  assert.equal(manifest.icons['48'], 'icon48.png');
  assert.equal(manifest.action.default_icon, 'icon128.png');
  assert.deepEqual(manifest.permissions, []);
});
