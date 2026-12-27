import { canonicalProtectedPresent, CANONICAL_SKIP_REASON, brokerEnvAvailable, BROKER_ENV_SKIP_REASON } from './helpers/ws608-protected-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { runBacklogLoop } from '../cai-supervisor.mjs';
import { executeItem } from '../backlog-executor.mjs';
import { validateLocalEvidenceArtifacts } from '../result-schema.mjs';

// WS565 (CAI-GRANT-P2-WS565-CORE-MVP-ACCEPTANCE): end-to-end local fixture
// Plan -> validation -> supervisor -> handler -> evidence -> verification ->
// progress COMPLETED -> restart without rerun. No live model/provider calls:
// node.test.file runs one tiny isolated probe test through the real handler.
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const ALLOW = async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' });
const LOCK_REL = 'm0.5/approval-broker/src/lock.js';
const WAL_REL = 'm0.5/approval-broker/src/wal.js';
const LOCK_HASH = 'c73c8b95c82f4cf963a952aa947dbd61fa73d607a02837f21ddb304b94da38c0';
const WAL_HASH = '4430dcde7be592b867ca89b27dce707754582172e8f52069c4af45c031091007';
const shaOf = (s) => crypto.createHash('sha256').update(s).digest('hex');
const shaFile = (p) => shaOf(fs.readFileSync(p));
const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
function canonical(it) {
  const p = {};
  if (typeof it.test_file === 'string') p.test_file = it.test_file;
  if (Array.isArray(it.files)) p.files = it.files.map(String);
  if (it.expected_hashes && typeof it.expected_hashes === 'object') {
    const sorted = {};
    for (const k of Object.keys(it.expected_hashes).sort()) sorted[k] = String(it.expected_hashes[k]);
    p.expected_hashes = sorted;
  }
  return p;
}
function fingerprint(planPath, items) {
  const mapped = items.map(it => {
    const base = { id: it.id, title: it.title, deps: it.deps, blocked: !!it.blocked, kind: it.kind, handler: it.handler || null };
    const hp = canonical(it);
    return Object.keys(hp).length ? { ...base, handler_params: hp } : base;
  });
  return shaOf(JSON.stringify({ planPath: path.resolve(planPath), items: mapped }));
}
function normalized(id, over = {}) {
  return {
    id, title: id.toLowerCase(), deps: [], priority: 'P2', risk: 'LOW', kind: 'general',
    handler: 'hashes.verify', task_class: null, required_capabilities: [], required_tools: [],
    required_model_capabilities: [], resource_requirements: {}, acceptance: '', blocked: false,
    blocker_reason: null, max_retries: 2, expected_hashes: { [LOCK_REL]: LOCK_HASH }, ...over,
  };
}
function makeState() {
  const dir = fs.mkdtempSync(path.join(ROOT, '.ws565-fixture-'));
  return { dir, state: path.join(dir, 'state'), planPath: path.join(dir, 'plan.json') };
}
function writePlan(planPath, items) {
  fs.mkdirSync(path.dirname(planPath), { recursive: true });
  fs.writeFileSync(planPath, JSON.stringify({ items }, null, 2));
}
function run(state, planPath, executor, extra = {}) {
  return runBacklogLoop({ allowLegacyExecutor: true,
    authorizeDispatch: ALLOW, root: ROOT, stateDir: state, planPath,
    maxCycles: 4, maxItemsPerCycle: 2, intervalMs: 1, waitingBackoffMs: 1, executor, ...extra,
  });
}
function hashesOf(state) {
  return {
    progress: shaFile(path.join(state, 'backlog-progress.json')),
    snapshot: fs.existsSync(path.join(state, 'backlog-plan.snapshot.json')) ? shaFile(path.join(state, 'backlog-plan.snapshot.json')) : null,
  };
}
function assertEvidenceValid(evidence) {
  assert.ok(Array.isArray(evidence) && evidence.length > 0);
  for (const e of evidence) {
    assert.equal(typeof e, 'object');
    assert.match(e.sha256, /^[a-f0-9]{64}$/);
    assert.equal(e.sha256, shaFile(path.join(ROOT, e.path)));
    const rel = path.relative(ROOT, path.resolve(ROOT, e.path));
    assert.ok(rel && !rel.startsWith('..') && !path.isAbsolute(rel));
  }
  const chk = validateLocalEvidenceArtifacts({ root: ROOT, evidence, readFile: (p) => fs.readFileSync(p) });
  assert.equal(chk.ok, true, JSON.stringify(chk));
}

