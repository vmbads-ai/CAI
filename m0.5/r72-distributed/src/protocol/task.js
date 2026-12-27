import crypto from 'node:crypto';
import {
  TASK_STATE_VERSION,
  CANONICAL_STATES,
  TERMINAL_STATES as CANONICAL_TERMINAL_STATES,
  ALLOWED_TRANSITIONS as CANONICAL_ALLOWED_TRANSITIONS,
  isTransitionAllowed as canonicalIsTransitionAllowed,
  normalizeState,
  assertTransition,
  mapWorkerState,
  mapTakeoverState,
  canExecute,
  completionAllowed,
  OWNERSHIP_RULES,
  RETRY_RULES,
  CHECKPOINT_RULES,
} from './task-state.js';

export {
  TASK_STATE_VERSION, CANONICAL_STATES, CANONICAL_TERMINAL_STATES, CANONICAL_ALLOWED_TRANSITIONS,
  normalizeState, assertTransition, mapWorkerState, mapTakeoverState, canExecute, completionAllowed,
  OWNERSHIP_RULES, RETRY_RULES, CHECKPOINT_RULES,
};

// Backward-compatible exports (legacy names preserved)
export const TASK_STATES = Object.freeze([
  'CREATED','DISPATCHED','ACCEPTED','RUNNING','COMPLETED','COLLECTED','REVIEWED','INTEGRATED',
  'FAILED','CANCELLED','EXPIRED','REJECTED'
]);

export const TERMINAL_STATES = new Set(['INTEGRATED','FAILED','CANCELLED','EXPIRED','REJECTED']);
export const ALLOWED_TRANSITIONS = Object.freeze({
  CREATED: ['DISPATCHED','CANCELLED','EXPIRED','REJECTED'],
  DISPATCHED: ['ACCEPTED','FAILED','CANCELLED','EXPIRED','REJECTED'],
  ACCEPTED: ['RUNNING','FAILED','CANCELLED','EXPIRED','REJECTED'],
  RUNNING: ['COMPLETED','FAILED','CANCELLED','EXPIRED','REJECTED'],
  COMPLETED: ['COLLECTED','FAILED','REJECTED'],
  COLLECTED: ['REVIEWED','REJECTED','FAILED'],
  REVIEWED: ['INTEGRATED','REJECTED','FAILED'],
  INTEGRATED: [],
  FAILED: [],
  CANCELLED: [],
  EXPIRED: [],
  REJECTED: []
});

export const PROTECTED_PATHS = Object.freeze([
  'approval-broker/src/lock.js',
  'approval-broker/src/wal.js'
]);

export function isTransitionAllowed(from, to) {
  const f = normalizeState(from) || from;
  const t = normalizeState(to) || to;
  // legacy exact match
  if (Array.isArray(ALLOWED_TRANSITIONS[from]) && ALLOWED_TRANSITIONS[from].includes(to)) return true;
  // canonical (accepts VERIFIED/DONE/UNKNOWN/QUARANTINED and legacy aliases)
  return canonicalIsTransitionAllowed(f, t);
}

function isNonEmptyString(v, max=4096) { return typeof v === 'string' && v.length > 0 && v.length <= max; }
function isStringArray(v, maxItems=256, maxLen=1024) {
  return Array.isArray(v) && v.length <= maxItems && v.every(x => isNonEmptyString(x, maxLen));
}

export function normalizePath(p) {
  if (typeof p !== 'string') return null;
  const s = p.replace(/\\/g, '/').trim();
  if (!s || s.startsWith('/') || s.includes('\0')) return null;
  const parts = s.split('/');
  if (parts.some(seg => seg === '' || seg === '.' || seg === '..')) return null;
  return parts.join('/');
}

export function validateTaskManifest(task) {
  const errors = [];
  if (!task || typeof task !== 'object' || Array.isArray(task)) return { ok: false, errors: ['task must be object'] };
  if (!isNonEmptyString(task.taskId, 128)) errors.push('taskId required');
  if (!isNonEmptyString(task.projectId, 128)) errors.push('projectId required');
  if (!isNonEmptyString(task.baseRevision, 128)) errors.push('baseRevision required');
  if (!isNonEmptyString(task.instructions, 20000)) errors.push('instructions required');
  if (!isNonEmptyString(task.acceptanceCriteria, 20000)) errors.push('acceptanceCriteria required');
  if (!isStringArray(task.scope, 256, 512)) errors.push('scope must be string[]');
  if (!isStringArray(task.fileOwnership, 256, 512)) errors.push('fileOwnership must be string[]');
  if (!isStringArray(task.allowedCommands, 128, 512)) errors.push('allowedCommands must be string[]');
  if (!isStringArray(task.expectedOutputs, 256, 512)) errors.push('expectedOutputs must be string[]');

  for (const field of ['scope','fileOwnership','expectedOutputs']) {
    for (const p of (task[field] || [])) {
      const n = normalizePath(p);
      if (!n) errors.push(`invalid path in ${field}: ${String(p).slice(0,80)}`);
      else if (PROTECTED_PATHS.includes(n)) errors.push(`protected path in ${field}: ${n}`);
    }
  }

  const budget = task.resourceBudget;
  if (!budget || typeof budget !== 'object') errors.push('resourceBudget required');
  else {
    for (const k of ['maxSeconds','maxMemoryMB','maxDiskMB']) {
      if (!Number.isInteger(budget[k]) || budget[k] <= 0 || budget[k] > 86400*30) errors.push(`resourceBudget.${k} invalid`);
    }
  }

  const pa = task.providerAuthorization;
  if (!pa || typeof pa !== 'object') errors.push('providerAuthorization required');
  else {
    if (pa.authorized !== false) errors.push('providerAuthorization.authorized must be false until explicitly approved');
    if (!isNonEmptyString(pa.provider || '', 128) && pa.provider !== null && pa.provider !== undefined) errors.push('providerAuthorization.provider invalid');
  }

  if (!Number.isInteger(task.timeoutSeconds) || task.timeoutSeconds <= 0 || task.timeoutSeconds > 86400) errors.push('timeoutSeconds invalid');
  if (!Number.isInteger(task.maxRetries) || task.maxRetries < 0 || task.maxRetries > 5) errors.push('maxRetries invalid (0..5)');

  return { ok: errors.length === 0, errors };
}

export function computeTaskHash(task) {
  const copy = { ...task };
  delete copy.taskHash;
  delete copy.status;
  delete copy.history;
  const canon = JSON.stringify(copy, Object.keys(copy).sort());
  return crypto.createHash('sha256').update(canon).digest('hex');
}

export function createTask(input) {
  const v = validateTaskManifest(input);
  if (!v.ok) {
    const err = new Error('TASK_VALIDATION_FAILED');
    err.code = 'TASK_VALIDATION_FAILED';
    err.errors = v.errors;
    throw err;
  }
  const now = new Date().toISOString();
  const task = {
    ...input,
    status: 'CREATED',
    createdAt: now,
    updatedAt: now,
    history: [{ from: null, to: 'CREATED', at: now, actor: 'dispatcher', reason: 'created' }]
  };
  task.taskHash = computeTaskHash(task);
  return task;
}
