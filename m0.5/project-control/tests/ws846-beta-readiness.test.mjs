// WS846: ra soat san sang beta kin Linux + goi quyet dinh Ethan (khong tu chot).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

test('WS846 gitignore chan secret, khong file nhay cam nao dang track', () => {
  const gi = read('.gitignore');
  for (const pat of ['.env.*', '!.env.example', '*.pem', '*.key', 'id_rsa*', 'id_ed25519*', 'credentials*.json', '.npmrc', '.netrc']) {
    assert.ok(gi.split('\n').includes(pat), `gitignore thieu ${pat}`);
  }
  const tracked = execFileSync('git', ['ls-files'], { cwd: ROOT, encoding: 'utf8' }).split('\n').filter(Boolean);
  const bad = tracked.filter((p) => /\.(pem|key|p12|pfx)$/.test(p) || /(^|\/)(id_rsa|id_ed25519|\.npmrc|\.netrc)/.test(p) || (/(^|\/)\.env\./.test(p) && !p.endsWith('.env.example')));
  assert.deepEqual(bad, [], 'khong track file khoa/secret');
  assert.ok(tracked.includes('.env.example'), 'mau .env.example van track');
});

test('WS846 package private chong dang nham, LICENSE PolyForm Noncommercial Ethan chot WS851', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.private, true);
  assert.equal(pkg.license, 'PolyForm-Noncommercial-1.0.0', 'Ethan chot mo free tu do phi thuong mai, kinh doanh xin phep WS851');
  assert.equal(fs.existsSync(path.join(ROOT, 'LICENSE')), true, 'LICENSE PolyForm Noncommercial o goc repo');
  const pin = JSON.parse(read('vendor-model-fallback/plugin-pin.json'));
  assert.equal(pin.distribution, 'PolyForm-Noncommercial-1.0.0', 'plugin tu viet cap phep cung CAI');
});

test('WS846 THIRD-PARTY day du thanh phan + giay phep', () => {
  const n = read('THIRD-PARTY-NOTICES.md');
  for (const s of ['playwright', 'Apache-2.0', 'espeak-ng', 'GPL-3.0', 'Piper', 'CC BY 4.0', 'whisper.cpp', 'MIT', 'vendor-model-fallback', 'PolyForm Noncommercial']) {
    assert.ok(n.includes(s), `THIRD-PARTY thieu ${s}`);
  }
});

test('WS846 goi quyet dinh Ethan: 3 lua chon LICENSE + invite/public + stable + WS831, co khuyen nghi', () => {
  const d = read('docs/user/TRO-GIUP-MOT-CUA.md');
  for (const s of ['MIT', 'Apache-2.0', 'Giữ kín', 'invite', 'public', 'stable', 'WS831', 'Khuyến nghị', 'không tự chốt']) {
    assert.ok(d.toLowerCase().includes(s.toLowerCase()), `trang quyet dinh thieu ${s}`);
  }
});

test('WS846 checklist beta cap nhat bang chung WS826-844, noi that chua kiem chung', () => {
  const b = read('docs/user/TRO-GIUP-MOT-CUA.md');
  for (const s of ['6/6', 'WS838', 'WS831', 'rollback', 'Giới hạn beta kín', 'Mẫu phản hồi']) assert.ok(b.includes(s), `checklist thieu ${s}`);
  const a = read('docs/user/TRO-GIUP-MOT-CUA.md');
  assert.ok(a.includes('đạt 6/6') && a.includes('Chưa kiểm chứng'), 'audit cong beta cap nhat + trung thuc');
  assert.ok(!a.includes('Chưa kiểm chứng trên máy Windows/macOS sạch |'), 'khong con bang cu WS824');
});
