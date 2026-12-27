// WS682 (CAI-WORK-682 measured resource provider): applies
// patches/ws682-final-phaseA.patch (WS680 RECORD + WS681 audit/measured
// gate + WS682 resource provider) to a COPY of the tree in a temp dir and
// verifies provider fail-closed semantics and dispatch-time sampling.
// Repo sources, live plugin and production store are never touched.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const PATCH = path.join(ROOT, 'm0.5/project-control/patches/ws682-final-phaseA.patch');
const PROD_STORE_DIR = path.join(os.homedir(), '.local/share/cai/experience');
const shaFile = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');

let treeRoot = null;
let provider = null;
let loop = null;
let prodStoreExistedBefore = false;

before(async () => {
  prodStoreExistedBefore = fs.existsSync(PROD_STORE_DIR);
  // WS688: provider and loop now live in the repo (applied WS684, evolved
  // WS688); exercise them directly.
  provider = await import('../local-resource-provider.mjs');
  loop = await import('../local-coding-loop.mjs');
});

after(() => {
  if (treeRoot) fs.rmSync(treeRoot, { recursive: true, force: true });
});

test('WS682 provider: parses real MemAvailable in MiB, never total RAM', () => {
  const text = 'MemTotal:       16336888 kB\nMemFree:         1000000 kB\nMemAvailable:   12582912 kB\nSwapTotal:             0 kB\n';
  const r = provider.parseMemAvailableMiB(text);
  assert.equal(r.ok, true);
  assert.equal(r.memAvailableMiB, 12288);
  const real = provider.readAvailableRamMiB();
  assert.equal(real.ok, true, JSON.stringify(real));
  assert.equal(real.source, '/proc/meminfo');
  assert.ok(real.memAvailableMiB > 3000 && real.memAvailableMiB < 20000, `sane range: ${real.memAvailableMiB}`);
});

test('WS682 provider: fail-closed on missing, malformed, negative, zero and absurd values', () => {
  assert.equal(provider.readAvailableRamMiB({ meminfoPath: '/nonexistent-ws682/meminfo' }).code, 'MEMINFO_UNREADABLE');
  assert.equal(provider.parseMemAvailableMiB('').code, 'MEMINFO_EMPTY');
  assert.equal(provider.parseMemAvailableMiB('MemTotal: 100 kB\n').code, 'MEMINFO_NO_MEMAVAILABLE');
  assert.equal(provider.parseMemAvailableMiB('MemAvailable: -5 kB').code, 'MEMINFO_INVALID_VALUE');
  assert.equal(provider.parseMemAvailableMiB('MemAvailable: 0 kB').code, 'MEMINFO_INVALID_VALUE');
  assert.equal(provider.parseMemAvailableMiB('MemAvailable: 999999999999 kB').code, 'MEMINFO_INVALID_VALUE');
  assert.equal(provider.parseMemAvailableMiB('MemAvailable: abc kB').code, 'MEMINFO_NO_MEMAVAILABLE');
  const thrown = provider.readAvailableRamMiB({ readText: () => { throw new Error('boom'); } });
  assert.equal(thrown.ok, false);
  assert.equal(thrown.code, 'MEMINFO_UNREADABLE');
  assert.equal(provider.sampleAvailableRamMiB({ meminfoPath: '/nonexistent-ws682/meminfo' }), null);
});

test('WS682 provider: no caching across calls — every dispatch re-reads', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws682-meminfo-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'meminfo');
  fs.writeFileSync(file, 'MemAvailable: 8388608 kB\n');
  assert.equal(provider.readAvailableRamMiB({ meminfoPath: file }).memAvailableMiB, 8192);
  fs.writeFileSync(file, 'MemAvailable: 4194304 kB\n');
  assert.equal(provider.readAvailableRamMiB({ meminfoPath: file }).memAvailableMiB, 4096, 'second call must see the new value');
  let current = 'MemAvailable: 1048576 kB\n';
  const injected = { readText: () => current, meminfoPath: 'injected' };
  assert.equal(provider.readAvailableRamMiB(injected).memAvailableMiB, 1024);
  current = 'MemAvailable: 2097152 kB\n';
  assert.equal(provider.readAvailableRamMiB(injected).memAvailableMiB, 2048);
});

// Minimal coding-loop fixture (ws657 shape) against the patched tree.
const CALC_SRC = 'export function add(a, b) { return a - b; }\n';
const CALC_TEST = [
  "import test from 'node:test';", "import assert from 'node:assert/strict';",
  "import { add } from '../src/calc.mjs';", "test('add', () => { assert.equal(add(2, 3), 5); });", '',
].join('\n');
const GOOD_DIFF = [
  'diff --git a/src/calc.mjs b/src/calc.mjs', '--- a/src/calc.mjs', '+++ b/src/calc.mjs',
  '@@ -1 +1 @@', '-export function add(a, b) { return a - b; }', '+export function add(a, b) { return a + b; }', '',
].join('\n');
const REQUEST = { id: 'WS682-1', title: 'Fix add() bug', description: 'add(a,b) must return a+b.', files: ['src/calc.mjs'], testCommand: 'node --test tests/calc.test.mjs' };
const STUB_ALLOW = async () => ({ decision: 'ALLOW', reason: 'WS682_TEST_STUB' });

