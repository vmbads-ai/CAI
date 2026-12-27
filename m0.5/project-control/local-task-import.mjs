#!/usr/bin/env node
/**
 * WS578 isolated task import (offline, storage only).
 *
 * Imports a WS577 `cai-isolated-task-export-v1` package into an isolated
 * TaskBoard workspace through the existing TaskBoard persistence
 * (withLock/load/validateBoard/save, atomic rename + fsync). The whole
 * package is validated before anything is written: schema/version,
 * per-task fields, handler params, duplicate IDs (in-package and against
 * the target board, never overwritten), and dependency completeness
 * against package ∪ target. Imported rows are stored reset to CREATED
 * with empty owner/lease/evidence — source states and any authorization
 * claims in the package are never honoured. No claim/authorize/dispatch/
 * execute happens here, and no external process is started.
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { TaskBoard, validateBoard, BOARD_STATES, BOARD_VERSION } from './task-board.mjs';
import { resolveIsolatedWorkspace } from './local-task-submit.mjs';
import { evaluateTaskReadiness } from './local-task-readiness.mjs';
import { normalizeHandlerParams } from './handler-params.mjs';
import { redactSecrets } from './cai-runner.mjs';
import { LOCAL_TASK_EXPORT_SCHEMA, LOCAL_TASK_EXPORT_SCHEMA_VERSION } from './local-task-export.mjs';

export const LOCAL_TASK_IMPORT_SCHEMA = 'cai-isolated-task-import-v1';
const BOARD_SCHEMA = 'cai-task-board-v2';
const MAX_PACKAGE_BYTES = 5_000_000;
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const TYPE_RE = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
const WP_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const HANDLER_RE = /^[A-Za-z][A-Za-z0-9_.-]{0,127}$/;
const ACCEPTED_TASK_CLASSES = new Set(['LIGHT', 'VERY_LIGHT', 'MEDIUM', 'HEAVY', 'REPORT', 'VERIFY', 'GOVERNANCE']);
const ASSIGNED_VALUES = new Set(['AUTO', 'MACBOX', 'TVBOX', 'BOTH']);
const RESOURCE_KEYS = new Set(['ram_mb', 'cpu_cores', 'disk_mb']);
const TOP_LEVEL_FIELDS = new Set([
  'ok', 'schema', 'export_schema_version', 'mode', 'read_only', 'workspace',
  'ledger_path', 'authorization', 'task', 'dependencies', 'dependency_closure', 'readiness',
]);
const TASK_FIELDS = new Set([
  'task_id', 'title', 'description', 'priority', 'state', 'kind', 'task_class',
  'work_package', 'assigned_to', 'risk_level', 'risk', 'acceptance_criteria', 'acceptance',
  'dependencies', 'required_capabilities', 'required_tools', 'required_model_capabilities',
  'resource_requirements', 'estimated_duration_min', 'estimated_duration_max', 'handler',
  'handler_params', 'test_file', 'files', 'expected_hashes', 'max_retries', 'source',
  'created_at', 'updated_at', 'readiness',
]);
const FORBIDDEN_TASK_FIELDS = new Set([
  'lease_id', 'lease_expires_at', 'heartbeat_at', 'fencing_token', 'fencingToken',
  'checkpoint', 'history', 'evidence', 'outputs', 'tests', 'owner', 'attempt_count',
  'attempts', 'authorization', 'decision', 'allow', 'allowed', 'approved', 'approval',
  'dispatch', 'command', 'cmd', 'shell', 'fixture', 'script', 'scripts',
]);

function failure(code, message, errors = undefined, exitCode = 1) {
  const error = { code, message };
  if (errors) error.errors = errors;
  return { ok: false, error, exitCode };
}
function notGrantedAuthorization() {
  return {
    required: true,
    granted: false,
    decision: 'NOT_GRANTED',
    reason: 'NO_AUTHORIZATION_EVALUATION_IN_TASK_IMPORT',
  };
}
function isPlainObject(v) {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}
function nonEmptyString(v) {
  return typeof v === 'string' && v.trim().length > 0;
}
function err(errors, code, field, message) {
  errors.push({ code, field: field || null, message: redactSecrets(String(message)) });
}
function redactedText(v) {
  return typeof v === 'string' ? redactSecrets(v.trim()) : v;
}
function stringArray(errors, value, field, { pattern = null, rejectDuplicates = false } = {}) {
  if (value === undefined) return [];
  if (!Array.isArray(value)) { err(errors, 'INVALID_TYPE', field, `${field} must be an array`); return []; }
  const seen = new Set();
  const out = [];
  for (const item of value) {
    if (!nonEmptyString(item)) { err(errors, 'INVALID_TYPE', field, `${field} entries must be non-empty strings`); continue; }
    const v = item.trim();
    if (pattern && !pattern.test(v)) { err(errors, 'INVALID_VALUE', field, `${field} contains an invalid entry`); continue; }
    if (seen.has(v)) {
      if (rejectDuplicates) err(errors, 'DUPLICATE_VALUE', field, `${field} contains a duplicate entry`);
      continue;
    }
    seen.add(v);
    out.push(v);
  }
  return out;
}

function validateImportedTask(raw, label) {
  const errors = [];
  if (!isPlainObject(raw)) {
    return { ok: false, errors: [{ code: 'TASK_OBJECT_REQUIRED', field: label, message: `${label} must be an object` }], task: null };
  }
  for (const key of Object.keys(raw).sort()) {
    if (FORBIDDEN_TASK_FIELDS.has(key)) err(errors, 'FORBIDDEN_FIELD', `${label}.${key}`, `${label}.${key} is operational/authoritative and is not accepted in an import package`);
    else if (!TASK_FIELDS.has(key)) err(errors, 'UNKNOWN_FIELD', `${label}.${key}`, `${label}.${key} is not part of the export task schema`);
  }
  if (raw.readiness !== undefined && !isPlainObject(raw.readiness)) {
    err(errors, 'INVALID_TYPE', `${label}.readiness`, `${label}.readiness must be an object when present`);
  }

  let taskId = null;
  if (!nonEmptyString(raw.task_id)) err(errors, 'MISSING_FIELD', `${label}.task_id`, `${label}.task_id must be a non-empty string`);
  else if (!ID_RE.test(raw.task_id.trim())) err(errors, 'INVALID_VALUE', `${label}.task_id`, `${label}.task_id has an invalid format`);
  else taskId = raw.task_id.trim();

  const descriptionRaw = raw.description ?? raw.title;
  let description = null;
  if (!nonEmptyString(descriptionRaw)) err(errors, 'MISSING_FIELD', `${label}.description`, `${label}.description (or title) must be a non-empty string`);
  else description = redactedText(descriptionRaw);
  const title = nonEmptyString(raw.title) ? redactedText(raw.title) : description;

  const acceptanceRaw = raw.acceptance_criteria ?? raw.acceptance;
  let acceptance = null;
  if (!nonEmptyString(acceptanceRaw)) err(errors, 'MISSING_FIELD', `${label}.acceptance_criteria`, `${label}.acceptance_criteria (or acceptance) must be a non-empty string`);
  else acceptance = redactedText(acceptanceRaw);

  let priority = 'P2';
  if (raw.priority !== undefined && raw.priority !== null) {
    if (typeof raw.priority !== 'string' || !['P0', 'P1', 'P2', 'P3'].includes(raw.priority.trim().toUpperCase())) {
      err(errors, 'INVALID_VALUE', `${label}.priority`, `${label}.priority must be one of P0, P1, P2, P3 when present`);
    } else priority = raw.priority.trim().toUpperCase();
  }
  const sourceState = typeof raw.state === 'string' && BOARD_STATES.includes(raw.state) ? raw.state : null;
  if (raw.state !== undefined && raw.state !== null && sourceState === null) {
    err(errors, 'INVALID_VALUE', `${label}.state`, `${label}.state must be in the TaskBoard state vocabulary when present`);
  }

  let kind = null;
  if (raw.kind !== undefined && raw.kind !== null) {
    if (typeof raw.kind !== 'string' || !TYPE_RE.test(raw.kind.trim())) err(errors, 'INVALID_VALUE', `${label}.kind`, `${label}.kind must be a short token when present`);
    else kind = raw.kind.trim().toLowerCase();
  }
  let taskClass = null;
  if (raw.task_class !== undefined && raw.task_class !== null && raw.task_class !== '') {
    if (typeof raw.task_class !== 'string') err(errors, 'INVALID_TYPE', `${label}.task_class`, `${label}.task_class must be a string when present`);
    else {
      const up = raw.task_class.trim().toUpperCase();
      if (up === 'UNKNOWN') taskClass = 'UNKNOWN';
      else if (!ACCEPTED_TASK_CLASSES.has(up)) err(errors, 'INVALID_VALUE', `${label}.task_class`, `${label}.task_class is outside the accepted vocabulary`);
      else taskClass = up;
    }
  }
  const taskType = kind || (taskClass && taskClass !== 'UNKNOWN' ? taskClass.toLowerCase() : 'general');

  let workPackage = 'UNKNOWN';
  if (raw.work_package !== undefined && raw.work_package !== null && raw.work_package !== '') {
    if (typeof raw.work_package !== 'string' || !WP_RE.test(raw.work_package.trim())) err(errors, 'INVALID_VALUE', `${label}.work_package`, `${label}.work_package must be a short token when present`);
    else workPackage = raw.work_package.trim();
  }
  let assignedTo = 'AUTO';
  if (raw.assigned_to !== undefined && raw.assigned_to !== null && raw.assigned_to !== '') {
    if (typeof raw.assigned_to !== 'string' || !ASSIGNED_VALUES.has(raw.assigned_to.trim().toUpperCase())) err(errors, 'INVALID_VALUE', `${label}.assigned_to`, `${label}.assigned_to must be AUTO, MACBOX, TVBOX or BOTH when present`);
    else assignedTo = raw.assigned_to.trim().toUpperCase();
  }
  let riskLevel = 'LOW';
  const riskRaw = raw.risk_level ?? raw.risk;
  if (riskRaw !== undefined && riskRaw !== null && riskRaw !== '') {
    if (typeof riskRaw !== 'string' || !['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'].includes(riskRaw.trim().toUpperCase())) err(errors, 'INVALID_VALUE', `${label}.risk_level`, `${label}.risk_level is invalid when present`);
    else riskLevel = riskRaw.trim().toUpperCase();
  }

  const dependencies = stringArray(errors, raw.dependencies, `${label}.dependencies`, { pattern: ID_RE, rejectDuplicates: true });
  if (taskId && dependencies.includes(taskId)) err(errors, 'SELF_DEPENDENCY', `${label}.dependencies`, `${label} must not depend on itself`);

  let durationMin = 15;
  let durationMax = 60;
  let durationsOk = true;
  for (const [field, apply] of [['estimated_duration_min', v => { durationMin = v; }], ['estimated_duration_max', v => { durationMax = v; }]]) {
    if (raw[field] !== undefined && raw[field] !== null) {
      if (!Number.isInteger(raw[field]) || raw[field] < 0 || raw[field] > 10080) { err(errors, 'INVALID_VALUE', `${label}.${field}`, `${label}.${field} must be an integer between 0 and 10080`); durationsOk = false; }
      else apply(raw[field]);
    }
  }
  if (durationsOk && durationMin > durationMax) err(errors, 'INVALID_VALUE', `${label}.estimated_duration_min`, `${label}.estimated_duration_min must not exceed estimated_duration_max`);

  const requiredCapabilities = stringArray(errors, raw.required_capabilities, `${label}.required_capabilities`).map(redactedText);
  const requiredTools = stringArray(errors, raw.required_tools, `${label}.required_tools`).map(redactedText);
  const requiredModelCapabilities = stringArray(errors, raw.required_model_capabilities, `${label}.required_model_capabilities`).map(redactedText);

  let resourceRequirements = {};
  if (raw.resource_requirements !== undefined && raw.resource_requirements !== null) {
    if (!isPlainObject(raw.resource_requirements)) err(errors, 'INVALID_TYPE', `${label}.resource_requirements`, `${label}.resource_requirements must be an object when present`);
    else {
      for (const k of Object.keys(raw.resource_requirements).sort()) {
        if (!RESOURCE_KEYS.has(k)) { err(errors, 'UNKNOWN_FIELD', `${label}.resource_requirements.${k}`, `${label}.resource_requirements.${k} is not supported`); continue; }
        const v = raw.resource_requirements[k];
        if (!Number.isFinite(v) || v < 0) err(errors, 'INVALID_VALUE', `${label}.resource_requirements.${k}`, `${label}.resource_requirements.${k} must be a finite number >= 0`);
        else resourceRequirements[k] = v;
      }
    }
  }

  let handler = null;
  if (raw.handler !== undefined && raw.handler !== null && raw.handler !== '') {
    if (typeof raw.handler !== 'string' || !HANDLER_RE.test(raw.handler.trim())) err(errors, 'INVALID_VALUE', `${label}.handler`, `${label}.handler must be a dotted handler name when present`);
    else handler = raw.handler.trim();
  }
  let handlerParams = {};
  const effective = { ...raw };
  if (raw.handler_params !== undefined) {
    if (!isPlainObject(raw.handler_params)) {
      err(errors, 'INVALID_TYPE', `${label}.handler_params`, `${label}.handler_params must be an object when present`);
    } else {
      Object.assign(effective, raw.handler_params);
      delete effective.handler_params;
    }
  }
  if (effective.test_file !== undefined || effective.files !== undefined || effective.expected_hashes !== undefined) {
    try { handlerParams = normalizeHandlerParams({ ...effective, id: taskId }); }
    catch (e) { err(errors, e?.code || 'INVALID_HANDLER_PARAM', `${label}.${e?.param || 'handler_params'}`, e?.detail || String(e?.message || e)); }
  }

  let maxRetries = 2;
  if (raw.max_retries !== undefined && raw.max_retries !== null) {
    if (!Number.isInteger(raw.max_retries) || raw.max_retries < 0 || raw.max_retries > 10) err(errors, 'INVALID_VALUE', `${label}.max_retries`, `${label}.max_retries must be an integer between 0 and 10 when present`);
    else maxRetries = raw.max_retries;
  }
  let source = 'isolated-export-import';
  if (typeof raw.source === 'string' && raw.source.trim()) source = redactSecrets(raw.source.trim()).slice(0, 128);

  if (errors.length) return { ok: false, errors, task: null };
  return {
    ok: true,
    errors: [],
    task: {
      task_id: taskId,
      title: title || taskId,
      description: description || '',
      work_package: workPackage,
      priority,
      kind: taskType,
      task_class: taskClass || 'UNKNOWN',
      acceptance_criteria: acceptance,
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
      source_state: sourceState,
      created_at: typeof raw.created_at === 'string' ? raw.created_at : null,
      ...handlerParams,
    },
  };
}

export function validateImportPackage(pkg) {
  const errors = [];
  if (!isPlainObject(pkg)) {
    return { ok: false, code: 'PACKAGE_OBJECT_REQUIRED', errors: [{ code: 'PACKAGE_OBJECT_REQUIRED', field: null, message: 'import package must be a JSON object' }], packageInfo: null };
  }
  for (const key of Object.keys(pkg).sort()) {
    if (!TOP_LEVEL_FIELDS.has(key)) err(errors, 'UNKNOWN_FIELD', key, `${key} is not part of the export package schema`);
  }
  if (pkg.schema !== LOCAL_TASK_EXPORT_SCHEMA || pkg.export_schema_version !== LOCAL_TASK_EXPORT_SCHEMA_VERSION) {
    return { ok: false, code: 'PACKAGE_SCHEMA_UNSUPPORTED', errors: [{ code: 'PACKAGE_SCHEMA_UNSUPPORTED', field: 'schema', message: `only ${LOCAL_TASK_EXPORT_SCHEMA} version ${LOCAL_TASK_EXPORT_SCHEMA_VERSION} packages are accepted` }], packageInfo: null };
  }
  if (pkg.ok !== undefined && pkg.ok !== true) err(errors, 'INVALID_PACKAGE', 'ok', 'package ok must be true when present');
  if (pkg.mode !== undefined && pkg.mode !== 'task_export') err(errors, 'INVALID_VALUE', 'mode', 'package mode must be task_export when present');
  if (pkg.read_only !== undefined && pkg.read_only !== true) err(errors, 'INVALID_VALUE', 'read_only', 'package read_only must be true when present');
  if (pkg.workspace !== undefined && typeof pkg.workspace !== 'string') err(errors, 'INVALID_TYPE', 'workspace', 'package workspace must be a string when present');
  if (pkg.ledger_path !== undefined && typeof pkg.ledger_path !== 'string') err(errors, 'INVALID_TYPE', 'ledger_path', 'package ledger_path must be a string when present');
  if (pkg.authorization !== undefined) {
    if (!isPlainObject(pkg.authorization)) err(errors, 'INVALID_TYPE', 'authorization', 'package authorization must be an object when present');
    else if (pkg.authorization.granted === true || (typeof pkg.authorization.decision === 'string' && pkg.authorization.decision.trim().toUpperCase() !== 'NOT_GRANTED')) {
      err(errors, 'FORBIDDEN_AUTHORIZATION_CLAIM', 'authorization', 'a package authorization claim is never honoured; only NOT_GRANTED is accepted');
    }
  }
  if (pkg.readiness !== undefined && !isPlainObject(pkg.readiness)) err(errors, 'INVALID_TYPE', 'readiness', 'package readiness must be an object when present');

  if (!isPlainObject(pkg.task)) err(errors, 'MISSING_FIELD', 'task', 'package task is required and must be an object');
  if (!Array.isArray(pkg.dependencies)) err(errors, 'INVALID_TYPE', 'dependencies', 'package dependencies must be an array');

  const closure = pkg.dependency_closure;
  if (!isPlainObject(closure)) err(errors, 'MISSING_FIELD', 'dependency_closure', 'package dependency_closure is required and must be an object');

  const rawTasks = [];
  if (isPlainObject(pkg.task)) rawTasks.push(['task', pkg.task]);
  if (Array.isArray(pkg.dependencies)) pkg.dependencies.forEach((d, i) => rawTasks.push([`dependencies[${i}]`, d]));

  const checked = rawTasks.map(([label, raw]) => validateImportedTask(raw, label));
  for (const c of checked) if (!c.ok) errors.push(...c.errors);
  if (errors.length) {
    return { ok: false, code: errors[0].code, errors, packageInfo: null };
  }

  const tasks = checked.map(c => c.task);
  const byId = new Map();
  for (const task of tasks) {
    if (byId.has(task.task_id)) {
      return { ok: false, code: 'PACKAGE_DUPLICATE_TASK_ID', errors: [{ code: 'PACKAGE_DUPLICATE_TASK_ID', field: 'task_id', message: `duplicate task_id inside the package: ${task.task_id}` }], packageInfo: null };
    }
    byId.set(task.task_id, task);
  }
  const root = tasks[0];

  const closureIds = stringArray(errors, closure.task_ids, 'dependency_closure.task_ids', { rejectDuplicates: true });
  if (typeof closure.included !== 'boolean') err(errors, 'INVALID_TYPE', 'dependency_closure.included', 'dependency_closure.included must be a boolean');
  if (closure.root_task_id !== root.task_id) err(errors, 'CLOSURE_ROOT_MISMATCH', 'dependency_closure.root_task_id', 'dependency_closure.root_task_id must equal the package task_id');
  if (closure.count !== undefined && closure.count !== tasks.length) err(errors, 'CLOSURE_COUNT_MISMATCH', 'dependency_closure.count', 'dependency_closure.count must equal the number of packaged tasks');
  const packageIdSet = new Set(tasks.map(x => x.task_id));
  if (closureIds.length !== packageIdSet.size || closureIds.some(id => !packageIdSet.has(id))) {
    err(errors, 'CLOSURE_MISMATCH', 'dependency_closure.task_ids', 'dependency_closure.task_ids must list exactly the packaged task IDs');
  }
  if (errors.length) return { ok: false, code: errors[0].code, errors, packageInfo: null };

  if (closure.included === false) {
    if (pkg.dependencies.length !== 0) {
      return { ok: false, code: 'CLOSURE_MISMATCH', errors: [{ code: 'CLOSURE_MISMATCH', field: 'dependencies', message: 'a root-only package must not carry dependency tasks' }], packageInfo: null };
    }
  } else {
    // A closure package must be self-contained and acyclic.
    const visited = new Set();
    const stack = [];
    let closureFailure = null;
    const visit = (id) => {
      if (closureFailure) return;
      if (stack.includes(id)) {
        const cycle = [...stack.slice(stack.indexOf(id)), id];
        closureFailure = { code: 'PACKAGE_DEPENDENCY_CYCLE', message: `dependency cycle inside the package: ${cycle.join(' -> ')}` };
        return;
      }
      if (visited.has(id)) return;
      const task = byId.get(id);
      if (!task) {
        closureFailure = { code: 'PACKAGE_DEPENDENCY_MISSING', message: `dependency is missing from the closure package: ${id}` };
        return;
      }
      visited.add(id);
      stack.push(id);
      for (const dep of task.dependencies) { visit(dep); if (closureFailure) break; }
      stack.pop();
    };
    visit(root.task_id);
    if (closureFailure) {
      return { ok: false, code: closureFailure.code, errors: [{ code: closureFailure.code, field: 'dependencies', message: closureFailure.message }], packageInfo: null };
    }
    if (visited.size !== packageIdSet.size) {
      return { ok: false, code: 'CLOSURE_MISMATCH', errors: [{ code: 'CLOSURE_MISMATCH', field: 'dependency_closure', message: 'closure package contains tasks unreachable from the root task' }], packageInfo: null };
    }
  }

  return { ok: true, errors: [], packageInfo: { rootTaskId: root.task_id, tasks, closureIncluded: closure.included === true } };
}

function loadImportPackageFile(filePath, { cwd = process.cwd() } = {}) {
  const resolved = path.resolve(cwd, String(filePath || ''));
  const segments = resolved.split(path.sep).map(s => s.toLowerCase());
  const base = path.basename(resolved).toLowerCase();
  if (base === 'task-ledger.json' || segments.includes('supervisor-state')) {
    return failure('OPERATIONAL_PATH_REJECTED', 'operational ledger/state paths are not accepted as import packages');
  }
  if (!base.endsWith('.json') || base === '.env') {
    return failure('INPUT_FILE_MUST_BE_JSON', 'import package must be a .json file');
  }
  let stat;
  try { stat = fs.statSync(resolved); }
  catch (e) {
    if (e?.code === 'ENOENT') return failure('INPUT_NOT_FOUND', `import package not found: ${resolved}`);
    return failure('INPUT_READ_FAILED', 'could not stat the import package');
  }
  if (!stat.isFile()) return failure('INPUT_NOT_FILE', 'import package is not a regular file');
  if (stat.size > MAX_PACKAGE_BYTES) return failure('INPUT_TOO_LARGE', `import package exceeds ${MAX_PACKAGE_BYTES} bytes`);
  let raw;
  try { raw = fs.readFileSync(resolved, 'utf8'); }
  catch { return failure('INPUT_READ_FAILED', 'could not read the import package'); }
  if (raw.charCodeAt(0) === 0xFEFF) raw = raw.slice(1);
  let parsed;
  try { parsed = JSON.parse(raw); }
  catch { return failure('INVALID_JSON', 'import package is not valid JSON'); }
  return { ok: true, package: parsed, sourcePath: resolved };
}

export function buildImportedBoardTask(task, nowIso = new Date().toISOString()) {
  const row = {
    task_id: task.task_id,
    title: task.title,
    description: task.description,
    work_package: task.work_package,
    priority: task.priority,
    kind: task.kind,
    task_class: task.task_class || 'UNKNOWN',
    estimated_duration_min: task.estimated_duration_min,
    estimated_duration_max: task.estimated_duration_max,
    actual_duration: null,
    dependencies: [...(task.dependencies || [])],
    assigned_to: task.assigned_to,
    owner: null,
    required_capabilities: [...(task.required_capabilities || [])],
    required_tools: [...(task.required_tools || [])],
    required_model_capabilities: [...(task.required_model_capabilities || [])],
    resource_requirements: { ...(task.resource_requirements || {}) },
    acceptance_criteria: task.acceptance_criteria,
    risk_level: task.risk_level,
    handler: task.handler ?? null,
    max_retries: task.max_retries,
    source: task.source,
    lease_id: null,
    lease_expires_at: null,
    heartbeat_at: null,
    fencing_token: 0,
    attempt_count: 0,
    checkpoint: null,
    outputs: [],
    evidence: [],
    tests: [],
    created_at: typeof task.created_at === 'string' && task.created_at ? task.created_at : nowIso,
    updated_at: nowIso,
    completed_at: null,
    state: 'CREATED',
    legacy_state: 'CREATED',
    history: [{ at: nowIso, event: 'IMPORTED', actor: 'local-task-import', source_schema: LOCAL_TASK_EXPORT_SCHEMA, source_state: task.source_state || null }],
  };
  for (const k of ['test_file', 'files', 'expected_hashes']) {
    if (task[k] !== undefined) row[k] = task[k];
  }
  return row;
}

function emptyBoard(nowIso) {
  return { schema: BOARD_SCHEMA, version: BOARD_VERSION, updatedAt: nowIso, tasks: [] };
}

export function importValidatedPackage(packageInfo, resolvedWorkspace) {
  const { workspace, ledgerPath } = resolvedWorkspace;
  const board = new TaskBoard(ledgerPath);
  const importedRows = packageInfo.tasks.map(t => buildImportedBoardTask(t));
  const importedIds = packageInfo.tasks.map(t => t.task_id);

  // Fast fail before creating anything in a brand-new workspace whose
  // dependencies cannot be satisfied by the package alone. The
  // authoritative union check is repeated under the lock below.
  if (!fs.existsSync(ledgerPath)) {
    const packageIds = new Set(importedIds);
    const missing = [...new Set(packageInfo.tasks.flatMap(t => t.dependencies).filter(d => !packageIds.has(d)))];
    if (missing.length) {
      return failure('DEPENDENCY_MISSING', 'declared dependencies do not exist in the target workspace or package', missing.map(d => ({ code: 'DEPENDENCY_MISSING', field: 'dependencies', message: `missing dependency: ${d}` })));
    }
  }

  let outcome;
  try {
    outcome = board.withLock(() => {
      const ledgerExisted = fs.existsSync(ledgerPath);
      let ledger;
      if (!ledgerExisted) {
        ledger = emptyBoard(new Date().toISOString());
      } else {
        try { ledger = board.load(); }
        catch { return failure('ISOLATED_LEDGER_CORRUPT', 'existing isolated ledger is not readable JSON'); }
        if (!ledger || typeof ledger !== 'object' || Array.isArray(ledger) || ledger.schema !== BOARD_SCHEMA || !Array.isArray(ledger.tasks)) {
          return failure('ISOLATED_LEDGER_SCHEMA_UNSUPPORTED', `existing isolated ledger must use schema ${BOARD_SCHEMA}`);
        }
        const existingCheck = validateBoard(ledger);
        const structural = (existingCheck.errors || []).filter(e => !String(e).startsWith('missing dep:'));
        if (structural.length) {
          return failure('ISOLATED_LEDGER_INVALID', 'existing isolated ledger failed TaskBoard validation', structural.map(message => ({ code: 'BOARD_INVALID', field: null, message: String(message) })));
        }
      }

      const existingIds = new Set((ledger.tasks || []).map(x => x.task_id));
      const duplicates = importedIds.filter(id => existingIds.has(id));
      if (duplicates.length) {
        return failure('DUPLICATE_TASK_ID', 'a packaged task_id already exists in the target workspace; nothing was overwritten', duplicates.map(id => ({ code: 'DUPLICATE_TASK_ID', field: 'task_id', message: `duplicate task_id: ${id}` })));
      }

      const unionIds = new Set([...existingIds, ...importedIds]);
      const missingDeps = [...new Set(packageInfo.tasks.flatMap(t => t.dependencies).filter(d => !unionIds.has(d)))];
      if (missingDeps.length) {
        return failure('DEPENDENCY_MISSING', 'declared dependencies do not exist in the target workspace or package', missingDeps.map(d => ({ code: 'DEPENDENCY_MISSING', field: 'dependencies', message: `missing dependency: ${d}` })));
      }

      ledger.tasks.push(...importedRows);
      const candidateCheck = validateBoard(ledger);
      if (!candidateCheck.ok) {
        return failure('TASKBOARD_SCHEMA_INVALID', 'candidate ledger failed TaskBoard validation; nothing was written', candidateCheck.errors.map(message => ({ code: 'BOARD_INVALID', field: null, message: String(message) })));
      }
      try { board.save(ledger); }
      catch { return failure('ISOLATED_SAVE_FAILED', 'TaskBoard atomic save failed; the previous ledger was left unchanged'); }

      let reloaded;
      try { reloaded = board.load(); }
      catch { return failure('ISOLATED_RELOAD_FAILED', 'imported ledger could not be reloaded for confirmation'); }
      const reloadCheck = validateBoard(reloaded);
      const reloadedById = new Map((reloaded.tasks || []).map(x => [x.task_id, x]));
      const confirmationOk = reloadCheck.ok && importedIds.every(id => {
        const r = reloadedById.get(id);
        return r && r.state === 'CREATED' && r.owner === null && r.lease_id === null && r.attempt_count === 0
          && Array.isArray(r.evidence) && r.evidence.length === 0
          && Array.isArray(r.history) && r.history.some(h => h && h.event === 'IMPORTED');
      });
      if (!confirmationOk) {
        return failure('IMPORT_CONFIRMATION_FAILED', 'reloaded isolated ledger did not confirm the imported task shapes');
      }

      const rootRow = reloadedById.get(packageInfo.rootTaskId);
      return {
        ok: true,
        exitCode: 0,
        import: {
          ok: true,
          schema: LOCAL_TASK_IMPORT_SCHEMA,
          mode: 'task_import',
          status: 'IMPORTED',
          workspace,
          ledger_path: ledgerPath,
          ledger_created: !ledgerExisted,
          root_task_id: packageInfo.rootTaskId,
          imported_task_ids: importedIds,
          imported_count: importedIds.length,
          closure_included: packageInfo.closureIncluded,
          readiness: evaluateTaskReadiness(rootRow, reloadedById),
          authorization: notGrantedAuthorization(),
          claimed: false,
          dispatched: false,
          executed: false,
          execution: {
            provider_called: false,
            opencode_spawned: false,
            model_session_started: false,
            sandbox_used: false,
          },
        },
      };
    });
  } catch (e) {
    if (e?.code === 'LOCK_TIMEOUT') return failure('ISOLATED_LOCK_TIMEOUT', 'timed out acquiring the isolated TaskBoard lock');
    return failure('ISOLATED_IMPORT_FAILED', 'isolated import failed unexpectedly');
  }
  return outcome;
}

export function importPackageFile({ filePath, workspacePath, cwd = process.cwd() } = {}) {
  const loaded = loadImportPackageFile(filePath, { cwd });
  if (!loaded.ok) return loaded;
  const checked = validateImportPackage(loaded.package);
  if (!checked.ok) return failure(checked.code || 'INVALID_PACKAGE', 'import package failed validation; nothing was written', checked.errors);

  const resolved = resolveIsolatedWorkspace(workspacePath, { cwd });
  if (!resolved.ok) return resolved;
  // The source file must not be the target ledger itself (or a path inside
  // the target workspace ledger location) — packages live outside ledgers.
  let canonicalSource = loaded.sourcePath;
  try { canonicalSource = fs.realpathSync(loaded.sourcePath); } catch { /* lexical path already resolved */ }
  if (canonicalSource === resolved.ledgerPath) {
    return failure('OPERATIONAL_PATH_REJECTED', 'import package must not be the target ledger file');
  }
  return importValidatedPackage(checked.packageInfo, resolved);
}

