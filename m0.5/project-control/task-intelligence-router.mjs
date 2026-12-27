#!/usr/bin/env node
/**
 * WS641 Task Intelligence & Model Router (offline, pure, fail-closed).
 *
 * classifyTask: deterministic rule-based classification of a task into
 *   RESEARCH / REPOSITORY_ANALYSIS / PLANNING / CODING / DEBUGGING /
 *   TESTING / CODE_REVIEW / DOCUMENTATION
 *   with required capabilities, estimated required context, tool
 *   requirements, priority, constraints and task_state.
 * routeTask: picks a model from the WS640 Model Registry using ONLY
 *   evidence-verified capabilities (via the registry's own usability
 *   check), exact model_version identity, an offline FREE/AVAILABLE
 *   policy and a bounded fallback list.
 *
 * Hard boundaries:
 * - Pure functions: no file writes, no TaskBoard access, no coordinator,
 *   no provider/network call, no spawning. Single-writer is preserved by
 *   construction (the only writer remains the existing TaskBoard path).
 * - Routing/classification is NOT authorization: every result carries
 *   authorization NOT_GRANTED; dispatch still requires the existing
 *   coordinator authorizeDispatch gate.
 * - Checkpoint/state preservation: an input checkpoint/task_state is
 *   carried through byte-identically (deep-cloned, fingerprinted) and
 *   never dropped or mutated by classifying/routing.
 * - Fallback is bounded (hard cap) and fail-closed: no eligible model
 *   yields NO_ROUTE with the classification intact, never a guess.
 */
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';
import { getKnownCapabilities, getKnownTaskClasses } from './capability-profile.mjs';
import { checkModelUsable, listModels } from './model-registry.mjs';
import { redactSecrets } from './cai-runner.mjs';

export const TASK_TYPES = Object.freeze([
  'RESEARCH', 'REPOSITORY_ANALYSIS', 'PLANNING', 'CODING',
  'DEBUGGING', 'TESTING', 'CODE_REVIEW', 'DOCUMENTATION',
]);
export const ROUTER_SCHEMA = 'cai-task-router-v1';
const MAX_FALLBACKS_HARD = 3;
const KNOWN_CAPABILITIES = new Set(getKnownCapabilities());
const KNOWN_TASK_CLASSES = new Set(getKnownTaskClasses());
const CONSTRAINTS = new Set([
  'OFFLINE_ONLY', 'NO_PAID_MODEL', 'NO_LIVE', 'PROTECTED_PATHS_EXCLUDED',
  'NO_NETWORK', 'FIXTURE_ONLY',
]);
const ALLOWED_INPUT_FIELDS = new Set([
  'title', 'description', 'objective', 'acceptance', 'acceptance_criteria',
  'kind', 'task_class', 'task_type', 'priority', 'risk_level',
  'context_required', 'constraints', 'required_capabilities', 'required_tools',
  'files', 'checkpoint', 'task_state', 'id', 'task_id',
]);
const FORBIDDEN_FIELDS = new Set([
  'state', 'owner', 'lease_id', 'lease_expires_at', 'fencing_token', 'fencingToken',
  'authorization', 'authorization_decision', 'decision', 'allow', 'approved',
  'dispatch', 'executed', 'evidence_complete',
]);
const TYPE_CAPABILITIES = {
  RESEARCH: ['read', 'report'],
  REPOSITORY_ANALYSIS: ['read', 'report'],
  PLANNING: ['read', 'report'],
  CODING: ['read', 'write', 'test'],
  DEBUGGING: ['read', 'write', 'test'],
  TESTING: ['read', 'test'],
  CODE_REVIEW: ['read', 'report'],
  DOCUMENTATION: ['read', 'write', 'report'],
};
const TYPE_TOOLS = {
  RESEARCH: ['node'],
  REPOSITORY_ANALYSIS: ['node', 'git'],
  PLANNING: ['node'],
  CODING: ['node', 'git', 'bash'],
  DEBUGGING: ['node', 'git', 'bash'],
  TESTING: ['node', 'bash'],
  CODE_REVIEW: ['node', 'git'],
  DOCUMENTATION: ['node'],
};
// Deterministic keyword rules (EN + VI). Order matters only for ties:
// DEBUGGING wins ties so a failing-test fix is not misrouted as CODING.
const TIE_PRECEDENCE = ['DEBUGGING', 'CODE_REVIEW', 'TESTING', 'DOCUMENTATION', 'CODING', 'REPOSITORY_ANALYSIS', 'PLANNING', 'RESEARCH'];
const RULES = {
  DEBUGGING: [/bug/i, /fail(ing|ed|ure)/i, /error/i, /crash/i, /broken/i, /regression/i, /debug/i, /lỗi/i, /sửa lỗi/i, /hỏng/i],
  CODE_REVIEW: [/code review/i, /review (this|the) (diff|code|pr|pull)/i, /audit/i, /inspect (the )?(diff|change)/i, /soát xét/i, /đánh giá code/i, /\breview\b/i],
  TESTING: [/test/i, /kiểm thử/i, /unit test/i, /regression test/i, /\bverify\b.*\btest/i],
  DOCUMENTATION: [/documentation/i, /docs?\b/i, /readme/i, /changelog/i, /tài liệu/i, /viết tài liệu/i, /hướng dẫn/i],
  CODING: [/implement/i, /\badd (a |the )?feature/i, /feature/i, /refactor/i, /code the/i, /\bcode\b/i, /triển khai/i, /thêm tính năng/i, /viết code/i],
  REPOSITORY_ANALYSIS: [/repository analysis/i, /analyze (the )?repo/i, /repo(sitory)? (structure|layout|overview)/i, /codebase/i, /phân tích (repo|repository|mã nguồn|cấu trúc)/i],
  PLANNING: [/plan(ned|ning)?\b/i, /roadmap/i, /migration steps/i, /lập kế hoạch/i, /kế hoạch/i],
  RESEARCH: [/research/i, /investigate/i, /explore/i, /nghi[eê]n cứu/i, /tìm hiểu/i, /khám phá/i],
};
const CONSTRAINT_RULES = [
  ['OFFLINE_ONLY', /offline/i],
  ['NO_PAID_MODEL', /\bpaid\b|trả phí|billing/i],
  ['NO_LIVE', /\blive\b|production|thật/i],
  ['PROTECTED_PATHS_EXCLUDED', /protected|operational|task-ledger/i],
  ['NO_NETWORK', /no network|không mạng|không kết nối mạng/i],
  ['FIXTURE_ONLY', /fixture/i],
];

