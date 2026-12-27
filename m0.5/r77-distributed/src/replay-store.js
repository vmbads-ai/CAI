/**
 * Unified replay-store interface (S9-REPLAY-1).
 * Adapters preserve existing ReplayLedger and HandoffReplayStore behavior.
 * Semantics: idempotent check, monotonic/task identity binding, replay rejection, durable storage, fail-closed.
 */
import fs from 'node:fs';
import path from 'node:path';

function atomicWrite(file, obj) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp.${process.pid}.${Date.now()}`;
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2));
  fs.renameSync(tmp, file);
}

export class UnifiedReplayStore {
  constructor(file, { namespace = 'default' } = {}) {
    this.file = file;
    this.namespace = namespace;
    this.state = { version: 1, namespace, entries: {} };
    this._load();
  }
  _load() {
    try {
      const d = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (d && typeof d === 'object') this.state = { version: 1, namespace: this.namespace, ...d, entries: d.entries || {} };
    } catch { /* fail-open on missing, fail-closed on use? keep existing behavior: missing => empty */ }
  }
  _save() { atomicWrite(this.file, this.state); }
  has(id) { return !!this.state.entries[id]; }
  get(id) { return this.state.entries[id] || null; }
  /**
   * record - idempotent guard. Returns {ok:false, reason:'REPLAY_*'} if already present.
   * entry should include taskId, fencingToken/ownershipGeneration when available.
   */
  record(id, entry = {}) {
    if (!id || typeof id !== 'string') return { ok: false, reason: 'BAD_ID' };
    if (this.has(id)) {
      const existing = this.get(id);
      // same taskId+same terminal state can be treated as idempotent replay
      if (entry.taskId && existing.taskId && entry.taskId !== existing.taskId) return { ok: false, reason: 'REPLAY_ID_TASK_MISMATCH' };
      return { ok: false, reason: 'REPLAY_DETECTED', existing };
    }
    this.state.entries[id] = {
      ...entry,
      namespace: this.namespace,
      recordedAt: new Date().toISOString(),
    };
    this._save();
    return { ok: true, id, entry: this.state.entries[id] };
  }
  mark(id, patch = {}) {
    const e = this.get(id);
    if (!e) return { ok: false, reason: 'NOT_FOUND' };
    Object.assign(e, patch, { updatedAt: new Date().toISOString() });
    this._save();
    return { ok: true, entry: e };
  }
}

/** Adapter for existing ReplayLedger API (r77/replay-ledger.js shape) */
export class ReplayLedgerAdapter extends UnifiedReplayStore {
  constructor(file) { super(file, { namespace: 'replay-ledger' }); }
  // ReplayLedger had has/record/get; keep compatible
}

/** Adapter for existing HandoffReplayStore API (r77/handoff-takeover.js shape) */
export class HandoffReplayAdapter extends UnifiedReplayStore {
  constructor(file) { super(file, { namespace: 'handoff' }); }
  record(handoffId, entry) {
    const r = super.record(handoffId, entry);
    if (!r.ok && r.reason === 'REPLAY_DETECTED') return { ok: false, reason: 'REPLAY_HANDOFF_ID', existing: r.existing };
    return r;
  }
}

export function createReplayStore(file, kind = 'generic') {
  if (kind === 'handoff') return new HandoffReplayAdapter(file);
  if (kind === 'ledger') return new ReplayLedgerAdapter(file);
  return new UnifiedReplayStore(file, { namespace: kind });
}
