import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

/**
 * B02: Inventory TVBox task-worker states/exit semantics
 * 
 * This test documents and validates the worker state machine in tvbox-worker.mjs
 * and its mapping to canonical states in r72 task-state.js
 */

const ROOT = process.cwd();
const TVBOX_WORKER = fs.readFileSync(path.join(ROOT, 'm0.5/project-control/tvbox-worker.mjs'), 'utf8');
const TASK_STATE = fs.readFileSync(path.join(ROOT, 'm0.5/r72-distributed/src/protocol/task-state.js'), 'utf8');

test('B02: tvbox-worker implements state machine with explicit status transitions', () => {
  // Worker reports status in heartbeats and final reports
  const heartbeatStatuses = ['STARTING', 'RUNNING'];
  const reportStatuses = ['REJECTED', 'UNKNOWN'];
  const ternaryStatuses = ["execOk?'COMPLETING':'FAILING'"];
  
  for (const s of heartbeatStatuses) {
    assert.match(TVBOX_WORKER, new RegExp(`status:['"]${s}['"]`), `Should have heartbeat status ${s}`);
  }
  for (const s of reportStatuses) {
    assert.match(TVBOX_WORKER, new RegExp(`status:['"]${s}['"]`), `Should have report status ${s}`);
  }
  for (const s of ternaryStatuses) {
    assert.match(TVBOX_WORKER, new RegExp(s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), `Should have ternary status ${s}`);
  }
  // STOPPED status is dynamically assigned via finalStatus variable
  assert.match(TVBOX_WORKER, /finalStatus\s*=.*'STOPPED'/, 'Should assign STOPPED to finalStatus');
  assert.match(TVBOX_WORKER, /status:finalStatus/, 'Should use finalStatus in report payload');
});

test('B02: tvbox-worker handles STOP_REQUEST with cooperative and uncooperative paths', () => {
  // Cooperative stop
  assert.match(TVBOX_WORKER, /STOP_REQUEST/);
  assert.match(TVBOX_WORKER, /stopRequested/);
  assert.match(TVBOX_WORKER, /allStopped/);
  assert.match(TVBOX_WORKER, /stopped_cooperative/);
  assert.match(TVBOX_WORKER, /stop_unconfirmed_child_alive/);
  
  // Uncooperative fixture (traps TERM)
  assert.match(TVBOX_WORKER, /trap '' TERM/);
  assert.match(TVBOX_WORKER, /uncooperative_sleep_ms/);
});

test('B02: tvbox-worker lease expiry handling during execution', () => {
  assert.match(TVBOX_WORKER, /leaseExpiresAt/);
  assert.match(TVBOX_WORKER, /leaseExpired/);
  assert.match(TVBOX_WORKER, /lease_expired_during_exec/);
  assert.match(TVBOX_WORKER, /LEASE_EXPIRED_BEFORE_EXEC/);
});

test('B02: tvbox-worker tracks child processes and descendants', () => {
  assert.match(TVBOX_WORKER, /ownedPids/);
  assert.match(TVBOX_WORKER, /exitedPids/);
  assert.match(TVBOX_WORKER, /collectProcessTree/);
  assert.match(TVBOX_WORKER, /descendant_alive/);
  assert.match(TVBOX_WORKER, /ps -eo pid=,ppid=,pgid=,stat=,args=/);
  assert.match(TVBOX_WORKER, /process\.kill\(pid, 'SIGTERM'\)/);
});

test('B02: tvbox-worker heartbeat emission with sequence and status', () => {
  assert.match(TVBOX_WORKER, /emitHeartbeat/);
  assert.match(TVBOX_WORKER, /heartbeatMs/);
  assert.match(TVBOX_WORKER, /seq:/);
  assert.match(TVBOX_WORKER, /status:/);
  // Heartbeat file pattern
  assert.match(TVBOX_WORKER, /heartbeats.*taskId.*seq.*heartbeat\.json/);
});

test('B02: tvbox-worker final report includes ownership evidence', () => {
  assert.match(TVBOX_WORKER, /ownershipEvidence/);
  assert.match(TVBOX_WORKER, /ownership_status/);
  assert.match(TVBOX_WORKER, /EXPIRED|ACTIVE/);
  assert.match(TVBOX_WORKER, /recovery_takeover_decision/);
  assert.match(TVBOX_WORKER, /result_identity/);
  assert.match(TVBOX_WORKER, /signature_hmac_verification_status/);
});

