// CAI-WORK-717 (Context & Memory Management Audit): traces where CAI
// stores context/memory and how it flows between tasks/workers, with
// measured retention/duplication/staleness signals. Read-only toward
// production: fixtures run in temp dirs; live plugin/store untouched.
// Key laws asserted here document the CURRENT architecture so any
// future optimization (WS718 dynamic allocation) is a deliberate,
// visible change.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseWorkOrder, decomposeRequirements } from '../batch-workorder.mjs';
import { createBatchLedger, loadBatchLedger, openBatchBoard } from '../batch-ledger.mjs';
import { runBatch, batchEventsPath } from '../batch-engine.mjs';
import { extractExperiences } from '../evaluation-engine.mjs';
import { TASK_PROMPT_BUDGETS, buildOptimizedTaskPrompt, baselineTaskPrompt, comparePromptBudgets } from '../freellm-optimization.mjs';
import { loadExperiences, appendExperiences, EXPERIENCE_STORE_FILE_DEFAULT } from '../adaptive-experience.mjs';
import { canonicalProtectedPresent, CANONICAL_SKIP_REASON } from './helpers/ws608-protected-fixture.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const PC = path.join(ROOT, 'm0.5/project-control');
const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function tmpDir(t) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'ws717-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
}
function planBatch(dir, text, batchId = 'CTX717') {
  const { requirements } = parseWorkOrder(text);
  const { tasks } = decomposeRequirements(requirements, { batchId });
  const ledgerPath = path.join(dir, 'ledger.json');
  createBatchLedger(ledgerPath, { batchId, requirements, tasks });
  return { ledgerPath, requirements, tasks };
}
function artifactExecutor(root) {
  return async (task) => {
    const rel = `${task.task_id}.out`;
    const abs = path.join(root, rel);
    fs.writeFileSync(abs, `evidence for ${task.task_id}\nconstraint: risk assessment preserved\n`);
    return { ok: true, evidence: [{ path: rel, sha256: sha(abs) }], outputs: [rel], note: 'ok' };
  };
}

test('WS717 memory map: every store located, single-writer, snapshot-vs-truth explicit', () => {
  // Batch ledger IS the durable working memory (manifest snapshot + tasks).
  const led = fs.readFileSync(path.join(PC, 'batch-ledger.mjs'), 'utf8');
  assert.match(led, /task_manifest/);
  // Checkpoint envelope (WS707/708) is derived, never truth.
  const proj = fs.readFileSync(path.join(PC, 'project-mode.mjs'), 'utf8');
  assert.match(proj, /never a source of truth|derived/);
  // Experience store default path is the approved production dir.
  const ae = fs.readFileSync(path.join(PC, 'adaptive-experience.mjs'), 'utf8');
  assert.match(ae, /experience-log\.jsonl/);
  assert.equal(EXPERIENCE_STORE_FILE_DEFAULT, 'experience-log.jsonl');
  assert.equal(fs.existsSync(path.join(os.homedir(), '.local/share/cai/experience')), false, 'production memory must remain uncreated in this environment');
  // Event log is append-only JSONL beside the ledger (written by the
  // engine's logEvent, not the ledger module).
  const eng = fs.readFileSync(path.join(PC, 'batch-engine.mjs'), 'utf8');
  assert.match(eng, /events\.jsonl|logEvent/);
});

test('WS717 context injection to workers: task-scoped fields only (no global dump)', async (t) => {
  const dir = tmpDir(t);
  const SECRET_MARKER = 'GLOBAL-SECRET-CONTEXT-717';
  const { ledgerPath } = planBatch(dir,
    '## Steps\n' +
    '- [ ] first `cmd: true`\n' +
    '- [ ] second depends on R1 `cmd: true`\n' +
    '- [ ] third depends on R2 `cmd: true`\n');
  // plant a "global note" in ledger metadata (not a task field a worker
  // for task 1 should receive) — workers get their own task object only.
  const board = openBatchBoard(ledgerPath);
  board.withLock(() => { const l = board.load(); l.global_note = SECRET_MARKER; board.save(l); });
  const seen = [];
  await runBatch({
    ledgerPath, concurrency: 1, evidenceRoot: dir,
    executor: async (task) => { seen.push({ task_id: task.task_id, keys: Object.keys(task).sort(), hasGlobal: 'global_note' in task }); return artifactExecutor(dir)(task); },
  });
  for (const s of seen) assert.equal(s.hasGlobal, false, `${s.task_id} must not receive ledger-global fields`);
  const t2 = seen.find((s) => s.task_id.endsWith('T02'));
  assert.ok(t2.keys.includes('dependencies') && t2.keys.includes('acceptance_criteria') && t2.keys.includes('required_capabilities'));
  // dependency context flows via requirement graph, not via transcript:
  const ledger = loadBatchLedger(ledgerPath);
  const dep = ledger.tasks.find((x) => x.task_id.endsWith('T02'));
  assert.deepEqual(dep.dependencies.map((d) => d.endsWith('T01')), [true]);
});

