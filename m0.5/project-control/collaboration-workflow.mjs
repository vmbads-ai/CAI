/**
 * CAI Multi-Agent Collaboration workflow (deterministic, MacBox-safe).
 * Uses existing board-transport signed messages; no new engine/daemon.
 * MacBox verifies before acceptance; workers do not trust unverified peer results.
 */
import { signBoardMessage, verifyBoardMessage } from './board-transport.mjs';

export function createCollaborationMessage({ from, to, taskId, kind, payload, secret }) {
  const allowed = ['RESEARCH','CRITIQUE','TEST_REPORT','QUESTION','ANSWER'];
  if (!allowed.includes(kind)) throw new Error('BAD_KIND');
  return signBoardMessage({
    type:'REPORT',
    taskId,
    secret,
    payload: {
      collaboration: true,
      kind,
      from,
      to,
      body: payload || {},
      status: 'COLLABORATION',
    }
  });
}

export function verifyCollaborationMessage(env, secret, { expectedTo=null, replayStore=null, maxAgeMs=0, requireReplayStore=true } = {}) {
  // Collaboration messages are remote-untrusted peer inputs; replay protection is mandatory by default.
  if (requireReplayStore && !replayStore) return { ok:false, reason:'REPLAY_STORE_REQUIRED' };
  const v = verifyBoardMessage(env, secret, { replayStore, maxAgeMs });
  if (!v.ok) return v;
  const p = v.payload || {};
  if (p.collaboration !== true) return { ok:false, reason:'NOT_COLLABORATION' };
  const allowed = ['RESEARCH','CRITIQUE','TEST_REPORT','QUESTION','ANSWER'];
  if (!allowed.includes(p.kind)) return { ok:false, reason:'BAD_KIND' };
  if (expectedTo && p.to !== expectedTo) return { ok:false, reason:'TO_MISMATCH' };
  return { ok:true, kind:p.kind, from:p.from, to:p.to, body:p.body, taskId:v.taskId };
}

export function verifyAndRecordCollaboration(board, { taskId, env, secret, expectedTo=null, actor='macbox-coordinator', replayStore=null, maxAgeMs=0, requireReplayStore=true } = {}) {
  const v = verifyCollaborationMessage(env, secret, { expectedTo, replayStore, maxAgeMs, requireReplayStore });
  if (!v.ok) return { ok:false, ...v };
  const ledger = board.load();
  const task = (ledger.tasks || []).find(t => t.task_id === taskId);
  if (!task) return { ok:false, reason:'TASK_NOT_FOUND' };
  const history = Array.isArray(task.history) ? task.history : [];
  const msgId = env?.mac || null;
  if (msgId && history.some(h => h.event === 'COLLABORATION' && h.details?.mac === msgId)) {
    return { ok:false, reason:'DUPLICATE_COLLABORATION' };
  }
  const rec = board.recordEvent(taskId, {
    event: 'COLLABORATION',
    actor,
    details: { kind: v.kind, from: v.from, to: v.to, taskId: v.taskId, mac: msgId, verified: true }
  });
  if (!rec.ok) return { ok:false, reason:'RECORD_FAILED', detail: rec.reason };
  return { ok:true, kind:v.kind, from:v.from, to:v.to, taskId:v.taskId };
}