test('WS565 E2E hashes.verify completes with real evidence and restart does not rerun', async (t) => {
  if (!canonicalProtectedPresent()) { t.skip(CANONICAL_SKIP_REASON); return; }
  const fx = makeState();
  writePlan(fx.planPath, [{
    id: 'H1', title: 'verify protected-ish hashes', deps: [], handler: 'hashes.verify',
    files: [LOCK_REL, WAL_REL],
    expected_hashes: { [LOCK_REL]: LOCK_HASH, [WAL_REL]: WAL_HASH },
  }]);
  try {
    const r1 = await run(fx.state, fx.planPath, executeItem);
    assert.equal(r1.ok, true);
    assert.equal(r1.summary.counts.COMPLETED, 1);
    let prog = readJson(path.join(fx.state, 'backlog-progress.json'));
    assert.equal(prog.items.H1.status, 'COMPLETED');
    assert.equal(prog.items.H1.attempts, 1);
    assertEvidenceValid(prog.items.H1.evidence);
    assert.deepEqual(prog.items.H1.evidence.map(e => e.path).sort(), [LOCK_REL, WAL_REL].sort());
    const snap = readJson(path.join(fx.state, 'backlog-plan.snapshot.json'));
    assert.equal(snap.version, 2);
    assert.equal(snap.plan_fingerprint, prog.plan_fingerprint);
    assert.equal(snap.plan_fingerprint, fingerprint(fx.planPath, snap.items));
    const manifest = readJson(path.join(fx.state, 'evidence-manifest.json'));
    assert.deepEqual(manifest.entries.map(e => e.path).sort(), [LOCK_REL, WAL_REL].sort());
    assert.ok(manifest.entries.every(e => e.refs.some(ref => ref.item_id === 'H1' && ref.status === 'COMPLETED')));

    let calls = 0;
    const r2 = await run(fx.state, fx.planPath, async () => { calls++; return { ok: false, blocked: true, reason: 'MUST_NOT_RERUN' }; });
    assert.equal(r2.ok, true);
    assert.equal(calls, 0);
    prog = readJson(path.join(fx.state, 'backlog-progress.json'));
    assert.equal(prog.items.H1.status, 'COMPLETED');
    assert.equal(prog.items.H1.attempts, 1);
  } finally { fs.rmSync(fx.dir, { recursive: true, force: true }); }
});

test('WS565 E2E node.test.file completes with log artifact and restart does not rerun', async () => {
  const probeRel = `m0.5/project-control/tests/ws565-tmp-pass-${process.pid}.test.mjs`;
  const probeAbs = path.join(ROOT, probeRel);
  fs.writeFileSync(probeAbs, "import test from 'node:test';\nimport assert from 'node:assert/strict';\ntest('ws565 probe', () => assert.equal(2 + 2, 4));\n");
  const fx = makeState();
  writePlan(fx.planPath, [{ id: 'N1', title: 'node probe', deps: [], handler: 'node.test.file', test_file: probeRel }]);
  // Run through a plain child Node process (not nested under --test) so the
  // handler's spawned probe test really executes instead of hitting Node's
  // recursive-test guard in this harness process.
  const runnerPath = path.join(fx.dir, 'runner.mjs');
  const callsPath = path.join(fx.dir, 'spy-calls.txt');
  fs.writeFileSync(runnerPath, `
import fs from 'node:fs';
import { runBacklogLoop } from ${JSON.stringify(pathToFileURL(path.join(ROOT, 'm0.5/project-control/cai-supervisor.mjs')).href)};
import { executeItem } from ${JSON.stringify(pathToFileURL(path.join(ROOT, 'm0.5/project-control/backlog-executor.mjs')).href)};
const [stateDir, planPath, mode, callsPath] = process.argv.slice(2);
const executor = mode === 'spy'
  ? async () => { fs.appendFileSync(callsPath, 'x'); return { ok: false, blocked: true, reason: 'MUST_NOT_RERUN' }; }
  : executeItem;
const r = await runBacklogLoop({ allowLegacyExecutor: true,
  authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),
  root: ${JSON.stringify(ROOT)}, stateDir, planPath, maxCycles: 4, maxItemsPerCycle: 2, intervalMs: 1, waitingBackoffMs: 1, executor,
});
console.log(JSON.stringify(r));
`);
  const runPlain = (mode) => {
    const env = { ...process.env };
    delete env.NODE_TEST_CONTEXT;
    const cp = spawnSync(process.execPath, [runnerPath, fx.state, fx.planPath, mode, callsPath], { cwd: ROOT, encoding: 'utf8', env });
    assert.equal(cp.status, 0, cp.stderr || cp.stdout);
    return JSON.parse(cp.stdout.trim().split('\n').pop());
  };
  try {
    const r1 = runPlain('real');
    assert.equal(r1.ok, true);
    assert.equal(r1.summary.counts.COMPLETED, 1);
    let prog = readJson(path.join(fx.state, 'backlog-progress.json'));
    assert.equal(prog.items.N1.status, 'COMPLETED');
    assert.equal(prog.items.N1.evidence.length, 1);
    assertEvidenceValid(prog.items.N1.evidence);
    const relState = path.relative(ROOT, fx.state).split(path.sep).join('/');
    assert.ok(prog.items.N1.evidence[0].path.startsWith(`${relState}/.cai-backlog-evidence/`));
    assert.match(fs.readFileSync(path.join(ROOT, prog.items.N1.evidence[0].path), 'utf8'), /ws565 probe/);
    const manifest = readJson(path.join(fx.state, 'evidence-manifest.json'));
    assert.equal(manifest.entries[0].path, prog.items.N1.evidence[0].path);

    const r2 = runPlain('spy');
    assert.equal(r2.ok, true);
    assert.equal(fs.existsSync(callsPath), false);
    prog = readJson(path.join(fx.state, 'backlog-progress.json'));
    assert.equal(prog.items.N1.attempts, 1);
  } finally {
    try { fs.unlinkSync(probeAbs); } catch {}
    fs.rmSync(fx.dir, { recursive: true, force: true });
  }
});

