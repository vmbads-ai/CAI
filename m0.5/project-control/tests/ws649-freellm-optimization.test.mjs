// WS649 (CAI-WORK-649-FREELLM-INTELLIGENCE): offline fixture for the
// FreeLLM optimization helpers -- bounded prompt budgets per task,
// the error taxonomy observed in WS647/648 evidence, and the
// UNKNOWN-by-default actual-model attribution for freellmapi/auto.
// No API is called anywhere in this suite.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  buildOptimizedTaskPrompt, baselineTaskPrompt, comparePromptBudgets,
  classifyFreeLLMError, extractActualModel, TASK_PROMPT_BUDGETS, FREELLM_REF,
} from '../freellm-optimization.mjs';
import { sha256FileStreaming } from '../local-model-identity.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const MODULE = path.join(HERE, '../freellm-optimization.mjs');

test('WS649 optimized prompts are budget-bounded per task and truncate oversized excerpts', () => {
  for (const task of ['READ', 'PLAN', 'CODING', 'REPAIR']) {
    const budget = TASK_PROMPT_BUDGETS[task];
    const built = buildOptimizedTaskPrompt(task, { excerpt: 'x'.repeat(50000) });
    assert.equal(built.ok, true, task);
    assert.ok(built.prompt.length <= budget.maxInputChars + 256, `${task} prompt exceeds budget`);
    assert.equal(built.truncated, true);
    assert.equal(built.agent, budget.agent);
    assert.ok(baselineTaskPrompt(task).length > 0);
  }
  const small = buildOptimizedTaskPrompt('READ', { excerpt: 'export function add(a,b){return a-b;}' });
  assert.equal(small.truncated, false);
  assert.match(small.prompt, /numeric result only/);
  const cmp = comparePromptBudgets('CODING', 'y'.repeat(60000));
  assert.equal(cmp.ok, true);
  assert.ok(cmp.optimized_chars <= TASK_PROMPT_BUDGETS.CODING.maxInputChars + 256);
  assert.equal(buildOptimizedTaskPrompt('WIZARDRY', {}).ok, false);
});

test('WS649 error taxonomy mirrors plugin policy and WS647/648 evidence shapes', () => {
  const exhausted = classifyFreeLLMError('All models exhausted: 115 routes checked (52 rate-limited or on cooldown, 63 model lacks tool-calling). Soonest reset ~87s.');
  assert.equal(exhausted.category, 'ROUTES_EXHAUSTED');
  assert.equal(exhausted.retry, 'after-reset');
  assert.equal(exhausted.reset_seconds, 87);
  const routed = classifyFreeLLMError('All 8 routed attempt(s) failed with upstream provider errors. Failover stopped because no other route could take the request');
  assert.equal(routed.category, 'ROUTES_EXHAUSTED');
  const capability = classifyFreeLLMError('Error: prompt too large for the model');
  assert.equal(capability.category, 'CAPABILITY_MISMATCH');
  assert.equal(capability.retry, 'conditional-once');
  assert.equal(classifyFreeLLMError('fetch failed (EAI_AGAIN router.requesty.ai)').category, 'DNS_TRANSIENT');
  assert.equal(classifyFreeLLMError('HTTP 429 too many requests').category, 'QUOTA_RATE_LIMIT');
  assert.equal(classifyFreeLLMError('invalid api key').retry, 'never');
  assert.equal(classifyFreeLLMError('503 service unavailable').category, 'TRANSIENT_UPSTREAM');
  assert.equal(classifyFreeLLMError('something odd').category, 'UNKNOWN');
});

test('WS649 actual-model attribution: freellmapi/auto stays UNKNOWN unless a concrete success line names it', () => {
  const keptOnly = 'session s1: route=light but no eligible model; keeping freellmapi/auto\n';
  assert.deepEqual(extractActualModel(keptOnly, FREELLM_REF), {
    actual_model: 'UNKNOWN',
    source: 'freellmapi/auto upstream selection not observable in local logs',
    concrete: false,
  });
  // Attempt trails inside error text are not selections.
  const trail = 'session s1: routed heavy x -> freellmapi/auto\nError: Attempt trail: kilo/nvidia/nemotron-3-ultra:free key1: error';
  assert.equal(extractActualModel(trail, FREELLM_REF).actual_model, 'UNKNOWN');
  const concrete = 'session s1: routed heavy (keyword) freellmapi/auto -> opencode/demo-free (switch 1/3)';
  const got = extractActualModel(concrete, FREELLM_REF);
  assert.equal(got.actual_model, 'opencode/demo-free');
  assert.equal(got.concrete, true);
  // Pinned non-auto refs attribute to themselves.
  assert.equal(extractActualModel('', 'llama-local/k2-horizon-1b').actual_model, 'llama-local/k2-horizon-1b');
});

test('WS649 fixture integrity: evidence rows classify consistently; module is pure (no calls)', async () => {
  const evidence = JSON.parse(fs.readFileSync(path.join(HERE, '../benchmark-results.json'), 'utf8'));
  const hosted = evidence.rows.filter((r) => r.ref === 'freellmapi/auto');
  assert.ok(hosted.length >= 5);
  for (const r of hosted) {
    const cls = classifyFreeLLMError(`${r.error_preview} ${r.stdout_preview}`);
    assert.ok(['ROUTES_EXHAUSTED', 'DNS_TRANSIENT', 'QUOTA_RATE_LIMIT', 'TRANSIENT_UPSTREAM', 'UNKNOWN'].includes(cls.category), `${r.task}: ${cls.category}`);
    if (cls.category === 'ROUTES_EXHAUSTED') assert.ok(r.timed_out === false);
    // Every hosted row must attribute UNKNOWN concrete model (auto is opaque).
    assert.equal(extractActualModel(r.error_preview || '', r.ref).actual_model, 'UNKNOWN');
  }
  const src = fs.readFileSync(MODULE, 'utf8');
  assert.doesNotMatch(src, /fetch\s*\(|https?:\/\/|child_process|spawnSync|execFile/);
  const usage = spawnSync(process.execPath, [MODULE], { encoding: 'utf8', timeout: 60000 });
  assert.equal(usage.status, 2);
  // sha256FileStreaming import sanity (used by WS645 builder): small file.
  assert.equal(typeof sha256FileStreaming, 'function');
});