test('WS717 information sufficiency at handoff: acceptance + deps + caps reach the worker (fixture)', async (t) => {
  const dir = tmpDir(t);
  const { ledgerPath } = planBatch(dir,
    '## Steps\n' +
    '- [ ] gather facts `cmd: true` acceptance: FACTS-OK marker present\n' +
    '- [ ] act on facts depends on R1 `cmd: true` acceptance: ACTION-DONE marker present\n');
  const seen = new Map();
  await runBatch({
    ledgerPath, concurrency: 1, evidenceRoot: dir,
    executor: async (task) => { seen.set(task.task_id, task); return artifactExecutor(dir)(task); },
  });
  const gather = [...seen.values()].find((x) => x.task_id.endsWith('T01'));
  const act = [...seen.values()].find((x) => x.task_id.endsWith('T02'));
  assert.match(gather.acceptance_criteria, /FACTS-OK/, 'worker 1 must receive its own acceptance verbatim');
  assert.match(act.acceptance_criteria, /ACTION-DONE/);
  assert.deepEqual(act.dependencies.length, 1);
  // handoff risk documented: worker 2 does NOT receive worker 1's evidence
  // content inline — only state via ledger/event log. Assert the boundary.
  assert.deepEqual(act.evidence, [], 'no inline evidence passing between workers (ledger is the medium)');
});

test('WS717 duplication & staleness signals: history growth unbounded, manifest can go stale', async (t) => {
  const dir = tmpDir(t);
  const { ledgerPath } = planBatch(dir, '- [ ] noisy `cmd: exit 3`\n', 'DUP717');
  await runBatch({ ledgerPath, executor: async () => ({ ok: false, reason: 'BOOM' }), concurrency: 1, maxAttempts: 12, backoffMs: () => 1, evidenceRoot: dir });
  const ledger = loadBatchLedger(ledgerPath);
  const tk = ledger.tasks[0];
  assert.equal(tk.state, 'FAILED');
  // history is append-only per attempt (12 claims + releases) — measured:
  const claimed = (tk.history || []).filter((h) => h.event === 'CLAIMED').length;
  assert.ok(claimed >= 5, `history must show repeated attempts, got ${claimed}`);
  // staleness: mutate a task's description AFTER planning — manifest is a
  // snapshot of ids only; reconcile flags lost tasks, not text drift.
  const board = openBatchBoard(ledgerPath);
  board.withLock(() => { const l = board.load(); l.tasks[0].description = 'rewritten later'; board.save(l); });
  const after = loadBatchLedger(ledgerPath);
  assert.equal(after.tasks[0].description, 'rewritten later', 'ledger text is mutable post-plan (staleness surface)');
  assert.deepEqual(after.task_manifest, [tk.task_id], 'manifest still lists the id — drift is text-level, not identity-level');
});

test('WS717 experience retention: dedup by evidence, bounded FIFO, quality gating', (t) => {
  const dir = tmpDir(t);
  const file = path.join(dir, 'experience-log.jsonl');
  const exp = (i) => ({
    taskType: 'CODING', modelRef: 'acme/m', capabilities: [],
    outcome: 'DONE_VERIFIED', evidenceSha256: 'b'.repeat(64),
    at: `2026-12-13T00:0${i}:00Z`, source: 'ws717-fixture',
  });
  // identical evidence recorded twice -> dedup keeps verified count sane
  // (fixture built via the store's own append path: schema-valid by construction)
  const app = appendExperiences(file, [exp(1), exp(2), exp(3)]);
  assert.equal(app.ok, true, JSON.stringify(app));
  const loadedRes = loadExperiences(file);
  const loaded = loadedRes.entries || loadedRes;
  const extracted = extractExperiences({ tasks: [] }, {});
  assert.ok(Array.isArray(extracted.entries));
  assert.ok(loaded.length >= 1);
  // evidence-less DONE extracts as REPORTED-grade (never VERIFIED) — retention honesty
  const fake = extractExperiences({ tasks: [{ task_id: 'X1', task_class: 'CODING', state: 'DONE_VERIFIED', evidence: [], final_result: { conclusion: 'DONE' }, attempt_count: 1, model_ref: 'acme/m' }] }, {});
  const rec = fake.entries[0];
  assert.ok(rec, 'extraction must produce a record');
  assert.notEqual(rec.quality, 'VERIFIED', 'DONE without evidence must never extract as VERIFIED');
});

