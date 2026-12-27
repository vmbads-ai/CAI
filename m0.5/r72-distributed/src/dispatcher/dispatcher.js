import fs from 'node:fs';
import path from 'node:path';
import { createTask, validateTaskManifest, isTransitionAllowed, TERMINAL_STATES, computeTaskHash } from '../protocol/task.js';
import { appendAudit } from '../audit.js';

function atomicWriteJson(file, obj) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp.${process.pid}.${Date.now()}`;
  const data = JSON.stringify(obj, null, 2) + '\n';
  const fd = fs.openSync(tmp, 'w');
  try {
    fs.writeFileSync(fd, data);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmp, file);
  try {
    const dfd = fs.openSync(path.dirname(file), 'r');
    try { fs.fsyncSync(dfd); } catch {} finally { fs.closeSync(dfd); }
  } catch {}
}

export class Dispatcher {
  constructor({ stateDir, auditFile }) {
    this.stateDir = stateDir;
    this.auditFile = auditFile;
    this.tasksDir = path.join(stateDir, 'tasks');
    fs.mkdirSync(this.tasksDir, { recursive: true });
  }

  taskPath(taskId) {
    if (!/^[A-Za-z0-9._-]{1,128}$/.test(taskId)) throw new Error('INVALID_TASK_ID');
    return path.join(this.tasksDir, `${taskId}.json`);
  }

  load(taskId) {
    const p = this.taskPath(taskId);
    if (!fs.existsSync(p)) return null;
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  }

  save(task) {
    atomicWriteJson(this.taskPath(task.taskId), task);
  }

  create(input, actor='dispatcher') {
    const existing = this.load(input?.taskId);
    if (existing) {
      // idempotent: same hash => return existing; different hash => fail closed
      const hash = computeTaskHash({ ...input, status: 'CREATED', createdAt: existing.createdAt, updatedAt: existing.updatedAt, history: existing.history });
      if (existing.taskHash === hash || existing.taskHash === computeTaskHash(input)) return { task: existing, idempotent: true };
      const err = new Error('TASK_ID_CONFLICT');
      err.code = 'TASK_ID_CONFLICT';
      throw err;
    }
    const task = createTask(input);
    this.save(task);
    appendAudit(this.auditFile, { event: 'task.created', taskId: task.taskId, hash: task.taskHash, actor });
    return { task, idempotent: false };
  }

  transition(taskId, to, { actor='dispatcher', reason='', meta={} } = {}) {
    const task = this.load(taskId);
    if (!task) throw Object.assign(new Error('TASK_NOT_FOUND'), { code: 'TASK_NOT_FOUND' });
    const from = task.status;
    if (from === to) return { task, idempotent: true };
    if (!isTransitionAllowed(from, to)) {
      appendAudit(this.auditFile, { event: 'task.transition_rejected', taskId, from, to, actor, reason });
      throw Object.assign(new Error('INVALID_TRANSITION'), { code: 'INVALID_TRANSITION', from, to });
    }
    if (TERMINAL_STATES.has(from)) throw Object.assign(new Error('TERMINAL_STATE'), { code: 'TERMINAL_STATE', from });
    const now = new Date().toISOString();
    task.status = to;
    task.updatedAt = now;
    task.history = Array.isArray(task.history) ? task.history : [];
    task.history.push({ from, to, at: now, actor, reason, meta });
    this.save(task);
    appendAudit(this.auditFile, { event: 'task.transition', taskId, from, to, actor, reason });
    return { task, idempotent: false };
  }

  list() {
    if (!fs.existsSync(this.tasksDir)) return [];
    return fs.readdirSync(this.tasksDir).filter(f => f.endsWith('.json')).map(f => JSON.parse(fs.readFileSync(path.join(this.tasksDir,f),'utf8')));
  }
}
