// WS795: feature inventory — census muc dung/tham chieu/kich thuoc, advisory only.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { buildFeatureInventory, categoryOf } from '../../../scripts/cai-knowledge-governance.mjs';

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cai-ws795-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const write = (rel, text) => {
    const abs = path.join(dir, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, text);
  };
  write('m0.5/project-control/used.mjs', 'export const x = 1;\n');
  write('m0.5/project-control/orphan.mjs', 'export const y = 2;\n');
  write('m0.5/project-control/tests/ws1-used.test.mjs', "import '../used.mjs';\n");
  write('scripts/tool-a.mjs', 'console.log(1);\n');
  write('tools/tool-b.mjs', 'console.log(1);\n');
  write('reports/OLD-REPORT.md', '# lich su\n');
  spawnSync('git', ['init', '-q'], { cwd: dir });
  spawnSync('git', ['add', '-A'], { cwd: dir });
  return dir;
}

test('WS795 inventory: phan loai, tham chieu, unreferenced advisory, khong xoa', (t) => {
  const dir = fixture(t);
  const inv = buildFeatureInventory(dir);
  assert.equal(inv.tracked, 6);
  assert.equal(inv.categories['production-modules'].files, 2);
  assert.equal(inv.categories['production-modules'].referenced, 1);
  assert.equal(inv.categories['scripts/tools'].files, 2);
  assert.equal(inv.categories.reports.files, 1);
  const orphan = inv.unreferenced.find((u) => u.path.endsWith('orphan.mjs'));
  assert.ok(orphan, JSON.stringify(inv.unreferenced));
  assert.equal(orphan.recommendation, 'REVIEW_FREEZE_OR_MERGE');
  assert.match(inv.policy, /advisory_only_no_delete/);
  assert.ok(fs.existsSync(path.join(dir, 'm0.5/project-control/orphan.mjs')));
});

test('WS795 inventory: trung noi dung la MERGE_CANDIDATE, category scripts/tools', (t) => {
  const dir = fixture(t);
  const inv = buildFeatureInventory(dir);
  assert.equal(inv.duplicate_groups, 1);
  assert.deepEqual(inv.duplicates[0].paths, ['scripts/tool-a.mjs', 'tools/tool-b.mjs']);
  assert.equal(inv.duplicates[0].recommendation, 'MERGE_CANDIDATE');
  assert.equal(categoryOf('scripts/x.mjs'), 'scripts/tools');
  assert.equal(categoryOf('tools/y/z.mjs'), 'scripts/tools');
});
