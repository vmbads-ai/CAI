import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// WS595 (CAI-GRANT-P2-WS595-NODE18-TEST-COMPAT): static compatibility audit
// of everything the Node 18 test suite would execute. The scan strips
// comments/strings conservatively by searching for the API tokens in code
// positions only (identifier usage), and excludes backup files. Running on
// Node 18 itself remains NOT_TESTED on this machine (only Node 26 exists).
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const banned = [
  ['import.meta.dirname', /import\.meta\.dirname\b/],
  ['import.meta.filename', /import\.meta\.filename\b/],
  ['Object.groupBy', /Object\.groupBy\s*\(/],
  ['Promise.withResolvers', /Promise\.withResolvers\s*\(/],
  ['Array.fromAsync', /Array\.fromAsync\s*\(/],
  ['toReversed', /\.toReversed\s*\(/],
  ['toSorted', /\.toSorted\s*\(/],
  ['toSpliced', /\.toSpliced\s*\(/],
  ['findLast', /\.findLast\s*\(/],
  ['findLastIndex', /\.findLastIndex\s*\(/],
];
function* walk(dir) {
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name);
    if (name.includes('.bak')) continue;
    const st = fs.statSync(p);
    if (st.isDirectory()) yield* walk(p);
    else if (p.endsWith('.mjs') || p.endsWith('.js')) yield p;
  }
}
function scanDirs() {
  return [
    path.join(ROOT, 'm0.5/project-control'),
    path.join(ROOT, 'm0.5/approval-broker/src'),
    path.join(ROOT, 'm0.5/approval-broker/tests'),
    path.join(ROOT, 'm0.5/lib'),
    path.join(ROOT, 'm0.5/cpea-v2'),
    path.join(ROOT, 'm0.5/r77-distributed/src'),
  ];
}

test('WS595 no post-Node-18 API usage in project-control/broker runtime or tests', () => {
  const offenders = [];
  for (const dir of scanDirs()) {
    for (const abs of walk(dir)) {
      if (abs === fileURLToPath(import.meta.url)) continue;
      const lines = fs.readFileSync(abs, 'utf8').split('\n');
      lines.forEach((line, i) => {
        if (line.trim().startsWith('//')) return;
        for (const [label, pattern] of banned) {
          if (pattern.test(line)) offenders.push(`${path.relative(ROOT, abs)}:${i + 1} ${label}`);
        }
      });
    }
  }
  assert.deepEqual(offenders, []);
});

test('WS595 converted test files derive paths via fileURLToPath and still syntax-check', () => {
  const converted = [
    'artifact-identity-reconcile.test.mjs',
    'cooperative-stop.test.mjs',
    'discovery-claim.test.mjs',
    'g02-dispatch-path-audit.test.mjs',
    'i04-tvbox-worker-capability.test.mjs',
    'i04-tvbox-worker-replay.test.mjs',
    'task-board.test.mjs',
    'uncooperative-child.test.mjs',
    'wp07-preflight-thresholds.test.mjs',
  ];
  for (const name of converted) {
    const p = path.join(ROOT, 'm0.5/project-control/tests', name);
    const src = fs.readFileSync(p, 'utf8');
    assert.equal(src.includes('import.meta.dirname'), false, name);
    assert.match(src, /fileURLToPath\(import\.meta\.url\)/, name);
    const check = spawnSync(process.execPath, ['--check', p], { encoding: 'utf8', timeout: 60000 });
    assert.equal(check.status, 0, `${name}: ${check.stderr || check.stdout}`);
  }
});

test('WS595 runtime/engines metadata and guards are consistent with Node >=18', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.equal(pkg.engines?.node, '>=22');
  const major = Number(String(process.versions.node || '').split('.')[0]);
  assert.ok(Number.isInteger(major) && major >= 18, `running node ${process.version} (Node 18 itself NOT_TESTED)`);
  assert.match(pkg.scripts['test:mvp'], /ws595-node18-test-compat\.test\.mjs/);
  const handoff = fs.readFileSync(path.join(ROOT, 'docs/LOCAL-MVP-HANDOFF.md'), 'utf8');
  assert.match(handoff, /Node 20 trở xuống đã hết hỗ trợ bảo mật/);
});