const USAGE = [
  'Usage: npm run mvp:import -- --workspace <isolated-dir> --file <export.json> [--json]',
  '       node m0.5/project-control/local-task-import.mjs --workspace <isolated-dir> --file <export.json> [--json]',
  '  Imports a cai-isolated-task-export-v1 package into an isolated',
  '  TaskBoard workspace, all-or-nothing under the TaskBoard lock.',
  '  Imported rows are stored reset to CREATED; nothing is claimed,',
  '  authorized, dispatched, or executed. Exit 0 = IMPORTED,',
  '  1 = package/workspace/ledger error (nothing written), 2 = usage error.',
].join('\n');

function parseCliArgs(args) {
  const json = args.includes('--json');
  const values = {};
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--json') continue;
    if (a === '--help' || a === '-h') return { help: true };
    const aliases = { '--workspace': 'workspacePath', '--workdir': 'workspacePath', '--file': 'filePath', '--input': 'filePath', '--package': 'filePath' };
    let key = null;
    let value = null;
    if (aliases[a]) {
      key = aliases[a];
      value = args[i + 1];
      if (!value || value.startsWith('--')) return { usageError: `missing value for ${a}` };
      i++;
    } else if (a.startsWith('--workspace=')) { key = 'workspacePath'; value = a.slice('--workspace='.length); }
    else if (a.startsWith('--workdir=')) { key = 'workspacePath'; value = a.slice('--workdir='.length); }
    else if (a.startsWith('--file=')) { key = 'filePath'; value = a.slice('--file='.length); }
    else if (a.startsWith('--input=')) { key = 'filePath'; value = a.slice('--input='.length); }
    else if (a.startsWith('--package=')) { key = 'filePath'; value = a.slice('--package='.length); }
    else if (a.startsWith('-')) return { usageError: `unknown option: ${a}` };
    else return { usageError: `unexpected positional argument: ${a}` };
    if (!value) return { usageError: `missing value for ${a}` };
    if (values[key]) return { usageError: `duplicate option for ${key}` };
    values[key] = value;
  }
  if (!values.workspacePath) return { usageError: 'missing --workspace <isolated-dir>' };
  if (!values.filePath) return { usageError: 'missing --file <export.json>' };
  return { ...values, json };
}

