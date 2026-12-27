import fs from 'node:fs';
import { TaskBoard } from '../../project-control/task-board.mjs';

export function verifyTaskAuthority(req, { ledgerPath=null, taskBoard=null } = {}) {
  if (!ledgerPath && !taskBoard) return { ok:false, reason:'TASK_AUTHORITY_REQUIRED' };
  let board = taskBoard;
  if (!board) {
    if (!fs.existsSync(ledgerPath)) return { ok:false, reason:'LEDGER_NOT_FOUND' };
    board = new TaskBoard(ledgerPath);
  }
  const ledger = board.load();
  const task = (ledger.tasks || []).find(t => t.task_id === req.task_id);
  if (!task) return { ok:false, reason:'TASK_NOT_FOUND' };

  const state = String(task.state || '').toUpperCase();
  if (state === 'UNKNOWN') return { ok:false, reason:'TASK_UNKNOWN_FAIL_CLOSED' };

  // Mandatory evidence - no bypass
  if (typeof req.worker_identity !== 'string' || !req.worker_identity) return { ok:false, reason:'MISSING_WORKER_IDENTITY' };
  if (typeof req.lease_id !== 'string' || !req.lease_id) return { ok:false, reason:'MISSING_LEASE_ID' };
  if (req.fencing_token == null || !Number.isFinite(Number(req.fencing_token))) return { ok:false, reason:'MISSING_FENCING_TOKEN' };

  // Task must be in an executable/owned state with matching lease
  if (!task.owner || !task.lease_id || task.fencing_token == null) return { ok:false, reason:'TASK_NOT_LEASED' };
  if (String(req.worker_identity) !== String(task.owner)) return { ok:false, reason:'WORKER_IDENTITY_MISMATCH' };
  if (String(req.lease_id) !== String(task.lease_id)) return { ok:false, reason:'LEASE_MISMATCH' };
  if (Number(req.fencing_token) !== Number(task.fencing_token)) return { ok:false, reason:'STALE_FENCING' };
  if (task.lease_expires_at && Date.parse(task.lease_expires_at) <= Date.now()) return { ok:false, reason:'LEASE_EXPIRED' };
  if (!['CLAIMED','RUNNING','VERIFYING'].includes(state)) return { ok:false, reason:'TASK_STATE_NOT_EXECUTABLE' };

  return { ok:true, taskState: task.state, taskOwner: task.owner, leaseId: task.lease_id, fencingToken: task.fencing_token };
}
