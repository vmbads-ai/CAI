import { hashTripwire, resolveProtected, privateTreePresent, PRIVATE_TREE_SKIP_REASON } from './helpers/ws608-protected-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// WS597 (CAI-GRANT-P2-WS597-GOVERNANCE-READINESS): the consolidated Owner
// review package exists, classifies D1-D7 without contradiction, the
// handoff/README/package scripts agree with it, and no batch has appended
// to the governance Register or created a commit.
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const PACKAGE = path.join(ROOT, 'reports/CAI-WORK-597-CONSOLIDATED-OWNER-DECISION-PACKAGE.md');

test.skip('WS597 consolidated package covers D1-D7 with explicit classifications [WS959: report/evidence da loai khoi cay hien tai, con trong lich su Git]', () => {
  const text = fs.readFileSync(PACKAGE, 'utf8');
  for (const needle of [
    'D1', 'D2', 'D3', 'D4', 'D5', 'D6', 'D7',
    'VERIFIED', 'NOT_TESTED', 'WAITING_FOR_OWNER', 'HOLD', 'BLOCKED',
    'Production broker wiring',
    'ALLOW activation contract',
    'Isolated → operational',
    'trusted worker',
    'Node 18',
    'requireCwdPrefix',
    'Register',
    'initial commit/tag',
    'OWNER_DECISION_PACKAGE_VERIFIED',
  ]) {
    assert.ok(text.includes(needle), needle);
  }
  // The package must never claim activation readiness.
  for (const line of text.split('\n').filter(l => /production-ready|activation-ready/i.test(l))) {
    assert.match(line, /Không|không/, `activation claim risk: ${line}`);
  }
});

test.skip('WS597 D6 is closed by WS596 and D5 remains NOT_TESTED (no Node 18 binary) [WS959: report/evidence da loai khoi cay hien tai, con trong lich su Git]', () => {
  const text = fs.readFileSync(PACKAGE, 'utf8');
  assert.match(text, /^\| D6 \|.*VERIFIED/m);
  assert.match(text, /^\| D5 \|.*NOT_TESTED/m);
  // WS613 (F2): the D5 NOT_TESTED claim describes the canonical machine
  // (Node 26, no Node 18 binary locally). A CI matrix job running Node 18
  // IS that runtime evidence, so assert by branch instead of pinning 26:
  // Node 26 keeps the strict canonical check; Node 18 must show the repo's
  // declared >=18 support. Any other major fails in both worlds.
  const major = Number(String(process.versions.node || '').split('.')[0]);
  assert.ok(major === 22 || major === 26, `unsupported Node major ${major}: this test is anchored to canonical Node 26 or CI Node 22`);
  if (major === 22) {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
    assert.equal(pkg.engines?.node, '>=22', 'Node 22 CI job requires declared engines.node >=22');
  }
});

test('WS597 handoff, README and package scripts are mutually consistent', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  for (const name of ['mvp:workflow', 'mvp:intake', 'mvp:submit', 'mvp:board', 'mvp:check', 'mvp:export', 'mvp:import', 'mvp:pack', 'mvp:smoke', 'test:mvp']) {
    assert.equal(typeof pkg.scripts?.[name], 'string', name);
  }
  assert.equal(pkg.engines?.node, '>=22');
  const handoff = fs.readFileSync(path.join(ROOT, 'docs/LOCAL-MVP-HANDOFF.md'), 'utf8');
  for (const script of ['mvp:workflow', 'mvp:intake', 'mvp:submit', 'mvp:board', 'mvp:check', 'mvp:export', 'mvp:import', 'mvp:pack', 'mvp:smoke', 'test:mvp']) {
    assert.ok(handoff.includes(script), script);
  }
  assert.match(handoff, /WS597/);
  const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
  assert.match(readme, /LOCAL-MVP-HANDOFF\.md/);
});

test('WS597 governance remains untouched: Register has no section beyond WS563; locked WS603 commit is HEAD ancestor', (t) => {
  const register = fs.readFileSync(resolveProtected(path.join(ROOT, 'CAI_WORK_032_OWNER_DECISION_REGISTER.md'), 'register'), 'utf8');
  assert.equal(register.includes('WS597'), false);
  assert.equal(register.includes('WS596'), false);
  // WS601 supersession: former "no commits yet" (git log exit 128) replaced
  // by the post-initial-commit baseline invariant (afea4ce, WS600).
  // WS603 supersession: current-state HEAD moved to the WS602 commit
  // 9c25f9a (parent afea4ce); locked with history by the WS603 test.
  // WS606 supersession: current-state HEAD moved to the WS603 commit
  // 4bbc0a7 (parent 9c25f9a); full chain locked by the WS603 test.
  // WS608 form: ancestry instead of HEAD equality — a PR branch HEAD is a
  // descendant, not the locked commit; contents stay locked at 4bbc0a7.
  if (!privateTreePresent()) { t.skip(PRIVATE_TREE_SKIP_REASON); return; }
  const anc = spawnSync('git', ['merge-base', '--is-ancestor', '4bbc0a71c3608df53125d6b9b38d7b9067a4133a', 'HEAD'], { cwd: ROOT, encoding: 'utf8', timeout: 60000 });
  assert.equal(anc.status, 0, 'locked WS603 commit 4bbc0a7 must be an ancestor of HEAD');
});
