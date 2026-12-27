// WS852: tong ket giua 24h + audit khoang trong pham vi A.
// P1 da sua: test ws850 thieu khoi suite test:mvp (CI khong chay hoi quy),
// Master/KB thieu WS835/839/840/841/842/843/845/850/851, nhan Master
// WS834 ghi nham WS835, package main tro file khong ton tai.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

test('WS852 suite test:mvp gom ws850 + ws852, khong trung file', () => {
  const suite = JSON.parse(read('package.json')).scripts['test:mvp'];
  for (const f of ['ws850-voice-noise-speaker.test.mjs', 'ws852-midplan-audit.test.mjs',
    'ws849-monitor-fast-boot-machine-cache.test.mjs', 'ws851-open-license.test.mjs']) {
    assert.ok(suite.includes(f), `suite thieu ${f}`);
  }
  const files = suite.match(/tests\/[\w.-]+\.test\.mjs/g) ?? [];
  assert.equal(new Set(files).size, files.length, 'suite khong trung file');
  assert.ok(files.length >= 200, `suite >=200 file, co ${files.length}`);
});

test('WS852 package khong con main tro file khong ton tai, license giu nguyen', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.ok(!pkg.main || fs.existsSync(path.join(ROOT, pkg.main)), `main phai ton tai: ${pkg.main}`);
  assert.equal(pkg.license, 'PolyForm-Noncommercial-1.0.0');
  assert.equal(pkg.private, true);
});

test('WS852 Master + KB14 bao phu WS829-852, nhan WS834 dung', () => {
  const master = read('m0.5/docs/ARCHITECTURE-MASTER.md');
  const kb = read('reports/CAI-KNOWLEDGE-BASE/14-CURRENT-READINESS.md');
  for (let n = 829; n <= 852; n++) {
    assert.ok(master.includes(`WS${n}`), `Master thieu WS${n}`);
    assert.ok(kb.includes(`WS${n}`), `KB14 thieu WS${n}`);
    // WS959: docs/WS*-EVIDENCE.md da loai khoi cay, con trong lich su Git.
  }
  assert.ok(master.includes('Giọng nói native Linux đo thật (WS834)'), 'nhan WS834 dung');
  assert.ok(!master.includes('Giọng nói native Linux đo thật (WS835)'), 'khong con nhan nham WS835');
});

test.skip('WS852 evidence co bang tong ket, phan tram tach, blocker, ke hoach [WS959: report/evidence da loai khoi cay hien tai, con trong lich su Git]', () => {
  const ev = read('docs/WS852-EVIDENCE.md');
  for (const s of ['WS829', 'WS851', 'PR73', 'PR102', '91-92', '87%', 'WS831',
    'chưa người thử thật', 'Kế hoạch', 'ws850']) {
    assert.ok(ev.includes(s), `evidence thieu ${s}`);
  }
});

test('WS852 link tuong doi docs/user + README khong hong', () => {
  const files = fs.readdirSync(path.join(ROOT, 'docs/user'))
    .filter((f) => f.endsWith('.md')).map((f) => `docs/user/${f}`).concat('README.md');
  const broken = [];
  for (const f of files) {
    for (const m of read(f).matchAll(/\]\(([^)]+)\)/g)) {
      const t = m[1];
      if (/^(https?:|#|mailto:)/.test(t)) continue;
      const p = t.split('#')[0];
      if (p && !fs.existsSync(path.join(ROOT, path.dirname(f), p))) broken.push(`${f} -> ${t}`);
    }
  }
  assert.deepEqual(broken, [], `link hong: ${broken.join('; ')}`);
});