function makeRepo(t) {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'ws682-repo-'));
  t.after(() => fs.rmSync(repo, { recursive: true, force: true }));
  fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
  fs.mkdirSync(path.join(repo, 'tests'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'src/calc.mjs'), CALC_SRC);
  fs.writeFileSync(path.join(repo, 'tests/calc.test.mjs'), CALC_TEST);
  fs.writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ name: 'ws682-fixture', type: 'module', private: true }) + '\n');
  const env = { ...process.env, HOME: repo };
  const git = (a) => spawnSync('git', a, { cwd: repo, encoding: 'utf8', timeout: 60000, env });
  git(['init', '-q', '-b', 'main']); git(['config', 'user.email', 't@t.local']); git(['config', 'user.name', 't']);
  git(['add', '-A']); git(['commit', '-qm', 'base']);
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'ws682-ws-'));
  t.after(() => fs.rmSync(ws, { recursive: true, force: true }));
  return { repo, ws };
}
const stagesOf = (r) => r.report?.stages ?? r.stages;

test('WS682 dispatch: provider sampled at dispatch time when caller supplies no RAM figure', async (t) => {
  const { repo, ws } = makeRepo(t);
  // Deterministic source: a fixture meminfo with ample headroom (the live
  // /proc value varies with machine load and must not make this test flaky;
  // the real-/proc read is covered by the provider unit test above).
  const meminfo = path.join(ws, 'meminfo.fixture');
  fs.writeFileSync(meminfo, 'MemTotal:       16336888 kB\nMemAvailable:   16777216 kB\n');
  const r = await loop.runCodingCoordinatorCycle({
    root: repo, request: REQUEST, diffText: GOOD_DIFF, workspace: ws,
    runTests: true, authorizeDispatch: STUB_ALLOW,
    policyDispatch: { servingContext: 8192, hasCleanPassForTask: true, modelId: 'qwen2.5-coder-3b', meminfoPath: meminfo },
  });
  assert.equal(r.ok, true, JSON.stringify(stagesOf(r)));
  const mg = stagesOf(r).find(s => s.stage === 'measured-gate');
  assert.ok(mg, 'measured-gate stage must exist');
  assert.equal(mg.detail.mem_source, meminfo);
  assert.equal(mg.detail.mem_available_mib, 16384);
  assert.equal(mg.detail.model, 'qwen2.5-coder-3b');
});

test('WS682 dispatch: broken meminfo source denies fail-closed before submit', async (t) => {
  const { repo, ws } = makeRepo(t);
  const r = await loop.runCodingCoordinatorCycle({
    root: repo, request: REQUEST, diffText: GOOD_DIFF, workspace: ws,
    runTests: true, authorizeDispatch: STUB_ALLOW,
    policyDispatch: { servingContext: 8192, hasCleanPassForTask: true, modelId: 'qwen2.5-coder-3b', meminfoPath: '/nonexistent-ws682/meminfo' },
  });
  assert.equal(r.ok, false);
  const stages = stagesOf(r);
  assert.equal(stages.at(-1).stage, 'measured-gate');
  assert.equal(stages.at(-1).reason, 'MEMORY_ESTIMATE_REQUIRED');
  assert.equal(stages.at(-1).detail.memorySample?.ok, false);
  assert.equal(fs.existsSync(path.join(ws, 'TASK-LEDGER.json')), false, 'denied dispatch must submit nothing');
});

test('WS682 dispatch: caller-supplied RAM wins over provider (both directions)', async (t) => {
  const { repo, ws } = makeRepo(t);
  const denied = await loop.runCodingCoordinatorCycle({
    root: repo, request: REQUEST, diffText: GOOD_DIFF, workspace: ws,
    runTests: true, authorizeDispatch: STUB_ALLOW,
    policyDispatch: { servingContext: 8192, hasCleanPassForTask: true, modelId: 'qwen3-1.7b', memAvailableMiB: 6000 },
  });
  assert.equal(denied.ok, false);
  assert.equal(stagesOf(denied).at(-1).reason, 'MEMORY_BUDGET_EXCEEDED');
  assert.equal(stagesOf(denied).at(-1).detail.memorySample?.source, 'caller');

  const { repo: repo2, ws: ws2 } = makeRepo(t);
  const allowed = await loop.runCodingCoordinatorCycle({
    root: repo2, request: REQUEST, diffText: GOOD_DIFF, workspace: ws2,
    runTests: true, authorizeDispatch: STUB_ALLOW,
    policyDispatch: { servingContext: 8192, hasCleanPassForTask: true, modelId: 'qwen2.5-coder-3b', memAvailableMiB: 13000 },
  });
  assert.equal(allowed.ok, true, JSON.stringify(stagesOf(allowed)));
  const mg = stagesOf(allowed).find(s => s.stage === 'measured-gate');
  assert.equal(mg.detail.mem_source, 'caller');
  assert.equal(mg.detail.mem_available_mib, 13000);
});

test('WS682 governance: production store untouched; live plugin unchanged', () => {
  assert.equal(fs.existsSync(PROD_STORE_DIR), prodStoreExistedBefore);
  const live = path.join(process.env.HOME || '', '.config/opencode/plugins/model-fallback/index.js');
  if (fs.existsSync(live)) {
    assert.equal(shaFile(live), 'b297b1a5c7b5abca9b0dce5e5cd1f3c6fb19ad402956408f6cebe89ce1da3e02');
  }
});
