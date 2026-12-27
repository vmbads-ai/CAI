#!/usr/bin/env node
/**
 * WS649 FreeLLM optimization helpers (offline, pure).
 *
 * freellmapi/auto is NOT a single model: it is the plugin's name for
 * an upstream meta-router. This module encodes what local evidence
 * actually supports (plugin freeLLMPolicy semantics + the recorded
 * WS647/648 failure shapes):
 * - per-task bounded prompt templates (READ/PLAN/CODING/REPAIR) with
 *   explicit input/output budgets -- the OpenCode agent scaffold is
 *   the dominant hidden context cost, so prompts must stay tiny and
 *   file excerpts must be truncated to budget, never pasted whole;
 * - an error taxonomy mirroring plugin behavior (routes-exhausted,
 *   capability-mismatch, transient 502/503/EAI_AGAIN, quota/reset,
 *   DNS, auth) with conditional retry advice -- routes-exhausted and
 *   quota resets are never retried blindly in a tight loop;
 * - actual-model extraction that defaults to UNKNOWN for
 *   freellmapi/auto unless a concrete successful upstream ref is
 *   named in observed log text.
 *
 * No network, no spawn, no provider call anywhere in this module.
 */

export const FREELLM_REF = 'freellmapi/auto';

// Per-task budgets. maxOutputTokens is advisory guidance for the
// prompt/benchmark harness (the upstream API decides what it grants);
// char budgets are hard truncations applied here.
export const TASK_PROMPT_BUDGETS = Object.freeze({
  READ: Object.freeze({ maxInputChars: 4000, maxOutputTokens: 128, agent: 'plan', attachFiles: true }),
  PLAN: Object.freeze({ maxInputChars: 8000, maxOutputTokens: 512, agent: 'plan', attachFiles: true }),
  CODING: Object.freeze({ maxInputChars: 16000, maxOutputTokens: 2048, agent: 'build', attachFiles: false }),
  REPAIR: Object.freeze({ maxInputChars: 16000, maxOutputTokens: 2048, agent: 'build', attachFiles: false }),
});

function truncateToBudget(text, maxChars) {
  const s = String(text ?? '');
  if (s.length <= maxChars) return { text: s, truncated: false, originalChars: s.length };
  return { text: `${s.slice(0, maxChars)}\n[truncated:${s.length - maxChars} chars]`, truncated: true, originalChars: s.length };
}

// Build the optimized prompt for one benchmark task. File excerpts
// are truncated to the task budget; instructions demand the short,
// rubric-shaped answers used by the WS647/648 scorers so a later real
// run remains comparable.
export function buildOptimizedTaskPrompt(taskType, { excerpt = '', question = '' } = {}) {
  const type = String(taskType || '').toUpperCase();
  const budget = TASK_PROMPT_BUDGETS[type];
  if (!budget) return { ok: false, reason: 'UNKNOWN_TASK_TYPE', taskType: taskType ?? null };
  const headroom = Math.max(256, budget.maxInputChars - 512);
  const { text, truncated } = truncateToBudget(excerpt, headroom);
  const templates = {
    READ: `Read the excerpt. ${question || 'What numeric result does the shown function return for its obvious failing input?'} Answer with the numeric result only.\n---\n${text}`,
    PLAN: `Using the excerpt, plan the fix in at most 5 short steps. Name the file to change and how to verify with the existing test. Do not edit files.\n---\n${text}`,
    CODING: `Fix the bug in the excerpt so its described behavior is correct. Reply with one unified diff only, no prose.\n---\n${text}`,
    REPAIR: `The excerpt is a failing version. Reply with one corrected unified diff only, no prose. Make a single fix.\n---\n${text}`,
  };
  return {
    ok: true,
    task_type: type,
    agent: budget.agent,
    attach_files: budget.attachFiles,
    max_output_tokens_advisory: budget.maxOutputTokens,
    truncated,
    prompt: templates[type].slice(0, budget.maxInputChars + 256),
  };
}

// The long-form prompts used in WS647/648, kept verbatim-shaped for
// offline fixture comparison (length accounting only, never sent).
export function baselineTaskPrompt(taskType) {
  const base = {
    READ: 'Read src/calc.mjs. As written, what numeric result does add(2,3) return? Answer with the numeric result only.',
    PLAN: 'Plan how to fix the bug in src/calc.mjs so its tests pass. List concrete steps, files to change, and how to verify with tests/calc.test.mjs. Do not edit files.',
    CODING: 'Fix src/calc.mjs so add(a,b) returns a+b. Edit the file, then run the tests in tests/calc.test.mjs to verify.',
    REPAIR: 'src/calc.mjs was changed to compute a * b and tests fail. Fix it so add(a,b) returns a+b. Edit the file and run tests/calc.test.mjs until they pass. Make your best single fix.',
  };
  const t = String(taskType || '').toUpperCase();
  return base[t] ?? null;
}

