import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const BOARD_VERSION = '2.0.0';
export const BOARD_STATES = Object.freeze([
  'CREATED','READY','CLAIMED','RUNNING','VERIFYING','DONE_VERIFIED',
  'BLOCKED','BLOCKED_USER_ACTION','BLOCKED_EXTERNAL','BLOCKED_AUTHORIZATION','BLOCKED_MODEL',
  'FAILED','CANCELLED','REJECTED','UNKNOWN','RELEASED','PARTIAL','VERIFIED'
]);

const PRIORITY_RANK = { P0: 0, P1: 1, P2: 2, P3: 3 };

// WS759 P1 resource/clock limits: tối đa 4 worker đồng thời (kiến trúc
// bất biến), lease TTL có biên cứng để heartbeat/claim không tạo lease
// vĩnh viễn, và dung sai lệch đồng hồ tường khi kiểm lease.
export const MAX_WORKERS = 4;
export const MIN_LEASE_MS = 1; // lease cực ngắn tự hết hạn (fail-closed), chỉ trần trên mới nguy hiểm
export const MAX_LEASE_MS = 60 * 60 * 1000;
export const CLOCK_SKEW_MS = 60 * 1000;
export const MAX_LEDGER_BYTES = 64 * 1024 * 1024;
export function leaseMsValid(leaseMs) {
  return Number.isInteger(leaseMs) && leaseMs >= MIN_LEASE_MS && leaseMs <= MAX_LEASE_MS;
}

function nowIso() { return new Date().toISOString(); }
function nowMs() { return Date.now(); }

