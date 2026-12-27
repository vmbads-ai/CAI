// WS851: Ethan chot mo free tu do phi thuong mai, kinh doanh xin phep Ethan -> PolyForm Noncommercial 1.0.0.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

test('WS851 LICENSE PolyForm Noncommercial day du + NOTICE', () => {
  const lic = read('LICENSE');
  for (const s of ['PolyForm Noncommercial License 1.0.0', 'Noncommercial Purposes', 'Commercial use requires prior written permission from Ethan', 'Required Notice: Copyright (c) 2026 Ethan', 'No Liability']) {
    assert.ok(lic.includes(s), `LICENSE thieu ${s}`);
  }
  const notice = read('NOTICE');
  assert.ok(notice.includes('Copyright (c) 2026 Ethan'), 'NOTICE ghi chu so huu');
  assert.ok(notice.includes('PolyForm Noncommercial License 1.0.0'), 'NOTICE dan LICENSE');
  assert.ok(notice.includes('Commercial use requires prior written'), 'NOTICE ghi kinh doanh xin phep');
});

test('WS851 package + plugin cung PolyForm Noncommercial, plugin chi Node built-ins', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.license, 'PolyForm-Noncommercial-1.0.0');
  assert.equal(pkg.private, true, 'private chi chong dang nham npm');
  const pin = JSON.parse(read('vendor-model-fallback/plugin-pin.json'));
  assert.equal(pin.distribution, 'PolyForm-Noncommercial-1.0.0');
  for (const f of ['vendor-model-fallback/index.js', 'vendor-model-fallback/shared-model-core.mjs']) {
    const imports = [...read(f).matchAll(/^import[^'"]*['"]([^'"]+)['"]/gm)].map((m) => m[1]);
    assert.ok(imports.length > 0, `${f} co import`);
    assert.ok(imports.every((i) => i.startsWith('node:')), `${f} chi Node built-ins: ${imports.join(',')}`);
  }
});

test('WS851 third-party notices giu giay phep rieng', () => {
  const n = read('THIRD-PARTY-NOTICES.md');
  for (const s of ['playwright', 'Apache-2.0', 'GPL-3.0', 'CC BY 4.0', 'whisper.cpp', 'MIT', 'vendor-model-fallback']) {
    assert.ok(n.includes(s), `THIRD-PARTY thieu ${s}`);
  }
  assert.ok(!n.includes('chưa có file LICENSE'), 'khong con blocker LICENSE cu');
  assert.ok(read('README.md').includes('PolyForm Noncommercial License 1.0.0'), 'README ghi giay phep');
  assert.ok(read('README.md').includes('Kinh doanh phải xin phép Ethan'), 'README ghi kinh doanh xin phep');
});
