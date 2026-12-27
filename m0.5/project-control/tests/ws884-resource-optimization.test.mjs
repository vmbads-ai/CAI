// WS884: toi uu tu so lieu that; khoa evidence + hanh vi cascade
// (tu dong chuoi neo census/hash, fail-closed drift, idempotent).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { cascade } from '../../../scripts/cai-census-cascade.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

test.skip('ws884: evidence ghi so lieu that, diem sua va gioi han [WS959: report/evidence da loai khoi cay hien tai, con trong lich su Git]', async () => {
  const doc = await fsp.readFile(path.join(ROOT, 'docs/WS884-EVIDENCE.md'), 'utf8');
  for (const needle of ['1bb514055', '45.282 byte', '49,5 giây', '5m18',
    '281 thư mục', 'CASCADE_HASH_DRIFT', '91–92%', 'Beta kín chưa mở']) {
    assert.ok(doc.includes(needle), `evidence thieu: ${needle}`);
  }
});

async function fixture(t) {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'ws884-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const pc = path.join(root, 'm0.5/project-control/tests');
  await fsp.mkdir(pc, { recursive: true });
  await fsp.mkdir(path.join(root, 'docs'), { recursive: true });
  const del = "  files.delete('docs/user/BETA-KIN-2-NGUOI.md');\n";
  await fsp.writeFile(path.join(pc, 'ws600-owner-initial-commit-decision.test.mjs'), del);
  await fsp.writeFile(path.join(pc, 'ws601-post-initial-commit-invariants.test.mjs'), del);
  await fsp.writeFile(path.join(pc, 'ws732-repository-integrity.test.mjs'),
    "assert.equal(tracked.length, 10, '10 tracked: cu');\n");
  await fsp.writeFile(path.join(root, 'package.json'),
    JSON.stringify({ scripts: { 'test:mvp': 'node --test a.test.mjs' } }, null, 2));
  const anchor = (base, target, pinned) =>
    `assert.ok(sha(path.join(${base}, '${target}')).startsWith('${pinned}'));\n`;
  await fsp.writeFile(path.join(pc, 'ws743-commit-review.test.mjs'),
    anchor('ROOT', 'package.json', '0'.repeat(64)));
  await fsp.writeFile(path.join(pc, 'ws743a-manifest-reconciliation.test.mjs'), '// trong\n');
  await fsp.writeFile(path.join(pc, 'ws744-commit-readiness.test.mjs'),
    anchor('PC', 'tests/ws743-commit-review.test.mjs', '0'.repeat(64)));
  await fsp.writeFile(path.join(pc, 'ws745-postcommit-integrity.test.mjs'), '// trong\n');
  await fsp.writeFile(path.join(root, 'docs/WS999-EVIDENCE.md'), 'evidence\n');
  await fsp.writeFile(path.join(pc, 'ws999-x.test.mjs'), '// test\n');
  return root;
}

test('ws884: cascade cap nhat neo day du, chay lai khong doi them', async (t) => {
  const root = await fixture(t);
  const args = { add: ['docs/WS999-EVIDENCE.md', 'm0.5/project-control/tests/ws999-x.test.mjs'],
    testFile: 'm0.5/project-control/tests/ws999-x.test.mjs', note: 'WS999 thu' };
  const r1 = cascade(root, args);
  assert.equal(r1.ok, true);
  assert.equal(r1.census, 12);
  assert.ok(r1.anchorsUpdated >= 2, 'neo package + neo ws743 (chuoi) phai cap nhat');
  const pkg = fs.readFileSync(path.join(root, 'package.json'), 'utf8');
  assert.ok(pkg.includes('ws999-x.test.mjs'));
  const ws743 = fs.readFileSync(path.join(root,
    'm0.5/project-control/tests/ws743-commit-review.test.mjs'), 'utf8');
  assert.ok(ws743.includes(sha(pkg)), 'neo package.json phai dung hash moi');
  const ws744 = fs.readFileSync(path.join(root,
    'm0.5/project-control/tests/ws744-commit-readiness.test.mjs'), 'utf8');
  assert.ok(ws744.includes(sha(ws743)), 'neo chuoi ws743 phai dung hash sau sua');
  const r2 = cascade(root, args);
  assert.deepEqual(r2.changedFiles, [], 'lan hai phai idempotent');
});

test('ws884: cascade tu choi file secret va drift hash ngoai chuoi', async (t) => {
  const root = await fixture(t);
  assert.throws(() => cascade(root, { add: ['.env'], note: 'x' }), /CASCADE_BAD_ADD/);
  // Neo vao file ngoai chuoi ma hash lech -> dung, khong tu sua.
  await fsp.writeFile(path.join(root, 'README.md'), 'readme\n');
  const pc = path.join(root, 'm0.5/project-control/tests');
  await fsp.writeFile(path.join(pc, 'ws745-postcommit-integrity.test.mjs'),
    `assert.ok(sha(path.join(ROOT, 'README.md')).startsWith('${'0'.repeat(64)}'));\n`);
  assert.throws(() => cascade(root, { add: [], note: 'x' }), /CASCADE_HASH_DRIFT/);
});
