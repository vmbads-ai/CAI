import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { monitorListenHost } from '../../../tools/cai-monitor/cai-monitor-boot.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');

test('WS964 monitor chi nghe loopback mac dinh, Docker moi nghe 0.0.0.0', () => {
  assert.equal(monitorListenHost({}), '127.0.0.1');
  assert.equal(monitorListenHost({ CAI_MONITOR_HOST: '0.0.0.0' }), '0.0.0.0');
  assert.equal(monitorListenHost({ CAI_MONITOR_HOST: 'evil.example' }), '127.0.0.1');
});

test('WS964 Dockerfile gon, khong root, healthcheck, khong secret', () => {
  const d = read('Dockerfile');
  assert.match(d, /FROM node:26.15.1-slim AS cai/);
  assert.match(d, /USER cai/);
  assert.match(d, /HEALTHCHECK/);
  assert.match(d, /AS cai-opencode/);
  assert.doesNotMatch(d, /API_KEY|SECRET|TOKEN=/);
});

test('WS964 compose chi mo cong loopback va tach volume du lieu', () => {
  const c = read('docker-compose.yml');
  assert.match(c, /"127\.0\.0\.1:49380:49380"/);
  assert.doesNotMatch(c, /-\s*"49380:49380"/);
  for (const v of ['cai-config', 'cai-data', 'cai-workspace']) assert.match(c, new RegExp(v));
  assert.match(c, /no-new-privileges/);
});
