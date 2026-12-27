import { normalizePath } from '../protocol/task.js';

export function hasFileOverlap(aFiles=[], bFiles=[]) {
  const a = new Set(aFiles.map(normalizePath).filter(Boolean));
  for (const f of bFiles.map(normalizePath).filter(Boolean)) if (a.has(f)) return true;
  return false;
}

export function analyzeDependencies(tasks) {
  // dependency: explicit dependsOn or file ownership overlap
  const byId = new Map(tasks.map(t => [t.taskId, t]));
  const edges = [];
  for (const t of tasks) {
    for (const dep of (t.dependsOn || [])) {
      if (byId.has(dep)) edges.push([dep, t.taskId, 'explicit']);
    }
    for (const other of tasks) {
      if (other.taskId === t.taskId) continue;
      if (hasFileOverlap(t.fileOwnership, other.fileOwnership)) {
        edges.push([other.taskId, t.taskId, 'file-overlap']);
      }
    }
  }
  return edges;
}

export function canDispatch(task, { runningTasks=[], host='tvbox', resources={} }) {
  const reasons = [];
  const norm = (r) => (r && r.task && r.host ? r : { task: r, host: r?.host || r?.targetHost || 'unknown' });
  const running = runningTasks.map(norm);
  if (task.providerAuthorization?.authorized !== false) reasons.push('PROVIDER_AUTH_MUST_BE_FALSE_BY_DEFAULT');
  if (host === 'tvbox') {
    const tvboxRunning = running.filter(r => r.host === 'tvbox');
    const heavyRunning = tvboxRunning.filter(r => (r.task?.resourceBudget?.maxMemoryMB || 0) >= 256).length;
    if ((task.resourceBudget?.maxMemoryMB || 0) >= 256 && heavyRunning >= 1) reasons.push('TVBOX_HEAVY_LIMIT');
    if (tvboxRunning.length >= 1 && (task.resourceBudget?.maxMemoryMB || 0) >= 256) reasons.push('TVBOX_CONCURRENCY_LIMIT');
    if ((resources.availableMemoryMB ?? 99999) < 200) reasons.push('TVBOX_MEMORY_BACKPRESSURE');
    if ((resources.freeDiskMB ?? 99999) < 512) reasons.push('TVBOX_DISK_BACKPRESSURE');
  }
  if (host === 'macbox') {
    if (running.filter(r => r.host === 'macbox').length >= 4) reasons.push('MACBOX_HEAVY_PROCESS_LIMIT');
  }
  for (const r of running) {
    const rt = r.task || r;
    if (hasFileOverlap(task.fileOwnership, rt.fileOwnership)) reasons.push(`FILE_OWNERSHIP_CONFLICT:${rt.taskId}`);
  }
  return { ok: reasons.length === 0, reasons };
}

export function selectRunnableTasks(tasks, runningTasks, hostResources) {
  const running = runningTasks.filter(t => ['DISPATCHED','ACCEPTED','RUNNING'].includes(t.status));
  const runnable = [];
  for (const t of tasks) {
    if (t.status !== 'CREATED') continue;
    const deps = (t.dependsOn || []);
    const depsDone = deps.every(d => tasks.find(x => x.taskId===d && x.status==='INTEGRATED'));
    if (!depsDone) continue;
    const host = t.targetHost || 'tvbox';
    const res = hostResources[host] || {};
    const c = canDispatch(t, { runningTasks: [...running, ...runnable], host, resources: res });
    if (c.ok) runnable.push({ task: t, host });
  }
  return runnable;
}
