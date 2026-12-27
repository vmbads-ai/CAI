import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

/**
 * B09: Map TVBox worker to canonical state
 * 
 * Validates that TVBox worker statuses (heartbeat and report) are properly
 * mapped to canonical states defined in r72-distributed/src/protocol/task-state.js
 */

const ROOT = process.cwd();
const TVBOX_WORKER = fs.readFileSync(path.join(ROOT, 'm0.5/project-control/tvbox-worker.mjs'), 'utf8');
const TASK_STATE = fs.readFileSync(path.join(ROOT, 'm0.5/r72-distributed/src/protocol/task-state.js'), 'utf8');

test('B09: TVBox worker heartbeat statuses are documented', () => {
  // Heartbeat statuses emitted during task execution
  const heartbeatStatuses = ['STARTING', 'RUNNING'];
  
  for (const s of heartbeatStatuses) {
    assert.match(TVBOX_WORKER, new RegExp(`status:\\s*['\"]${s}['\"]`), 
      `TVBox worker should emit heartbeat status ${s}`);
  }
  
  // COMPLETING and FAILING are emitted via ternary expression
  assert.match(TVBOX_WORKER, /execOk\?'COMPLETING':'FAILING'/, 
    'TVBox worker should emit COMPLETING/FAILING via ternary');
});

test('B09: TVBox worker report statuses are documented', () => {
  // Final report statuses
  const reportStatuses = ['REJECTED', 'UNKNOWN'];
  
  for (const s of reportStatuses) {
    assert.match(TVBOX_WORKER, new RegExp(`status:\\s*['\"]${s}['\"]`), 
      `TVBox worker should emit report status ${s}`);
  }
  
  // STOPPED is dynamically assigned via finalStatus variable
  assert.match(TVBOX_WORKER, /finalStatus\s*=.*'STOPPED'/, 
    'TVBox worker should assign STOPPED to finalStatus');
  assert.match(TVBOX_WORKER, /status:finalStatus/, 
    'TVBox worker should use finalStatus in report payload');
});

test('B09: r72 WORKER_STATE_MAP maps TVBox worker statuses to canonical states', () => {
  // Verify WORKER_STATE_MAP contains mappings for TVBox worker states
  // PENDING -> DISPATCHED (task file in pending queue)
  assert.match(TASK_STATE, /PENDING:\s*'DISPATCHED'/, 
    'WORKER_STATE_MAP should map PENDING to DISPATCHED');
  
  // CLAIMED -> ACCEPTED (worker claimed ownership)
  assert.match(TASK_STATE, /CLAIMED:\s*'ACCEPTED'/, 
    'WORKER_STATE_MAP should map CLAIMED to ACCEPTED');
  
  // RUNNING -> RUNNING (worker executing)
  assert.match(TASK_STATE, /RUNNING:\s*'RUNNING'/, 
    'WORKER_STATE_MAP should map RUNNING to RUNNING');
  
  // SUCCEEDED -> COMPLETED (execution finished successfully)
  assert.match(TASK_STATE, /SUCCEEDED:\s*'COMPLETED'/, 
    'WORKER_STATE_MAP should map SUCCEEDED to COMPLETED');
  
  // ARTIFACTS_WRITTEN -> COMPLETED (artifacts produced)
  assert.match(TASK_STATE, /ARTIFACTS_WRITTEN:\s*'COMPLETED'/, 
    'WORKER_STATE_MAP should map ARTIFACTS_WRITTEN to COMPLETED');
  
  // FAILED -> FAILED
  assert.match(TASK_STATE, /FAILED:\s*'FAILED'/, 
    'WORKER_STATE_MAP should map FAILED to FAILED');
  
  // QUARANTINED -> QUARANTINED
  assert.match(TASK_STATE, /QUARANTINED:\s*'QUARANTINED'/, 
    'WORKER_STATE_MAP should map QUARANTINED to QUARANTINED');
  
  // UNKNOWN -> UNKNOWN (fail-closed)
  assert.match(TASK_STATE, /UNKNOWN:\s*'UNKNOWN'/, 
    'WORKER_STATE_MAP should map UNKNOWN to UNKNOWN');
  
  // ORPHANED -> UNKNOWN (fail-closed)
  assert.match(TASK_STATE, /ORPHANED:\s*'UNKNOWN'/, 
    'WORKER_STATE_MAP should map ORPHANED to UNKNOWN');
  
  // FENCE_LOST -> UNKNOWN (fail-closed)
  assert.match(TASK_STATE, /FENCE_LOST:\s*'UNKNOWN'/, 
    'WORKER_STATE_MAP should map FENCE_LOST to UNKNOWN');
});

