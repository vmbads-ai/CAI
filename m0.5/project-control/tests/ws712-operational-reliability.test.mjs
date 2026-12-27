// CAI-WORK-712 (Operational Reliability & Activation Gap Closure):
// multi-process recovery invariants proven with REAL child processes —
// concurrent recoveries claim once, live leases are never stolen,
// checkpoint writes never regress, crash/kill mid-flight is safe —
// plus a time-boxed soak run and a fresh-session smoke of the patched
// plugin on a copy. All in isolated sandboxes; live plugin untouched,
// no production store, nothing staged.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { openBatchBoard, loadBatchLedger } from '../batch-ledger.mjs';
import { buildProjectSpec, createProject, loadProject } from '../project-mode.mjs';
import { inspectWorkspace, recoverWorkspace, readCheckpoint, checkpointPath, writeCheckpoint } from '../autonomous-operations.mjs';
import { runBatch, makeShellExecutor } from '../batch-engine.mjs';
import { parseWorkOrder, decomposeRequirements } from '../batch-workorder.mjs';
import { createBatchLedger, verifyBatch } from '../batch-ledger.mjs';
import { canonicalProtectedPresent, CANONICAL_SKIP_REASON, privateTreePresent, PRIVATE_TREE_SKIP_REASON } from './helpers/ws608-protected-fixture.mjs';

// WS774: prefer the live plugin; fall back to the tracked vendor copy
// so clean clones/CI run these tests instead of skipping them.
const PLUGIN_DIR_WS774 = (() => {
  const live = path.join(os.homedir(), '.config/opencode/plugins/model-fallback');
  if (fs.existsSync(path.join(live, 'index.js'))) return live;
  return path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../../vendor-model-fallback');
})();




const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const PC = path.join(ROOT, 'm0.5/project-control');
const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function tmpDir(t) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'ws712-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
}
const OPS_PATH = path.join(PC, 'autonomous-operations.mjs');
function recoverChildScript(workDir, outFile) {
  return `
    import fs from 'node:fs';
    import { recoverWorkspace } from ${JSON.stringify('file://' + OPS_PATH)};
    const report = await recoverWorkspace(${JSON.stringify(workDir)}, {});
    fs.writeFileSync(${JSON.stringify(outFile)}, JSON.stringify({ conclusion: report.conclusion, actions: report.projects.map(p => p.action) }));
  `;
}
function runChild(scriptSource, dir, label) {
  const script = path.join(dir, `${label}.mjs`);
  fs.writeFileSync(script, scriptSource);
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [script], { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = ''; let err = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('close', (code) => resolve({ code, out, err, child }));
  });
}

test('WS712 rules are documented in ops module', () => {
  const ops = fs.readFileSync(OPS_PATH, 'utf8');
  assert.match(ops, /multi-process guard/);
  assert.match(ops, /never overwrite a NEWER valid/);
});

test('WS712 concurrent recovery: two processes, one claim, no regression, checkpoint intact', async (t) => {
  const dir = tmpDir(t);
  const spec = buildProjectSpec({
    goal: 'g', projectId: 'MP712',
    steps: [
      { text: 'counted step', command: 'mkdir -p out && printf "x\\n" >> out/counter.txt' },
      { text: 'second', depends_on: ['R1'], command: 'printf "y\\n" >> out/counter2.txt && touch out/b.txt' },
    ],
  });
  assert.equal(createProject(spec, { workDir: dir }).ok, true);
  // plant a dead lease so BOTH processes see INTERRUPTED_STALE
  const board = openBatchBoard(path.join(dir, 'MP712-ledger.json'));
  assert.equal(board.claim('MP712-T01', { owner: 'dead', machine: 'MACBOX', ctx: {}, leaseMs: 1 }).ok, true);
  await sleep(40);
  const [a, b] = await Promise.all([
    runChild(recoverChildScript(dir, path.join(dir, 'child-a.json')), dir, 'child-a'),
    runChild(recoverChildScript(dir, path.join(dir, 'child-b.json')), dir, 'child-b'),
  ]);
  assert.equal(a.code, 0, a.err);
  assert.equal(b.code, 0, b.err);
  const proj = loadProject(dir, 'MP712');
  assert.equal(proj.spec.status, 'COMPLETED_VERIFIED', `final envelope must be VERIFIED, got ${proj.spec.status} (loser-downgrade regression)`);
  assert.equal(readCheckpoint(dir).integrity_ok, true, 'checkpoint must remain integrity-valid after concurrent writes');
  const ledger = loadBatchLedger(path.join(dir, 'MP712-ledger.json'));
  const t1 = ledger.tasks.find((x) => x.task_id === 'MP712-T01');
  // attempt_count: planted dead claim (1) + exactly one real execution (1) = 2.
  // The exactly-once signal is the counter file below (side effect count).
  assert.equal(t1.attempt_count, 2, `expected planted claim + one execution, got ${t1.attempt_count}`);
  const counterLines = fs.readFileSync(path.join(dir, 'out', 'counter.txt'), 'utf8').trim().split('\n').filter(Boolean);
  assert.equal(counterLines.length, 1, 'side effect must happen exactly once');
  assert.equal(verifyBatch(path.join(dir, 'MP712-ledger.json')).conclusion, 'DONE_VERIFIED');
});