function sha256Hex(s) { return crypto.createHash('sha256').update(String(s)).digest('hex'); }
function cloneJson(v) { return v === undefined ? null : JSON.parse(JSON.stringify(v)); }
function err(errors, code, field, message) { errors.push({ code, field: field || null, message }); }
function cleanStr(v) { return typeof v === 'string' ? redactSecrets(v.trim()) : null; }

// Deterministic context estimate: base + text size (chars/4) +
// per-file allowance. Explicit context_required always wins after
// validation; the estimate never silently shrinks below the floor.
export function estimateContextRequired({ textChars = 0, fileCount = 0 } = {}) {
  const chars = Number.isInteger(textChars) && textChars > 0 ? textChars : 0;
  const files = Number.isInteger(fileCount) && fileCount > 0 ? fileCount : 0;
  return 4096 + Math.ceil(chars / 4) + files * 2048;
}

export function classifyTask(input) {
  const errors = [];
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, errors: [{ code: 'TASK_OBJECT_REQUIRED', field: null, message: 'task must be a JSON object' }], classification: null };
  }
  for (const k of Object.keys(input).sort()) {
    if (FORBIDDEN_FIELDS.has(k)) err(errors, 'FORBIDDEN_FIELD', k, `${k} is authoritative/operational and is never accepted by the classifier`);
    else if (!ALLOWED_INPUT_FIELDS.has(k)) err(errors, 'UNKNOWN_FIELD', k, `${k} is not part of the task-intelligence input schema`);
  }
  const title = cleanStr(input.title) || '';
  const description = cleanStr(input.description ?? input.objective) || '';
  const acceptance = cleanStr(input.acceptance_criteria ?? input.acceptance) || '';
  if (!title && !description) err(errors, 'MISSING_FIELD', 'title', 'title or description/objective is required to classify');
  const text = `${title} ${description} ${acceptance}`;
  const kind = cleanStr(input.kind)?.toLowerCase() || null;

  // --- task_type: explicit valid type wins, else deterministic rules ---
  let taskType = null;
  let typeSource = null;
  if (input.task_type !== undefined) {
    const t = cleanStr(input.task_type)?.toUpperCase();
    if (!t || !TASK_TYPES.includes(t)) err(errors, 'UNKNOWN_TASK_TYPE', 'task_type', `task_type must be one of ${TASK_TYPES.join(', ')}`);
    else { taskType = t; typeSource = 'explicit'; }
  }
  const scores = {};
  if (!taskType) {
    for (const type of TASK_TYPES) {
      scores[type] = RULES[type].reduce((n, re) => n + (re.test(text) ? 1 : 0), 0);
      if (kind && type === 'CODING' && /\b(coding|code|feature|fix|impl)\b/.test(kind)) scores[type] += 1;
      if (kind && type === 'DOCUMENTATION' && /\b(docs?|documentation)\b/.test(kind)) scores[type] += 1;
      if (kind && type === 'TESTING' && /\b(test|testing|verify)\b/.test(kind)) scores[type] += 1;
    }
    const best = Math.max(0, ...Object.values(scores));
    if (best === 0) {
      // No signal: fail closed instead of guessing a type.
      err(errors, 'TASK_TYPE_UNCLASSIFIED', 'title', 'no classification rule matched; provide a valid task_type explicitly');
    } else {
      taskType = TIE_PRECEDENCE.find((t) => scores[t] === best);
      typeSource = 'rules';
    }
  }

  // --- capabilities: explicit (validated) or derived from type ---
  let requiredCapabilities = null;
  if (input.required_capabilities !== undefined) {
    if (!Array.isArray(input.required_capabilities)) err(errors, 'INVALID_TYPE', 'required_capabilities', 'must be an array');
    else {
      requiredCapabilities = [];
      for (const c of input.required_capabilities) {
        if (typeof c !== 'string' || !KNOWN_CAPABILITIES.has(c)) err(errors, 'UNKNOWN_CAPABILITY', 'required_capabilities', `unknown capability: ${String(c)}`);
        else if (!requiredCapabilities.includes(c)) requiredCapabilities.push(c);
      }
      requiredCapabilities.sort();
    }
  } else if (taskType) {
    requiredCapabilities = [...TYPE_CAPABILITIES[taskType]];
  }

  // --- tools: explicit (shape-validated) or derived ---
  let toolRequirements = null;
  if (input.required_tools !== undefined) {
    if (!Array.isArray(input.required_tools) || input.required_tools.some((t) => typeof t !== 'string' || !/^[a-z][a-z0-9_-]{0,63}$/.test(t))) {
      err(errors, 'INVALID_VALUE', 'required_tools', 'tools must be short lowercase tokens');
    } else toolRequirements = [...new Set(input.required_tools)].sort();
  } else if (taskType) {
    toolRequirements = [...TYPE_TOOLS[taskType]];
  }

  // --- priority ---
  let priority = 'P2';
  if (input.priority !== undefined) {
    const p = cleanStr(input.priority)?.toUpperCase();
    if (!p || !['P0', 'P1', 'P2', 'P3'].includes(p)) err(errors, 'INVALID_VALUE', 'priority', 'priority must be P0..P3');
    else priority = p;
  } else {
    const risk = cleanStr(input.risk_level)?.toUpperCase();
    if (risk === 'CRITICAL' || risk === 'HIGH') priority = 'P1';
    else if (taskType === 'DEBUGGING' && /urgent|khẩn|production|customer/i.test(text)) priority = 'P1';
  }

  // --- context ---
  const files = Array.isArray(input.files) ? input.files.filter((f) => typeof f === 'string') : [];
  let contextRequired = estimateContextRequired({ textChars: text.length, fileCount: files.length });
  let contextSource = 'estimated';
  if (input.context_required !== undefined) {
    if (!Number.isInteger(input.context_required) || input.context_required < 1 || input.context_required > 1_000_000_000) {
      err(errors, 'INVALID_VALUE', 'context_required', 'context_required must be an integer between 1 and 1000000000');
    } else { contextRequired = input.context_required; contextSource = 'explicit'; }
  }

  // --- constraints: explicit validated union rule-derived ---
  const constraints = new Set();
  if (input.constraints !== undefined) {
    if (!Array.isArray(input.constraints)) err(errors, 'INVALID_TYPE', 'constraints', 'must be an array');
    else for (const c of input.constraints) {
      const up = typeof c === 'string' ? c.trim().toUpperCase() : null;
      if (!up || !CONSTRAINTS.has(up)) err(errors, 'UNKNOWN_CONSTRAINT', 'constraints', `unknown constraint: ${String(c)}`);
      else constraints.add(up);
    }
  }
  for (const [name, re] of CONSTRAINT_RULES) if (re.test(text)) constraints.add(name);

  // --- task_class sanity (existing vocabulary, pass-through only) ---
  let taskClass = null;
  if (input.task_class !== undefined && input.task_class !== null) {
    const tc = cleanStr(input.task_class)?.toUpperCase();
    if (!tc || !KNOWN_TASK_CLASSES.has(tc)) err(errors, 'UNKNOWN_TASK_CLASS', 'task_class', `task_class must be one of ${[...KNOWN_TASK_CLASSES].join(', ')}`);
    else taskClass = tc;
  }

  if (errors.length > 0) return { ok: false, errors, classification: null };

  const checkpoint = cloneJson(input.checkpoint ?? null);
  const classification = {
    task_id: cleanStr(input.task_id ?? input.id) || null,
    title: title || description.slice(0, 120),
    task_type: taskType,
    type_source: typeSource,
    scores: typeSource === 'rules' ? scores : undefined,
    required_capabilities: requiredCapabilities,
    context_required: contextRequired,
    context_source: contextSource,
    tool_requirements: toolRequirements,
    priority,
    risk_level: cleanStr(input.risk_level)?.toUpperCase() || null,
    task_class: taskClass,
    constraints: [...constraints].sort(),
    task_state: typeof input.task_state === 'string' && input.task_state.trim() ? input.task_state.trim() : 'CLASSIFIED',
    checkpoint,
    checkpoint_sha256: checkpoint === null ? null : sha256Hex(JSON.stringify(checkpoint)),
    files,
  };
  return { ok: true, errors: [], classification };
}

