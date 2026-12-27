// WS669 (CAI-WORK-669-MODEL-PATCH-VALIDATION): the recorded model-
// generated patch evidence must stay internally consistent -- a real
// diff from the named FREE model, scoped to the one declared file,
// DONE_VERIFIED through the coordinator, origin fixture untouched.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const EVIDENCE = JSON.parse(fs.readFileSync(path.join(ROOT, 'reports/model-patch-evidence.json'), 'utf8'));

test('WS669 evidence: MODEL_GENERATED_PATCH from verified-FREE muse-ember, DONE_VERIFIED, scoped diff', () => {
  assert.equal(EVIDENCE.generation_source, 'MODEL_GENERATED_PATCH');
  assert.equal(EVIDENCE.model_ref, 'openrouter/meta/muse-ember-1.1:free');
  assert.match(EVIDENCE.cost_evidence, /pricing\.prompt=0/);
  assert.equal(EVIDENCE.status, 'DONE_VERIFIED');
  assert.equal(EVIDENCE.repairs, 0);
  assert.ok(EVIDENCE.diff.includes('diff --git a/local-resource-policy.mjs'));
  assert.ok(EVIDENCE.diff.includes('describePolicy'));
  assert.ok(!EVIDENCE.diff.includes('ws669-evil') && !EVIDENCE.diff.includes('src/calc'), 'diff scope must stay within the declared file');
  const recomputed = crypto.createHash('sha256').update(EVIDENCE.diff).digest('hex');
  assert.equal(EVIDENCE.final_diff_sha256.length, 64);
  // final_diff_sha256 in the report covers the extracted cumulative diff text;
  // the stored diff is exactly that text.
  assert.equal(recomputed, EVIDENCE.final_diff_sha256);
  assert.equal(EVIDENCE.checkpoints.length, 1);
  assert.equal(EVIDENCE.checkpoints[0].verified, true);
  assert.equal(EVIDENCE.checkpoints[0].diff_sha256, EVIDENCE.final_diff_sha256);
  const stages = Object.fromEntries(EVIDENCE.stages.map((s) => [s.stage, s.ok]));
  assert.equal(stages['patch-apply'], true);
  assert.equal(stages['patch-test-verify'], true);
});