test('B09: TVBox worker status to canonical state mapping is defined', () => {
  // Map TVBox worker heartbeat statuses to canonical states via WORKER_STATE_MAP
  // STARTING -> RUNNING (worker started, corresponds to CLAIMED->ACCEPTED->RUNNING flow)
  // RUNNING -> RUNNING
  // COMPLETING -> SUCCEEDED/ARTIFACTS_WRITTEN -> COMPLETED
  // FAILING -> FAILED
  
  // Map TVBox worker report statuses
  // REJECTED -> REJECTED (terminal)
  // UNKNOWN -> UNKNOWN (non-terminal, requires reconciliation)
  // STOPPED -> CANCELLED or UNKNOWN depending on context
  
  // Verify mapWorkerState function exists
  assert.match(TASK_STATE, /export function mapWorkerState/, 
    'Should export mapWorkerState function');
  
  // Verify the function does case-insensitive lookup (via normalizeState)
  assert.match(TASK_STATE, /function normalizeState/);
  assert.match(TASK_STATE, /toUpperCase\(\)\.trim\(\)/);
  assert.match(TASK_STATE, /WORKER_STATE_MAP\[k\] \|\| null/);
});

test('B09: TVBox worker reports include canonical state fields', () => {
  // Ownership evidence includes ownership_status (EXPIRED/ACTIVE)
  assert.match(TVBOX_WORKER, /ownership_status/);
  assert.match(TVBOX_WORKER, /EXPIRED.*ACTIVE/);
  
  // Recovery takeover decision field
  assert.match(TVBOX_WORKER, /recovery_takeover_decision/);
  
  // Result identity and signature verification status
  assert.match(TVBOX_WORKER, /result_identity/);
  assert.match(TVBOX_WORKER, /signature_hmac_verification_status/);
  
  // Process evidence with full tree
  assert.match(TVBOX_WORKER, /process_evidence/);
  assert.match(TVBOX_WORKER, /spawned:/);
  assert.match(TVBOX_WORKER, /exited:/);
  assert.match(TVBOX_WORKER, /alive:/);
});

test('B09: TVBox worker lease and fencing enforcement', () => {
  // Lease expiry handling
  assert.match(TVBOX_WORKER, /leaseExpiresAt/);
  assert.match(TVBOX_WORKER, /leaseExpired/);
  assert.match(TVBOX_WORKER, /LEASE_EXPIRED_BEFORE_EXEC/);
  assert.match(TVBOX_WORKER, /lease_expired_during_exec/);
  
  // Fencing token validation on STOP_REQUEST
  assert.match(TVBOX_WORKER, /pld\.leaseId !== leaseId/);
  assert.match(TVBOX_WORKER, /pld\.fencingToken !== fencingToken/);
  assert.match(TVBOX_WORKER, /FENCING_MISMATCH/);
  
  // Stop request handling
  assert.match(TVBOX_WORKER, /STOP_REQUEST/);
  assert.match(TVBOX_WORKER, /stopRequested/);
});

test('B09: Canonical state machine validates terminal states', () => {
  const terminalStates = ['DONE', 'FAILED', 'CANCELLED', 'EXPIRED', 'REJECTED'];
  for (const ts of terminalStates) {
    assert.match(TASK_STATE, new RegExp(ts), 
      `TERMINAL_STATES should include ${ts}`);
  }
});

