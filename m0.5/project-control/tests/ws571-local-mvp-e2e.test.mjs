import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

// WS571 (CAI-GRANT-P2-WS571-LOCAL-MVP-E2E): one-command local smoke fixture.
// It exercises TaskBoard -> coordinator authorization -> sandbox fake
// OpenCode spawn -> adapter enrichment -> DF-3 -> DONE_VERIFIED -> restart.
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const SMOKE = path.join(ROOT, 'm0.5/project-control/local-mvp-smoke.mjs');

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));
async function waitForSmokeCleanup() {
  const deadline = Date.now() + 15000;
  let rootLeftovers = [];
  let writableLeftovers = [];
  while (Date.now() < deadline) {
    rootLeftovers = fs.readdirSync(ROOT).filter(name => name.startsWith('.ws571-smoke-')).sort();
    writableLeftovers = fs.readdirSync('/tmp/cai-mvp-sandbox-test').filter(name => name.startsWith('ws571-')).sort();
    if (rootLeftovers.length === 0 && writableLeftovers.length === 0) return;
    await sleep(100);
  }
  assert.deepEqual(rootLeftovers, [], 'WS571 fixture directories remained after smoke cleanup');
  assert.deepEqual(writableLeftovers, [], 'WS571 evidence/call files remained after smoke cleanup');
}

test('WS571 local MVP smoke command passes end-to-end and cleans up', async () => {
  const r = spawnSync(process.execPath, [SMOKE], { cwd: ROOT, encoding: 'utf8', timeout: 60000 });
  assert.equal(r.status, 0, r.stderr || r.stdout);
  assert.match(r.stdout, /PASS deny-blocks-spawn/);
  assert.match(r.stdout, /PASS happy-path-done-verified/);
  assert.match(r.stdout, /PASS restart-no-rerun/);
  assert.match(r.stdout, /LOCAL_MVP_SMOKE: PASS/);
  // Other test files may run smoke processes concurrently; wait for those
  // in-flight fixtures to settle before asserting there is no residue.
  await waitForSmokeCleanup();
});

test('WS571 smoke script exists at the documented entrypoint', () => {
  assert.equal(fs.existsSync(SMOKE), true);
  const src = fs.readFileSync(SMOKE, 'utf8');
  assert.match(src, /runCoordinatorCycleWithModelAdapter/);
  assert.match(src, /LOCAL_MVP_SMOKE: PASS/);
  assert.match(src, /process\.exitCode = 1/);
});