test('B02: r72 task-state.js defines CANONICAL_STATES', () => {
  const states = [
    'CREATED', 'DISPATCHED', 'ACCEPTED', 'RUNNING', 'COMPLETED',
    'COLLECTED', 'VERIFIED', 'DONE', 'FAILED', 'CANCELLED',
    'EXPIRED', 'REJECTED', 'UNKNOWN', 'QUARANTINED'
  ];
  for (const s of states) {
    assert.match(TASK_STATE, new RegExp(s), `Should have canonical state ${s}`);
  }
});

test('B02: r72 defines WORKER_STATE_MAP with all worker runtime states', () => {
  const workerStates = [
    'PENDING', 'CLAIMED', 'RUNNING', 'SUCCEEDED', 'ARTIFACTS_WRITTEN',
    'COLLECTED', 'FAILED', 'QUARANTINED', 'UNKNOWN', 'ORPHANED', 'FENCE_LOST'
  ];
  for (const ws of workerStates) {
    assert.match(TASK_STATE, new RegExp(ws), `Should map worker state ${ws}`);
  }
});

test('B02: r72 WORKER_STATE_MAP maps to canonical states correctly', () => {
  // Key mappings
  assert.match(TASK_STATE, /PENDING:\s*'DISPATCHED'/);
  assert.match(TASK_STATE, /CLAIMED:\s*'ACCEPTED'/);
  assert.match(TASK_STATE, /RUNNING:\s*'RUNNING'/);
  assert.match(TASK_STATE, /SUCCEEDED:\s*'COMPLETED'/);
  assert.match(TASK_STATE, /ARTIFACTS_WRITTEN:\s*'COMPLETED'/);
  assert.match(TASK_STATE, /FAILED:\s*'FAILED'/);
  assert.match(TASK_STATE, /QUARANTINED:\s*'QUARANTINED'/);
  assert.match(TASK_STATE, /UNKNOWN:\s*'UNKNOWN'/);
  assert.match(TASK_STATE, /ORPHANED:\s*'UNKNOWN'/);
  assert.match(TASK_STATE, /FENCE_LOST:\s*'UNKNOWN'/);
});

test('B02: r72 defines TERMINAL_STATES', () => {
  assert.match(TASK_STATE, /TERMINAL_STATES/);
  const terminalStates = ['DONE', 'FAILED', 'CANCELLED', 'EXPIRED', 'REJECTED'];
  for (const ts of terminalStates) {
    assert.match(TASK_STATE, new RegExp(ts), `TERMINAL_STATES should include ${ts}`);
  }
});

test('B02: r72 defines ALLOWED_TRANSITIONS with fail-closed design', () => {
  assert.match(TASK_STATE, /ALLOWED_TRANSITIONS/);
  // UNKNOWN and QUARANTINED have explicit allowed transitions (require reconciliation)
  assert.match(TASK_STATE, /UNKNOWN:\s*\[/);
  assert.match(TASK_STATE, /QUARANTINED:\s*\[/);
});

test('B02: r72 defines OWNERSHIP_RULES for fail-closed enforcement', () => {
  assert.match(TASK_STATE, /OWNERSHIP_RULES/);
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
    assert.match(TASK_STATE, new RegExp(r), `Should have ownership rule ${r}`);
  }
});

test('B02: tvbox-worker exit codes and signal handling', () => {
  // Process exit handling
  assert.match(TVBOX_WORKER, /cp\.on\('close'/);
  assert.match(TVBOX_WORKER, /code,signal/);
  // Exited PIDs tracking
  assert.match(TVBOX_WORKER, /exitedPids\.push/);
  assert.match(TVBOX_WORKER, /exitedPids\.map\(x=>x\.pid\)/);
});

test('B02: tvbox-worker timeout handling with heartbeat race', () => {
  // Uses Promise.race for heartbeat-based timeout
  assert.match(TVBOX_WORKER, /Promise\.race/);
  assert.match(TVBOX_WORKER, /heartbeatMs/);
  assert.match(TVBOX_WORKER, /sleepMs/);
});

test('B02: tvbox-worker graceful shutdown on lease expiry', () => {
  assert.match(TVBOX_WORKER, /lease_expires_at/);
  // Check that lease expiry stops execution
  assert.match(TVBOX_WORKER, /if \(leaseExpired\(\)\)/);
  assert.match(TVBOX_WORKER, /break/);
});

test('B02: tvbox-worker STOP_REQUEST validation requires valid fencing', () => {
  assert.match(TVBOX_WORKER, /pld\.leaseId !== leaseId/);
  assert.match(TVBOX_WORKER, /pld\.fencingToken !== fencingToken/);
  assert.match(TVBOX_WORKER, /FENCING_MISMATCH/);
});

test('B02: tvbox-worker process evidence includes full tree', () => {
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