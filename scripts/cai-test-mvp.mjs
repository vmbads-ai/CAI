#!/usr/bin/env node
// WS1018: bo chay test:mvp co dieu kien cho test rieng tu.
//
// Van de: danh sach test:mvp trong package.json dung chung cho cay rieng tu
// va ban cong khai. Test cua tinh nang rieng tu (khong cong khai) van nam
// trong danh sach, nen tren ban cong khai `node --test` dung ngay vi thieu
// file, du tinh nang do co y khong duoc dua len cong khai.
//
// Co che tong quat, khong xanh gia:
// - Test co mat: bat buoc chay, khong co duong bo qua.
// - Test vang mat va da dang ky rieng tu o duoi, dong thoi khong con dau
//   hieu nao cua tinh nang trong cay: bo qua kem ly do in ro ra man hinh.
// - Test vang mat nhung tinh nang van con dau hieu trong cay: LOI, dung
//   ngay (thieu test that, khong duoc bo qua).
// - Test vang mat va khong dang ky rieng tu: LOI, dung ngay.
// Them test rieng tu moi chi can them mot muc vao PRIVATE_ONLY_TESTS kem
// dau hieu tinh nang va ly do; khong sua danh sach theo tung ban cay.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const PRIVATE_ONLY_TESTS = [
  {
    test: 'm0.5/project-control/tests/ws971-shared-memory.test.mjs',
    markers: [
      'docs/shared-memory',
      'tools/shared-memory',
      'cloudflare/shared-memory-gateway',
      'docs/WS971-EVIDENCE.md',
    ],
    reason: 'shared-memory WS971 la tinh nang rieng tu, khong cong khai tren ban cong khai',
  },
];

// WS1020: duong dan rieng tu suy ra tu cung so tren (test + dau hieu tinh
// nang). Dong goi chia se (cai-beta-freeze.mjs) dung chung danh sach nay de
// loai tru, khong tao so thu hai lech nhau.
export const PRIVATE_ONLY_PATHS = PRIVATE_ONLY_TESTS.flatMap((x) => [x.test, ...x.markers]);

export function isPrivateOnlyPath(rel) {
  return PRIVATE_ONLY_PATHS.some((p) => rel === p || rel.startsWith(`${p}/`));
}

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Lap ke hoach chay: tra ve { run, skipped, errors }.
// exists(relPath) cho phep test don vi dung cay gia, khong dung dia that.
export function planTestRun(entries, exists = (rel) => fs.existsSync(path.join(ROOT, rel))) {
  const run = [];
  const skipped = [];
  const errors = [];
  for (const entry of entries) {
    if (exists(entry)) {
      run.push(entry);
      continue;
    }
    const registered = PRIVATE_ONLY_TESTS.find((x) => x.test === entry);
    if (!registered) {
      errors.push(`REGISTERED_TEST_MISSING: ${entry} (khong dang ky rieng tu, thieu file la loi that)`);
      continue;
    }
    const presentMarkers = registered.markers.filter((m) => exists(m));
    if (presentMarkers.length) {
      errors.push(
        `PRIVATE_ONLY_TEST_MISSING_BUT_FEATURE_PRESENT: ${entry} vang mat nhung tinh nang con dau hieu (${presentMarkers.join(', ')}); bat buoc co test, khong bo qua`,
      );
      continue;
    }
    skipped.push({ test: entry, reason: registered.reason });
  }
  return { run, skipped, errors };
}

function main(argv) {
  const planOnly = argv[0] === '--plan';
  const entries = planOnly ? argv.slice(1) : argv;
  if (!entries.length || entries.some((e) => e.startsWith('--'))) {
    console.error('CAI_TEST_MVP_USAGE: node scripts/cai-test-mvp.mjs [--plan] <test-file...>');
    return 2;
  }
  const plan = planTestRun(entries);
  for (const s of plan.skipped) {
    console.log(`WS1018 SKIP private-only test absent on this tree: ${s.test} (${s.reason})`);
  }
  if (plan.errors.length) {
    for (const e of plan.errors) console.error(`WS1018 ERROR ${e}`);
    return 2;
  }
  if (planOnly) {
    console.log(JSON.stringify({ run: plan.run.length, skipped: plan.skipped, errors: [] }));
    return 0;
  }
  const child = spawnSync(process.execPath, ['--test', ...plan.run], {
    cwd: ROOT,
    stdio: 'inherit',
  });
  if (plan.skipped.length) {
    console.log(
      `WS1018 SUMMARY: ${plan.skipped.length} private-only test skipped with reason above; ${plan.run.length} test files ran`,
    );
  }
  if (child.error) {
    console.error(`WS1018 ERROR spawn failed: ${child.error.message}`);
    return 2;
  }
  if (child.signal) {
    console.error(`WS1018 ERROR test runner stopped by signal ${child.signal}`);
    return 2;
  }
  return child.status ?? 2;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exit(main(process.argv.slice(2)));
}
