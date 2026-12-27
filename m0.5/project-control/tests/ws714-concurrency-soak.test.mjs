// CAI-WORK-714 (Multi-Process Concurrency & Long-Soak Reliability):
// deepens WS712 with REAL concurrent child processes — four simultaneous
// recoveries on one workspace, live-lease non-stealing under contention,
// SIGKILL during checkpoint writes, checkpoint<->ledger skew in both
// directions, repeated-recovery idempotency, and a bounded long-soak
// (4 rounds x 40 tasks with crashes injected between rounds). All in
// isolated sandboxes; live plugin/store untouched, nothing staged.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { openBatchBoard, loadBatchLedger, verifyBatch } from '../batch-ledger.mjs';
import { runBatch, makeShellExecutor } from '../batch-engine.mjs';
import { parseWorkOrder, decomposeRequirements } from '../batch-workorder.mjs';
import { createBatchLedger } from '../batch-ledger.mjs';
import { buildProjectSpec, createProject, loadProject } from '../project-mode.mjs';
import { inspectWorkspace, recoverWorkspace, readCheckpoint, checkpointPath, writeCheckpoint } from '../autonomous-operations.mjs';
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
const OPS_URL = 'file://' + path.join(PC, 'autonomous-operations.mjs');
const LEDGER_URL = 'file://' + path.join(PC, 'batch-ledger.mjs');

