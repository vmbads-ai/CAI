import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// WS582 (CAI-GRANT-P2-WS582-INTEGRATED-TEST-PORTABILITY): the integrated
// project-control suite must not depend on the canonical checkout path.
// ROOT is derived from each test file's own location.
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const TESTS_DIR = path.join(ROOT, 'm0.5/project-control/tests');
const CANONICAL = '/home/user/linux-setup';

test('WS582 no integrated test hardcodes the canonical checkout path', () => {
  // Intentional exceptions:
  // - b12-schema-migration asserts the historical `workspace` field stored
  //   inside the copied canonical ledger itself (data, not code path).
  // - ws581/ws584 contain the literal as the string they search for in docs.
  // - this file contains the literal as the search needle.
  const exceptions = new Set([
    'b12-schema-migration.test.mjs',
    'ws581-release-readiness.test.mjs',
    'ws582-integrated-test-portability.test.mjs',
    'ws584-new-user-mvp-acceptance.test.mjs',
    'ws587-mvp-compatibility-closure.test.mjs',
    'ws588-offline-mvp-final-acceptance.test.mjs',
  ]);
  const offenders = [];
  for (const name of fs.readdirSync(TESTS_DIR)) {
    if (!name.endsWith('.test.mjs') || exceptions.has(name)) continue;
    const src = fs.readFileSync(path.join(TESTS_DIR, name), 'utf8');
    if (src.includes(CANONICAL)) offenders.push(name);
  }
  assert.deepEqual(offenders, []);
});

test('WS582 WS565-WS570 derive ROOT from import.meta.url', () => {
  for (const name of [
    'ws565-core-mvp-acceptance.test.mjs',
    'ws566-opencode-integration.test.mjs',
    'ws567-sandbox-system-binds.test.mjs',
    'ws568-opencode-cli-preflight.test.mjs',
    'ws569-sandbox-spawn-env.test.mjs',
    'ws570-model-adapter-offline.test.mjs',
  ]) {
    const src = fs.readFileSync(path.join(TESTS_DIR, name), 'utf8');
    assert.match(src, /fileURLToPath\(import\.meta\.url\)/, name);
    assert.match(src, /path\.resolve\(path\.dirname\(fileURLToPath\(import\.meta\.url\)\), '\.\.\/\.\.\/\.\.'\)/, name);
  }
});

test('WS582 a sandbox test still passes when invoked from a foreign cwd (/tmp)', () => {
  const target = path.join(TESTS_DIR, 'ws567-sandbox-system-binds.test.mjs');
  // Run the file directly (not via nested --test, which node skips
  // recursively) with the parent runner's context env removed.
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const r = spawnSync(process.execPath, [target], { cwd: '/tmp', encoding: 'utf8', timeout: 300000, env });
  assert.equal(r.status, 0, r.stderr || r.stdout);
  // WS615: ws567 now transparently skips its two real-OpenCode approval
  // assertions where /usr/bin/opencode is absent (hosted CI). The point of
  // this test is foreign-cwd portability with zero failures, so assert the
  // parsed summary (both reporter formats) instead of a hard-coded pass
  // count: fail must be 0 and pass+skipped must still total all 5 tests.
  const num = (label) => {
    const m = r.stdout.match(new RegExp(`(?:ℹ|#) ${label} (\\d+)`));
    return m ? Number(m[1]) : null;
  };
  assert.equal(num('fail'), 0, `ws567 sub-run must have zero failures:\n${r.stdout}`);
  const passed = num('pass');
  const skipped = num('skipped') ?? 0;
  assert.ok(passed !== null && passed >= 3, `expected at least the 3 portable ws567 tests to pass, got pass=${passed}`);
  assert.equal(passed + skipped, 5, 'all 5 ws567 tests must be accounted for (pass + transparent skips)');
});

test('WS582 test:mvp includes this test and package scripts stay wired', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.match(pkg.scripts['test:mvp'], /ws582-integrated-test-portability\.test\.mjs/);
  assert.match(pkg.scripts['test:mvp'], /ws571-local-mvp-e2e\.test\.mjs/);
  assert.match(pkg.scripts['test:mvp'], /ws581-release-readiness\.test\.mjs/);
  assert.equal(pkg.engines?.node, '>=22');
});
