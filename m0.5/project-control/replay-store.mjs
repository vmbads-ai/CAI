import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

function ensureDir(p){ fs.mkdirSync(p,{recursive:true}); }
function sleepMs(ms){ Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,ms); }
function pidAlive(pid){ const n=Number(pid); if(!Number.isFinite(n)||n<=0) return false; try{process.kill(n,0); return true;}catch{return false;} }
function pidStartTime(pid){ try{ const stat=fs.readFileSync(`/proc/${pid}/stat`,'utf8'); const rp=stat.lastIndexOf(')'); if(rp<0) return null; return stat.slice(rp+2).trim().split(/\s+/)[19]||null; }catch{return null;} }
function fsyncFileSync(file){ const fd=fs.openSync(file,'r'); try{ fs.fsyncSync(fd); } finally { try{fs.closeSync(fd);}catch{} } }
function fsyncDirSync(dir){ const fd=fs.openSync(dir,'r'); try{ fs.fsyncSync(fd); } finally { try{fs.closeSync(fd);}catch{} } }
function statId(st){ return st ? `${st.dev}:${st.ino}` : null; }
function readJsonSafe(p){ try{ return JSON.parse(fs.readFileSync(p,'utf8')); }catch{return null;} }
function isLegacyLock(j){ return j && typeof j==='object' && typeof j.pid==='number' && typeof j.token!=='string'; }
function isMetaLock(j){ return j && typeof j==='object' && typeof j.token==='string' && typeof j.pid==='number'; }
function liveByIdentity(meta){ return pidAlive(meta.pid) && (!meta.pid_start || meta.pid_start === pidStartTime(meta.pid)); }
function rmSafe(p){ try{ fs.unlinkSync(p); }catch{} }

export class FileReplayStore {
  constructor(filePath, { maxEntries=5000, ttlMs=24*60*60*1000, lockTimeoutMs=2000, capacityMode='evict' } = {}) {
    if (capacityMode !== 'evict' && capacityMode !== 'failClosed') throw new Error('REPLAY_CAPACITY_MODE_INVALID');
    this.filePath = filePath;
    this.lockPath = filePath + '.lock';
    this.maxEntries = maxEntries;
    this.ttlMs = ttlMs;
    this.lockTimeoutMs = lockTimeoutMs;
    this.capacityMode = capacityMode;
    this.loaded = false;
    this.entries = new Map(); // nonce -> ts
    this._lockToken = null;
    this._lockIno = null;
  }