test('WS712 live lease: child holds lease, parent recover skips; after expiry completes', async (t) => {
  const dir = tmpDir(t);
  const spec = buildProjectSpec({
    goal: 'g', projectId: 'LIVE712',
    steps: [{ text: 'only step', command: 'mkdir -p out && printf "z\\n" > out/z.txt' }],
  });
  createProject(spec, { workDir: dir });
  const holdScript = `
    import { openBatchBoard } from ${JSON.stringify('file://' + path.join(PC, 'batch-ledger.mjs'))};
    const b = openBatchBoard(${JSON.stringify(path.join(dir, 'LIVE712-ledger.json'))});
    const c = b.claim('LIVE712-T01', { owner: 'holder', machine: 'MACBOX', ctx: {}, leaseMs: 3000 });
    console.log('claimed:' + c.ok);
    await new Promise(r => setTimeout(r, 60000));
  `;
  const holdFile = path.join(dir, 'holder.mjs');
  fs.writeFileSync(holdFile, holdScript);
  const holder = spawn(process.execPath, [holdFile], { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] });
  try {
    await new Promise((resolve, reject) => {
      const to = setTimeout(() => reject(new Error('holder did not claim in time')), 8000);
      holder.stdout.on('data', (d) => { if (String(d).includes('claimed:true')) { clearTimeout(to); resolve(); } });
      holder.on('error', reject);
    });
    const insp = inspectWorkspace(dir);
    assert.equal(insp.projects[0].state, 'RUNNING_OTHER_WORKER');
    const rec1 = await recoverWorkspace(dir, {});
    assert.equal(rec1.projects[0].action, 'SKIPPED_LIVE_LEASE');
    await sleep(3200); // lease (3s) expires
    const rec2 = await recoverWorkspace(dir, {});
    assert.equal(rec2.conclusion, 'RECOVERED_ALL', JSON.stringify(rec2.projects));
  } finally {
    holder.kill('SIGKILL');
  }
});

test('WS712 crash-during-checkpoint + checkpoint/ledger skew: torn tmp ignored, drift reconciled from ledger', async (t) => {
  const dir = tmpDir(t);
  const spec = buildProjectSpec({
    goal: 'g', projectId: 'SKEW712',
    steps: [{ text: 'a', command: 'mkdir -p out && printf "a\\n" > out/a.txt' }],
  });
  createProject(spec, { workDir: dir });
  // torn tmp checkpoint from a "crashed" writer must be invisible
  fs.writeFileSync(path.join(dir, 'operations-checkpoint.json.tmp-999-partial'), '{"schema": "cai-opera');
  assert.equal(readCheckpoint(dir), null, 'tmp debris must not be read as checkpoint');
  const rec1 = await recoverWorkspace(dir, {});
  assert.equal(rec1.conclusion, 'RECOVERED_ALL');
  assert.equal(readCheckpoint(dir).integrity_ok, true);
  // simulate ledger advancing AFTER checkpoint (crash between checkpoint and ledger settle):
  // append a valid event line (hash changes -> drift), then recover must reconcile.
  const eventsPath = `${path.join(dir, 'SKEW712-ledger.json')}.events.jsonl`;
  fs.appendFileSync(eventsPath, JSON.stringify({ ts: new Date().toISOString(), event: 'TASK_CLAIMED', task_id: 'SKEW712-T01' }) + '\n');
  const insp = inspectWorkspace(dir);
  assert.equal(insp.checkpoint.exists, true);
  const rec2 = await recoverWorkspace(dir, {});
  assert.ok(rec2.drifted_projects.includes('SKEW712'), 'drift must be detected and reported');
  assert.equal(readCheckpoint(dir).integrity_ok, true, 'fresh checkpoint rewritten after drift');
  assert.equal(loadProject(dir, 'SKEW712').spec.status, 'COMPLETED_VERIFIED', 'drift must not downgrade truth');
});

