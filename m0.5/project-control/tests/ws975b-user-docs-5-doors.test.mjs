// WS975-B: tai lieu nguoi dung gop 21 trang thanh 5 cua, link cu chuyen huong.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const U = path.join(ROOT, 'docs/user');
const MAP = {
  'BAT-DAU.md': ['HUONG-DAN-BAT-DAU.md','UNG-DUNG-CAI.md','GOI-CAI-GON.md','BETA-LINUX.md','BETA-KIN-2-NGUOI.md','KICH-BAN-BETA-KIN-15-PHUT.md','CAI-TREN-WINDOWS.md'],
  'TRO-CHUYEN-VA-NHIEM-VU.md': ['GIAO-VIEC-TU-DO.md','SAP-XEP-FILE-WEB.md','MAY-CUA-TOI.md','GIAN-DOAN-QUYEN.md'],
  'TRO-GIUP-MOT-CUA.md': ['TRO-GIUP-KB.md','TIM-TRO-GIUP-DE-TIEP-CAN.md','RUNBOOK-SU-CO.md','BETA-NOI-BO.md','AUDIT-CONG-BETA.md','QUYET-DINH-BETA-KIN.md'],
  'CAI-DAT-VA-NANG-CAO.md': ['GOI-CAI-TREN-LINUX.md','CAP-NHAT-QUAY-LUI.md','TINH-CACH-CA-KHIA-DOI-TEN.md'],
  'DOC-SACH-VA-GIONG.md': ['GIONG-NOI-TREN-MAY.md'],
};
const read = (p) => fs.readFileSync(p, 'utf8');
const slug = (s) => s.toLowerCase().trim()
  .replace(/[^\p{L}\p{N} _-]/gu, '').replace(/ /g, '-');
function anchorsOf(text) {
  const set = new Set(); const seen = {};
  for (const m of text.matchAll(/<a id="([^"]+)"/g)) set.add(m[1]);
  let fence = false;
  for (const line of text.split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) { fence = !fence; continue; }
    if (fence) continue;
    const h = line.match(/^#{1,6}\s+(.+?)\s*#*$/);
    if (!h) continue;
    const base = slug(h[1].replace(/\[([^\]]*)\]\([^)]*\)/g, '$1'));
    const n = seen[base] ?? 0; seen[base] = n + 1;
    set.add(n ? `${base}-${n}` : base);
  }
  return set;
}

test('ws975b: dung 5 cua + muc luc, 21 trang cu chuyen huong dung neo', () => {
  const doors = Object.keys(MAP);
  assert.equal(doors.length, 5);
  assert.equal(Object.values(MAP).flat().length, 21);
  const index = read(path.join(U, 'README.md'));
  for (const door of doors) {
    assert.ok(fs.existsSync(path.join(U, door)), door);
    assert.ok(index.includes(`](${door})`), `muc luc thieu ${door}`);
    const doorText = read(path.join(U, door));
    for (const old of MAP[door]) {
      const id = old.replace(/\.md$/, '').toLowerCase();
      const stub = read(path.join(U, old));
      assert.ok(stub.includes(`](${door}#${id})`), `${old} khong chuyen huong dung`);
      assert.ok(doorText.includes(`<a id="${id}"></a>`), `${door} thieu neo ${id}`);
      const title = stub.match(/^# (.+)$/m)[1];
      assert.ok(doorText.includes(`## ${title}`), `${door} thieu muc ${title}`);
      assert.ok(index.includes(`\`${old}\``), `muc luc thieu link cu ${old}`);
    }
  }
  assert.ok(read(path.join(U, 'DOC-SACH-VA-GIONG.md')).includes('Đọc sách phân vai'));
});

test('ws975b: moi link/neo tuong doi trong docs/user + CURRENT + INDEX deu song', () => {
  const files = [...fs.readdirSync(U).filter(f => f.endsWith('.md'))
    .map(f => path.join(U, f)),
    path.join(ROOT, 'CURRENT.md'), path.join(ROOT, 'docs/INDEX.md')];
  const cache = new Map();
  const broken = [];
  for (const file of files) {
    let fence = false;
    for (const line of read(file).split('\n')) {
      if (/^\s*(```|~~~)/.test(line)) { fence = !fence; continue; }
      if (fence) continue;
      for (const m of line.matchAll(/\]\(([^)\s]+)\)/g)) {
        const url = m[1];
        if (/^(https?:|mailto:)/.test(url)) continue;
        const [rel, anchor] = url.split('#');
        const target = rel ? path.resolve(path.dirname(file), rel) : file;
        if (!fs.existsSync(target)) { broken.push(`${path.basename(file)} -> ${url}`); continue; }
        if (anchor && target.endsWith('.md')) {
          if (!cache.has(target)) cache.set(target, anchorsOf(read(target)));
          if (!cache.get(target).has(decodeURIComponent(anchor)))
            broken.push(`${path.basename(file)} -> ${url} (neo chet)`);
        }
      }
    }
  }
  assert.deepEqual(broken, []);
});

test('ws975b: CURRENT mot trang khop that, KB tro thang cua moi', () => {
  const cur = read(path.join(ROOT, 'CURRENT.md'));
  assert.ok(cur.split('\n').length <= 60, 'CURRENT phai mot trang');
  for (const door of Object.keys(MAP)) assert.ok(cur.includes(door), door);
  assert.ok(!cur.includes('191ec098') && !cur.includes('513f035cf'), 'hash cu');
  const pkg = JSON.parse(read(path.join(ROOT, 'package.json')));
  assert.ok(cur.replace(/\s/g, '').includes(`Node${pkg.engines.node}`), 'engines lech CURRENT');
  // Ban public chua co workflow (gh thieu workflow scope): thieu file
  // thi chi kiem CURRENT ghi ma tran, co file thi doi chieu that.
  const wfPath = path.join(ROOT, '.github/workflows/mvp.yml');
  if (fs.existsSync(wfPath)) {
    const matrix = read(wfPath).match(/node-version:\s*\[([^\]]+)\]/)[1].trim();
    assert.ok(cur.includes(`[${matrix}]`), 'ma tran CI lech CURRENT');
  } else {
    assert.match(cur, /ma trận \[22, 26\]/, 'CURRENT thieu ma tran CI');
  }
  const kb = read(path.join(ROOT, 'm0.5/project-control/product-kb-access.mjs'));
  for (const m of kb.matchAll(/doc:\s*'([^']+)'/g)) {
    assert.ok(fs.existsSync(path.join(ROOT, m[1])), m[1]);
    assert.ok(Object.keys(MAP).includes(path.basename(m[1])), `KB con tro trang cu ${m[1]}`);
  }
});
