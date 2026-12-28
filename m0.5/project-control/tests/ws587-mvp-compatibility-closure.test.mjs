import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { HANDOFF_TIERS } from '../local-handoff-check.mjs';
import { packMvpTier } from '../local-mvp-pack.mjs';

// WS587 (CAI-GRANT-P2-WS587-MVP-COMPATIBILITY-CLOSURE): every remaining
// absolute-path reference inside the tier-MVP package is classified
// (HISTORICAL data / NON_BLOCKER gateway diagnostics / system executables)
// and the packager+checker share the single HANDOFF_TIERS.mvp manifest.
// The moved-package lifecycle is re-proved end to end.
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const CANONICAL = '/home/user/linux-setup';
const gatewayPolicy = path.join(ROOT, 'm0.5/cpea-v2/privileged-gateway/policy.mjs');

function tmpRoot(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws587-closure-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
function runIn(root, script, args, opts = {}) {
  return spawnSync(process.execPath, [path.join(root, 'm0.5/project-control', script), ...args], {
    cwd: root, encoding: 'utf8', timeout: 180000, ...opts,
  });
}
function expectOk(r, label) {
  assert.equal(r.status, 0, `${label}: ${r.stderr || r.stdout}`);
  return r.stdout;
}
// Classification of the only two tier files allowed to contain the
// canonical checkout path (see report section 3 for rationale):
// - TASK-LEDGER.json              HISTORICAL: stored workspace field data.
// - cpea-v2/.../policy.mjs        NON_BLOCKER: gateway diagnostic commands
//                                 never invoked by any MVP CLI.
const CANONICAL_EXCEPTIONS = new Set([
  'm0.5/project-control/TASK-LEDGER.json',
  'm0.5/cpea-v2/privileged-gateway/policy.mjs',
]);

test('WS587 no tier file references the canonical checkout except classified exceptions', () => {
  const offenders = [];
  for (const rel of HANDOFF_TIERS.mvp) {
    if (CANONICAL_EXCEPTIONS.has(rel)) continue;
    const text = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    if (text.includes(CANONICAL)) offenders.push(rel);
  }
  assert.deepEqual(offenders, []);
});

test('WS587 gateway policy prefix is the only code exception and no MVP CLI calls the gateway', () => {
  const policy = fs.readFileSync(gatewayPolicy, 'utf8');
  const hits = policy.split('\n').filter(l => l.includes(CANONICAL));
  assert.equal(hits.length, 0);
  const prefixLines = policy.split('\n').filter(l => l.includes('requireCwdPrefix'));
  assert.equal(prefixLines.length, 4);
  for (const line of prefixLines) assert.match(line, /requireCwdPrefix:REPO_ROOT/);

  const mvpClis = [
    'local-mvp-smoke.mjs', 'local-mvp-workflow.mjs', 'local-mvp-pack.mjs',
    'local-task-intake.mjs', 'local-task-submit.mjs', 'local-task-board-view.mjs',
    'local-task-readiness.mjs', 'local-task-export.mjs', 'local-task-import.mjs',
    'local-handoff-check.mjs',
  ];
  for (const name of mvpClis) {
    const src = fs.readFileSync(path.join(ROOT, 'm0.5/project-control', name), 'utf8');
    assert.doesNotMatch(src, /handleRequest|privileged-gateway\/(gateway|policy)\.mjs.*import|from '.*gateway\.mjs'/, name);
  }
});

test('WS587 packager and checker share one manifest (no second file list)', () => {
  const packSrc = fs.readFileSync(path.join(ROOT, 'm0.5/project-control/local-mvp-pack.mjs'), 'utf8');
  assert.match(packSrc, /from '\.\/local-handoff-check\.mjs'/);
  assert.match(packSrc, /HANDOFF_TIERS\.mvp/);
  // The packager must not enumerate tier entries itself.
  assert.equal(packSrc.includes("'m0.5/project-control/task-board.mjs'"), false);
  assert.equal(packSrc.includes("'m0.5/project-control/local-task-intake.mjs'"), false);
});

test('WS587 tier import closure stays inside the manifest', () => {
  // WS710 (B-709-4): closure now covers DYNAMIC imports too, with the
  // WS608 lean-tier design made explicit — STATIC edges from MVP files
  // must stay inside the MVP tier; DYNAMIC (lazy) edges may reach the
  // integrated tier (optional runtime paths, e.g. cai-runner ->
  // dispatch-authorizer -> approval broker) but nowhere else.
  const tier = new Set(HANDOFF_TIERS.mvp);
  const integrated = new Set(HANDOFF_TIERS.integrated);
  const resolveRel = (fromAbs, spec) => path.resolve(path.dirname(fromAbs), spec).slice(ROOT.length + 1);
  const edgesOf = (rel, dynamicToo) => {
    const abs = path.join(ROOT, rel);
    assert.ok(fs.existsSync(abs), rel);
    const text = fs.readFileSync(abs, 'utf8');
    const out = [...text.matchAll(/from\s+'(\.[^']+)'/g)].map((m) => resolveRel(abs, m[1]));
    if (dynamicToo) out.push(...[...text.matchAll(/import\s*\(\s*'(\.[^']+)'/g)].map((m) => resolveRel(abs, m[1])));
    return out;
  };
  // Phase 1 (original invariant): static closure of the MVP tier.
  const staticSeen = new Set();
  const sStack = [...tier].filter(x => x.endsWith('.mjs'));
  while (sStack.length) {
    const rel = sStack.pop();
    if (staticSeen.has(rel)) continue;
    staticSeen.add(rel);
    for (const t of edgesOf(rel, false)) if (!staticSeen.has(t)) sStack.push(t);
  }
  assert.deepEqual([...staticSeen].filter(x => !tier.has(x)), [], 'static closure must stay inside the MVP tier');
  // Phase 2 (WS710): full closure incl. dynamic edges must stay within
  // MVP ∪ integrated.
  const allSeen = new Set();
  const dStack = [...tier].filter(x => x.endsWith('.mjs'));
  while (dStack.length) {
    const rel = dStack.pop();
    if (allSeen.has(rel)) continue;
    allSeen.add(rel);
    for (const t of edgesOf(rel, true)) if (!allSeen.has(t)) dStack.push(t);
  }
  assert.deepEqual([...allSeen].filter(x => !tier.has(x) && !integrated.has(x)), [], 'dynamic closure may reach the integrated tier only');
});

test('WS587 newly packed and moved package runs the offline lifecycle independently', (t) => {
  const base = tmpRoot(t);
  const packed = path.join(base, 'packed');
  assert.equal(packMvpTier({ outPath: packed }).ok, true);
  const moved = path.join(base, 'elsewhere', 'moved-pack');
  fs.mkdirSync(path.dirname(moved), { recursive: true });
  fs.renameSync(packed, moved);
  assert.equal(fs.existsSync(packed), false);

  expectOk(runIn(moved, 'local-handoff-check.mjs', []), 'checker in moved pack');
  const sample = path.join(moved, 'docs/examples/local-task.sample.json');
  expectOk(runIn(moved, 'local-task-intake.mjs', [sample]), 'intake in moved pack');
  const srcWs = path.join(base, 'ws-src');
  const dstWs = path.join(base, 'ws-dst');
  expectOk(runIn(moved, 'local-task-submit.mjs', ['--task', sample, '--workspace', srcWs]), 'submit in moved pack');
  const board = JSON.parse(expectOk(runIn(moved, 'local-task-board-view.mjs', ['--workspace', srcWs, '--json']), 'board in moved pack'));
  assert.deepEqual(board.tasks.map(x => x.task_id), ['SAMPLE-001']);
  const check = JSON.parse(expectOk(runIn(moved, 'local-task-readiness.mjs', ['--workspace', srcWs, '--task', 'SAMPLE-001', '--json']), 'check in moved pack'));
  assert.equal(check.task.readiness, 'READY_FOR_REVIEW');
  const pkg = JSON.parse(expectOk(runIn(moved, 'local-task-export.mjs', ['--workspace', srcWs, '--task', 'SAMPLE-001', '--json']), 'export in moved pack'));
  const pkgFile = path.join(base, 'export.json');
  fs.writeFileSync(pkgFile, JSON.stringify(pkg, null, 2));
  const imp = JSON.parse(expectOk(runIn(moved, 'local-task-import.mjs', ['--workspace', dstWs, '--file', pkgFile, '--json']), 'import in moved pack'));
  assert.equal(imp.status, 'IMPORTED');
  assert.equal(imp.authorization.granted, false);
});

test('WS587 docs state Node requirements honestly and packaging/moved-package guidance', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.equal(pkg.engines?.node, '>=22');
  const major = Number(String(process.versions.node || '').split('.')[0]);
  assert.ok(Number.isInteger(major) && major >= 18, `runtime node ${process.version}`);
  assert.match(pkg.scripts['test:mvp'], /ws587-mvp-compatibility-closure\.test\.mjs/);

  const handoff = fs.readFileSync(path.join(ROOT, 'docs/LOCAL-MVP-HANDOFF.md'), 'utf8');
  assert.equal(handoff.includes(CANONICAL), false);
  assert.match(handoff, /Node.js >= 22/);
  assert.match(handoff, /Node 20 trở xuống đã hết hỗ trợ bảo mật/);
  assert.match(handoff, /mvp:pack/);
  assert.match(handoff, /ngoài `\/tmp`/);
});