test('WS712 kill -9 mid-execution: lease stays CLAIMED (never stolen, never DONE), later expiry recovers', async (t) => {
  const dir = tmpDir(t);
  const spec = buildProjectSpec({
    goal: 'g', projectId: 'KILL712',
    steps: [{ text: 'slow', command: 'sleep 30 && mkdir -p out && printf "slow\\n" > out/s.txt' }],
  });
  createProject(spec, { workDir: dir });
  const childScript = `
    import { recoverWorkspace } from ${JSON.stringify('file://' + OPS_PATH)};
    await recoverWorkspace(${JSON.stringify(dir)}, {});
  `;
  const script = path.join(dir, 'victim.mjs');
  fs.writeFileSync(script, childScript);
  const victim = spawn(process.execPath, [script], { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] });
  await sleep(1500);
  victim.kill('SIGKILL');
  await new Promise((r) => victim.on('close', r));
  await sleep(100);
  const insp = inspectWorkspace(dir);
  // killed worker's lease is still live (15m engine lease) -> never stolen
  assert.equal(insp.projects[0].state, 'RUNNING_OTHER_WORKER', JSON.stringify(insp.projects[0].signals));
  const rec = await recoverWorkspace(dir, {});
  assert.equal(rec.projects[0].action, 'SKIPPED_LIVE_LEASE');
  const ledger = loadBatchLedger(path.join(dir, 'KILL712-ledger.json'));
  const tk = ledger.tasks[0];
  assert.notEqual(tk.state, 'DONE_VERIFIED', 'killed task must never become DONE (false-DONE guard)');
  assert.equal(fs.existsSync(path.join(dir, 'out', 's.txt')), false, 'side effect never happened');
});

test('WS712 soak: 60-task mixed batch drains deterministically, recover idempotent', async (t) => {
  const dir = tmpDir(t);
  const lines = [];
  for (let i = 1; i <= 60; i++) {
    const kind = i % 5;
    if (kind === 0) lines.push(`- [ ] soak-${i} \`cmd: exit 3\``);                 // always fails
    else if (kind === 1) lines.push(`- [ ] soak-${i} \`cmd: mkdir -p out && printf "ok${i}\\n" > out/f${i}.txt\``); // ok
    else if (kind === 2) lines.push(`- [ ] soak-${i} \`cmd: sleep 0.05 && mkdir -p out && printf "slow${i}\\n" > out/f${i}.txt\``); // slow ok
    else if (kind === 3) lines.push(`- [ ] soak-${i} \`cmd: mkdir -p out && printf "mid${i}\\n" > out/f${i}.txt\``); // ok variant
    else lines.push(`- [ ] soak-${i} \`cmd: mkdir -p out && printf "last${i}\\n" > out/f${i}.txt\``); // ok variant
  }
  const { requirements } = parseWorkOrder(['# Soak', '', '## Steps', ...lines].join('\n'));
  const { tasks } = decomposeRequirements(requirements, { batchId: 'SOAK712' });
  const ledgerPath = path.join(dir, 'soak-ledger.json');
  createBatchLedger(ledgerPath, { batchId: 'SOAK712', requirements, tasks });
  const started = Date.now();
  const run = await runBatch({ ledgerPath, executor: makeShellExecutor({ cwd: dir }), concurrency: 4, maxAttempts: 2, backoffMs: () => 5, evidenceRoot: dir });
  const elapsed = Date.now() - started;
  assert.ok(elapsed < 60000, `soak must drain in bounded time, took ${elapsed}ms`);
  const ledger = loadBatchLedger(ledgerPath);
  const counts = {};
  for (const tk of ledger.tasks) counts[tk.state] = (counts[tk.state] || 0) + 1;
  // every 5th fails (12 tasks); the rest verify done with evidence
  assert.equal(counts.FAILED, 12, JSON.stringify(counts));
  assert.equal(counts.DONE_VERIFIED, 48, JSON.stringify(counts));
  assert.equal(run.stats.failed, 12);
  assert.equal(verifyBatch(ledgerPath).conclusion, 'PARTIAL_COMPLETE');
  // evidence intact for every DONE task
  for (const tk of ledger.tasks.filter((x) => x.state === 'DONE_VERIFIED')) {
    assert.ok((tk.evidence || []).length >= 1, `${tk.task_id} missing evidence`);
  }
});

