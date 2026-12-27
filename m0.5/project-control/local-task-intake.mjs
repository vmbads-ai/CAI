#!/usr/bin/env node
/**
 * WS573 local task intake + plan preview (offline, read-only).
 *
 * Reads ONE user-specified JSON file, validates it against the repository's
 * existing TaskBoard v2 / backlog-plan field conventions, and prints a
 * preview. This module never submits, persists, dispatches, or executes a
 * task: it does not import a coordinator cycle, spawn a provider/OpenCode
 * process, or write to any ledger/stateDir. Authorization is reported as
 * required-but-not-granted; a future dispatch would still have to pass the
 * existing coordinator/controlled-executor gate.
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { validateBoard } from './task-board.mjs';
import { mapTaskToRuntimeItem } from './model-adapter.mjs';
import { normalizeHandlerParams } from './handler-params.mjs';
import { redactSecrets } from './cai-runner.mjs';
import { evaluateReuseGate, evaluateContextBudget, evaluateDecisionPolicy } from './capability-profile.mjs';
import crypto from 'node:crypto';

export const LOCAL_TASK_PREVIEW_SCHEMA = 'cai-local-task-intake-preview-v1';
const MAX_INPUT_BYTES = 1_000_000;
const MAX_TEXT_CHARS = 10_000;
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const TYPE_RE = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
const WP_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

const ALLOWED_FIELDS = new Set([
  'id', 'task_id', 'title', 'description', 'objective',
  'kind', 'task_class', 'acceptance', 'acceptance_criteria',
  'priority', 'work_package', 'assigned_to', 'dependencies', 'deps',
  'estimated_duration_min', 'estimated_duration_max',
  'required_capabilities', 'required_tools', 'required_model_capabilities',
  'resource_requirements', 'handler', 'risk', 'risk_level', 'max_retries',
  'source', 'test_file', 'files', 'expected_hashes',
  'request_id', 'idempotency_key', 'approval_ref', 'file_ownership', 'reuse_gate', 'context_budget', 'decision_policy',
]);

// Authoritative execution/ownership fields are never honoured from an
// intake file. Their presence is a hard validation error, not a silent
// ignore, so a crafted file cannot smuggle a self-granted decision or a
// pre-completed state into a preview.
const FORBIDDEN_FIELDS = new Set([
  'state', 'legacy_state', 'status', 'owner', 'lease_id', 'lease_expires_at',
  'heartbeat_at', 'fencing_token', 'fencingToken', 'attempt_count', 'attempts',
  'checkpoint', 'outputs', 'evidence', 'tests', 'history', 'completed_at',
  'actual_duration', 'authorization', 'authorization_decision', 'decision',
  'allow', 'allowed', 'approved', 'approval', 'dispatch', 'dispatched',
  'execute', 'execution', 'provider', 'model', 'session', 'session_id',
  'sessionId', 'command', 'cmd', 'shell', 'fixture', 'script', 'scripts',
  'result', 'error_class', 'owner_task',
]);

const BOARD_TASK_CLASSES = new Set(['LIGHT', 'VERY_LIGHT', 'MEDIUM', 'HEAVY']);
const CAPABILITY_TASK_CLASSES = new Set(['LIGHT', 'HEAVY', 'REPORT', 'VERIFY', 'GOVERNANCE']);
const ACCEPTED_TASK_CLASSES = new Set([...BOARD_TASK_CLASSES, ...CAPABILITY_TASK_CLASSES]);
const RESOURCE_KEYS = new Set(['ram_mb', 'cpu_cores', 'disk_mb']);

function isPlainObject(v) {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}
function err(errors, code, field, message) {
  errors.push({ code, field: field || null, message });
}
function cleanText(errors, value, field, { required = false, max = MAX_TEXT_CHARS } = {}) {
  if (value === undefined) {
    if (required) err(errors, 'MISSING_FIELD', field, `${field} is required`);
    return null;
  }
  if (typeof value !== 'string') {
    err(errors, 'INVALID_TYPE', field, `${field} must be a string`);
    return null;
  }
  const trimmed = value.trim();
  if (required && !trimmed) {
    err(errors, 'MISSING_FIELD', field, `${field} must not be empty`);
    return null;
  }
  if (trimmed.length > max) {
    err(errors, 'VALUE_TOO_LONG', field, `${field} exceeds ${max} characters`);
    return null;
  }
  if (trimmed.includes('\0')) {
    err(errors, 'INVALID_VALUE', field, `${field} must not contain NUL characters`);
    return null;
  }
  return redactSecrets(trimmed);
}
function stringArray(errors, value, field, { pattern = null, rejectDuplicates = false } = {}) {
  if (value === undefined) return [];
  if (!Array.isArray(value)) {
    err(errors, 'INVALID_TYPE', field, `${field} must be an array of strings`);
    return [];
  }
  const seen = new Set();
  const out = [];
  for (const raw of value) {
    if (typeof raw !== 'string' || !raw.trim()) {
      err(errors, 'INVALID_TYPE', field, `${field} entries must be non-empty strings`);
      continue;
    }
    const v = raw.trim();
    if (pattern && !pattern.test(v)) {
      err(errors, 'INVALID_VALUE', field, `${field} contains an invalid entry`);
      continue;
    }
    if (seen.has(v)) {
      if (rejectDuplicates) err(errors, 'DUPLICATE_VALUE', field, `${field} contains a duplicate entry`);
      continue;
    }
    seen.add(v);
    out.push(v);
  }
  return out;
}
function sameArray(a, b) {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

export function validateLocalTaskInput(input) {
  const errors = [];
  if (!isPlainObject(input)) {
    return { ok: false, errors: [{ code: 'TASK_OBJECT_REQUIRED', field: null, message: 'task JSON must be a single object' }], task: null };
  }

  for (const key of Object.keys(input).sort()) {
    if (FORBIDDEN_FIELDS.has(key)) err(errors, 'FORBIDDEN_FIELD', key, `${key} is authoritative/operational and is not accepted from intake`);
    else if (!ALLOWED_FIELDS.has(key)) err(errors, 'UNKNOWN_FIELD', key, `${key} is not part of the local intake schema`);
  }

  // --- identity (task_id / id aliases, must agree if both present) ---
  let taskId = null;
  const idValues = [];
  for (const f of ['task_id', 'id']) {
    if (input[f] !== undefined) {
      if (typeof input[f] !== 'string') err(errors, 'INVALID_TYPE', f, `${f} must be a string`);
      else idValues.push(input[f].trim());
    }
  }
  if (idValues.length === 0) err(errors, 'MISSING_FIELD', 'task_id', 'task_id (or id) is required');
  else if (idValues.some(v => v !== idValues[0])) err(errors, 'AMBIGUOUS_FIELD', 'task_id', 'task_id and id must agree');
  else {
    taskId = idValues[0];
    if (!ID_RE.test(taskId)) err(errors, 'INVALID_VALUE', 'task_id', 'task_id must start alphanumeric and contain only letters, digits, dot, underscore or hyphen (max 128 chars)');
  }

  // --- description / title / objective ---
  const descriptionRaw = input.description !== undefined ? input.description : (input.title !== undefined ? input.title : input.objective);
  const descriptionField = input.description !== undefined ? 'description' : (input.title !== undefined ? 'title' : (input.objective !== undefined ? 'objective' : 'description'));
  const description = cleanText(errors, descriptionRaw, descriptionField, { required: true });
  const title = cleanText(errors, input.title !== undefined ? input.title : descriptionRaw, 'title') || description;
  if (input.objective !== undefined && input.description === undefined && input.title === undefined) {
    // objective already consumed as description above
  }

  // --- acceptance ---
  const acceptanceRaw = input.acceptance_criteria !== undefined ? input.acceptance_criteria : input.acceptance;
  const acceptanceField = input.acceptance_criteria !== undefined ? 'acceptance_criteria' : 'acceptance';
  const acceptance = cleanText(errors, acceptanceRaw, acceptanceField, { required: true });
  if (input.acceptance_criteria !== undefined && input.acceptance !== undefined) {
    const a = cleanText(errors, input.acceptance, 'acceptance');
    if (a !== null && acceptance !== null && a !== acceptance) err(errors, 'AMBIGUOUS_FIELD', 'acceptance', 'acceptance and acceptance_criteria must agree');
  }

  // --- type: kind (free-form task type) and/or task_class (board class) ---
  let kind = null;
  if (input.kind !== undefined) {
    const k = cleanText(errors, input.kind, 'kind');
    if (k !== null) {
      if (!TYPE_RE.test(k)) err(errors, 'INVALID_VALUE', 'kind', 'kind must be a short token (letters/digits/underscore/hyphen)');
      else kind = k.toLowerCase();
    }
  }
  let taskClass = null;
  if (input.task_class !== undefined) {
    const c = cleanText(errors, input.task_class, 'task_class');
    if (c !== null) {
      const up = c.toUpperCase();
      if (up === 'UNKNOWN') err(errors, 'TASK_CLASS_UNKNOWN', 'task_class', 'task_class UNKNOWN is not accepted for intake; provide a concrete class');
      else if (!ACCEPTED_TASK_CLASSES.has(up)) err(errors, 'INVALID_VALUE', 'task_class', `task_class must be one of ${[...ACCEPTED_TASK_CLASSES].sort().join(', ')}`);
      else taskClass = up;
    }
  }
  const taskType = kind || (taskClass ? taskClass.toLowerCase() : 'general');

  // --- priority / work package / assignment / risk ---
  let priority = 'P2';
  if (input.priority !== undefined) {
    const p = cleanText(errors, input.priority, 'priority');
    if (p !== null) {
      const up = p.toUpperCase();
      if (!['P0', 'P1', 'P2', 'P3'].includes(up)) err(errors, 'INVALID_VALUE', 'priority', 'priority must be one of P0, P1, P2, P3');
      else priority = up;
    }
  }
  let workPackage = 'UNKNOWN';
  if (input.work_package !== undefined) {
    const w = cleanText(errors, input.work_package, 'work_package');
    if (w !== null) {
      if (!WP_RE.test(w)) err(errors, 'INVALID_VALUE', 'work_package', 'work_package must be a short token');
      else workPackage = w;
    }
  }
  let assignedTo = 'AUTO';
  if (input.assigned_to !== undefined) {
    const a = cleanText(errors, input.assigned_to, 'assigned_to');
    if (a !== null) {
      const up = a.toUpperCase();
      if (!['AUTO', 'MACBOX', 'TVBOX', 'BOTH'].includes(up)) err(errors, 'INVALID_VALUE', 'assigned_to', 'assigned_to must be AUTO, MACBOX, TVBOX or BOTH');
      else assignedTo = up;
    }
  }
  let riskLevel = 'LOW';
  const riskRaw = input.risk_level !== undefined ? input.risk_level : input.risk;
  if (riskRaw !== undefined) {
    const r = cleanText(errors, riskRaw, 'risk_level');
    if (r !== null) {
      const up = r.toUpperCase();
      if (!['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'].includes(up)) err(errors, 'INVALID_VALUE', 'risk_level', 'risk_level must be LOW, MEDIUM, HIGH or CRITICAL');
      else riskLevel = up;
    }
    if (input.risk !== undefined && input.risk_level !== undefined) {
      const r2 = cleanText(errors, input.risk, 'risk');
      if (r2 !== null && r !== null && r2.toUpperCase() !== r.toUpperCase()) err(errors, 'AMBIGUOUS_FIELD', 'risk', 'risk and risk_level must agree');
    }
  }

  // --- dependencies ---
  let dependencies = [];
  if (input.dependencies !== undefined || input.deps !== undefined) {
    const a = input.dependencies !== undefined ? stringArray(errors, input.dependencies, 'dependencies', { pattern: ID_RE, rejectDuplicates: true }) : null;
    const b = input.deps !== undefined ? stringArray(errors, input.deps, 'deps', { pattern: ID_RE, rejectDuplicates: true }) : null;
    if (a !== null && b !== null && !sameArray(a, b)) err(errors, 'AMBIGUOUS_FIELD', 'dependencies', 'dependencies and deps must agree');
    dependencies = a || b || [];
    if (taskId && dependencies.includes(taskId)) err(errors, 'SELF_DEPENDENCY', 'dependencies', 'a task must not depend on itself');
  }

  // --- durations ---
  let durationMin = 15;
  let durationMax = 60;
  let durationsValid = true;
  for (const [field, apply] of [['estimated_duration_min', v => { durationMin = v; }], ['estimated_duration_max', v => { durationMax = v; }]]) {
    if (input[field] !== undefined) {
      const v = input[field];
      if (!Number.isInteger(v) || v < 0 || v > 10080) { err(errors, 'INVALID_VALUE', field, `${field} must be an integer between 0 and 10080`); durationsValid = false; }
      else apply(v);
    }
  }
  if (durationsValid && durationMin > durationMax) err(errors, 'INVALID_VALUE', 'estimated_duration_min', 'estimated_duration_min must not exceed estimated_duration_max');

  // --- capabilities / tools / resources ---
  const requiredCapabilities = stringArray(errors, input.required_capabilities, 'required_capabilities');
  const requiredTools = stringArray(errors, input.required_tools, 'required_tools');
  const requiredModelCapabilities = stringArray(errors, input.required_model_capabilities, 'required_model_capabilities');
  let resourceRequirements = { ram_mb: 256, cpu_cores: 1, disk_mb: 256 };
  if (input.resource_requirements !== undefined) {
    if (!isPlainObject(input.resource_requirements)) err(errors, 'INVALID_TYPE', 'resource_requirements', 'resource_requirements must be an object');
    else {
      resourceRequirements = {};
      for (const k of Object.keys(input.resource_requirements).sort()) {
        if (!RESOURCE_KEYS.has(k)) { err(errors, 'UNKNOWN_FIELD', `resource_requirements.${k}`, `resource_requirements.${k} is not supported`); continue; }
        const v = input.resource_requirements[k];
        if (!Number.isFinite(v) || v < 0) err(errors, 'INVALID_VALUE', `resource_requirements.${k}`, `resource_requirements.${k} must be a finite number >= 0`);
        else resourceRequirements[k] = v;
      }
      if (Object.keys(resourceRequirements).length === 0) resourceRequirements = { ram_mb: 256, cpu_cores: 1, disk_mb: 256 };
    }
  }

  // --- handler + handler params (validated by the shared WS553 module) ---
  let handler = null;
  if (input.handler !== undefined) {
    const h = cleanText(errors, input.handler, 'handler');
    if (h !== null) {
      if (!/^[A-Za-z][A-Za-z0-9_.-]{0,127}$/.test(h)) err(errors, 'INVALID_VALUE', 'handler', 'handler must be a dotted handler name');
      else handler = h;
    }
  }
  let handlerParams = {};
  if (input.test_file !== undefined || input.files !== undefined || input.expected_hashes !== undefined) {
    try {
      handlerParams = normalizeHandlerParams({ ...input, id: taskId || input.id || null });
    } catch (e) {
      err(errors, e?.code || 'INVALID_HANDLER_PARAM', e?.param || 'handler_params', e?.detail || String(e?.message || e));
    }
  }

  let maxRetries = 2;
  if (input.max_retries !== undefined) {
    if (!Number.isInteger(input.max_retries) || input.max_retries < 0 || input.max_retries > 10) err(errors, 'INVALID_VALUE', 'max_retries', 'max_retries must be an integer between 0 and 10');
    else maxRetries = input.max_retries;
  }
  let source = 'local-intake';
  if (input.source !== undefined) {
    const s = cleanText(errors, input.source, 'source', { max: 128 });
    if (s !== null) source = s;
  }

  // --- intake trace / governance provenance (never a grant) ---
  // request_id + idempotency_key identify one intake attempt for the
  // hash-chained intent audit; approval_ref is provenance only and is
  // never honoured as an authorization decision by the gate.
  const traceField = (field) => {
    if (input[field] === undefined) return null;
    const v = cleanText(errors, input[field], field, { max: 128 });
    if (v === null) return null;
    if (!ID_RE.test(v)) { err(errors, 'INVALID_VALUE', field, `${field} must start alphanumeric and contain only letters, digits, dot, underscore or hyphen (max 128 chars)`); return null; }
    return v;
  };
  const requestId = traceField('request_id');
  const idempotencyKey = traceField('idempotency_key');
  const approvalRef = traceField('approval_ref');
  let fileOwnership = [];
  if (input.file_ownership !== undefined) {
    fileOwnership = stringArray(errors, input.file_ownership, 'file_ownership', { rejectDuplicates: true });
    for (const f of fileOwnership) {
      if (f.startsWith('/') || f.split('/').includes('..') || f.includes('\\') || f.length > 512) {
        err(errors, 'INVALID_VALUE', 'file_ownership', 'file_ownership entries must be relative repo paths without .. segments');
      }
    }
  }

  // WS787: optional REUSE/EXTEND/NEW/DEFER declaration for work that
  // proposes a new module/subsystem; validated by the existing
  // capability-profile gate, fail-closed, never an authorization.
  let reuseGate = null;
  if (input.reuse_gate !== undefined) {
    if (!isPlainObject(input.reuse_gate)) {
      err(errors, 'INVALID_TYPE', 'reuse_gate', 'reuse_gate must be an object');
    } else {
      const gate = evaluateReuseGate(input.reuse_gate);
      if (!gate.ok) err(errors, 'REUSE_GATE_FAILED', 'reuse_gate', `reuse gate: ${gate.reasons.join(', ')}`);
      else reuseGate = { ...input.reuse_gate, decision: gate.decision };
    }
  }

  // WS789: optional context budget declaration; Core estimates tokens
  // from description+acceptance (chars/4, same convention as
  // measureContextContent) and fails closed above the class cap.
  // Packet is delta-by-hash: no raw history/log, selective KB refs,
  // memory never grants authorization, learning VERIFIED-only.
  const estimatedTokens = Math.ceil(((description || '').length + (acceptance || '').length) / 4);
  let contextPacket = null;
  {
    const decl = input.context_budget === undefined ? {} : input.context_budget;
    if (!isPlainObject(decl)) {
      err(errors, 'INVALID_TYPE', 'context_budget', 'context_budget must be an object');
    } else {
      const gate = evaluateContextBudget(decl, { taskClass, kind: taskType, estimatedTokens });
      if (!gate.ok) err(errors, 'CONTEXT_BUDGET_FAILED', 'context_budget', `context budget: ${gate.reasons.join(', ')} (split task or send delta packet)`);
      else {
        const sha = v => crypto.createHash('sha256').update(String(v || '')).digest('hex');
        contextPacket = {
          budget_tokens: gate.budget_tokens, class_cap_tokens: gate.class_cap_tokens,
          estimated_tokens: gate.estimated_tokens,
          objective_sha256: sha(description), acceptance_sha256: sha(acceptance),
          kb_refs: gate.kb_refs, evidence_refs: gate.evidence_refs, cache_keys: gate.cache_keys,
          raw_history_allowed: false, memory_authority: false, learn_from: 'VERIFIED_ONLY',
        };
      }
    }
  }

  // WS791: optional decision-policy declaration; Core computes the
  // route (AUTO/CONSULT/OWNER/BLOCKED). Advisory routing only, never
  // an authorization grant; self-grant fields fail closed.
  let decisionPolicy = null;
  {
    const decl = input.decision_policy === undefined ? {} : input.decision_policy;
    if (!isPlainObject(decl)) {
      err(errors, 'INVALID_TYPE', 'decision_policy', 'decision_policy must be an object');
    } else {
      const gate = evaluateDecisionPolicy(decl, { riskLevel });
      if (!gate.ok) err(errors, 'DECISION_POLICY_FAILED', 'decision_policy', `decision policy: ${gate.reasons.join(', ')}`);
      else decisionPolicy = gate;
    }
  }

  if (errors.length > 0) return { ok: false, errors, task: null };

  const task = {
    task_id: taskId,
    id: taskId,
    title: title || taskId,
    description: description || title || '',
    work_package: workPackage,
    priority,
    kind: taskType,
    task_class: taskClass,
    acceptance_criteria: acceptance,
    acceptance,
    assigned_to: assignedTo,
    risk_level: riskLevel,
    dependencies,
    estimated_duration_min: durationMin,
    estimated_duration_max: durationMax,
    required_capabilities: requiredCapabilities,
    required_tools: requiredTools,
    required_model_capabilities: requiredModelCapabilities,
    resource_requirements: resourceRequirements,
    handler,
    max_retries: maxRetries,
    source,
    request_id: requestId,
    idempotency_key: idempotencyKey,
    approval_ref: approvalRef,
    file_ownership: fileOwnership,
    reuse_gate: reuseGate,
    context_packet: contextPacket,
    decision_policy: decisionPolicy,
    ...handlerParams,
  };

  // WS573: prove the normalized shape is a valid in-memory TaskBoard v2 task
  // (dependencies are stripped only for this structural check; they remain
  // listed, unresolved, in the preview because no board was contacted).
  const now = new Date().toISOString();
  const boardCandidate = {
    task_id: taskId, description: task.description, work_package: workPackage, priority,
    estimated_duration_min: durationMin, estimated_duration_max: durationMax, actual_duration: null,
    dependencies: [], assigned_to: assignedTo, owner: null,
    required_capabilities: requiredCapabilities, required_tools: requiredTools,
    required_model_capabilities: requiredModelCapabilities, resource_requirements: resourceRequirements,
    task_class: taskClass || 'UNKNOWN', lease_id: null, lease_expires_at: null, heartbeat_at: null,
    attempt_count: 0, checkpoint: null, acceptance_criteria: acceptance, outputs: [], evidence: [], tests: [],
    created_at: now, updated_at: now, completed_at: null, state: 'READY', legacy_state: 'READY', history: [],
  };
  const boardCheck = validateBoard({ schema: 'cai-task-board-v2', version: '2.0.0', updatedAt: now, tasks: [boardCandidate] });
  if (!boardCheck.ok) {
    return { ok: false, errors: [{ code: 'TASKBOARD_SCHEMA_INVALID', field: null, message: `normalized task failed existing TaskBoard validation: ${boardCheck.errors.join('; ')}` }], task: null };
  }
  // Adapter compatibility is part of the preview contract.
  try { mapTaskToRuntimeItem(task); }
  catch (e) { return { ok: false, errors: [{ code: 'ADAPTER_MAPPING_FAILED', field: null, message: String(e?.message || e) }], task: null }; }

  return { ok: true, errors: [], task };
}

export function buildLocalTaskPreview(task, sourcePath = null) {
  const runtimeItem = mapTaskToRuntimeItem(task);
  const plannedSteps = [
    'Validate the intake JSON against the existing TaskBoard-compatible schema (done for this preview; in-memory only)',
    'Submit through the intake gate (mvp:submit): hash-chained intent audit records request_id/idempotency_key and the governance decision before the board write; duplicate request_id fails closed',
    'Governance decision at intake is NOT_GRANTED (fail-closed); approval_ref is provenance only. Dispatch still requires an authorizeDispatch ALLOW immediately before any side effect in Core Runtime',
    'Verify the returned manifest evidence (task/ledger/audit hashes) and trace_id before treating the submission as recorded',
  ];
  if (task.dependencies?.length) plannedSteps.push(`Resolve and verify dependencies before submission: ${task.dependencies.join(', ')} (not checked against any board in WS573)`);
  else plannedSteps.push('Confirm the task has no unresolved dependencies before submission (none declared)');
  plannedSteps.push('Check required capabilities, tools, model capabilities and resource requirements against the selected worker (not evaluated in WS573)');
  if (task.handler) plannedSteps.push(`Run handler '${task.handler}' only in a separately authorized submission flow`);
  else plannedSteps.push('Map the task through the existing model adapter and execute only in a separately authorized sandbox flow');
  plannedSteps.push('Verify real evidence with DF-3 (SHA-256 recompute + containment) before any DONE_VERIFIED transition');
  plannedSteps.push('Record durable intent/result audit through the existing mechanisms of that future flow');

  const previewTask = {
    task_id: task.task_id,
    title: task.title,
    description: task.description,
    task_type: task.kind,
    kind: task.kind,
    task_class: task.task_class,
    acceptance_criteria: task.acceptance_criteria,
    priority: task.priority,
    work_package: task.work_package,
    assigned_to: task.assigned_to,
    risk_level: task.risk_level,
    dependencies: task.dependencies,
    estimated_duration_min: task.estimated_duration_min,
    estimated_duration_max: task.estimated_duration_max,
    required_capabilities: task.required_capabilities,
    required_tools: task.required_tools,
    required_model_capabilities: task.required_model_capabilities,
    resource_requirements: task.resource_requirements,
    handler: task.handler,
    max_retries: task.max_retries,
    source: task.source,
    request_id: task.request_id ?? null,
    idempotency_key: task.idempotency_key ?? null,
    approval_ref: task.approval_ref ?? null,
    file_ownership: task.file_ownership ?? [],
    context_packet: task.context_packet ?? null,
  };
  const hp = {};
  for (const k of ['test_file', 'files', 'expected_hashes']) if (task[k] !== undefined) hp[k] = task[k];
  if (Object.keys(hp).length) previewTask.handler_params = hp;

  return {
    ok: true,
    schema: LOCAL_TASK_PREVIEW_SCHEMA,
    mode: 'preview_only',
    current_status: 'NOT_SUBMITTED',
    submitted: false,
    persisted: false,
    dispatched: false,
    executed: false,
    authorization: {
      required: true,
      granted: false,
      decision: 'NOT_GRANTED',
      reason: 'AUTHORIZATION_NOT_CONFIGURED',
      gate: 'existing coordinator/controlled-executor authorizeDispatch gate (immediately before any side effect)',
    },
    execution: {
      provider_called: false,
      opencode_spawned: false,
      model_session_started: false,
      sandbox_used: false,
    },
    task: previewTask,
    trace: {
      request_id: task.request_id ?? null,
      idempotency_key: task.idempotency_key ?? null,
      approval_ref: task.approval_ref ?? null,
      task_id: task.task_id,
      note: 'trace_id is assigned by the intake gate at submit time and recorded in the hash-chained intent audit',
    },
    runtime_item: runtimeItem,
    planned_steps: plannedSteps,
    warnings: task.dependencies?.length
      ? [{ code: 'DEPENDENCIES_NOT_RESOLVED', message: 'dependencies were syntax-checked only; no TaskBoard was contacted' }]
      : [],
    source: { path: sourcePath },
  };
}

function failure(code, message, errors = undefined, exitCode = 1) {
  const error = { code, message };
  if (errors) error.errors = errors;
  return { ok: false, error, exitCode };
}

export function loadValidatedLocalTaskFile(filePath, { cwd = process.cwd() } = {}) {
  const resolved = path.resolve(cwd, String(filePath || ''));
  const segments = resolved.split(path.sep).map(s => s.toLowerCase());
  const base = path.basename(resolved).toLowerCase();
  if (base === 'task-ledger.json' || segments.includes('supervisor-state')) {
    return failure('OPERATIONAL_PATH_REJECTED', 'operational ledger/state paths are not accepted as intake input');
  }
  if (!base.endsWith('.json') || base === '.env') {
    return failure('INPUT_FILE_MUST_BE_JSON', 'intake input must be a .json file');
  }
  let stat;
  try { stat = fs.statSync(resolved); }
  catch (e) {
    if (e?.code === 'ENOENT') return failure('INPUT_NOT_FOUND', `input file not found: ${resolved}`);
    return failure('INPUT_READ_FAILED', 'could not stat the input file');
  }
  if (!stat.isFile()) return failure('INPUT_NOT_FILE', 'intake input is not a regular file');
  if (stat.size > MAX_INPUT_BYTES) return failure('INPUT_TOO_LARGE', `input file exceeds ${MAX_INPUT_BYTES} bytes`);

  let raw;
  try { raw = fs.readFileSync(resolved, 'utf8'); }
  catch { return failure('INPUT_READ_FAILED', 'could not read the input file'); }
  if (raw.charCodeAt(0) === 0xFEFF) raw = raw.slice(1);

  let parsed;
  try { parsed = JSON.parse(raw); }
  catch { return failure('INVALID_JSON', 'input file is not valid JSON'); }

  const checked = validateLocalTaskInput(parsed);
  if (!checked.ok) return failure('INVALID_TASK_INPUT', 'task input failed validation', checked.errors);
  return { ok: true, exitCode: 0, task: checked.task, sourcePath: resolved };
}

export function previewLocalTaskFile(filePath, { cwd = process.cwd() } = {}) {
  const loaded = loadValidatedLocalTaskFile(filePath, { cwd });
  if (!loaded.ok) return loaded;
  return { ok: true, exitCode: 0, preview: buildLocalTaskPreview(loaded.task, loaded.sourcePath) };
}

const USAGE = [
  'Usage: node m0.5/project-control/local-task-intake.mjs <task.json> [--json]',
  '       node m0.5/project-control/local-task-intake.mjs --file <task.json> [--json]',
  '  Preview-only local intake: validates one JSON task file and prints the',
  '  planned handling. It never dispatches, executes, or writes a ledger.',
  '  Equivalent npm command from repo root: npm run mvp:intake -- <task.json>',
  '  Exit 0 = valid preview, 1 = invalid input/file, 2 = usage error.',
].join('\n');

function parseCliArgs(args) {
  const json = args.includes('--json');
  let file = null;
  const positional = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--json') continue;
    if (a === '--help' || a === '-h') return { help: true };
    if (a === '--file' || a === '--input') {
      const v = args[i + 1];
      if (!v || v.startsWith('--')) return { usageError: `missing value for ${a}` };
      if (file !== null) return { usageError: `duplicate input file (${a})` };
      file = v; i++;
      continue;
    }
    if (a.startsWith('--file=')) {
      const v = a.slice('--file='.length);
      if (!v) return { usageError: 'missing value for --file=' };
      if (file !== null || positional.length) return { usageError: 'duplicate input file (--file=)' };
      file = v;
      continue;
    }
    if (a.startsWith('--input=')) {
      const v = a.slice('--input='.length);
      if (!v) return { usageError: 'missing value for --input=' };
      if (file !== null || positional.length) return { usageError: 'duplicate input file (--input=)' };
      file = v;
      continue;
    }
    if (a.startsWith('-')) return { usageError: `unknown option: ${a}` };
    positional.push(a);
  }
  if (file !== null && positional.length) return { usageError: 'multiple input files given' };
  if (file === null && positional.length === 1) file = positional[0];
  if (file === null && positional.length === 0) return { usageError: 'missing <task.json>' };
  if (positional.length > 1) return { usageError: 'multiple input files given' };
  return { file, json };
}

function formatHuman(preview) {
  const t = preview.task;
  const lines = [
    'LOCAL_TASK_INTAKE: PASS (preview only; not dispatched)',
    `Task ID: ${t.task_id}`,
    `Description: ${t.description}`,
    `Task type: ${t.task_type}`,
    `Task class: ${t.task_class || '(none declared)'}`,
    `Acceptance criteria: ${t.acceptance_criteria}`,
    `Priority: ${t.priority}  Assigned: ${t.assigned_to}  Work package: ${t.work_package}`,
    `Authorization required: YES (decision: ${preview.authorization.decision}; granted: ${preview.authorization.granted})`,
    `Current status: ${preview.current_status}`,
    'Planned steps:',
    ...preview.planned_steps.map((s, i) => `  ${i + 1}. ${s}`),
    `Dispatched: ${preview.dispatched}  Executed: ${preview.executed}  Persisted: ${preview.persisted}`,
  ];
  return lines.join('\n');
}

function formatErrorHuman(error) {
  const lines = [`LOCAL_TASK_INTAKE: FAIL ${error.code}: ${error.message}`];
  for (const e of error.errors || []) lines.push(`  - ${e.field || '(root)'} [${e.code}] ${e.message}`);
  return lines.join('\n');
}

function main(argv = process.argv.slice(2)) {
  const major = Number(String(process.versions.node || '').split('.')[0]);
  if (!Number.isInteger(major) || major < 18) {
    console.error(`LOCAL_TASK_INTAKE: FAIL Node >=18 required (found ${process.version})`);
    return 1;
  }
  const parsed = parseCliArgs(argv);
  if (parsed.help) { console.log(USAGE); return 0; }
  if (parsed.usageError) {
    if (argv.includes('--json')) console.error(JSON.stringify({ ok: false, error: { code: 'USAGE_ERROR', message: parsed.usageError } }, null, 2));
    else console.error(`LOCAL_TASK_INTAKE: FAIL USAGE_ERROR: ${parsed.usageError}\n${USAGE}`);
    return 2;
  }
  const result = previewLocalTaskFile(parsed.file);
  if (!result.ok) {
    if (parsed.json) console.error(JSON.stringify({ ok: false, error: result.error }, null, 2));
    else console.error(formatErrorHuman(result.error));
    return result.exitCode;
  }
  if (parsed.json) console.log(JSON.stringify(result.preview, null, 2));
  else console.log(formatHuman(result.preview));
  return 0;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) process.exitCode = main();