function validateClassificationForRoute(c) {
  const errors = [];
  if (!c || typeof c !== 'object' || Array.isArray(c)) return [{ code: 'CLASSIFICATION_REQUIRED', field: null, message: 'classification object is required' }];
  if (!TASK_TYPES.includes(c.task_type)) err(errors, 'UNKNOWN_TASK_TYPE', 'task_type', 'classification task_type is invalid');
  if (!Array.isArray(c.required_capabilities) || c.required_capabilities.some((x) => !KNOWN_CAPABILITIES.has(x))) {
    err(errors, 'UNKNOWN_CAPABILITY', 'required_capabilities', 'required_capabilities must use the known capability vocabulary');
  }
  if (!Number.isInteger(c.context_required) || c.context_required < 1) {
    err(errors, 'INVALID_VALUE', 'context_required', 'context_required must be a positive integer');
  }
  return errors;
}

// WS674 (Hosted FREE First, Local Emergency Only): eligible hosted
// models always rank before local (llama-local) models, regardless of
// right-sizing surplus/context. Local entries remain reachable as
// ordered fallbacks only when no hosted model is eligible.
// Rank eligible FREE/AVAILABLE models right-sized within each class:
// fewest surplus verified capabilities, then smallest sufficient
// context, then key.
export function routeTask({ classification, registry, maxFallbacks = 2 } = {}) {
  const errors = validateClassificationForRoute(classification);
  const auth = { granted: false, decision: 'NOT_GRANTED', note: 'routing is not authorization; dispatch still requires the existing authorizeDispatch gate' };
  const base = {
    schema: ROUTER_SCHEMA,
    classification,
    checkpoint_sha256: classification?.checkpoint_sha256 ?? null,
    checkpoint: cloneJson(classification?.checkpoint ?? null),
    authorization: auth,
  };
  if (errors.length > 0) return { ok: false, status: 'BLOCKED', reasons: errors.map((e) => e.code), errors, ...base };
  if (!registry || !Array.isArray(registry.models)) {
    return { ok: false, status: 'BLOCKED', reasons: ['REGISTRY_INVALID'], ...base };
  }
  if (!Number.isInteger(maxFallbacks) || maxFallbacks < 0 || maxFallbacks > MAX_FALLBACKS_HARD) {
    return { ok: false, status: 'BLOCKED', reasons: ['MAX_FALLBACKS_OUT_OF_BOUNDS'], detail: `maxFallbacks must be an integer 0..${MAX_FALLBACKS_HARD}`, ...base };
  }

  const evaluated = [];
  for (const row of listModels(registry)) {
    const usable = checkModelUsable(registry, {
      provider: row.provider, modelId: row.model_id, modelVersion: row.model_version,
      task: { required_capabilities: classification.required_capabilities, task_class: classification.task_class },
    });
    const fitsContext = row.context_limit >= classification.context_required;
    evaluated.push({
      key: row.key, version: row.model_version, cost: row.cost, status: row.status,
      is_local: row.provider === 'llama-local',
      context_limit: row.context_limit, fits_context: fitsContext,
      usable: usable.ok === true,
      reasons: [...(usable.reasons || []), ...(fitsContext ? [] : ['CONTEXT_LIMIT_INSUFFICIENT'])],
      verified_capabilities: usable.profile?.verified_capabilities ?? [],
    });
  }
  const eligible = evaluated
    .filter((e) => e.usable && e.fits_context)
    .map((e) => ({ ...e, surplus: e.verified_capabilities.length - classification.required_capabilities.length }))
    .sort((a, b) => (a.is_local === b.is_local ? 0 : a.is_local ? 1 : -1) || a.surplus - b.surplus || a.context_limit - b.context_limit || a.key.localeCompare(b.key));

  if (eligible.length === 0) {
    return {
      ok: false, status: 'NO_ROUTE',
      reasons: ['NO_ELIGIBLE_MODEL'],
      evaluated,
      primary: null, fallbacks: [],
      bounds: { maxFallbacks, hardCap: MAX_FALLBACKS_HARD },
      ...base,
    };
  }
  const [primary, ...rest] = eligible;
  return {
    ok: true, status: 'ROUTED',
    primary: { key: primary.key, model_version: primary.version, fingerprint: registry.models.find((m) => m.key === primary.key)?.fingerprint ?? null, context_limit: primary.context_limit },
    fallbacks: rest.slice(0, maxFallbacks).map((e) => ({ key: e.key, model_version: e.version, context_limit: e.context_limit })),
    eligible_count: eligible.length,
    evaluated,
    bounds: { maxFallbacks, hardCap: MAX_FALLBACKS_HARD, repairsOrRetries: 'none (one-shot routing; execution retries remain the coordinator/board domain)' },
    ...base,
  };
}

