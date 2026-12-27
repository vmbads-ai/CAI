// WS967-B: heartbeat + fencing don dieu boc ngoai FileLock (task-board.mjs).
// Khong sua Protected Trio (lock.js/wal.js/TASK-LEDGER.json), khong sua
// task-board: module nay boc FileLock va them:
//  - heartbeat: ghi heartbeat.json trong thu muc lock theo chu ky, chi khi
//    owner.json van la token cua minh; mat lock -> danh dau lost.
//  - fencing token don dieu: bo dem ben vung <lockPath>.fence, chi holder
//    tang (duoi lock) nen so sau luon lon hon so truoc, ke ca qua nhieu
//    tien trinh/luot giu lock.
//  - guardWrite(fn): kiem owner token + fence van la cua minh NGAY truoc
//    khi ghi; owner cu da mat lock thi fn khong chay (LOCK_LOST_FENCED).
//  - steal tuy chon (mac dinh TAT): chi cuop khi heartbeat.json ton tai
//    va cu hon nguong (owner treo); lock cua FileLock thuong (khong
//    heartbeat) khong bao gio bi cuop. Cuop bang rename nguyen tu: hai
//    ke cuop thi mot thang. Owner bi cuop van an toan nho guardWrite.
// Gioi han trung thuc: ghi truc tiep bang fs ngoai guardWrite khong bi
// chan o muc kernel; moi duong ghi can qua guardWrite moi duoc fence.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { FileLock } from './task-board.mjs';

function readJson(p) {
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; }
}
function atomicWriteJson(file, obj) {
  const tmp = `${file}.tmp.${process.pid}.${crypto.randomUUID()}`;
  const fd = fs.openSync(tmp, 'w');
  try { fs.writeFileSync(fd, JSON.stringify(obj)); fs.fsyncSync(fd); }
  finally { fs.closeSync(fd); }
  fs.renameSync(tmp, file);
  const dfd = fs.openSync(path.dirname(file), 'r');
  try { fs.fsyncSync(dfd); } finally { fs.closeSync(dfd); }
}

export class FencedFileLock {
  constructor(lockPath, {
    timeoutMs = 5000, pollMs = 50, staleMs = 30000,
    heartbeatMs = 1000, stealStaleHeartbeatMs = null,
  } = {}) {
    this.lockPath = lockPath;
    this.inner = new FileLock(lockPath, { timeoutMs, pollMs, staleMs });
    this.heartbeatMs = heartbeatMs;
    this.stealStaleHeartbeatMs = stealStaleHeartbeatMs;
    this.fence = null;
    this.lost = false;
    this.timer = null;
  }
  get token() { return this.inner.token; }
  get acquired() { return this.inner.acquired && !this.lost; }
  fencePath() { return `${this.lockPath}.fence`; }
  owner() { return readJson(path.join(this.lockPath, 'owner.json')); }

  maybeStealStaleHeartbeat() {
    if (!this.stealStaleHeartbeatMs) return;
    const hb = readJson(path.join(this.lockPath, 'heartbeat.json'));
    if (!hb || !Number.isFinite(hb.atMs)) return; // khong heartbeat -> khong cuop
    if (Date.now() - hb.atMs <= this.stealStaleHeartbeatMs) return;
    // Doc lai ngay truoc rename de giam cua so dua; owner bi cuop nham
    // van bi fence chan ghi qua guardWrite.
    const hb2 = readJson(path.join(this.lockPath, 'heartbeat.json'));
    if (!hb2 || hb2.token !== hb.token || Date.now() - hb2.atMs <= this.stealStaleHeartbeatMs) return;
    const aside = `${this.lockPath}.stolen.${crypto.randomUUID()}`;
    try {
      fs.renameSync(this.lockPath, aside);
      fs.rmSync(aside, { recursive: true, force: true });
    } catch { /* ke khac da cuop/giai phong truoc */ }
  }

  acquire() {
    this.maybeStealStaleHeartbeat();
    const r = this.inner.acquire();
    if (!r.ok) return r;
    // Tang fence duoi lock: chi holder ghi duoc nen don dieu.
    const prev = readJson(this.fencePath());
    const prevFence = Number.isInteger(prev?.fence) ? prev.fence : 0;
    this.fence = prevFence + 1;
    atomicWriteJson(this.fencePath(), { fence: this.fence, token: this.token, at: new Date().toISOString() });
    this.lost = false;
    this.heartbeat();
    if (this.heartbeatMs > 0) {
      this.timer = setInterval(() => this.heartbeat(), this.heartbeatMs);
      this.timer.unref?.();
    }
    return { ok: true, fence: this.fence };
  }

  heartbeat() {
    if (!this.inner.acquired || this.lost) return false;
    if (this.owner()?.token !== this.token) { this.lost = true; return false; }
    try {
      atomicWriteJson(path.join(this.lockPath, 'heartbeat.json'),
        { token: this.token, fence: this.fence, pid: process.pid, atMs: Date.now(), at: new Date().toISOString() });
      return true;
    } catch { this.lost = true; return false; }
  }

  assertHeld() {
    if (!this.inner.acquired || this.lost) return false;
    if (this.owner()?.token !== this.token) { this.lost = true; return false; }
    const cur = readJson(this.fencePath());
    if (!cur || cur.fence !== this.fence || cur.token !== this.token) { this.lost = true; return false; }
    return true;
  }

  guardWrite(fn) {
    if (!this.assertHeld()) {
      throw Object.assign(new Error('LOCK_LOST_FENCED'), { code: 'LOCK_LOST_FENCED', fence: this.fence });
    }
    return fn();
  }

  release() {
    if (this.timer) { clearInterval(this.timer); this.timer = null; }
    this.inner.release(); // chi xoa khi token khop (WS966)
    this.fence = null;
  }
}