function formatHuman(imp) {
  const lines = [
    'LOCAL_TASK_IMPORT: PASS (imported to isolated workspace; not claimed/dispatched)',
    `Workspace: ${imp.workspace}`,
    `Ledger: ${imp.ledger_path}`,
    `Root task: ${imp.root_task_id}`,
    `Imported tasks: ${imp.imported_count} (${imp.imported_task_ids.join(', ')})`,
    `Closure included in package: ${imp.closure_included}`,
    `Root readiness after import: ${imp.readiness.readiness}`,
    `Authorization: NOT_GRANTED (granted: false)`,
    `Claimed: ${imp.claimed}  Dispatched: ${imp.dispatched}  Executed: ${imp.executed}`,
  ];
  return lines.join('\n');
}
function formatErrorHuman(error) {
  const lines = [`LOCAL_TASK_IMPORT: FAIL ${error.code}: ${redactSecrets(error.message)}`];
  for (const e of error.errors || []) lines.push(`  - ${e.field || '(root)'} [${e.code}] ${e.message}`);
  return lines.join('\n');
}

function main(argv = process.argv.slice(2)) {
  const major = Number(String(process.versions.node || '').split('.')[0]);
  if (!Number.isInteger(major) || major < 18) {
    console.error(`LOCAL_TASK_IMPORT: FAIL Node >=18 required (found ${process.version})`);
    return 1;
  }
  const parsed = parseCliArgs(argv);
  if (parsed.help) { console.log(USAGE); return 0; }
  if (parsed.usageError) {
    if (argv.includes('--json')) console.error(JSON.stringify({ ok: false, error: { code: 'USAGE_ERROR', message: parsed.usageError } }, null, 2));
    else console.error(`LOCAL_TASK_IMPORT: FAIL USAGE_ERROR: ${parsed.usageError}\n${USAGE}`);
    return 2;
  }
  const result = importPackageFile({ filePath: parsed.filePath, workspacePath: parsed.workspacePath });
  if (!result.ok) {
    if (parsed.json) console.error(JSON.stringify({ ok: false, error: result.error }, null, 2));
    else console.error(formatErrorHuman(result.error));
    return result.exitCode;
  }
  if (parsed.json) console.log(JSON.stringify(result.import, null, 2));
  else console.log(formatHuman(result.import));
  return 0;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) process.exitCode = main();