  _publishNewLock() {
    ensureDir(path.dirname(this.lockPath));
    const token = crypto.randomUUID();
    const meta = { token, pid: process.pid, pid_start: pidStartTime(process.pid), acquired_at: new Date().toISOString() };
    const tmp = `${this.lockPath}.tmp-${token}`;
    // Write tmp and fsync so metadata is durable before publish (D1; also prevents empty-lock window on hardlink fs).
    const fd = fs.openSync(tmp, 'wx');
    try { fs.writeFileSync(fd, JSON.stringify(meta), 'utf8'); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    try {
      fs.linkSync(tmp, this.lockPath); // atomic no-replace publish
    } catch (e) {
      if (e && (e.code === 'EPERM' || e.code === 'EXDEV' || e.code === 'ENOTSUP' || e.code === 'ENOSYS')) {
        // Fallback for filesystems without hardlink: direct wx-create. New code never creates an empty lock.
        try {
          const fd2 = fs.openSync(this.lockPath, 'wx');
          try { fs.writeFileSync(fd2, JSON.stringify(meta), 'utf8'); fs.fsyncSync(fd2); } finally { fs.closeSync(fd2); }
          const st = fs.statSync(this.lockPath);
          const cur = readJsonSafe(this.lockPath);
          if (cur && cur.token === token) { this._lockToken = token; this._lockIno = statId(st); rmSafe(tmp); return true; }
        } catch (e2) {
          if (e2 && e2.code !== 'EEXIST') { rmSafe(tmp); throw e2; }
        }
        rmSafe(tmp); return false;
      }
      rmSafe(tmp);
      if (e && e.code === 'EEXIST') return false;
      throw e;
    }
    // Verify winner and clean tmp.
    try {
      const stLock = fs.statSync(this.lockPath);
      const stTmp = fs.statSync(tmp);
      const cur = readJsonSafe(this.lockPath);
      if (cur && cur.token === token && statId(stLock) === statId(stTmp)) {
        this._lockToken = token; this._lockIno = statId(stLock); rmSafe(tmp); return true;
      }
    } catch {}
    rmSafe(tmp); return false;
  }

  _tryTakeoverStale() {
    // Snapshot existing lock (generation identity) then decide if provably stale.
    let st0; try { st0 = fs.statSync(this.lockPath); } catch (e) { if (e && e.code === 'ENOENT') return 'retry'; throw e; }
    const cur = readJsonSafe(this.lockPath);
    let generation = null;
    let staleProven = false;
    if (isMetaLock(cur)) {
      generation = cur.token;
      // Stale ONLY when identity proves dead/reused PID. Never age-only for metadata locks.
      staleProven = !liveByIdentity(cur);
    } else if (isLegacyLock(cur)) {
      generation = `ino-${statId(st0)}`;
      // Legacy lock: takeover only when PID is provably dead. Never age-only when pid alive (could be reused or live holder).
      staleProven = !pidAlive(cur.pid);
    } else {
      // Empty/corrupt/unknown lock: NEVER age-only takeover (could be a live initializer preempted in legacy flow).
      // New code does not create this state (link-publish). Fail closed.
      return 'deny';
    }
    if (!staleProven) return 'live';
    if (!generation) return 'deny';

    const claimPath = `${this.lockPath}.takeover-${generation}`;
    const claimToken = crypto.randomUUID();
    const claimMeta = { token: claimToken, pid: process.pid, pid_start: pidStartTime(process.pid), target_generation: generation, target_ino: statId(st0), claimed_at: new Date().toISOString() };
    try {
      const fd = fs.openSync(claimPath, 'wx');
      try { fs.writeFileSync(fd, JSON.stringify(claimMeta), 'utf8'); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    } catch (e) {
      if (e && e.code === 'EEXIST') return 'contended'; // another taker (or orphaned claim) owns this generation => do not touch lock
      throw e;
    }
    try {
      // Re-read: only unlink if the SAME generation is still present (protect successor).
      let st1; try { st1 = fs.statSync(this.lockPath); } catch (e) { if (e && e.code === 'ENOENT') return 'retry'; throw e; }
      const cur2 = readJsonSafe(this.lockPath);
      const same = isMetaLock(cur2)
        ? (cur2.token === generation && statId(st1) === statId(st0))
        : isLegacyLock(cur2)
          ? (generation === `ino-${statId(st0)}` && statId(st1) === statId(st0) && !pidAlive(cur2.pid))
          : false;
      if (!same) return 'retry'; // successor or different state appeared
      try { fs.unlinkSync(this.lockPath); } catch (e) { if (!(e && e.code === 'ENOENT')) throw e; }
      return 'retry'; // path now free for publish race
    } finally {
      // Only the claim owner removes its claim file.
      try {
        const c = readJsonSafe(claimPath);
        if (c && c.token === claimToken) rmSafe(claimPath);
      } catch { /* leave orphaned claim fail-closed */ }
    }
  }

  _acquireLock() {
    ensureDir(path.dirname(this.lockPath));
    const start = Date.now();
    while (Date.now() - start < this.lockTimeoutMs) {
      try {
        if (this._publishNewLock()) return true;
      } catch (e) {
        if (!(e && e.code === 'EEXIST')) throw e;
      }
      // Lock exists: evaluate / takeover with generation-claim protocol.
      let decision = 'live';
      try { decision = this._tryTakeoverStale(); } catch {}
      if (decision === 'retry') continue; // freed or changed; republish immediately
      // 'live', 'contended', 'deny' (empty/corrupt/unknown, or legacy-pid-live) => wait then recheck until timeout
      sleepMs(25);
    }
    return false;
  }

  _releaseLock() {
    if (!this._lockToken) return;
    try {
      const cur = readJsonSafe(this.lockPath);
      let st = null; try { st = fs.statSync(this.lockPath); } catch {}
      const inoNow = statId(st);
      // Safe release: only unlink if token AND inode still identify OUR lock (protect successor).
      if (isMetaLock(cur) && cur.token === this._lockToken && (!this._lockIno || inoNow === this._lockIno)) {
        try { fs.unlinkSync(this.lockPath); } catch {}
      }
    } catch {} finally { this._lockToken = null; this._lockIno = null; }
  }

  _reload() {
    this.corrupt = false;
    this.corruptError = null;
    try {
      if (!fs.existsSync(this.filePath)) { this.entries = new Map(); return; }
      const raw = fs.readFileSync(this.filePath,'utf8');
      const j = JSON.parse(raw);
      if (!j || typeof j !== 'object' || !Array.isArray(j.entries)) throw new Error('CORRUPT_REPLAY_STORE');
      const now = Date.now();
      this.entries = new Map();
      for (const e of j.entries) {
        if (!e || typeof e.nonce !== 'string' || !Number.isFinite(e.ts)) throw new Error('CORRUPT_REPLAY_STORE');
        if (this.ttlMs > 0 && (now - e.ts) > this.ttlMs) continue;
        this.entries.set(e.nonce, e.ts);
      }
    } catch (e) {
      this.corrupt = true;
      this.corruptError = String(e?.message||e);
      this.entries = new Map();
    }
  }

  _save() {
    ensureDir(path.dirname(this.filePath));
    const arr = [...this.entries.entries()].map(([nonce,ts])=>({nonce,ts}));
    const dir = path.dirname(this.filePath);
    const tmp = this.filePath + '.tmp.' + process.pid + '.' + Date.now() + '.' + crypto.randomUUID();
    // D1 durability: write tmp -> fsync file -> atomic rename -> fsync directory.
    // Durability claim applies only to local filesystems with correct fsync semantics (not tmpfs/NFS/SMB).
    const fd = fs.openSync(tmp, 'w');
    try {
      fs.writeFileSync(fd, JSON.stringify({version:1,savedAt:new Date().toISOString(),entries:arr}), 'utf8');
      fs.fsyncSync(fd);
    } finally { fs.closeSync(fd); }
    fs.renameSync(tmp, this.filePath);
    fsyncDirSync(dir);
  }

  _prune(now=Date.now()) {
    if (this.ttlMs > 0) {
      for (const [k,ts] of this.entries) { if ((now-ts)>this.ttlMs) this.entries.delete(k); }
    }
    if (this.capacityMode !== 'failClosed') {
      while (this.entries.size > this.maxEntries) {
        const first = this.entries.keys().next().value;
        this.entries.delete(first);
      }
    }
  }

  checkAndAdd(nonce) {
    if (!this._acquireLock()) return { ok:false, reason:'REPLAY_LOCK_TIMEOUT' };
    try {
      this._reload();
      if (this.corrupt) return { ok:false, reason:'REPLAY_STORE_CORRUPT' };
      const now = Date.now();
      this._prune(now);
      if (this.entries.has(nonce)) return { ok:false, reason:'REPLAY_DETECTED' };
      if (this.capacityMode === 'failClosed' && this.entries.size >= this.maxEntries) return { ok:false, reason:'REPLAY_CAPACITY_EXCEEDED' };
      this.entries.set(nonce, now);
      this._prune(now);
      this._save();
      return { ok:true };
    } finally { this._releaseLock(); }
  }

  has(nonce) {
    if (!this._acquireLock()) return true; // fail-closed
    try {
      this._reload();
      if (this.corrupt) return true;
      this._prune();
      return this.entries.has(nonce);
    } finally { this._releaseLock(); }
  }

  add(nonce) {
    const r = this.checkAndAdd(nonce);
    if (!r.ok) throw new Error(r.reason || 'REPLAY_ADD_FAILED');
  }

  status() {
    if (!this._acquireLock()) return { ok:false, corrupt:true, entries:0, error:'REPLAY_LOCK_TIMEOUT' };
    try {
      this._reload();
      this._prune();
      return { ok: !this.corrupt, corrupt: !!this.corrupt, entries: this.entries.size, error: this.corruptError||null, capacity: this.maxEntries, capacityMode: this.capacityMode, full: this.entries.size >= this.maxEntries };
    } finally { this._releaseLock(); }
  }
}