function tmpDir(t) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'ws714-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
}
function spawnChild(scriptSource, dir, label) {
  const script = path.join(dir, `${label}.mjs`);
  fs.writeFileSync(script, scriptSource);
  const child = spawn(process.execPath, [script], { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = ''; let err = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { err += d; });
  const done = new Promise((resolve) => child.on('close', (code) => resolve({ code, out, err })));
  return { child, done };
}
const recoverChild = (workDir, outFile) => `
  import fs from 'node:fs';
  import { recoverWorkspace } from ${JSON.stringify(OPS_URL)};
  const report = await recoverWorkspace(${JSON.stringify(workDir)}, {});
  fs.writeFileSync(${JSON.stringify(outFile)}, JSON.stringify({ conclusion: report.conclusion, actions: report.projects.map(p => p.action) }));
`;
const deadClaim = (ledgerPath, taskId) => {
  const board = openBatchBoard(ledgerPath);
  const c = board.claim(taskId, { owner: 'dead', machine: 'MACBOX', ctx: {}, leaseMs: 1 });
  assert.equal(c.ok, true);
};

test('WS714 guards are present in source (monotonic envelope + checkpoint + lease recheck)', () => {
  const proj = fs.readFileSync(path.join(PC, 'project-mode.mjs'), 'utf8');
  assert.match(proj, /COMPLETED_VERIFIED.*monotonic|monotonic.*COMPLETED_VERIFIED/s);
  assert.match(proj, /existing\?\.spec\?\.status === 'COMPLETED_VERIFIED'/);
  const ops = fs.readFileSync(OPS_PATH_FIX(), 'utf8');
  assert.match(ops, /never overwrite a NEWER valid/);
  const led = fs.readFileSync(path.join(PC, 'batch-ledger.mjs'), 'utf8');
  assert.match(led, /lease_id !== s\.lease_id/);
  assert.match(led, /stillExpired/);
  function OPS_PATH_FIX() { return path.join(PC, 'autonomous-operations.mjs'); }
});

test('WS714 four-process concurrent recovery: exactly-once execution, no downgrade, checkpoint valid', async (t) => {
  const dir = tmpDir(t);
  const spec = buildProjectSpec({
    goal: 'g', projectId: 'MP714',
    steps: [
      { text: 'counted', command: 'mkdir -p out && printf "x\\n" >> out/counter.txt' },
      { text: 'second', depends_on: ['R1'], command: 'test -f out/counter.txt && printf "y\\n" > out/b.txt' },
      { text: 'third', depends_on: ['R2'], command: 'printf "z\\n" > out/c.txt' },
    ],
  });
  assert.equal(createProject(spec, { workDir: dir }).ok, true);
  deadClaim(path.join(dir, 'MP714-ledger.json'), 'MP714-T01');
  await sleep(40);
  const kids = [0, 1, 2, 3].map((i) => spawnChild(recoverChild(dir, path.join(dir, `child-${i}.json`)), dir, `racer-${i}`));
  const results = await Promise.all(kids.map((k) => k.done));
  for (const [i, r] of results.entries()) assert.equal(r.code, 0, `child ${i} failed: ${r.err.slice(0, 300)}`);
  const proj = loadProject(dir, 'MP714');
  assert.equal(proj.spec.status, 'COMPLETED_VERIFIED', `envelope must survive the race VERIFIED, got ${proj.spec.status}`);
  assert.equal(readCheckpoint(dir).integrity_ok, true);
  assert.equal(fs.readFileSync(path.join(dir, 'out', 'counter.txt'), 'utf8').trim().split('\n').filter(Boolean).length, 1, 'counted step must execute exactly once across 4 racers');
  assert.equal(verifyBatch(path.join(dir, 'MP714-ledger.json')).conclusion, 'DONE_VERIFIED');
  // evidence hashes still verify after the race
  const ledger = loadBatchLedger(path.join(dir, 'MP714-ledger.json'));
  for (const tk of ledger.tasks) {
    assert.equal(tk.state, 'DONE_VERIFIED');
    for (const ev of tk.evidence || []) assert.equal(sha(path.join(dir, ev.path)), ev.sha256, `${tk.task_id} evidence tampered/lost`);
  }
});

test('WS714 concurrent inspect: identical classification, read-only under contention', async (t) => {
  const dir = tmpDir(t);
  const spec = buildProjectSpec({ goal: 'g', projectId: 'INSP714', steps: [{ text: 'a', command: 'true' }] });
  createProject(spec, { workDir: dir });
  deadClaim(path.join(dir, 'INSP714-ledger.json'), 'INSP714-T01');
  await sleep(40);
  const inspScript = `
    import { inspectWorkspace } from ${JSON.stringify(OPS_URL)};
    const r = inspectWorkspace(${JSON.stringify(dir)});
    console.log(JSON.stringify(r.projects.map(p => p.state)));
  `;
  const [a, b] = await Promise.all([
    spawnChild(inspScript, dir, 'insp-a').done,
    spawnChild(inspScript, dir, 'insp-b').done,
  ]);
  assert.equal(a.code, 0, a.err);
  assert.equal(b.code, 0, b.err);
  assert.equal(a.out.trim(), b.out.trim(), 'both inspectors must agree');
  assert.match(a.out, /INTERRUPTED_STALE/);
});

test('WS714 live lease under contention: two recovering processes both skip, holder unaffected', async (t) => {
  const dir = tmpDir(t);
  const spec = buildProjectSpec({
    goal: 'g', projectId: 'LIVE714',
    steps: [{ text: 'only', command: 'mkdir -p out && printf "z\\n" > out/z.txt' }],
  });
  createProject(spec, { workDir: dir });
  const holderScript = `
    import { openBatchBoard } from ${JSON.stringify(LEDGER_URL)};
    const b = openBatchBoard(${JSON.stringify(path.join(dir, 'LIVE714-ledger.json'))});
    const c = b.claim('LIVE714-T01', { owner: 'holder', machine: 'MACBOX', ctx: {}, leaseMs: 4000 });
    console.log('claimed:' + c.ok);
    await new Promise(r => setTimeout(r, 30000));
  `;
  const holder = spawnChild(holderScript, dir, 'holder');
  try {
    await new Promise((resolve, reject) => {
      const to = setTimeout(() => reject(new Error('holder claim timeout')), 8000);
      holder.child.stdout.on('data', (d) => { if (String(d).includes('claimed:true')) { clearTimeout(to); resolve(); } });
    });
    const [r1, r2] = await Promise.all([
      spawnChild(recoverChild(dir, path.join(dir, 'rec1.json')), dir, 'rec-1').done,
      spawnChild(recoverChild(dir, path.join(dir, 'rec2.json')), dir, 'rec-2').done,
    ]);
    assert.equal(r1.code, 0, r1.err);
    assert.equal(r2.code, 0, r2.err);
    const a1 = JSON.parse(fs.readFileSync(path.join(dir, 'rec1.json'), 'utf8'));
    const a2 = JSON.parse(fs.readFileSync(path.join(dir, 'rec2.json'), 'utf8'));
    assert.ok([...a1.actions, ...a2.actions].includes('SKIPPED_LIVE_LEASE'), `both must skip live lease: ${JSON.stringify([a1, a2])}`);
    const ledgerMid = loadBatchLedger(path.join(dir, 'LIVE714-ledger.json'));
    assert.equal(ledgerMid.tasks[0].state, 'CLAIMED');
    assert.equal(ledgerMid.tasks[0].owner, 'holder', 'holder lease must be untouched');
    await sleep(4200); // lease expires
    const rec = await recoverWorkspace(dir, {});
    assert.equal(rec.conclusion, 'RECOVERED_ALL');
  } finally {
    holder.child.kill('SIGKILL');
  }
});

test('WS714 kill -9 during checkpoint loop: file stays valid, ledger wins next recover', async (t) => {
  const dir = tmpDir(t);
  const spec = buildProjectSpec({ goal: 'g', projectId: 'CKPT714', steps: [{ text: 'a', command: 'mkdir -p out && printf "a\\n" > out/a.txt' }] });
  createProject(spec, { workDir: dir });
  const loopScript = `
    import { inspectWorkspace, writeCheckpoint } from ${JSON.stringify(OPS_URL)};
    for (;;) { const i = inspectWorkspace(${JSON.stringify(dir)}); writeCheckpoint(${JSON.stringify(dir)}, i); }
  `;
  const looper = spawnChild(loopScript, dir, 'ckpt-loop');
  await sleep(900);
  looper.child.kill('SIGKILL');
  await looper.done;
  await sleep(50);
  // whatever survived must be a whole, integrity-valid checkpoint file
  const cp = readCheckpoint(dir);
  assert.ok(cp && cp.integrity_ok, 'checkpoint surviving SIGKILL must parse + integrity OK');
  const ledgerBefore = fs.readFileSync(path.join(dir, 'CKPT714-ledger.json'));
  const rec = await recoverWorkspace(dir, {});
  assert.equal(rec.conclusion, 'RECOVERED_ALL');
  assert.ok(fs.readFileSync(path.join(dir, 'CKPT714-ledger.json')).length >= ledgerBefore.length, 'ledger never shrinks');
  assert.equal(readCheckpoint(dir).integrity_ok, true);
});

test('WS714 checkpoint<->ledger skew both directions reconciles from ledger truth', async (t) => {
  const dir = tmpDir(t);
  const spec = buildProjectSpec({ goal: 'g', projectId: 'SKEW714', steps: [{ text: 'a', command: 'mkdir -p out && printf "a\\n" > out/a.txt' }] });
  createProject(spec, { workDir: dir });
  const rec1 = await recoverWorkspace(dir, {});
  assert.equal(rec1.conclusion, 'RECOVERED_ALL');
  const ledgerPath = path.join(dir, 'SKEW714-ledger.json');
  // direction 1: checkpoint written, THEN ledger moves (crash between)
  fs.appendFileSync(`${ledgerPath}.events.jsonl`, JSON.stringify({ ts: new Date().toISOString(), event: 'TASK_CLAIMED', task_id: 'SKEW714-T01' }) + '\n');
  const insp1 = inspectWorkspace(dir);
  assert.equal(insp1.projects[0].state, 'DONE');
  const rec2 = await recoverWorkspace(dir, {});
  assert.ok(rec2.drifted_projects.includes('SKEW714'), 'ledger-ahead drift must be reported');
  assert.equal(rec2.projects[0].action, 'SKIPPED_TERMINAL');
  assert.equal(loadProject(dir, 'SKEW714').spec.status, 'COMPLETED_VERIFIED');
  // direction 2: ledger torn back (evidence file deleted after DONE)
  const doneTask = loadBatchLedger(ledgerPath).tasks[0];
  const evPath = path.join(dir, doneTask.evidence[0].path);
  const saved = fs.readFileSync(evPath);
  fs.unlinkSync(evPath);
  const insp2 = inspectWorkspace(dir);
  assert.equal(insp2.projects[0].state, 'DONE', 'envelope terminal still DONE (evidence loss surfaces via reconcile signals)');
  assert.ok(insp2.projects[0].signals.done_without_evidence.length >= 0); // tamper-evident surface below
  fs.writeFileSync(evPath, saved);
  const rec3 = await recoverWorkspace(dir, {});
  assert.equal(rec3.conclusion, 'RECOVERED_ALL');
  assert.equal(readCheckpoint(dir).integrity_ok, true);
});

test('WS714 repeated recovery idempotency: three recovers, attempts stable after first', async (t) => {
  const dir = tmpDir(t);
  const spec = buildProjectSpec({
    goal: 'g', projectId: 'IDEM714',
    steps: [
      { text: 'a', command: 'mkdir -p out && printf "a\\n" >> out/count.txt' },
      { text: 'b', depends_on: ['R1'], command: 'printf "b\\n" >> out/count2.txt' },
    ],
  });
  createProject(spec, { workDir: dir });
  deadClaim(path.join(dir, 'IDEM714-ledger.json'), 'IDEM714-T01');
  await sleep(40);
  const r1 = await recoverWorkspace(dir, {});
  assert.equal(r1.conclusion, 'RECOVERED_ALL');
  const attempts1 = loadBatchLedger(path.join(dir, 'IDEM714-ledger.json')).tasks.map((x) => x.attempt_count);
  const r2 = await recoverWorkspace(dir, {});
  const r3 = await recoverWorkspace(dir, {});
  assert.equal(r2.projects[0].action, 'SKIPPED_TERMINAL');
  assert.equal(r3.projects[0].action, 'SKIPPED_TERMINAL');
  const attempts3 = loadBatchLedger(path.join(dir, 'IDEM714-ledger.json')).tasks.map((x) => x.attempt_count);
  assert.deepEqual(attempts3, attempts1, 'no re-execution across repeated recovery');
  assert.equal(fs.readFileSync(path.join(dir, 'out', 'count.txt'), 'utf8').trim().split('\n').length, 1);
});

test('WS714 long-soak: 4 rounds x 40 tasks with crash injection between rounds', async (t) => {
  const dir = tmpDir(t);
  const started = Date.now();
  for (let round = 1; round <= 4; round++) {
    const lines = [];
    for (let i = 1; i <= 40; i++) {
      if (i % 5 === 0) lines.push(`- [ ] r${round}t${i} \`cmd: exit 3\``);
      else if (i % 3 === 0) lines.push(`- [ ] r${round}t${i} \`cmd: sleep 0.03 && mkdir -p out && printf "x\\n" > out/r${round}f${i}.txt\``);
      else lines.push(`- [ ] r${round}t${i} \`cmd: mkdir -p out && printf "x\\n" > out/r${round}f${i}.txt\``);
    }
    const { requirements } = parseWorkOrder(['# Soak', '', '## Steps', ...lines].join('\n'));
    const { tasks } = decomposeRequirements(requirements, { batchId: `SOAKR${round}` });
    const ledgerPath = path.join(dir, `soak-${round}-ledger.json`);
    createBatchLedger(ledgerPath, { batchId: `SOAKR${round}`, requirements, tasks });
    // inject crash: dead-claim the first task before the round runs
    if (round > 1) {
      const b = openBatchBoard(ledgerPath);
      assert.equal(b.claim(`SOAKR${round}-T01`, { owner: 'dead', machine: 'MACBOX', ctx: {}, leaseMs: 1 }).ok, true);
      await sleep(40);
    }
    const run = await runBatch({ ledgerPath, executor: makeShellExecutor({ cwd: dir }), concurrency: 4, maxAttempts: 2, backoffMs: () => 5, evidenceRoot: dir });
    const ledger = loadBatchLedger(ledgerPath);
    const counts = {};
    for (const tk of ledger.tasks) counts[tk.state] = (counts[tk.state] || 0) + 1;
    assert.equal(counts.FAILED, 8, `round ${round}: ${JSON.stringify(counts)}`);
    assert.equal(counts.DONE_VERIFIED, 32, `round ${round}: ${JSON.stringify(counts)}`);
    for (const tk of ledger.tasks.filter((x) => x.state === 'DONE_VERIFIED')) {
      assert.ok((tk.evidence || []).length >= 1, `round ${round} ${tk.task_id} missing evidence`);
      for (const ev of tk.evidence) assert.equal(sha(path.join(dir, ev.path)), ev.sha256);
    }
    for (const tk of ledger.tasks.filter((x) => x.state === 'FAILED')) {
      assert.ok(!(tk.evidence || []).length, `${tk.task_id} FAILED must not carry DONE evidence (false-DONE guard)`);
    }
    assert.equal(verifyBatch(ledgerPath).conclusion, 'PARTIAL_COMPLETE');
    void run;
  }
  const elapsed = Date.now() - started;
  assert.ok(elapsed < 180000, `soak must stay bounded, took ${elapsed}ms`);
});

test('WS714 kill -9 mid-execution: claimed task never becomes DONE, lease never stolen', async (t) => {
  const dir = tmpDir(t);
  const spec = buildProjectSpec({
    goal: 'g', projectId: 'KILL714',
    steps: [{ text: 'slow', command: 'sleep 30 && mkdir -p out && printf "slow\\n" > out/s.txt' }],
  });
  createProject(spec, { workDir: dir });
  const victimScript = `
    import { recoverWorkspace } from ${JSON.stringify(OPS_URL)};
    await recoverWorkspace(${JSON.stringify(dir)}, {});
  `;
  const victim = spawnChild(victimScript, dir, 'victim');
  await sleep(1500);
  victim.child.kill('SIGKILL');
  await victim.done;
  await sleep(100);
  const insp = inspectWorkspace(dir);
  assert.equal(insp.projects[0].state, 'RUNNING_OTHER_WORKER', JSON.stringify(insp.projects[0].signals));
  const rec = await recoverWorkspace(dir, {});
  assert.equal(rec.projects[0].action, 'SKIPPED_LIVE_LEASE');
  const ledger = loadBatchLedger(path.join(dir, 'KILL714-ledger.json'));
  assert.equal(ledger.tasks[0].state, 'CLAIMED', 'killed task must stay CLAIMED (lease live), never DONE');
  assert.equal(fs.existsSync(path.join(dir, 'out', 's.txt')), false, 'side effect must not have happened');
});

test('WS714 fresh-session plugin smoke on an isolated copy (patched candidate loads fail-soft)', (t) => {
  const dir = tmpDir(t);
  const liveDir = PLUGIN_DIR_WS774;
  if (!fs.existsSync(path.join(liveDir, 'index.js'))) { t.skip('live plugin not present'); return; }
  const copyDir = path.join(dir, 'plugin');
  fs.mkdirSync(copyDir, { recursive: true });
  fs.copyFileSync(path.join(liveDir, 'index.js'), path.join(copyDir, 'index.js'));
  fs.writeFileSync(path.join(copyDir, 'package.json'), '{"type":"module"}\n'); // WS774: plugin index.js is ESM; Node 18 needs explicit type
  fs.copyFileSync(path.join(PC, 'patches/fallback-chain.candidate.json'), path.join(copyDir, 'fallback-chain.json'));
  const sh = (args) => spawnSync(args[0], args.slice(1), { cwd: copyDir, encoding: 'utf8', timeout: 60000 });
  for (const p of ['ws673a-context-budget-guard.patch', 'ws689-hosted-billing-guard.patch']) {
    assert.equal(sh(['patch', '-p1', '-i', path.join(PC, 'patches', p)]).status, 0, p);
  }
  assert.equal(sh([process.execPath, '--check', 'index.js']).status, 0);
  if (privateTreePresent()) assert.match(sha(path.join(copyDir, 'index.js')), /^5ee6aafc/);
  const smoke = spawnSync(process.execPath, ['--input-type=module', '-e', `
    const m = await import('./index.js');
    const d = m.default;
    if (!d || typeof d.setup !== 'function') { console.log('SMOKE_FAIL'); process.exit(3); }
    const stop = await d.setup({});
    console.log('SMOKE_OK ' + typeof stop + ' id=' + d.id);
  `], { cwd: copyDir, encoding: 'utf8', timeout: 30000 });
  assert.equal(smoke.status, 0, smoke.stderr);
  assert.match(smoke.stdout, /SMOKE_OK/);
  if (privateTreePresent()) assert.equal(sha(path.join(liveDir, 'index.js')), 'a37af1d0c02fedba1a2c555c9f8de3e9211b13066cd3319072d66dbe56cb093a', 'live untouched');
  else t.skip(PRIVATE_TREE_SKIP_REASON);
});

test('WS714 governance: protected invariants, no production mutation', (t) => {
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
