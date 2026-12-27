// WS922: dong goi CAI gon, loai phan khong can, OpenCode nen xz khong strip.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { packageSlim, opencodeVersion, SLIM_EXCLUDES } from '../../../scripts/cai-package-slim.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

test('WS922 script chan strip hong va khai bao phan loai bo', () => {
  const src = read('scripts/cai-package-slim.mjs');
  assert.match(src, /OPENCODE_VERSION_MISMATCH/);
  assert.match(src, /KHONG strip/);
  assert.ok(SLIM_EXCLUDES.includes('reports'));
  assert.ok(SLIM_EXCLUDES.includes('m0.5/project-control/tests'));
  assert.match(read('docs/user/GOI-CAI-GON.md'), /Không cắt\/gọt/);
});

test('WS922 dong goi that tren repo tam: loai reports/tests, giu ma chay', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cai-ws922-'));
  const repo = path.join(tmp, 'repo');
  fs.mkdirSync(path.join(repo, 'reports'), { recursive: true });
  fs.mkdirSync(path.join(repo, 'm0.5/project-control/tests'), { recursive: true });
  fs.mkdirSync(path.join(repo, 'docs'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'main.mjs'), 'console.log(1);\n');
  fs.writeFileSync(path.join(repo, 'reports/big.md'), 'x'.repeat(5000));
  fs.writeFileSync(path.join(repo, 'm0.5/project-control/tests/a.test.mjs'), 'x'.repeat(5000));
  fs.writeFileSync(path.join(repo, 'docs/WS1-EVIDENCE.md'), 'x'.repeat(5000));
  fs.writeFileSync(path.join(repo, 'LICENSE'), 'test\n');
  const git = (...a) => execFileSync('git', a, { cwd: repo, encoding: 'utf8' });
  git('init', '-q'); git('config', 'user.email', 't@t'); git('config', 'user.name', 't');
  git('add', '.'); git('commit', '-qm', 'init');

  const fakeOc = path.join(tmp, 'opencode');
  fs.writeFileSync(fakeOc, '#!/bin/sh\necho "opencode v0.0.0-test"\n' + '#'.repeat(20000) + '\n', { mode: 0o755 });
  const out = path.join(tmp, 'out');
  const m = packageSlim(repo, out, { opencodePath: fakeOc });
  assert.equal(m.opencode.version, 'opencode v0.0.0-test');
  assert.ok(m.opencode.compressed_bytes < m.opencode.raw_bytes);
  assert.ok(m.total_bytes > m.cai.bytes);
  const listing = execFileSync('tar', ['-tzf', path.join(out, m.cai.artifact)], { encoding: 'utf8' });
  assert.match(listing, /main\.mjs/);
  assert.doesNotMatch(listing, /reports\/|tests\/|WS1-EVIDENCE/);
  assert.ok(fs.existsSync(path.join(out, 'MANIFEST.json')));
  assert.ok(fs.existsSync(path.join(out, 'SHA256SUMS')));
});

test('WS922 file OpenCode da strip hong (in phien ban Bun) bi chan', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cai-ws922-bad-'));
  const bad = path.join(tmp, 'opencode');
  fs.writeFileSync(bad, '#!/bin/sh\necho "1.4.5"\n', { mode: 0o755 });
  assert.throws(() => opencodeVersion(bad), /OPENCODE_VERSION_MISMATCH/);
});