test('WS565 missing or hash-mismatched evidence never becomes COMPLETED', async () => {
  for (const mode of ['missing', 'wrong-hash']) {
    const fx = makeState();
    writePlan(fx.planPath, [{ id: 'E1', title: 'bad evidence', deps: [], handler: 'custom.evidence' }]);
    try {
      const executor = async () => {
        if (mode === 'missing') {
          return { ok: true, version: 'cai-result-v1', evidence: [{ path: path.join(path.relative(ROOT, fx.state), '.cai-backlog-evidence', 'nope.log').split(path.sep).join('/'), sha256: '0'.repeat(64) }] };
        }
        const abs = path.join(fx.state, '.cai-backlog-evidence', 'actual.log');
        fs.mkdirSync(path.dirname(abs), { recursive: true });
        fs.writeFileSync(abs, 'actual');
        return { ok: true, version: 'cai-result-v1', evidence: [{ path: path.relative(ROOT, abs).split(path.sep).join('/'), sha256: 'f'.repeat(64) }] };
      };
      const r = await run(fx.state, fx.planPath, executor);
      assert.equal(r.ok, true, mode);
      assert.equal(r.summary.counts.COMPLETED, 0, mode);
      const prog = readJson(path.join(fx.state, 'backlog-progress.json'));
      assert.equal(prog.items.E1.status, 'UNKNOWN', mode);
      assert.equal(prog.items.E1.blocker_reason, 'INVALID_RESULT_SHAPE', mode);
      assert.equal(fs.existsSync(path.join(fx.state, 'evidence-manifest.json')), false, mode);
    } finally { fs.rmSync(fx.dir, { recursive: true, force: true }); }
  }
});

test('WS565 bad handler params fail closed before dispatch', async () => {
  const fx = makeState();
  writePlan(fx.planPath, [{ id: 'B1', title: 'bad params', deps: [], handler: 'hashes.verify', files: ['/etc/passwd'] }]);
  let calls = 0;
  try {
    const r = await run(fx.state, fx.planPath, async () => { calls++; return { ok: true }; });
    assert.equal(r.ok, false);
    assert.equal(r.reason, 'MALFORMED_PLAN_ITEM_PARAM');
    assert.equal(calls, 0);
    assert.equal(fs.existsSync(path.join(fx.state, 'backlog-progress.json')), false);
  } finally { fs.rmSync(fx.dir, { recursive: true, force: true }); }
});

test('WS565 corrupt snapshot fails closed and preserves checkpoint', async () => {
  const fx = makeState();
  const items = [{ id: 'B', title: 'b', deps: [], handler: 'hashes.verify', expected_hashes: { [LOCK_REL]: LOCK_HASH } }];
  writePlan(fx.planPath, items);
  const snapItem = normalized('B');
  const fp = fingerprint(fx.planPath, [snapItem]);
  fs.mkdirSync(fx.state, { recursive: true });
  fs.writeFileSync(path.join(fx.state, 'backlog-plan.snapshot.json'), '{corrupt');
  fs.writeFileSync(path.join(fx.state, 'backlog-progress.json'), JSON.stringify({
    version: 1, updated_at: '2026-12-10T00:00:00.000Z', plan_fingerprint: fp,
    fingerprint_version: 2, snapshot_version: 2,
    items: { B: { status: 'PENDING', attempts: 0, evidence: [], last_error: null, blocker_reason: null } },
  }, null, 2));
  let calls = 0;
  try {
    const before = hashesOf(fx.state);
    const r = await run(fx.state, fx.planPath, async () => { calls++; return { ok: true }; });
    assert.equal(r.ok, false);
    assert.equal(r.detail, 'SNAPSHOT_CORRUPT');
    assert.equal(calls, 0);
    assert.deepEqual(hashesOf(fx.state), before);
  } finally { fs.rmSync(fx.dir, { recursive: true, force: true }); }
});

