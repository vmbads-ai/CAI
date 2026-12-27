#!/usr/bin/env node
// WS884: tu dong hoa chuoi cap nhat neo census/hash moi phan viec.
// Truoc: sua tay 8 file (package.json dong test:mvp ~13KB, ws600/ws601
// files.delete, ws732 census, ws743/743a/744/745 neo SHA-256 day du),
// diff chuoi neo WS883 = 45.282 byte, lap 13 lan trong ngay 2026-12-25.
// Script chi lam dung cac sua co hoc do, fail-closed khi neo la:
// - file moi phai ton tai, duong dan tuong doi, khong phai file secret;
// - neo SHA chi cap nhat khi file dich nam trong tap file chuoi neo sua,
//   lech hash o file khac -> dung, khong tu sua (drift that can nguoi xem);
// - chay lai lan hai khong doi them (idempotent).
// Dung: npm run cai:cascade -- --add docs/WSxxx-EVIDENCE.md,m0.5/.../wsxxx.test.mjs \
//        --test m0.5/project-control/tests/wsxxx.test.mjs --note "WSxxx ... (2026-12-25)"
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const PC = 'm0.5/project-control';
const DELETE_FILES = [`${PC}/tests/ws600-owner-initial-commit-decision.test.mjs`,
  `${PC}/tests/ws601-post-initial-commit-invariants.test.mjs`];
const CENSUS_FILE = `${PC}/tests/ws732-repository-integrity.test.mjs`;
const ANCHOR_FILES = ['ws743-commit-review', 'ws743a-manifest-reconciliation',
  'ws744-commit-readiness', 'ws745-postcommit-integrity']
  .map((n) => `${PC}/tests/${n}.test.mjs`);
const INSERT_BEFORE = "  files.delete('docs/user/BETA-KIN-2-NGUOI.md');";
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

export function cascade(root, { add = [], testFile = null, note = '' } = {}) {
  const changed = new Set();
  const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
  const write = (rel, text) => { fs.writeFileSync(path.join(root, rel), text); changed.add(rel); };
  for (const rel of add) {
    if (!rel || rel.startsWith('/') || rel.split('/').includes('..') ||
        /(^|\/)\.env($|\.)|id_ed25519|\.pem$|\.key$/.test(rel)) {
      throw new Error(`CASCADE_BAD_ADD: ${rel}`);
    }
    if (!fs.existsSync(path.join(root, rel))) throw new Error(`CASCADE_ADD_MISSING: ${rel}`);
  }
  if (!note) throw new Error('CASCADE_NOTE_REQUIRED');
  // 1) ws600/ws601: dang ky file moi vao expectedManifest deletes.
  let inserted = 0;
  for (const rel of DELETE_FILES) {
    let text = read(rel);
    // WS967A: ws600/ws601 manifest lich su da dong bang fixture hash,
    // file moi o HEAD khong can dang ky delete nua.
    if (text.includes('BASELINE_TREE_SHA256')) continue;
    const missing = add.filter((f) => !text.includes(`files.delete('${f}')`));
    if (!missing.length) continue;
    if (!text.includes(INSERT_BEFORE) && text.includes("BASELINE_TREE_SHA256")) continue;
    if (!text.includes(INSERT_BEFORE)) throw new Error(`CASCADE_ANCHOR_MISSING: ${rel}`);
    text = text.replace(INSERT_BEFORE,
      missing.map((f) => `  files.delete('${f}');`).join('\n') + '\n' + INSERT_BEFORE);
    write(rel, text); inserted += missing.length;
  }
  // 2) package.json: them test moi vao cuoi test:mvp.
  if (testFile) {
    const pkg = read('package.json');
    if (!pkg.includes(testFile)) {
      const m = pkg.match(/"test:mvp": "([^"]*)"/);
      if (!m) throw new Error('CASCADE_TESTMVP_MISSING');
      write('package.json', pkg.replace(m[0], `"test:mvp": "${m[1]} ${testFile}"`));
    }
  }
  // 3) ws732: census = tracked hien tai + file moi chua vao index.
  let census = null;
  {
    const text = read(CENSUS_FILE);
    const m = text.match(/assert\.equal\(tracked\.length, (\d+), '[^']*'\);/);
    if (!m) throw new Error('CASCADE_CENSUS_MISSING');
    let tracked = null;
    try {
      tracked = execFileSync('git', ['ls-files'], { cwd: root, encoding: 'utf8' })
        .split('\n').filter(Boolean);
    } catch { /* fixture khong co git: dung so cu + so delete vua chen */ }
    census = tracked
      ? tracked.length + add.filter((f) => !tracked.includes(f)).length
      : Number(m[1]) + Math.ceil(inserted / DELETE_FILES.length);
    const line = `assert.equal(tracked.length, ${census}, '${census} tracked: ${note}');`;
    if (!text.includes(line)) write(CENSUS_FILE, text.replace(m[0], line));
  }
  // 4) Neo SHA-256 day du: lap den diem co dinh (sua ws743 doi hash
  //    ma ws743a/744/745 dang neo). Lech o file ngoai chuoi -> dung.
  const allowed = new Set(['package.json', CENSUS_FILE, ...DELETE_FILES, ...ANCHOR_FILES, ...add]);
  let anchorsUpdated = 0;
  for (let round = 0; round < 10; round++) {
    let dirty = false;
    for (const rel of ANCHOR_FILES) {
      const text = read(rel);
      const next = text.replace(
        /sha\(path\.join\((ROOT|PC), '([^']+)'\)\)\.startsWith\('([0-9a-f]{64})'\)/g,
        (whole, base, target, pinned) => {
          const targetRel = base === 'ROOT' ? target : `${PC}/${target}`;
          const actual = sha256(fs.readFileSync(path.join(root, targetRel)));
          if (actual === pinned) return whole;
          if (!allowed.has(targetRel)) throw new Error(`CASCADE_HASH_DRIFT: ${targetRel}`);
          anchorsUpdated++; dirty = true;
          return whole.replace(pinned, actual);
        });
      if (next !== text) write(rel, next);
    }
    if (!dirty) break;
    if (round === 9) throw new Error('CASCADE_NOT_CONVERGED');
  }
  return { ok: true, census, insertedDeletes: inserted, anchorsUpdated,
    changedFiles: [...changed].sort() };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const a = process.argv.slice(2);
  const get = (k) => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] : null; };
  try {
    const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
    const r = cascade(root, {
      add: (get('--add') || '').split(',').filter(Boolean),
      testFile: get('--test'), note: get('--note') || '',
    });
    console.log(JSON.stringify(r));
  } catch (e) { console.error(JSON.stringify({ ok: false, error: e.message })); process.exit(1); }
}
