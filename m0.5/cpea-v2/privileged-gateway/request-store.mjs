import fs from 'node:fs';
import path from 'node:path';

function nowIso(){ return new Date().toISOString(); }
function sleepMs(ms) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); }

class StoreLock {
  constructor(lockPath, { timeoutMs=5000, pollMs=30, staleMs=30000 } = {}) {
    this.lockPath = lockPath; this.timeoutMs = timeoutMs; this.pollMs = pollMs; this.staleMs = staleMs; this.acquired=false;
  }
  acquire() {
    fs.mkdirSync(path.dirname(this.lockPath), { recursive: true });
    const start = Date.now();
    while (Date.now() - start < this.timeoutMs) {
      try {
        fs.mkdirSync(this.lockPath);
        fs.writeFileSync(path.join(this.lockPath,'owner.json'), JSON.stringify({pid:process.pid,at:nowIso()}));
        this.acquired = true;
        return { ok:true };
      } catch (e) {
        if (e.code !== 'EEXIST') throw e;
        try { const st=fs.statSync(this.lockPath); if (Date.now()-st.mtimeMs > this.staleMs) fs.rmSync(this.lockPath,{recursive:true,force:true}); } catch {}
        sleepMs(this.pollMs);
      }
    }
    return { ok:false, reason:'LOCK_TIMEOUT' };
  }
  release() { if (!this.acquired) return; try { fs.rmSync(this.lockPath,{recursive:true,force:true}); } catch {} this.acquired=false; }
}

function atomicAppendLine(file, line) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const fd = fs.openSync(file, 'a');
  try { fs.writeFileSync(fd, line); fs.fsyncSync(fd); }
  finally { fs.closeSync(fd); }
  try { const dfd=fs.openSync(path.dirname(file),'r'); try{fs.fsyncSync(dfd);}catch{} finally{fs.closeSync(dfd);} } catch {}
}

export class RequestStore {
  constructor(storePath, opts={}) {
    this.storePath = storePath;
    this.lockPath = storePath + '.lock';
    this.lockOpts = opts;
    this.entries = new Map();
    this._load();
  }
  _withLock(fn) {
    const lock = new StoreLock(this.lockPath, this.lockOpts);
    const acq = lock.acquire();
    if (!acq.ok) return { ok:false, reason:acq.reason };
    try { this._load(); return fn(); }
    finally { lock.release(); }
  }
  _load() {
    this.entries.clear();
    if (!fs.existsSync(this.storePath)) return;
    let content = '';
    try { content = fs.readFileSync(this.storePath,'utf8'); } catch { return; }
    const lines = content.split(/\n/).filter(Boolean);
    for (const line of lines) {
      try { const r=JSON.parse(line); if (r && r.request_id) this.entries.set(r.request_id, r); } catch { /* corrupt/partial line - skip, fail-closed handled by PENDING semantics */ }
    }
  }
  get(requestId) { this._load(); return this.entries.get(requestId) || null; }
  has(requestId) { this._load(); return this.entries.has(requestId); }
  markPending(req, meta={}) {
    return this._withLock(() => {
      if (this.entries.has(req.request_id)) return { ok:false, reason:'DUPLICATE', existing:this.entries.get(req.request_id) };
      const rec = { request_id:req.request_id, task_id:req.task_id, command_id:req.command_id, status:'PENDING', at:nowIso(), ...meta };
      atomicAppendLine(this.storePath, JSON.stringify(rec)+'\n');
      this.entries.set(req.request_id, rec);
      return { ok:true, record:rec };
    });
  }
  markFinal(requestId, status, meta={}) {
    return this._withLock(() => {
      const prev = this.entries.get(requestId);
      const rec = { ...(prev||{request_id:requestId}), status, finished_at:nowIso(), ...meta };
      atomicAppendLine(this.storePath, JSON.stringify(rec)+'\n');
      this.entries.set(requestId, rec);
      return { ok:true, record:rec };
    });
  }
  isReplay(requestId) {
    this._load();
    const e = this.entries.get(requestId);
    if (!e) return { replay:false };
    if (e.status === 'PENDING') return { replay:true, reason:'PREVIOUS_PENDING_UNKNOWN', entry:e };
    return { replay:true, reason:'DUPLICATE_REQUEST_ID', entry:e };
  }
}
