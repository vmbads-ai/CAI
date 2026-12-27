import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseWorkOrder, decomposeRequirements } from '../batch-workorder.mjs';
import { createBatchLedger } from '../batch-ledger.mjs';
import { runBatch, batchEventsPath, executionContractReport } from '../batch-engine.mjs';

function tmpDir(t) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'ws792-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
}
function planBatch(dir, text, batchId) {
  const { requirements } = parseWorkOrder(text);
  const { tasks } = decomposeRequirements(requirements, { batchId });
  const ledgerPath = path.join(dir, 'ledger.json');
  createBatchLedger(ledgerPath, { batchId, requirements, tasks });
  return { ledgerPath, tasks };
}

test('WS792 contract report: mixed batch keeps staged tasks staged', () => {
  const r = executionContractReport([
    { task_id: 'a', command: 'x', file_ownership: ['out/a.txt'] },
    { task_id: 'b', command: 'y' },
    { task_id: 'c' },
  ]);
  assert.equal(r.policy, 'LEGACY_DIRECT_MIXED');
  assert.deepEqual(r.staged_task_ids, ['a']);
  assert.equal(r.legacy.length, 1);
  assert.equal(r.legacy[0].reason, 'MISSING_FILE_OWNERSHIP');
  assert.match(r.legacy[0].removal_condition, /declare files:/);
  assert.equal(executionContractReport([{ task_id: 'a', command: 'x', file_ownership: ['o'] }]).policy, 'STAGED_DEFAULT');
  assert.equal(executionContractReport([{ task_id: 'b', command: 'y' }]).policy, 'LEGACY_DIRECT_DEFAULT');
});

test('WS792 mixed batch E2E: staged publish + legacy direct + warning event', async (t) => {
  const dir = tmpDir(t);
  fs.mkdirSync(path.join(dir, 'in'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'in/data.txt'), 'STAGED\n');
  const text = '## Steps\n'
    + '- [ ] transform inputs: in/data.txt files: out/result.txt `cmd: mkdir -p out && cat in/data.txt > out/result.txt`\n'
    + '- [ ] direct write `cmd: mkdir -p out && printf "direct\\n" > out/direct.txt`\n';
  const { ledgerPath } = planBatch(dir, text, 'T792M');
  const run = await runBatch({ ledgerPath, concurrency: 1, maxAttempts: 1, evidenceRoot: dir });
  assert.equal(run.verification.conclusion, 'DONE_VERIFIED');
  assert.equal(fs.readFileSync(path.join(dir, 'out/result.txt'), 'utf8'), 'STAGED\n');
  assert.equal(fs.readFileSync(path.join(dir, 'out/direct.txt'), 'utf8'), 'direct\n');
  const events = fs.readFileSync(batchEventsPath(ledgerPath), 'utf8');
  assert.match(events, /"policy":"LEGACY_DIRECT_MIXED"/);
  assert.match(events, /LEGACY_DIRECT_WARNING/);
  assert.match(events, /MISSING_FILE_OWNERSHIP/);
});
