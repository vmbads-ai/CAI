// WS1018: cong test rieng tu cho test:mvp dung chung hai cay.
// Kiem co che tong quat trong scripts/cai-test-mvp.mjs: test rieng tu vang
// mat tren ban cong khai thi bo qua kem ly do, tinh nang con dau hieu ma
// thieu test thi loi, test thuong thieu file thi loi, test co mat thi bat
// buoc chay. Khong chua noi dung tinh nang rieng tu.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { planTestRun, PRIVATE_ONLY_TESTS } from '../../../scripts/cai-test-mvp.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const WS971 = 'm0.5/project-control/tests/ws971-shared-memory.test.mjs';
const ORDINARY = 'm0.5/project-control/tests/ws1018-private-test-gate.test.mjs';

test('WS1018 dang ky rieng tu: moi muc co dau hieu tinh nang va ly do ro', () => {
  assert.ok(PRIVATE_ONLY_TESTS.length >= 1);
  for (const entry of PRIVATE_ONLY_TESTS) {
    assert.ok(entry.test.endsWith('.test.mjs'));
    assert.ok(entry.markers.length >= 1, `${entry.test} can dau hieu tinh nang`);
    assert.ok(entry.reason.length >= 20, `${entry.test} can ly do ro`);
  }
  assert.ok(PRIVATE_ONLY_TESTS.some((x) => x.test === WS971));
});

test('WS1018 ban cong khai: test rieng tu vang mat, khong dau hieu tinh nang -> bo qua kem ly do', () => {
  const exists = (rel) => rel === ORDINARY;
  const plan = planTestRun([ORDINARY, WS971], exists);
  assert.deepEqual(plan.run, [ORDINARY]);
  assert.equal(plan.errors.length, 0);
  assert.equal(plan.skipped.length, 1);
  assert.equal(plan.skipped[0].test, WS971);
  assert.match(plan.skipped[0].reason, /rieng tu/);
});

test('WS1018 cay rieng tu: test rieng tu co mat -> bat buoc chay, khong bo qua', () => {
  const exists = () => true;
  const plan = planTestRun([ORDINARY, WS971], exists);
  assert.deepEqual(plan.run, [ORDINARY, WS971]);
  assert.equal(plan.skipped.length, 0);
  assert.equal(plan.errors.length, 0);
});

test('WS1018 khong xanh gia: tinh nang con dau hieu ma thieu test -> loi', () => {
  const exists = (rel) => rel === 'tools/shared-memory' || rel === ORDINARY;
  const plan = planTestRun([ORDINARY, WS971], exists);
  assert.equal(plan.skipped.length, 0);
  assert.equal(plan.errors.length, 1);
  assert.match(plan.errors[0], /PRIVATE_ONLY_TEST_MISSING_BUT_FEATURE_PRESENT/);
});

test('WS1018 khong xanh gia: test thuong thieu file -> loi, khong bo qua', () => {
  const plan = planTestRun(['m0.5/project-control/tests/ws9999-khong-ton-tai.test.mjs'], () => false);
  assert.equal(plan.run.length, 0);
  assert.equal(plan.skipped.length, 0);
  assert.equal(plan.errors.length, 1);
  assert.match(plan.errors[0], /REGISTERED_TEST_MISSING/);
});

test('WS1018 cay that: ke hoach khong loi; ws971 chay neu co mat, bo qua kem ly do neu vang mat', () => {
  const plan = planTestRun([ORDINARY, WS971]);
  assert.deepEqual(plan.errors, []);
  assert.ok(plan.run.includes(ORDINARY));
  if (fs.existsSync(path.join(ROOT, WS971))) {
    assert.ok(plan.run.includes(WS971), 'cay rieng tu bat buoc chay ws971');
    assert.equal(plan.skipped.length, 0);
  } else {
    assert.ok(!plan.run.includes(WS971));
    assert.equal(plan.skipped.length, 1);
    assert.equal(plan.skipped[0].test, WS971);
  }
});

test('WS1018 package.json: test:mvp qua bo chay co dieu kien, van liet ke ws971 va ws1018', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.ok(pkg.scripts['test:mvp'].startsWith('node scripts/cai-test-mvp.mjs '));
  assert.match(pkg.scripts['test:mvp'], /ws971-shared-memory\.test\.mjs/);
  assert.match(pkg.scripts['test:mvp'], /ws1018-private-test-gate\.test\.mjs/);
});

test('WS1018 bo chay --plan tren cay that: ma thoat 0, in ly do bo qua neu vang mat', () => {
  const r = spawnSync(process.execPath, ['scripts/cai-test-mvp.mjs', '--plan', ORDINARY, WS971], {
    cwd: ROOT,
    encoding: 'utf8',
  });
  assert.equal(r.status, 0, r.stderr);
  if (!fs.existsSync(path.join(ROOT, WS971))) {
    assert.match(r.stdout, /WS1018 SKIP private-only test absent/);
    assert.match(r.stdout, /ws971-shared-memory/);
  }
});