function atomicWriteJson(file, obj) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp.${process.pid}.${nowMs()}.${Math.random().toString(16).slice(2)}`;
  const data = JSON.stringify(obj, null, 2) + '\n';
  const fd = fs.openSync(tmp, 'w');
  try { fs.writeFileSync(fd, data, 'utf8'); fs.fsyncSync(fd); }
  finally { fs.closeSync(fd); }
  fs.renameSync(tmp, file);
  const dfd = fs.openSync(path.dirname(file), 'r');
  try { fs.fsyncSync(dfd); } finally { fs.closeSync(dfd); }
}

function sleepMs(ms) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); }

function procStartTime(pid) {
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
    // comm may contain spaces/parens; fields after last ')' start at field 3.
    return stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19] || null;
  } catch { return null; }
}

// WS966 triage: lock chi duoc go khi chung minh owner chet (pid khong con
// hoac starttime lech = pid da tai dung), hoac owner.json thieu/hong va
// lock da cu hon staleMs (crash giua acquire). Owner con song khong bao
// gio bi cuop lock du qua nguong tuoi; release chi xoa khi token khop.
export class FileLock {
  constructor(lockPath, { timeoutMs = 5000, pollMs = 50, staleMs = 30000 } = {}) {
    this.lockPath = lockPath; this.timeoutMs = timeoutMs; this.pollMs = pollMs; this.staleMs = staleMs; this.acquired = false; this.token = null;
  }
  acquire() {
    const start = nowMs();
    fs.mkdirSync(path.dirname(this.lockPath), { recursive: true });
    while (nowMs() - start < this.timeoutMs) {
      try {
        fs.mkdirSync(this.lockPath);
        this.token = crypto.randomUUID();
        const ownerPath = path.join(this.lockPath, 'owner.json');
        const fd = fs.openSync(ownerPath, 'w');
        try { fs.writeFileSync(fd, JSON.stringify({ pid: process.pid, procStart: procStartTime(process.pid), token: this.token, at: nowIso() })); fs.fsyncSync(fd); }
        finally { fs.closeSync(fd); }
        const dfd = fs.openSync(this.lockPath, 'r');
        try { fs.fsyncSync(dfd); } finally { fs.closeSync(dfd); }
        const pdfd = fs.openSync(path.dirname(this.lockPath), 'r');
        try { fs.fsyncSync(pdfd); } finally { fs.closeSync(pdfd); }
        this.acquired = true;
        return { ok: true };
      } catch (e) {
        if (e.code !== 'EEXIST') throw e;
        try {
          const st = fs.statSync(this.lockPath);
          const age = nowMs() - st.mtimeMs;
          let owner = null;
          try { owner = JSON.parse(fs.readFileSync(path.join(this.lockPath, 'owner.json'), 'utf8')); } catch { owner = null; }
          let ownerDead = false;
          if (owner && Number.isInteger(owner.pid) && owner.pid !== process.pid) {
            try { process.kill(owner.pid, 0); }
            catch (ke) { ownerDead = ke.code === 'ESRCH'; }
            if (!ownerDead && owner.procStart != null) {
              const cur = procStartTime(owner.pid);
              if (cur != null && String(cur) !== String(owner.procStart)) ownerDead = true; // pid tai dung
            }
          }
          const ownerUnknownStale = !owner && age > this.staleMs;
          const clockSkewDead = age < -CLOCK_SKEW_MS && ownerDead;
          if (ownerDead || ownerUnknownStale || clockSkewDead) {
            // Chi xoa dung lock da doc: doc lai token truoc khi xoa de
            // khong xoa lock moi cua nguoi khac vua thay the.
            let again = null;
            try { again = JSON.parse(fs.readFileSync(path.join(this.lockPath, 'owner.json'), 'utf8')); } catch { again = null; }
            if ((again?.token ?? null) === (owner?.token ?? null)) {
              fs.rmSync(this.lockPath, { recursive: true, force: true });
            }
          }
        } catch {}
        sleepMs(this.pollMs);
      }
    }
    return { ok: false, reason: 'LOCK_TIMEOUT' };
  }
  release() {
    if (!this.acquired) return;
    try {
      const owner = JSON.parse(fs.readFileSync(path.join(this.lockPath, 'owner.json'), 'utf8'));
      if (owner.token === this.token) fs.rmSync(this.lockPath, { recursive: true, force: true });
    } catch { /* lock da bi go/thay the: khong xoa cua nguoi khac */ }
    try {
      const dfd = fs.openSync(path.dirname(this.lockPath), 'r');
      try { fs.fsyncSync(dfd); } finally { fs.closeSync(dfd); }
    } catch {}
    this.acquired = false; this.token = null;
  }
}

export function migrateLedgerV1ToV2(ledger) {
  const out = JSON.parse(JSON.stringify(ledger)); // preserve unknown top-level fields
  out.version = BOARD_VERSION;
  out.schema = 'cai-task-board-v2';
  out.updatedAt = nowIso();
  out.migration_notes = Array.isArray(out.migration_notes) ? out.migration_notes : [];
  out.tasks = (out.tasks || []).map(t => {
    const tt = { ...t }; // preserve unknown fields
    const originalState = String(tt.state || 'CREATED').toUpperCase();
    tt.task_id = tt.task_id || tt.id;
    tt.description = tt.description ?? tt.title ?? '';
    tt.work_package = tt.work_package ?? 'UNKNOWN';
    tt.priority = tt.priority ?? 'P2';
    tt.estimated_duration_min = tt.estimated_duration_min ?? 15;
    tt.estimated_duration_max = tt.estimated_duration_max ?? 60;
    tt.actual_duration = tt.actual_duration ?? null;
    tt.dependencies = Array.isArray(tt.dependencies) ? tt.dependencies : [];
    tt.assigned_to = tt.assigned_to ?? 'AUTO';
    tt.owner = tt.owner ?? null;
    tt.required_capabilities = Array.isArray(tt.required_capabilities) ? tt.required_capabilities : [];
    tt.required_tools = Array.isArray(tt.required_tools) ? tt.required_tools : [];
    tt.required_model_capabilities = Array.isArray(tt.required_model_capabilities) ? tt.required_model_capabilities : [];
    tt.resource_requirements = tt.resource_requirements ?? { ram_mb: 256, cpu_cores: 1, disk_mb: 256 };
    const tc = String(tt.task_class || 'UNKNOWN').toUpperCase();
    tt.task_class = ['HEAVY','MEDIUM','LIGHT','VERY_LIGHT','UNKNOWN'].includes(tc) ? tc : 'UNKNOWN';
    tt.lease_id = tt.lease_id ?? null;
    tt.lease_expires_at = tt.lease_expires_at ?? null;
    tt.heartbeat_at = tt.heartbeat_at ?? null;
    tt.attempt_count = Number.isInteger(tt.attempt_count) ? tt.attempt_count : (tt.attempts ?? 0);
    tt.checkpoint = tt.checkpoint ?? null;
    tt.acceptance_criteria = tt.acceptance_criteria ?? '';
    tt.outputs = Array.isArray(tt.outputs) ? tt.outputs : [];
    tt.evidence = Array.isArray(tt.evidence) ? tt.evidence : [];
    tt.tests = Array.isArray(tt.tests) ? tt.tests : [];
    tt.created_at = tt.created_at ?? out.updatedAt;
    tt.updated_at = tt.updated_at ?? out.updatedAt;
    tt.completed_at = tt.completed_at ?? null;

    const hasVerification = (tt.evidence.length > 0) || (tt.tests.length > 0) || tt.verification_passed === true;
    let normalized = normalizeBoardState(originalState);
    // Guard: never elevate to DONE_VERIFIED without evidence/verification
    if (normalized === 'DONE_VERIFIED' && originalState !== 'DONE_VERIFIED') {
      out.migration_notes.push({ task_id: tt.task_id, type: 'ELEVATION_BLOCKED', from: originalState, to: normalized, reason: 'no evidence/acceptance verification' });
      normalized = hasVerification ? 'VERIFIED' : 'VERIFYING';
    }
    if (originalState === 'DONE_VERIFIED' && !hasVerification) {
      out.migration_notes.push({ task_id: tt.task_id, type: 'DONE_VERIFIED_UNVERIFIED', from: originalState, to: 'DONE_VERIFIED', reason: 'kept but flagged: missing evidence/tests fields' });
    }
    tt.state = normalized;
    tt.legacy_state = originalState;
    return tt;
  });
  return out;
}

export function normalizeBoardState(state) {
  const s = String(state || 'CREATED').toUpperCase();
  if (BOARD_STATES.includes(s)) return s;
  const map = {
    NOT_STARTED: 'READY', PENDING: 'READY', IN_PROGRESS: 'RUNNING',
    // DONE/COMPLETE/COMPLETED are NOT auto-promoted to DONE_VERIFIED without evidence+acceptance verification.
    // They are normalized in migrateLedgerV1ToV2 with evidence check.
    DONE: 'VERIFIED', COMPLETE: 'VERIFIED', COMPLETED: 'VERIFIED',
  };
  // WS759 migration fail-closed: trạng thái lạ (vd ARCHIVED của bản mới
  // hơn) -> UNKNOWN cần đối soát, không hồi sinh thành CREATED chạy được.
  return map[s] || 'UNKNOWN';
}

export function validateBoard(ledger) {
  const errors = [];
  if (!ledger || typeof ledger !== 'object') return { ok: false, errors: ['ledger must be object'] };
  if (!Array.isArray(ledger.tasks)) errors.push('tasks must be array');
  const ids = new Set();
  for (const t of ledger.tasks || []) {
    if (!t.task_id || typeof t.task_id !== 'string') errors.push('missing task_id');
    if (ids.has(t.task_id)) errors.push(`duplicate task_id:${t.task_id}`);
    ids.add(t.task_id);
    if (!BOARD_STATES.includes(t.state)) errors.push(`bad state:${t.task_id}:${t.state}`);
    if (!['P0','P1','P2','P3'].includes(t.priority)) errors.push(`bad priority:${t.task_id}`);
    if (!Array.isArray(t.dependencies)) errors.push(`bad dependencies:${t.task_id}`);
  }
  for (const t of ledger.tasks || []) {
    for (const d of t.dependencies || []) if (!ids.has(d)) errors.push(`missing dep:${t.task_id}->${d}`);
  }
  return { ok: errors.length === 0, errors };
}

export class TaskBoard {
  constructor(ledgerPath, { lockTimeoutMs = 5000 } = {}) {
    this.ledgerPath = ledgerPath;
    this.lock = new FileLock(ledgerPath + '.lock', { timeoutMs: lockTimeoutMs });
  }
  load() {
    const st = fs.statSync(this.ledgerPath);
    if (st.size > MAX_LEDGER_BYTES) throw Object.assign(new Error('LEDGER_TOO_LARGE'), { code: 'LEDGER_TOO_LARGE' });
    return JSON.parse(fs.readFileSync(this.ledgerPath, 'utf8'));
  }
  save(ledger) { ledger.updatedAt = nowIso(); atomicWriteJson(this.ledgerPath, ledger); }
  withLock(fn) {
    const lk = this.lock.acquire();
    if (!lk.ok) throw Object.assign(new Error('LOCK_TIMEOUT'), { code: 'LOCK_TIMEOUT' });
    try { return fn(); } finally { this.lock.release(); }
  }

  migrateIfNeeded() {
    return this.withLock(() => {
      const ledger = this.load();
      if (ledger.schema === 'cai-task-board-v2') { const v = validateBoard(ledger); if (!v.ok) throw Object.assign(new Error('BOARD_INVALID'), { errors: v.errors }); return { migrated: false, ledger }; }
      // WS759: chỉ migrate schema v1 đã biết (hoặc ledger cổ không schema,
      // version 1.x). Schema tương lai/lạ -> fail-closed, không hạ cấp
      // âm thầm làm mất semantics của bản mới hơn.
      const legacyNoSchema = ledger.schema == null && /^1(\.|$)/.test(String(ledger.version || '1'));
      if (ledger.schema !== 'cai-task-board-v1' && !legacyNoSchema) {
        throw Object.assign(new Error('MIGRATION_SCHEMA_UNSUPPORTED'), { code: 'MIGRATION_SCHEMA_UNSUPPORTED', schema: ledger.schema ?? null });
      }
      if (!Array.isArray(ledger.tasks)) throw Object.assign(new Error('MIGRATION_INVALID'), { code: 'MIGRATION_INVALID' });
      const backup = this.ledgerPath + `.bak.v1.${Date.now()}.${crypto.randomUUID().slice(0, 8)}`;
      fs.copyFileSync(this.ledgerPath, backup);
      const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
      if (sha(backup) !== sha(this.ledgerPath)) throw Object.assign(new Error('MIGRATION_BACKUP_HASH_MISMATCH'), { code: 'MIGRATION_BACKUP_HASH_MISMATCH' });
      const v2 = migrateLedgerV1ToV2(ledger);
      const v = validateBoard(v2);
      if (!v.ok) throw Object.assign(new Error('MIGRATION_INVALID'), { errors: v.errors });
      this.save(v2);
      return { migrated: true, backup, ledger: v2 };
    });
  }

  listReady({ machine = 'MACBOX', now = nowMs(), ctx = {} } = {}) {
    const ledger = this.load();
    const byId = new Map(ledger.tasks.map(t => [t.task_id, t]));
    return ledger.tasks
      .map(t => ({ task: t, eval: this.evaluateEligibility(t, byId, machine, now, ctx) }))
      .filter(x => x.eval.ok)
      .sort((a,b) => this._rank(a.task,b.task,byId,now,{...ctx,machine}))
      .map(x => x.task);
  }

  evaluateTask(taskId, { machine='MACBOX', now=nowMs(), ctx={} } = {}) {
    const ledger = this.load(); const byId = new Map(ledger.tasks.map(t=>[t.task_id,t]));
    const t = byId.get(taskId);
    if (!t) return { ok:false, reasons:['NOT_FOUND'] };
    return this.evaluateEligibility(t, byId, machine, now, ctx);
  }

  evaluateEligibility(t, byId, machine, now, ctx = {}) {
    const reasons = [];
    const taskClass = String(t.task_class || 'UNKNOWN').toUpperCase();
    const allowedClasses = Array.isArray(ctx.allowed_task_classes) ? ctx.allowed_task_classes.map(x=>String(x).toUpperCase()) : null;
    if (allowedClasses && !allowedClasses.includes(taskClass)) reasons.push(`TASK_CLASS_NOT_ALLOWED:${taskClass}`);
    if (taskClass === 'UNKNOWN' && ctx.reject_unknown_class) reasons.push('TASK_CLASS_UNKNOWN');
    if (!['READY','CREATED','RELEASED'].includes(t.state)) reasons.push(`STATE_${t.state}`);
    if (t.lease_id && t.lease_expires_at && Date.parse(t.lease_expires_at) > now) reasons.push('ACTIVE_LEASE');
    for (const d of t.dependencies || []) {
      const dep = byId.get(d);
      if (!dep) reasons.push(`MISSING_DEP:${d}`);
      else if (dep.state !== 'DONE_VERIFIED') reasons.push(`DEP_NOT_DONE:${d}:${dep.state}`);
    }
    // WS776 file-ownership exclusivity: file_ownership declares WRITE
    // ownership. While another task holds an in-flight lease
    // (CLAIMED/RUNNING/VERIFYING) on the same path, this task is not
    // eligible — claim() re-evaluates under the board lock, so the check
    // is race-free across processes. Empty ownership = unowned (no gate).
    // Exact-path matching only; parent/child directory overlap is not
    // detected (documented limitation, see WS776 report).
    const mine = Array.isArray(t.file_ownership) ? t.file_ownership : [];
    if (mine.length > 0) {
      for (const other of byId.values()) {
        if (other.task_id === t.task_id) continue;
        if (!['CLAIMED', 'RUNNING', 'VERIFYING'].includes(other.state)) continue;
        const theirs = Array.isArray(other.file_ownership) ? other.file_ownership : [];
        // WS759: chồng lấn cha/con (dir vs file trong dir) cũng là xung
        // đột ghi, không chỉ trùng path tuyệt đối.
        const norm = (f) => String(f).split('\\').join('/').replace(/\/+$/, '');
        const overlap = mine.find((f) => theirs.some((g) => {
          const a = norm(f); const b = norm(g);
          return a === b || a.startsWith(b + '/') || b.startsWith(a + '/');
        }));
        if (overlap) reasons.push(`FILE_OWNERSHIP_CONFLICT:${overlap}:${other.task_id}`);
      }
    }
    const asg = String(t.assigned_to || 'AUTO').toUpperCase();
    if (asg === 'BOTH' && !t.decomposed) reasons.push('BOTH_REQUIRES_DECOMPOSITION');
    if (asg !== 'AUTO' && asg !== 'BOTH' && asg !== machine.toUpperCase()) reasons.push(`WRONG_MACHINE:${asg}`);
    const caps = Array.isArray(t.required_capabilities) ? t.required_capabilities : [];
    const haveCaps = new Set((ctx.capabilities||[]).map(x=>String(x).toUpperCase()));
    for (const c of caps) if (!haveCaps.has(String(c).toUpperCase())) reasons.push(`MISSING_CAPABILITY:${c}`);
    const tools = Array.isArray(t.required_tools) ? t.required_tools : [];
    const haveTools = new Set((ctx.tools||[]).map(x=>String(x).toUpperCase()));
    for (const tool of tools) if (!haveTools.has(String(tool).toUpperCase())) reasons.push(`MISSING_TOOL:${tool}`);
    const modelReq = t.required_model_capabilities || [];
    if (Array.isArray(modelReq) && modelReq.length) {
      const models = ctx.authorized_models || [];
      const okModel = models.some(m => modelReq.every(r => (m.capabilities||[]).map(x=>String(x).toLowerCase()).includes(String(r).toLowerCase())));
      if (!okModel) reasons.push('MODEL_UNSUITABLE_OR_UNAVAILABLE');
    }
    const rr = t.resource_requirements || {};
    const res = ctx.resources || {};
    const diskReserveMB = Number(ctx.disk_reserve_mb || 256);
    const diskNeed = (Number(rr.disk_mb || 0) + diskReserveMB);
    if (rr.ram_mb && res.available_ram_mb != null && res.available_ram_mb < rr.ram_mb) reasons.push(`INSUFFICIENT_RAM:${res.available_ram_mb}<${rr.ram_mb}`);
    if (res.free_disk_mb != null && diskNeed > 0 && res.free_disk_mb < diskNeed) reasons.push(`INSUFFICIENT_DISK:${res.free_disk_mb}<${diskNeed}(incl_reserve_${diskReserveMB})`);
    if (rr.cpu_cores && res.cpu_cores != null && res.cpu_cores < rr.cpu_cores) reasons.push(`INSUFFICIENT_CPU:${res.cpu_cores}<${rr.cpu_cores}`);
    if (ctx.max_load_1m != null && res.load_1m != null && res.load_1m > ctx.max_load_1m) reasons.push(`HIGH_LOAD:${res.load_1m}>${ctx.max_load_1m}`);
    if (ctx.max_concurrent && ctx.running_count >= ctx.max_concurrent) reasons.push('CONCURRENCY_LIMIT');
    return { ok: reasons.length === 0, reasons };
  }

  _isEligible(t, byId, machine, now, ctx = {}) {
    return this.evaluateEligibility(t, byId, machine, now, ctx).ok;
  }

  _rank(a,b,byId,now,ctx={}) {
    // Owner tasks take absolute priority over backlog tasks regardless of P0..P3 priority rank
    const oa = a.owner_task === true ? 1 : 0;
    const ob = b.owner_task === true ? 1 : 0;
    if (oa !== ob) return ob - oa;

    const pa = PRIORITY_RANK[a.priority] ?? 9; const pb = PRIORITY_RANK[b.priority] ?? 9;
    if (pa !== pb) return pa - pb;
    const ua = this._unblockValue(a, byId); const ub = this._unblockValue(b, byId);
    if (ua !== ub) return ub - ua;
    // class preference: MacBox prefers HEAVY; TVBox prefers LIGHT/VERY_LIGHT
    const classRankMac = { HEAVY:0, MEDIUM:1, UNKNOWN:2, LIGHT:3, VERY_LIGHT:4 };
    const classRankTv = { VERY_LIGHT:0, LIGHT:1, MEDIUM:2, UNKNOWN:3, HEAVY:4 };
    const prefer = String(ctx.prefer_task_class || (String(ctx.machine||'MACBOX').toUpperCase()==='TVBOX' ? 'LIGHT_FIRST' : 'HEAVY_FIRST')).toUpperCase();
    const cm = prefer === 'LIGHT_FIRST' ? classRankTv : classRankMac;
    const ca = cm[String(a.task_class||'UNKNOWN').toUpperCase()] ?? 2;
    const cb = cm[String(b.task_class||'UNKNOWN').toUpperCase()] ?? 2;
    if (ca !== cb) return ca - cb;
    // aging: tasks waiting longer get slight boost (starvation prevention)
    const ageA = now - (Date.parse(a.updated_at || a.created_at || 0) || now);
    const ageB = now - (Date.parse(b.updated_at || b.created_at || 0) || now);
    const ageBoostA = Math.min(ageA / (3600_000), 2); // cap 2h worth
    const ageBoostB = Math.min(ageB / (3600_000), 2);
    if (Math.abs(ageBoostA - ageBoostB) > 0.25) return ageBoostB - ageBoostA;
    // prefer shorter estimated duration for scheduling efficiency
    const da = (a.estimated_duration_max || a.estimated_duration_min || 60);
    const db = (b.estimated_duration_max || b.estimated_duration_min || 60);
    if (da !== db) return da - db;
    const aa = (a.created_at ? Date.parse(a.created_at) : now); const ab = (b.created_at ? Date.parse(b.created_at) : now);
    return aa - ab;
  }

  _unblockValue(t, byId) {
    let v = 0;
    for (const other of byId.values()) {
      if ((other.dependencies || []).includes(t.task_id) && other.state !== 'DONE_VERIFIED') v++;
    }
    return v;
  }

  claim(taskId, { owner, machine, leaseMs = 15 * 60 * 1000, ctx = {} } = {}) {
    if (!leaseMsValid(leaseMs)) return { ok: false, reason: 'LEASE_MS_INVALID' };
    return this.withLock(() => {
      const ledger = this.load();
      const byId = new Map(ledger.tasks.map(t => [t.task_id, t]));
      const t = byId.get(taskId);
      if (!t) return { ok: false, reason: 'NOT_FOUND' };
      const now = nowMs();
      const ev = this.evaluateEligibility(t, byId, machine || owner || 'AUTO', now, ctx);
      if (!ev.ok) return { ok: false, reason: 'NOT_ELIGIBLE', reasons: ev.reasons, state: t.state };
      // WS759: trần 4 worker đồng thời đo trên lease đang sống của task
      // khác, dưới cùng board lock (race-free). ctx.max_workers chỉ hạ
      // được trần, không nâng quá MAX_WORKERS kiến trúc.
      const cap = Math.min(MAX_WORKERS, Number.isInteger(ctx.max_workers) && ctx.max_workers > 0 ? ctx.max_workers : MAX_WORKERS);
      const active = ledger.tasks.filter((x) => x.task_id !== taskId
        && ['CLAIMED', 'RUNNING', 'VERIFYING'].includes(x.state)
        && x.lease_id && x.lease_expires_at && Date.parse(x.lease_expires_at) > now).length;
      if (active >= cap) return { ok: false, reason: 'WORKER_LIMIT_REACHED', active_workers: active, max_workers: cap };
      const leaseId = crypto.randomUUID();
      const ft = (t.fencing_token || 0) + 1;
      t.state = 'CLAIMED';
      t.owner = owner;
      t.assigned_to = machine || t.assigned_to;
      t.executed_on = machine || t.executed_on || null;
      t.lease_id = leaseId;
      t.lease_ttl_ms = leaseMs;
      t.lease_granted_wall_ms = now;
      t.lease_expires_at = new Date(now + leaseMs).toISOString();
      t.heartbeat_at = nowIso();
      t.claimed_at = nowIso();
      t.started_at = t.started_at || t.claimed_at;
      t.fencing_token = ft;
      t.attempt_count = (t.attempt_count || 0) + 1;
      t.last_heartbeat_seq = -1;
      t.last_heartbeat_status = null;
      t.last_heartbeat_worker = null;
      t.updated_at = nowIso();
      t.history = Array.isArray(t.history) ? t.history : [];
      t.history.push({ at: nowIso(), event: 'CLAIMED', owner, machine, leaseId, fencingToken: ft, leaseTtlMs: leaseMs });
      this.save(ledger);
      return { ok: true, task: t, lease: { leaseId, fencingToken: ft, expiresAt: t.lease_expires_at } };
    });
  }

  heartbeat(taskId, { owner, leaseId, fencingToken, leaseMs = 15 * 60 * 1000, seq = null, status = null, worker = null }) {
    if (!leaseMsValid(leaseMs)) return { ok: false, reason: 'LEASE_MS_INVALID' };
    return this.withLock(() => {
      const ledger = this.load(); const t = ledger.tasks.find(x => x.task_id === taskId);
      if (!t) return { ok: false, reason: 'NOT_FOUND' };
      if (t.owner !== owner || t.lease_id !== leaseId || t.fencing_token !== fencingToken) return { ok: false, reason: 'FENCING_MISMATCH' };
      const now = nowMs();
      if (!t.lease_expires_at || Date.parse(t.lease_expires_at) <= now) return { ok: false, reason: 'LEASE_EXPIRED' };
      // WS759 clock skew/poisoned lease: expiry xa hơn trần lease + dung
      // sai, hoặc heartbeat_at ở tương lai xa (đồng hồ nhảy lùi), đều
      // fail-closed thay vì gia hạn một lease không đáng tin.
      if (Date.parse(t.lease_expires_at) - now > MAX_LEASE_MS + CLOCK_SKEW_MS) return { ok: false, reason: 'LEASE_EXPIRY_IMPLAUSIBLE' };
      if (t.heartbeat_at && Date.parse(t.heartbeat_at) - now > CLOCK_SKEW_MS) return { ok: false, reason: 'CLOCK_SKEW' };
      if (seq != null) {
        const s = Number(seq);
        if (!Number.isInteger(s) || s < 0) return { ok: false, reason: 'BAD_SEQ' };
        const last = Number.isInteger(t.last_heartbeat_seq) ? t.last_heartbeat_seq : -1;
        if (s === last) {
          t.history = Array.isArray(t.history)?t.history:[];
          t.history.push({at:nowIso(),event:'HEARTBEAT_DUPLICATE',owner,seq:s});
          t.updated_at = nowIso(); this.save(ledger);
          return { ok: true, task: t, duplicate: true };
        }
        if (s < last) return { ok: false, reason: 'OUT_OF_ORDER_SEQ', last_seq: last, seq: s };
        t.last_heartbeat_seq = s;
      }
      // MacBox remains lease authority; monotonic internal timers are used by coordinator/worker for local durations.
      t.heartbeat_at = nowIso(); t.updated_at = nowIso();
      t.lease_ttl_ms = leaseMs;
      t.lease_expires_at = new Date(now + leaseMs).toISOString();
      if (status) t.last_heartbeat_status = String(status);
      if (worker) t.last_heartbeat_worker = String(worker);
      t.history = Array.isArray(t.history)?t.history:[];
      t.history.push({at:nowIso(),event:'HEARTBEAT',owner,seq:seq==null?null:Number(seq),status:status||null});
      this.save(ledger);
      return { ok: true, task: t, duplicate: false };
    });
  }

  reconcileExpiredLeases({ now = nowMs(), actor = 'coordinator' } = {}) {
    return this.withLock(() => {
      const ledger = this.load();
      const changes = [];
      for (const t of ledger.tasks) {
        if (['CLAIMED','RUNNING','VERIFYING'].includes(t.state) && t.lease_expires_at && Date.parse(t.lease_expires_at) <= now) {
          const prev = { state: t.state, owner: t.owner, lease_id: t.lease_id, fencing_token: t.fencing_token };
          t.state = 'UNKNOWN'; // fail-closed: needs explicit reconcile before retry
          t.updated_at = nowIso();
          t.lease_id = null; t.lease_expires_at = null; t.owner = null;
          t.history = Array.isArray(t.history) ? t.history : [];
          t.history.push({ at: nowIso(), event: 'LEASE_EXPIRED_RECONCILED', actor, prev });
          changes.push({ task_id: t.task_id, ...prev });
        }
      }
      if (changes.length) this.save(ledger);
      return { ok: true, changes };
    });
  }

  release(taskId, { owner, leaseId, fencingToken, reason = 'released', nextState = 'READY' }) {
    return this.withLock(() => {
      const ledger = this.load(); const t = ledger.tasks.find(x => x.task_id === taskId);
      if (!t) return { ok: false, reason: 'NOT_FOUND' };
      if (t.owner !== owner || t.lease_id !== leaseId || t.fencing_token !== fencingToken) return { ok: false, reason: 'FENCING_MISMATCH' };
      // S2/D4 invariant: release() must never establish a verified-completion state;
      // complete() is the only path to DONE_VERIFIED (requires evidence).
      if (nextState === 'DONE_VERIFIED' || nextState === 'VERIFIED') return { ok: false, reason: 'NEXT_STATE_NOT_ALLOWED' };
      t.state = nextState;
      t.updated_at = nowIso();
      t.history = Array.isArray(t.history) ? t.history : [];
      t.history.push({ at: nowIso(), event: 'RELEASED', owner, reason, nextState });
      t.lease_id = null; t.lease_expires_at = null; t.owner = null;
      this.save(ledger);
      return { ok: true, task: t };
    });
  }

  complete(taskId, { owner, leaseId, fencingToken, evidence = [], outputs = [], note = '' }) {
    return this.withLock(() => {
      const ledger = this.load(); const t = ledger.tasks.find(x => x.task_id === taskId);
      if (!t) return { ok: false, reason: 'NOT_FOUND' };
      if (t.owner !== owner || t.lease_id !== leaseId || t.fencing_token !== fencingToken) return { ok: false, reason: 'FENCING_MISMATCH' };
      // S2/D4 invariant: completion only from an in-flight claimed state.
      if (!['CLAIMED','RUNNING','VERIFYING'].includes(t.state)) return { ok: false, reason: 'INVALID_SOURCE_STATE' };
      if (Date.parse(t.lease_expires_at) <= nowMs()) return { ok: false, reason: 'LEASE_EXPIRED' };
      if (!Array.isArray(evidence) || evidence.length === 0) return { ok: false, reason: 'MISSING_EVIDENCE' };
      const doneAt = nowIso();
      const started = t.started_at ? Date.parse(t.started_at) : (t.claimed_at ? Date.parse(t.claimed_at) : null);
      t.actual_duration = started ? Math.max(0, Math.round((Date.parse(doneAt)-started)/60000)) : t.actual_duration;
      t.state = 'DONE_VERIFIED';
      t.completed_at = doneAt; t.updated_at = doneAt;
      t.evidence = [...(t.evidence||[]), ...evidence];
      t.outputs = [...(t.outputs||[]), ...outputs];
      t.history = Array.isArray(t.history) ? t.history : [];
      t.history.push({ at: doneAt, event: 'DONE_VERIFIED', owner, note, actual_duration: t.actual_duration });
      // Measured ETA accumulation: only verified completion, valid positive duration, dedup by task_id+fencing_token
      if (Number.isFinite(t.actual_duration) && t.actual_duration > 0) {
        ledger.duration_samples = Array.isArray(ledger.duration_samples) ? ledger.duration_samples : [];
        const sampleKey = `${t.task_id}:${t.fencing_token}`;
        const exists = ledger.duration_samples.some(s => s && s.sample_key === sampleKey);
        if (!exists) {
          ledger.duration_samples.push({
            sample_key: sampleKey,
            task_id: t.task_id,
            task_class: String(t.task_class || 'UNKNOWN').toUpperCase(),
            actual_duration_min: t.actual_duration,
            measured: true,
            source: 'TASK_COMPLETION_VERIFIED',
            fencing_token: t.fencing_token,
            owner,
            at: doneAt,
          });
        }
      }
      t.lease_id = null; t.lease_expires_at = null;
      // DF-2 (O-1, CAI-GRANT-P2-WS44-LIFE): an ownership claim does not survive
      // verified completion. History (DONE_VERIFIED.owner) and duration_samples[].owner
      // retain the trace; the task row itself returns to an unowned state.
      t.owner = null;
      this.save(ledger);
      return { ok: true, task: t };
    });
  }

  // WS756 P0-10: operator đối soát UNKNOWN. Chỉ từ UNKNOWN, quyết định
  // tường minh RETRY (->READY, dispatch lại với fencing mới) hoặc FAIL
  // (->FAILED). Không bao giờ tự DONE_VERIFIED; lịch sử giữ quyết định.
  reconcileUnknown(taskId, { actor, decision, reason } = {}) {
    return this.withLock(() => {
      const ledger = this.load(); const t = ledger.tasks.find(x => x.task_id === taskId);
      if (!t) return { ok: false, reason: 'NOT_FOUND' };
      if (t.state !== 'UNKNOWN') return { ok: false, reason: `STATE_${t.state}` };
      if (!actor || !reason) return { ok: false, reason: 'OPERATOR_AND_REASON_REQUIRED' };
      const next = decision === 'RETRY' ? 'READY' : decision === 'FAIL' ? 'FAILED' : null;
      if (!next) return { ok: false, reason: 'DECISION_INVALID' };
      t.state = next; t.updated_at = nowIso();
      t.lease_id = null; t.lease_expires_at = null; t.owner = null;
      t.history = Array.isArray(t.history) ? t.history : [];
      t.history.push({ at: nowIso(), event: 'UNKNOWN_RECONCILED', actor, decision, reason: String(reason).slice(0, 300), nextState: next });
      this.save(ledger);
      return { ok: true, task: t };
    });
  }

  recordEvent(taskId, { event, actor, leaseId, fencingToken, details = {} }) {
    return this.withLock(() => {
      const ledger = this.load(); const t = ledger.tasks.find(x => x.task_id === taskId);
      if (!t) return { ok: false, reason: 'NOT_FOUND' };
      if (leaseId && t.lease_id && leaseId !== t.lease_id) return { ok: false, reason: 'FENCING_MISMATCH' };
      if (fencingToken && t.fencing_token && fencingToken !== t.fencing_token) return { ok: false, reason: 'FENCING_MISMATCH' };
      // DF-4 (CAI-GRANT-P2-WS44-STATE): a valid STARTED promotes CLAIMED -> RUNNING in
      // the same atomic write. STARTED from any other state keeps the legacy history-only
      // semantics; RUNNING stays idempotent; no bulk migration is performed.
      if (event === 'STARTED' && String(t.state || '').toUpperCase() === 'CLAIMED') {
        t.history = Array.isArray(t.history) ? t.history : [];
        t.history.push({ at: nowIso(), event, actor, details });
        t.state = 'RUNNING';
        t.updated_at = nowIso(); this.save(ledger);
        return { ok: true, task: t, action: 'STARTED_RUNNING' };
      }
      t.history = Array.isArray(t.history) ? t.history : [];
      if (event === 'DUPLICATE_ACK') {
        t.history.push({ at: nowIso(), event, actor, details });
        t.updated_at = nowIso(); this.save(ledger);
        return { ok: true, task: t, action: 'IGNORED_DUPLICATE' };
      }
      if (event === 'STOPPED_ACK') {
        t.history.push({ at: nowIso(), event, actor, details });
        // Fail-closed: stopped evidence recorded but MacBox must reconcile before reassignment.
        t.state = 'UNKNOWN'; t.owner = null; t.lease_id = null; t.lease_expires_at = null;
        t.updated_at = nowIso(); this.save(ledger);
        return { ok: true, task: t, action: 'STOPPED_RECONCILE_REQUIRED' };
      }
      if (event === 'LOST_ACK' || event === 'UNKNOWN' || event === 'TIMEOUT_UNCLEAR') {
        t.history.push({ at: nowIso(), event, actor, details });
        t.state = 'UNKNOWN'; t.owner = null; t.lease_id = null; t.lease_expires_at = null;
        t.updated_at = nowIso(); this.save(ledger);
        return { ok: true, task: t, action: 'RECONCILE_REQUIRED' };
      }
      t.history.push({ at: nowIso(), event, actor, details });
      t.updated_at = nowIso(); this.save(ledger);
      return { ok: true, task: t, action: 'RECORDED' };
    });
  }

  decomposeTask(taskId, subtasks = [], { actor='coordinator' } = {}) {
    return this.withLock(() => {
      const ledger = this.load();
      const byId = new Map(ledger.tasks.map(t=>[t.task_id,t]));
      const parent = byId.get(taskId);
      if (!parent) return { ok:false, reason:'NOT_FOUND' };
      if (String(parent.assigned_to).toUpperCase() !== 'BOTH') return { ok:false, reason:'NOT_BOTH' };
      if (!Array.isArray(subtasks) || subtasks.length === 0) return { ok:false, reason:'NO_SUBTASKS' };
      const created=[];
      for (const st of subtasks) {
        if (!st.task_id || byId.has(st.task_id)) return { ok:false, reason:`BAD_SUBTASK_ID:${st.task_id}` };
        const asg = String(st.assigned_to||'').toUpperCase();
        if (!['MACBOX','TVBOX'].includes(asg)) return { ok:false, reason:`SUBTASK_MACHINE_REQUIRED:${st.task_id}` };
        const nt = {
          ...st,
          parent_task_id: taskId,
          work_package: st.work_package || parent.work_package,
          priority: st.priority || parent.priority,
          dependencies: Array.isArray(st.dependencies) ? st.dependencies : [],
          state: st.state || 'READY',
          owner: null, lease_id: null, lease_expires_at: null, heartbeat_at: null, fencing_token: 0,
          attempt_count: 0, checkpoint: null, outputs: [], evidence: [], history: [{at:nowIso(),event:'DECOMPOSED_FROM',actor,parent:taskId}],
          created_at: nowIso(), updated_at: nowIso(), completed_at: null,
          description: st.description || st.title || '',
          estimated_duration_min: st.estimated_duration_min ?? 15,
          estimated_duration_max: st.estimated_duration_max ?? 60,
          actual_duration: null,
          required_capabilities: st.required_capabilities || [],
          required_tools: st.required_tools || [],
          required_model_capabilities: st.required_model_capabilities || [],
          resource_requirements: st.resource_requirements || {ram_mb:256,cpu_cores:1,disk_mb:256},
          acceptance_criteria: st.acceptance_criteria || '',
        };
        ledger.tasks.push(nt); byId.set(nt.task_id, nt); created.push(nt.task_id);
      }
      parent.decomposed = true;
      parent.state = 'CANCELLED'; // parent BOTH replaced by subtasks
      parent.updated_at = nowIso();
      parent.history = Array.isArray(parent.history)?parent.history:[];
      parent.history.push({at:nowIso(),event:'DECOMPOSED',actor,subtasks:created});
      this.save(ledger);
      return { ok:true, parent: parent.task_id, subtasks: created };
    });
  }

  _durationSamples(ledger, taskClass) {
    const all = Array.isArray(ledger?.duration_samples) ? ledger.duration_samples : [];
    const cls = String(taskClass||'UNKNOWN').toUpperCase();
    return all.filter(s => s && s.task_class === cls && s.measured === true && Number.isFinite(s.actual_duration_min) && s.actual_duration_min > 0);
  }

  estimateTaskDurationMeta(task, ledger=null) {
    // Prefer accumulated verified measured samples for same task_class when enough samples exist.
    const cls = String(task?.task_class||'UNKNOWN').toUpperCase();
    const l = ledger || (()=>{ try{return this.load();}catch{return null;} })();
    const samples = this._durationSamples(l, cls);
    const sampleCount = samples.length;
    if (Number.isFinite(task?.actual_duration) && task.actual_duration > 0) {
      // this task itself measured; confidence based on accumulated class samples
      const conf = sampleCount >= 5 ? 'HIGH' : sampleCount >= 2 ? 'MEDIUM' : 'LOW';
      return { ms: task.actual_duration * 60_000, source: 'MEASURED', confidence: conf, sample_count: Math.max(1, sampleCount), measured: true };
    }
    if (sampleCount > 0) {
      const vals = samples.map(s=>s.actual_duration_min).sort((a,b)=>a-b);
      const median = vals[Math.floor(vals.length/2)];
      const conf = sampleCount >= 5 ? 'MEDIUM' : 'LOW';
      return { ms: median * 60_000, source: 'MEASURED_CLASS_MEDIAN', confidence: conf, sample_count: sampleCount, measured: true, insufficient: sampleCount < 2 };
    }
    const maxMin = Number(task?.estimated_duration_max || 0);
    const minMin = Number(task?.estimated_duration_min || 0);
    if (maxMin > 0) return { ms: maxMin * 60_000, source: 'ESTIMATED_MAX', confidence: 'LOW', sample_count: 0, measured: false, insufficient: true };
    if (minMin > 0) return { ms: minMin * 60_000, source: 'ESTIMATED_MIN', confidence: 'LOW', sample_count: 0, measured: false, insufficient: true };
    return { ms: 30 * 60_000, source: 'FALLBACK_DEFAULT', confidence: 'LOW', sample_count: 0, measured: false, insufficient: true };
  }

  estimateTaskDurationMs(task, ledger=null) { return this.estimateTaskDurationMeta(task, ledger).ms; }

  planDeadlineAllocation({ machine='MACBOX', tvboxMachine='TVBOX', macboxCtx={}, tvboxCtx={}, reserveMs=5*60*1000, now=nowMs() } = {}) {
    const ledger = this.load();
    const byId = new Map(ledger.tasks.map(t=>[t.task_id,t]));
    const isActive = t => ['CLAIMED','RUNNING','VERIFYING'].includes(t.state);
    const macboxQueue = ledger.tasks.filter(t => {
      const asg = String(t.assigned_to||'AUTO').toUpperCase();
      const mine = asg==='MACBOX' || asg==='AUTO' || asg==='BOTH';
      return mine && ['READY','CREATED','RELEASED','CLAIMED','RUNNING','VERIFYING'].includes(t.state);
    });
    const macboxRemainingMs = macboxQueue.reduce((a,t)=>a + this.estimateTaskDurationMs(t, ledger), 0);
    const windowMs = Math.max(0, macboxRemainingMs - reserveMs);
    const tvboxCandidates = ledger.tasks
      .map(t => ({ task:t, eval:this.evaluateEligibility(t,byId,tvboxMachine,now,tvboxCtx) }))
      .filter(x => x.eval.ok)
      .sort((a,b)=>this._rank(a.task,b.task,byId,now,{...tvboxCtx,machine:tvboxMachine}));
    let used=0; const offer=[]; const holdback=[];
    for (const c of tvboxCandidates) {
      const dur = this.estimateTaskDurationMs(c.task, ledger);
      const cls = String(c.task.task_class||'UNKNOWN').toUpperCase();
      if (cls === 'UNKNOWN') { holdback.push({task_id:c.task.task_id, reason:'TASK_CLASS_UNKNOWN'}); continue; }
      if (cls === 'HEAVY') { holdback.push({task_id:c.task.task_id, reason:'HEAVY_MACBOX_PRIMARY'}); continue; }
      if (cls === 'MEDIUM' && !tvboxCtx.allow_medium) { holdback.push({task_id:c.task.task_id, reason:'MEDIUM_REQUIRES_JUSTIFICATION'}); continue; }
      if (used + dur <= windowMs) { offer.push({task_id:c.task.task_id, task_class:cls, estimated_ms:dur}); used += dur; }
      else { holdback.push({task_id:c.task.task_id, reason:'ETA_WINDOW_EXCEEDED', estimated_ms:dur, window_remaining_ms:Math.max(0,windowMs-used)}); }
    }
    return { ok:true, now:new Date(now).toISOString(), macboxRemainingMs, reserveMs, tvboxWindowMs:windowMs, tvboxPlannedMs:used, offer, holdback, macboxQueueCount:macboxQueue.length };
  }

  takeoverTvboxTasks({ actor='macbox-coordinator', now=nowMs() } = {}) {
    return this.withLock(() => {
      const ledger = this.load();
      const changes=[];
      for (const t of ledger.tasks) {
        const asg = String(t.assigned_to||'').toUpperCase();
        const isTvbox = asg === 'TVBOX' || t.owner === 'tvbox-worker' || t.executed_on === 'TVBOX';
        if (!isTvbox) continue;
        if (['DONE_VERIFIED','CANCELLED','FAILED','REJECTED'].includes(t.state)) continue;
        const activeLease = t.lease_id && t.lease_expires_at && Date.parse(t.lease_expires_at) > now;
        if (activeLease && ['CLAIMED','RUNNING','VERIFYING'].includes(t.state)) {
          t.history = Array.isArray(t.history)?t.history:[];
          t.history.push({at:nowIso(),event:'TAKEOVER_PENDING',actor,reason:'active_lease_running',lease_id:t.lease_id,fencing_token:t.fencing_token});
          t.updated_at = nowIso();
          changes.push({task_id:t.task_id, action:'TAKEOVER_PENDING', reason:'ACTIVE_LEASE'});
          continue;
        }
        // no active lease: if was in-flight, fail-closed to UNKNOWN; only READY-like can become READY
        const prev = {state:t.state, owner:t.owner, assigned_to:t.assigned_to};
        const wasInFlight = ['CLAIMED','RUNNING','VERIFYING'].includes(t.state);
        t.assigned_to = 'MACBOX';
        t.owner = null; t.lease_id = null; t.lease_expires_at = null;
        if (t.state === 'UNKNOWN' || wasInFlight) {
          t.state = 'UNKNOWN'; // fail-closed: reconcile before retry
        } else if (['READY','CREATED','RELEASED','BLOCKED','BLOCKED_USER_ACTION','BLOCKED_EXTERNAL','BLOCKED_AUTHORIZATION','BLOCKED_MODEL','FAILED','PARTIAL','VERIFIED'].includes(t.state)) {
          t.state = (t.state === 'READY' || t.state === 'CREATED' || t.state === 'RELEASED') ? 'READY' : t.state;
        }
        t.history = Array.isArray(t.history)?t.history:[];
        t.history.push({at:nowIso(),event:'TAKEOVER_REASSIGNED',actor,prev,next_state:t.state});
        t.updated_at = nowIso();
        changes.push({task_id:t.task_id, action:'REASSIGNED_TO_MACBOX', prev, next_state:t.state});
      }
      if (changes.length) this.save(ledger);
      return { ok:true, changes };
    });
  }
}
