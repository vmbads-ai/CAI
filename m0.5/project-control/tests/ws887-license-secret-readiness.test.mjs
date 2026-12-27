// WS887: khoa ra soat giay phep/plugin/secret + bang san sang quyet dinh.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { privateTreePresent, PRIVATE_TREE_SKIP_REASON } from './helpers/ws608-protected-fixture.mjs';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const tracked = execFileSync('git', ['ls-files'], { cwd: ROOT, encoding: 'utf8' }).split('\n').filter(Boolean);

test('WS887 LICENSE/NOTICE/THIRD-PARTY khop thuc te dependency', () => {
  assert.ok(read('LICENSE').includes('PolyForm Noncommercial License 1.0.0'));
  assert.ok(read('NOTICE').includes('Copyright (c) 2026 Ethan'));
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.license, 'PolyForm-Noncommercial-1.0.0');
  assert.deepEqual(Object.keys(pkg.dependencies ?? {}), [], 'khong dependency bat buoc');
  assert.deepEqual(Object.keys(pkg.optionalDependencies ?? {}), ['@dicebear/core', '@dicebear/lorelei', 'playwright']);
  const lock = JSON.parse(read('package-lock.json'));
  for (const [k, v] of Object.entries(lock.packages)) {
    if (k) assert.ok(['Apache-2.0', 'MIT'].includes(v.license), `${k} license ${v.license}`);
  }
  const third = read('THIRD-PARTY-NOTICES.md');
  for (const s of ['playwright', 'Apache-2.0', 'espeak-ng', 'Piper', 'CC BY 4.0', 'whisper.cpp', 'OpenCode', 'Node.js', 'LiteLLM', 'FreeLLMAPI', 'agy', 'actions/checkout', 'actions/setup-node', 'vendor-model-fallback', 'DiceBear', 'Lorelei', 'CC0 1.0', 'Open Library']) {
    assert.ok(third.includes(s), `THIRD-PARTY thieu ${s}`);
  }
});

test('WS887 plugin tu viet: hash khop pin, chi Node built-ins', (t) => {
  const pin = JSON.parse(read('vendor-model-fallback/plugin-pin.json'));
  assert.equal(pin.distribution, 'PolyForm-Noncommercial-1.0.0');
  let skippedPrivatePin = false;
  for (const [f, h] of Object.entries(pin.files)) {
    // WS998: index.js ban public da loc duong dan may rieng nen hash khac
    // pin rieng tu; cac file con lai van kiem, cay rieng tu kiem day du.
    if (f === 'index.js' && !privateTreePresent()) { skippedPrivatePin = true; continue; }
    const got = crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, 'vendor-model-fallback', f))).digest('hex');
    assert.equal(got, h, `${f} hash khop pin`);
  }
  if (skippedPrivatePin) t.skip(PRIVATE_TREE_SKIP_REASON);
});

test('WS887 khong secret/nhi phan tracked, mau secret chi o fixture gia', () => {
  for (const f of tracked) {
    assert.ok(!/(^|\/)\.env$|\.pem$|\.key$|id_rsa|\.qcow2$|\.iso$|\.gguf$|\.exe$|\.dll$|\.so$/.test(f), `file cam tracked: ${f}`);
  }
  const pat = /(sk-[A-Za-z0-9_-]{20,}|(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,}|xox[baprs]-[0-9A-Za-z-]{10,}|BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY)/;
  for (const f of tracked) {
    let txt; try { txt = read(f); } catch { continue; }
    if (pat.test(txt)) {
      assert.ok(/test|reports\//.test(f), `mau secret ngoai fixture/bao cao: ${f}`);
    }
  }
  for (const line of read('.env.example').split('\n')) {
    if (line.includes('=') && !line.startsWith('#')) {
      assert.ok(/your|xxx|example|placeholder|change|\.\.\./i.test(line), '.env.example chi placeholder');
    }
  }
});

test.skip('WS887 evidence co bang san sang 4 lua chon, khong tu quyet [WS959: report/evidence da loai khoi cay hien tai, con trong lich su Git]', () => {
  const ev = read('docs/WS887-EVIDENCE.md');
  for (const s of ['Giữ private', 'Mời kín', 'Public', 'Tag stable', 'không tự quyết', '91–92%', '~88%']) {
    assert.ok(ev.includes(s), `evidence thieu ${s}`);
  }
});