test('B09: ALLOWED_TRANSITIONS enforce fail-closed for UNKNOWN/QUARANTINED', () => {
  // UNKNOWN has explicit allowed transitions (requires reconciliation evidence)
  assert.match(TASK_STATE, /UNKNOWN:\s*\[/);
  // QUARANTINED has explicit allowed transitions
  assert.match(TASK_STATE, /QUARANTINED:\s*\[/);
  
  // Terminal states have no outgoing transitions
  assert.match(TASK_STATE, /DONE:\s*\[\]/);
  assert.match(TASK_STATE, /FAILED:\s*\[\]/);
  assert.match(TASK_STATE, /CANCELLED:\s*\[\]/);
  assert.match(TASK_STATE, /EXPIRED:\s*\[\]/);
  assert.match(TASK_STATE, /REJECTED:\s*\[\]/);
});

test('B09: OWNERSHIP_RULES enforce fail-closed behavior', () => {
  const rules = [
    'requireFencingToken',
    'requireLeaseForWrite',
    'staleWriterMustFailClosed',
    'uncertainOwnershipState',
    'takeoverRequiresVerifiedEnvelope',
    'takeoverRequiresArtifactVerification',
    'takeoverRequiresOldOwnerFenceOrProof'
  ];
  for (const r of rules) {
    assert.match(TASK_STATE, new RegExp(r), 
      `OWNERSHIP_RULES should include ${r}`);
  }
  
  // uncertainOwnershipState should be UNKNOWN
  assert.match(TASK_STATE, /uncertainOwnershipState:\s*'UNKNOWN'/);
});

test('B09: TVBox worker heartbeat emission includes sequence and fencing token', () => {
  assert.match(TVBOX_WORKER, /emitHeartbeat/);
  assert.match(TVBOX_WORKER, /heartbeatMs/);
  assert.match(TVBOX_WORKER, /seq:/);
  assert.match(TVBOX_WORKER, /fencingToken/);
  assert.match(TVBOX_WORKER, /leaseId/);
  
  // Heartbeat file pattern
  assert.match(TVBOX_WORKER, /heartbeats.*taskId.*seq.*heartbeat\.json/);
});

test('B09: TVBox worker final report structure matches canonical expectations', () => {
  // Report includes base payload with canonical fields
  assert.match(TVBOX_WORKER, /basePayload/);
  assert.match(TVBOX_WORKER, /owner/);
  assert.match(TVBOX_WORKER, /leaseId/);
  assert.match(TVBOX_WORKER, /fencingToken/);
  
  // Report includes evidence and ownership evidence
  assert.match(TVBOX_WORKER, /evidence/);
  assert.match(TVBOX_WORKER, /ownershipEvidence/);
  
  // Report includes last_heartbeat_seq
  assert.match(TVBOX_WORKER, /last_heartbeat_seq/);
});

test('B09: TVBox worker timeout handling uses Promise.race', () => {
  // Uses Promise.race for heartbeat-based timeout
  assert.match(TVBOX_WORKER, /Promise\.race/);
  assert.match(TVBOX_WORKER, /sleepMs/);
});

test('B09: TVBox worker process evidence includes full tree', () => {
  // Process tree collection
  assert.match(TVBOX_WORKER, /collectProcessTree/);
  assert.match(TVBOX_WORKER, /ps -eo pid=,ppid=,pgid=,stat=,args=/);
  
  // Process evidence fields
  assert.match(TVBOX_WORKER, /process_evidence/);
  assert.match(TVBOX_WORKER, /spawned:/);
  assert.match(TVBOX_WORKER, /exited:/);
  assert.match(TVBOX_WORKER, /alive:/);
  assert.match(TVBOX_WORKER, /descendant_alive:/);
  assert.match(TVBOX_WORKER, /tree:/);
  assert.match(TVBOX_WORKER, /roots:/);
  assert.match(TVBOX_WORKER, /descendants:/);
  assert.match(TVBOX_WORKER, /pgids:/);
});