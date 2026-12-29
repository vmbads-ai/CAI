// WS1023: monitor ranh nhe hon. Moi duong mo CAI deu --jitless
// (do that giam ~12MB RSS, phan vai truyen cham ~1,7x chap nhan duoc);
// viec nen nang chi bat khi co yeu cau that dau tien qua cong loopback.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { linuxAutostartEntry } from '../product-desktop-summon.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('WS1023 moi duong mo monitor deu --jitless', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.match(pkg.scripts['cai:start'], /^node --jitless --expose-gc --max-old-space-size=64 --max-semi-space-size=2 --optimize-for-size tools\/cai-monitor\/cai-monitor-boot\.mjs$/);
  assert.match(read('Dockerfile'), /CMD \["node", "--jitless", "--expose-gc", "--max-old-space-size=64", "--max-semi-space-size=2", "--optimize-for-size", "tools\/cai-monitor\/cai-monitor-boot\.mjs"\]/);
  assert.match(read('m0.5/project-control/product-unified-app.mjs'), /nodeMajor >= 26 \? \['--jitless', '--expose-gc', '--max-old-space-size=64', '--max-semi-space-size=2', '--optimize-for-size', boot\] : \['--expose-gc', '--max-old-space-size=64', '--max-semi-space-size=2', '--optimize-for-size', boot\]/);
  assert.match(read('tools/cai-app/tauri/src-tauri/src/main.rs'), /cmd\.args\(\["--jitless", "--expose-gc", "--max-old-space-size=64", "--max-semi-space-size=2", "--optimize-for-size"\]\)\.arg\(&boot\)/);
  const entry = linuxAutostartEntry({ nodePath: '/usr/bin/node', monitorPath: '/opt/cai/tools/cai-monitor/cai-monitor-boot.mjs', rootPath: '/opt/cai' });
  assert.match(entry, /^Exec=\/usr\/bin\/node --jitless --expose-gc --max-old-space-size=64 --max-semi-space-size=2 --optimize-for-size \/opt\/cai\/tools\/cai-monitor\/cai-monitor-boot\.mjs$/m);
});

test('WS1023 viec nen nang hoan toi yeu cau that dau tien, chi mot lan', () => {
  const src = read('tools/cai-monitor/cai-monitor.mjs');
  assert.match(src, /let backgroundStarted = false;/);
  assert.match(src, /const startBackgroundJobs = \(\) => \{\s+if \(!prewarm \|\| backgroundStarted\) return;\s+backgroundStarted = true;/);
  // status prewarm van chay luc khoi dong nhu cu
  assert.match(src, /const t1 = setTimeout\(\(\) => \{ refreshStatus\(\); \}, prewarmDelayMs\);/);
  // bat sau cong loopback/Host/Origin, khong bat boi yeu cau la
  const gateAt = src.indexOf('if (!gate.ok)');
  const startAt = src.indexOf('startBackgroundJobs(); // WS1023');
  assert.ok(gateAt > 0 && startAt > gateAt);
  // cac tick nang nam trong startBackgroundJobs, khong con trong prewarm boot
  const bgAt = src.indexOf('const startBackgroundJobs');
  for (const marker of ['noregTick', 'catalogTick', 'lifecycleTick', 'diagnoseMachine']) {
    assert.ok(src.indexOf(marker) > bgAt, marker);
  }
});