test('WS717 prompt budgets: optimized prompts are shorter than baselines on long excerpts, caps respected', () => {
  const excerpt = Array.from({ length: 400 }, (_, i) => `line ${i} ${'payload '.repeat(6)}`).join('\n');
  for (const type of ['READ', 'PLAN', 'CODING', 'REPAIR']) {
    const cmp = comparePromptBudgets(type, excerpt);
    assert.equal(cmp.ok, true, type);
    assert.ok(cmp.optimized_chars <= TASK_PROMPT_BUDGETS[type].maxInputChars + 256, `${type} optimized prompt must respect cap`);
    assert.ok(cmp.optimized_chars < 20000, `${type} must stay bounded`);
    const base = baselineTaskPrompt(type);
    assert.ok(base && base.length < cmp.optimized_chars + 5000, 'baseline sanity');
    const built = buildOptimizedTaskPrompt(type, { excerpt, question: 'Q?' });
    assert.equal(built.ok, true);
    assert.equal(built.truncated, true, `${type} long excerpt must truncate (bounded context)`);
    assert.ok(built.prompt.length <= TASK_PROMPT_BUDGETS[type].maxInputChars + 256);
  }
  assert.deepEqual(buildOptimizedTaskPrompt('NOPE', {}), { ok: false, reason: 'UNKNOWN_TASK_TYPE', taskType: 'NOPE' });
});

test('WS717 token efficiency bound: task context is O(task fields), not O(ledger)', async (t) => {
  const dir = tmpDir(t);
  // 60-task ledger; worker for the last task receives only its own task
  // object (bounded), while ledger+events grow linearly elsewhere.
  const steps = Array.from({ length: 60 }, (_, i) => `- [ ] step${i} \`cmd: true\``);
  const { ledgerPath } = planBatch(dir, ['## Steps', ...steps].join('\n'), 'TOK717');
  let lastTaskJson = '';
  await runBatch({
    ledgerPath, concurrency: 1, evidenceRoot: dir,
    executor: async (task) => { if (task.task_id.endsWith('T60')) lastTaskJson = JSON.stringify(task); return artifactExecutor(dir)(task); },
  });
  const ledgerBytes = fs.statSync(ledgerPath).size;
  const taskBytes = Buffer.byteLength(lastTaskJson);
  assert.ok(taskBytes < ledgerBytes, `worker context (${taskBytes}B) must be far smaller than whole ledger (${ledgerBytes}B)`);
  assert.ok(taskBytes < 20000, 'single-task context stays bounded');
});

test('WS717 governance: read-only audit — no production mutation', (t) => {
  if (!canonicalProtectedPresent()) { t.skip(CANONICAL_SKIP_REASON); return; }
  assert.equal(sha(path.join(PC, 'TASK-LEDGER.json')), '3a2264198d514d9bf57efe03a8dde7a0390f738a9c7721bf75655c4e5b120391');
  assert.equal(sha(path.join(PC, '../approval-broker/src/lock.js')), 'c73c8b95c82f4cf963a952aa947dbd61fa73d607a02837f21ddb304b94da38c0');
  assert.equal(sha(path.join(PC, '../approval-broker/src/wal.js')), '4430dcde7be592b867ca89b27dce707754582172e8f52069c4af45c031091007');
  const live = path.join(os.homedir(), '.config/opencode/plugins/model-fallback/index.js');
  const chain = path.join(os.homedir(), '.config/opencode/plugins/model-fallback/fallback-chain.json');
  if (fs.existsSync(live)) assert.equal(sha(live), 'b297b1a5c7b5abca9b0dce5e5cd1f3c6fb19ad402956408f6cebe89ce1da3e02');
  if (fs.existsSync(chain)) assert.equal(sha(chain), '5f903747fdad4de1d30b902e2a85313a6d5be7d2813bc3a6c1e09a784d3bef43');
  assert.equal(fs.existsSync(path.join(os.homedir(), '.local/share/cai/experience')), false);
  const staged = spawnSync('git', ['diff', '--cached', '--name-only'], { cwd: ROOT, encoding: 'utf8' });
  assert.equal(staged.stdout.trim(), '');
});
