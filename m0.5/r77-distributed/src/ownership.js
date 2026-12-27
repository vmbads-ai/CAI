import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

function now() { return Date.now(); }
function atomicWrite(file, obj) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp.${process.pid}.${now()}`;
  const fd = fs.openSync(tmp, 'w');
  try { fs.writeFileSync(fd, JSON.stringify(obj, null, 2)+'\n'); fs.fsyncSync(fd); }
  finally { fs.closeSync(fd); }
  fs.renameSync(tmp, file);
}

export class OwnershipStore {
  constructor(dir) { this.dir = dir; fs.mkdirSync(dir, { recursive: true }); }
  path(taskId) {
    if (!/^[A-Za-z0-9._-]{1,128}$/.test(taskId)) throw new Error('INVALID_TASK_ID');
    return path.join(this.dir, `${taskId}.ownership.json`);
  }
  load(taskId) { const p=this.path(taskId); return fs.existsSync(p) ? JSON.parse(fs.readFileSync(p,'utf8')) : null; }
  save(state) { atomicWrite(this.path(state.taskId), state); }

  acquire({ taskId, ownerId, leaseMs=60000 }) {
    const cur = this.load(taskId);
    const t = now();
    if (cur && cur.ownerId !== ownerId && cur.leaseExpiresAt > t && cur.status === 'ACTIVE') {
      return { ok:false, reason:'LEASE_ACTIVE', state:cur };
    }
    const next = {
      taskId, ownerId,
      leaseId: crypto.randomUUID(),
      fencingToken: (cur?.fencingToken || 0) + 1,
      leaseExpiresAt: t + leaseMs,
      status: 'ACTIVE',
      updatedAt: new Date(t).toISOString(),
      history: [...(cur?.history||[]), {event:'acquire',ownerId,fencingToken:(cur?.fencingToken||0)+1,at:new Date(t).toISOString()}]
    };
    this.save(next);
    return { ok:true, state:next };
  }

  renew({ taskId, ownerId, leaseId, fencingToken, leaseMs=60000 }) {
    const cur = this.load(taskId);
    const t = now();
    if (!cur) return { ok:false, reason:'NOT_FOUND' };
    if (cur.ownerId !== ownerId || cur.leaseId !== leaseId || cur.fencingToken !== fencingToken) return { ok:false, reason:'FENCING_MISMATCH', state:cur };
    if (cur.status !== 'ACTIVE' || cur.leaseExpiresAt <= t) return { ok:false, reason:'LEASE_NOT_ACTIVE', state:cur };
    cur.leaseExpiresAt = t + leaseMs;
    cur.updatedAt = new Date(t).toISOString();
    cur.history.push({event:'renew',ownerId,at:cur.updatedAt});
    this.save(cur);
    return { ok:true, state:cur };
  }

  assertCanWrite({ taskId, ownerId, leaseId, fencingToken }) {
    const cur = this.load(taskId);
    const t = now();
    if (!cur) return { ok:false, reason:'NOT_FOUND' };
    if (cur.status !== 'ACTIVE') return { ok:false, reason:'NOT_ACTIVE', state:cur };
    if (cur.leaseExpiresAt <= t) return { ok:false, reason:'LEASE_EXPIRED', state:cur };
    if (cur.ownerId !== ownerId || cur.leaseId !== leaseId || cur.fencingToken !== fencingToken) return { ok:false, reason:'FENCING_MISMATCH', state:cur };
    return { ok:true, state:cur };
  }

  revokeForTakeover({ taskId, newOwnerId, leaseMs=60000, reason='takeover' }) {
    const cur = this.load(taskId);
    const t = now();
    if (cur && cur.status === 'ACTIVE' && cur.leaseExpiresAt > t) {
      return { ok:false, reason:'LEASE_STILL_ACTIVE', state:cur };
    }
    const next = {
      taskId, ownerId:newOwnerId,
      leaseId: crypto.randomUUID(),
      fencingToken: (cur?.fencingToken || 0) + 1,
      leaseExpiresAt: t + leaseMs,
      status: 'ACTIVE',
      updatedAt: new Date(t).toISOString(),
      history: [...(cur?.history||[]), {event:'takeover',newOwnerId,fencingToken:(cur?.fencingToken||0)+1,reason,at:new Date(t).toISOString()}]
    };
    this.save(next);
    return { ok:true, state:next };
  }

  release({ taskId, ownerId, leaseId, fencingToken }) {
    const cur = this.load(taskId);
    if (!cur) return { ok:false, reason:'NOT_FOUND' };
    if (cur.ownerId !== ownerId || cur.leaseId !== leaseId || cur.fencingToken !== fencingToken) return { ok:false, reason:'FENCING_MISMATCH', state:cur };
    cur.status = 'RELEASED';
    cur.updatedAt = new Date().toISOString();
    cur.history.push({event:'release',ownerId,at:cur.updatedAt});
    this.save(cur);
    return { ok:true, state:cur };
  }
}