test('WS565 CLAIMED orphan quarantines without dispatch by default', async () => {
  const fx = makeState();
  const items = [{ id: 'B', title: 'b', deps: [], handler: 'hashes.verify', expected_hashes: { [LOCK_REL]: LOCK_HASH } }];
  writePlan(fx.planPath, items);
  const snapItem = normalized('B');
  const fp = fingerprint(fx.planPath, [snapItem]);
  fs.mkdirSync(fx.state, { recursive: true });
  fs.writeFileSync(path.join(fx.state, 'backlog-plan.snapshot.json'), JSON.stringify({
    version: 2, snapshot_version: 2, fingerprint_version: 2, plan_fingerprint: fp,
    updated_at: '2026-12-10T00:00:00.000Z', items: [snapItem],
  }, null, 2));
  fs.writeFileSync(path.join(fx.state, 'backlog-progress.json'), JSON.stringify({
    version: 1, updated_at: '2026-12-10T00:00:00.000Z', plan_fingerprint: fp,
    fingerprint_version: 2, snapshot_version: 2,
    items: { B: { status: 'CLAIMED', attempts: 1, evidence: [], last_error: null, blocker_reason: null } },
  }, null, 2));
  let calls = 0;
  try {
    const r = await run(fx.state, fx.planPath, async () => { calls++; return { ok: false, blocked: true, reason: 'MUST_NOT_DISPATCH' }; });
    assert.equal(r.ok, true);
    assert.equal(calls, 0);
    assert.deepEqual(r.crash_orphans, ['B']);
    const prog = readJson(path.join(fx.state, 'backlog-progress.json'));
    assert.equal(prog.items.B.status, 'BLOCKED');
    assert.equal(prog.items.B.blocker_reason, 'CLAIMED_IN_FLIGHT_QUARANTINED');
    assert.equal(prog.items.B.attempts, 1);
  } finally { fs.rmSync(fx.dir, { recursive: true, force: true }); }
});

test('WS565 executor exception does not fabricate evidence or completion', async () => {
  const fx = makeState();
  writePlan(fx.planPath, [{ id: 'X1', title: 'explodes', deps: [], handler: 'custom.boom', max_retries: 0 }]);
  try {
    const r = await run(fx.state, fx.planPath, async () => { throw new Error('WS565_EXECUTOR_BOOM'); });
    assert.equal(r.ok, true);
    assert.equal(r.summary.counts.COMPLETED, 0);
    const prog = readJson(path.join(fx.state, 'backlog-progress.json'));
    assert.equal(prog.items.X1.status, 'FAILED_MAX_RETRIES');
    assert.deepEqual(prog.items.X1.evidence, []);
    assert.equal(fs.existsSync(path.join(fx.state, 'evidence-manifest.json')), false);
  } finally { fs.rmSync(fx.dir, { recursive: true, force: true }); }
});

test('WS565 rerunning the same hashes fixture is stable across restarts', async (t) => {
  if (!canonicalProtectedPresent()) { t.skip(CANONICAL_SKIP_REASON); return; }
  const fx = makeState();
  writePlan(fx.planPath, [{
    id: 'H1', title: 'stable hashes', deps: [], handler: 'hashes.verify',
    files: [LOCK_REL], expected_hashes: { [LOCK_REL]: LOCK_HASH },
  }]);
  try {
    const r1 = await run(fx.state, fx.planPath, executeItem);
    assert.equal(r1.summary.counts.COMPLETED, 1);
    let calls = 0;
    const r2 = await run(fx.state, fx.planPath, async () => { calls++; return { ok: false, blocked: true, reason: 'MUST_NOT_RERUN' }; });
    const r3 = await run(fx.state, fx.planPath, async () => { calls++; return { ok: false, blocked: true, reason: 'MUST_NOT_RERUN' }; });
    assert.equal(r2.ok, true);
    assert.equal(r3.ok, true);
    assert.equal(calls, 0);
    const prog = readJson(path.join(fx.state, 'backlog-progress.json'));
    assert.equal(prog.items.H1.status, 'COMPLETED');
    assert.equal(prog.items.H1.attempts, 1);
    assertEvidenceValid(prog.items.H1.evidence);
  } finally { fs.rmSync(fx.dir, { recursive: true, force: true }); }
});
