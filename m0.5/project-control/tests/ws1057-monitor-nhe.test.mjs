// WS1057: monitor ranh don them cache do may/trang thai + gioi han vung nho thua.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { trimMonitorMemory } from '../../../tools/cai-monitor/cai-monitor.mjs';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
test('WS1057 don cache tra ve so muc da don gom statusProbes', () => {
  const out = trimMonitorMemory(null);
  assert.equal(typeof out.statusProbes, 'number');
  assert.equal(out.gcRan, false);
});
test('WS1057 duong mo monitor gioi han vung nho thua, env nguoi dung ghi de', () => {
  assert.match(read('Dockerfile'), /MALLOC_ARENA_MAX=1/);
  assert.match(read('Dockerfile'), /MALLOC_TRIM_THRESHOLD_=65536/);
  assert.match(read('m0.5/project-control/product-unified-app.mjs'),
    /MALLOC_ARENA_MAX: '1', MALLOC_TRIM_THRESHOLD_: '65536', \.\.\.env/);
  assert.match(read('tools/cai-app/tauri/src-tauri/src/main.rs'), /MALLOC_ARENA_MAX/);
  assert.match(read('tools/cai-monitor/cai-monitor.mjs'),
    /cache = null; betaCache = null; trimMonitorMemory/);
});
