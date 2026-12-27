import fs from 'node:fs';
import path from 'node:path';

function atomicWrite(file, obj) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp.${process.pid}.${Date.now()}`;
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2)+'\n');
  fs.renameSync(tmp, file);
}

export class ReplayLedger {
  constructor(file) { this.file = file; this.state = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file,'utf8')) : { entries: {} }; }
  save() { atomicWrite(this.file, this.state); }
  has(taskId) { return !!this.state.entries[taskId]; }
  get(taskId) { return this.state.entries[taskId] || null; }
  record(taskId, info) {
    if (this.has(taskId)) return { ok:false, reason:'REPLAY_OR_DUPLICATE', existing:this.get(taskId) };
    this.state.entries[taskId] = { ...info, recordedAt: new Date().toISOString() };
    this.save();
    return { ok:true };
  }
}