test('WS712 fresh-session plugin smoke on an isolated copy (patched candidate loads fail-soft)', (t) => {
  const dir = tmpDir(t);
  const liveDir = PLUGIN_DIR_WS774;
  if (!fs.existsSync(path.join(liveDir, 'index.js'))) { t.skip('live plugin not present'); return; }
  const copyDir = path.join(dir, 'plugin');
  fs.mkdirSync(copyDir, { recursive: true });
  fs.copyFileSync(path.join(liveDir, 'index.js'), path.join(copyDir, 'index.js'));
  fs.writeFileSync(path.join(copyDir, 'package.json'), '{"type":"module"}\n'); // WS774: plugin index.js is ESM; Node 18 needs explicit type
  fs.copyFileSync(path.join(PC, 'patches/fallback-chain.candidate.json'), path.join(copyDir, 'fallback-chain.json'));
  const cli = (file) => spawnSync(file[0], file.slice(1), { cwd: copyDir, encoding: 'utf8', timeout: 60000 });
  for (const p of ['ws673a-context-budget-guard.patch', 'ws689-hosted-billing-guard.patch']) {
    const r = cli(['patch', '-p1', '-i', path.join(PC, 'patches', p)]);
    assert.equal(r.status, 0, `${p}: ${r.stderr}`);
  }
  assert.equal(cli([process.execPath, '--check', 'index.js']).status, 0);
  if (privateTreePresent()) assert.match(sha(path.join(copyDir, 'index.js')), /^5ee6aafc/);
  const smoke = spawnSync(process.execPath, ['--input-type=module', '-e', `
    const m = await import('./index.js');
    const d = m.default;
    if (!d || typeof d.setup !== 'function') { console.log('SMOKE_FAIL no setup'); process.exit(3); }
    const stop = await d.setup({});
    console.log('SMOKE_OK setup=' + typeof stop + ' id=' + d.id);
  `], { cwd: copyDir, encoding: 'utf8', timeout: 30000 });
  assert.equal(smoke.status, 0, smoke.stderr);
  assert.match(smoke.stdout, /SMOKE_OK/);
  // live untouched
  if (privateTreePresent()) assert.equal(sha(path.join(liveDir, 'index.js')), 'a37af1d0c02fedba1a2c555c9f8de3e9211b13066cd3319072d66dbe56cb093a');
  else t.skip(PRIVATE_TREE_SKIP_REASON);
});

test('WS712 governance: no production mutation from any rehearsal', (t) => {
  if (!canonicalProtectedPresent()) { t.skip(CANONICAL_SKIP_REASON); return; }
  assert.equal(sha(path.join(PC, 'TASK-LEDGER.json')), '3a2264198d514d9bf57efe03a8dde7a0390f738a9c7721bf75655c4e5b120391');
  assert.equal(sha(path.join(PC, '../approval-broker/src/lock.js')), 'c73c8b95c82f4cf963a952aa947dbd61fa73d607a02837f21ddb304b94da38c0');
  assert.equal(sha(path.join(PC, '../approval-broker/src/wal.js')), '4430dcde7be592b867ca89b27dce707754582172e8f52069c4af45c031091007');
  const live = path.join(PLUGIN_DIR_WS774, 'index.js');
  const chain = path.join(PLUGIN_DIR_WS774, 'fallback-chain.json');
  if (fs.existsSync(live)) assert.equal(sha(live), 'a37af1d0c02fedba1a2c555c9f8de3e9211b13066cd3319072d66dbe56cb093a');
  if (fs.existsSync(chain)) assert.equal(sha(chain), '25189c1ebf0605ab162cb491f779c8530013f57956046876137b4a29e1611c4f');
  assert.equal(fs.existsSync(path.join(os.homedir(), '.local/share/cai/experience')), false);
  const staged = spawnSync('git', ['diff', '--cached', '--name-only'], { cwd: ROOT, encoding: 'utf8' });
  assert.equal(staged.stdout.trim(), '');
});