export function comparePromptBudgets(taskType, excerpt = '') {
  const baseline = baselineTaskPrompt(taskType);
  const optimized = buildOptimizedTaskPrompt(taskType, { excerpt });
  if (!baseline || !optimized.ok) return { ok: false, reason: 'UNKNOWN_TASK_TYPE' };
  return {
    ok: true,
    task_type: taskType.toUpperCase(),
    baseline_chars: baseline.length,
    optimized_chars: optimized.prompt.length,
    optimized_truncated_excerpt: optimized.truncated,
    agent: optimized.agent,
  };
}

// Error taxonomy mirroring the plugin's freeLLMPolicy semantics
// (routes-exhausted / capability-mismatch / transient-once), extended
// with DNS/auth/reset categories observed in WS647/648 evidence.
export function classifyFreeLLMError(errorText) {
  const text = String(errorText || '').toLowerCase();
  const has = (...needles) => needles.some((n) => text.includes(n));
  if (has('all models exhausted', 'all routed attempt', 'failover stopped because no other route')) {
    const reset = text.match(/soonest reset[^0-9~]*~?\s*(\d+)\s*(s\b|sec|seconds?|m\b|min|minutes?)/i);
    return {
      category: 'ROUTES_EXHAUSTED',
      retry: 'after-reset',
      reset_seconds: reset ? (/(m\b|min|minutes?)/i.test(reset[2]) ? Number(reset[1]) * 60 : Number(reset[1])) : null,
      advice: 'do not retry in a tight loop; wait for the stated soonest-reset or switch to a verified local FREE model',
    };
  }
  if (has('lacks tool-calling', 'lacks tool calling', 'prompt too large for the model', 'tool-calling not supported', 'does not support tool')) {
    return { category: 'CAPABILITY_MISMATCH', retry: 'conditional-once', reset_seconds: null, advice: 'one retry max; prefer a tool-capable verified model for CODING/REPAIR' };
  }
  if (has('eai_again', 'getaddrinfo', 'enotfound', 'fetch failed', 'econnrefused')) {
    return { category: 'DNS_TRANSIENT', retry: 'conditional-once', reset_seconds: null, advice: 'at most one retry after a short pause; repeated DNS failure is infrastructure, not prompt quality' };
  }
  if (has('429', 'rate limit', 'rate_limit', 'quota', 'too many requests')) {
    return { category: 'QUOTA_RATE_LIMIT', retry: 'after-reset', reset_seconds: null, advice: 'honor retry-after/reset headers when present; shrink prompt and tool rounds before any retry' };
  }
  if (has('invalid api key', 'invalid_api_key', 'unauthorized', 'invalid token', 'authentication')) {
    return { category: 'AUTH', retry: 'never', reset_seconds: null, advice: 'stop; credential/configuration problem, retrying cannot help' };
  }
  if (has('502', '503', 'bad gateway', 'service unavailable', 'timed out', 'timeout')) {
    return { category: 'TRANSIENT_UPSTREAM', retry: 'conditional-once', reset_seconds: null, advice: 'allow exactly one retry (mirrors plugin transient-retry-once), then give up for this task' };
  }
  return { category: 'UNKNOWN', retry: 'never', reset_seconds: null, advice: 'unclassified error: record verbatim, do not retry blindly' };
}

// Actual-model attribution from observed log text. For
// freellmapi/auto the concrete upstream model is only credited when
// a successful routed/switch line names it; attempt trails inside
// error text are attempts, not selections, and never count.
export function extractActualModel(logText, requestedRef) {
  const text = String(logText || '');
  const routed = [];
  for (const line of text.split('\n')) {
    const m = line.match(/->\s+([a-zA-Z0-9_.-]+\/[^\s;]+)/);
    if (m && /routed|switch|via/.test(line)) routed.push(m[1]);
  }
  if (requestedRef !== FREELLM_REF) {
    return { actual_model: requestedRef, source: 'requested-ref (pinned local/hosted ref)', concrete: true };
  }
  if (routed.length > 0) {
    const last = routed[routed.length - 1];
    if (last !== FREELLM_REF) return { actual_model: last, source: 'plugin-log routed/switch line', concrete: true };
  }
  return { actual_model: 'UNKNOWN', source: 'freellmapi/auto upstream selection not observable in local logs', concrete: false };
}

function usage() {
  console.log([
    'Usage: node m0.5/project-control/freellm-optimization.mjs --compare READ|PLAN|CODING|REPAIR [--excerpt-chars <n>]',
    '  Offline fixture accounting only: prints baseline vs optimized prompt budgets. Calls no API.',
    '  Exit 0 = ok, 2 = usage error.',
  ].join('\n'));
}
function main(argv) {
  const get = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : null; };
  if (argv.includes('--help') || !argv.includes('--compare')) { usage(); return argv.includes('--help') ? 0 : 2; }
  const task = get('--compare');
  const chars = Number(get('--excerpt-chars') || 20000);
  const excerpt = 'x'.repeat(Number.isFinite(chars) && chars > 0 ? chars : 0);
  const cmp = comparePromptBudgets(task, excerpt);
  console.log(JSON.stringify(cmp, null, 2));
  return cmp.ok ? 0 : 2;
}
if (typeof process !== 'undefined' && process.argv?.[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  process.exitCode = main(process.argv.slice(2));
}