// Convenience: classify then route in one pure call (nothing persisted).
export function classifyAndRoute({ task, registry, maxFallbacks = 2 } = {}) {
  const classified = classifyTask(task);
  if (!classified.ok) {
    return {
      ok: false, status: 'BLOCKED', schema: ROUTER_SCHEMA,
      errors: classified.errors,
      authorization: { granted: false, decision: 'NOT_GRANTED' },
    };
  }
  return routeTask({ classification: classified.classification, registry, maxFallbacks });
}

function usage() {
  console.log([
    'Usage: node m0.5/project-control/task-intelligence-router.mjs --task <task.json> --registry <registry.json> [--evidence-root <dir>] [--max-fallbacks 0..3] [--json]',
    '  Pure/offline: classify + route only. Writes nothing, calls no provider, grants nothing.',
    '  Exit 0 = ROUTED, 1 = BLOCKED/NO_ROUTE, 2 = usage error.',
  ].join('\n'));
}
async function main(argv) {
  const get = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : null; };
  if (argv.includes('--help') || !get('--task') || !get('--registry')) { usage(); return argv.includes('--help') ? 0 : 2; }
  let task;
  try { task = JSON.parse(fs.readFileSync(get('--task'), 'utf8')); }
  catch (e) { console.log(`TASK_ROUTER: BLOCKED TASK_UNREADABLE: ${String(e.message || e).slice(0, 200)}`); return 1; }
  const { loadModelRegistryFile } = await import('./model-registry.mjs');
  const loaded = loadModelRegistryFile(get('--registry'), { evidenceRoot: get('--evidence-root') });
  if (!loaded.ok) {
    console.log(`TASK_ROUTER: BLOCKED REGISTRY_INVALID: ${loaded.errors.map((e) => e.code).join(',')}`);
    return 1;
  }
  const maxFallbacksRaw = get('--max-fallbacks');
  const res = classifyAndRoute({
    task, registry: loaded.registry,
    maxFallbacks: maxFallbacksRaw === null ? 2 : Number(maxFallbacksRaw),
  });
  if (argv.includes('--json')) console.log(JSON.stringify(res, null, 2));
  else if (res.ok) console.log(`TASK_ROUTER: ROUTED primary=${res.primary.key} fallbacks=${res.fallbacks.map((f) => f.key).join(',') || '(none)'} authorization=NOT_GRANTED`);
  else console.log(`TASK_ROUTER: ${res.status} ${(res.reasons || res.errors?.map((e) => e.code) || []).join(',')}`);
  return res.ok ? 0 : 1;
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  process.exitCode = await main(process.argv.slice(2));
}
