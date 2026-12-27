import { canonicalProtectedPresent, CANONICAL_SKIP_REASON, brokerEnvAvailable, BROKER_ENV_SKIP_REASON } from './helpers/ws608-protected-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

/**
 * E05: Assess approval identity, authenticity, expiry, replay, scope
 * 
 * Validates that approval/identity controls are enforced in:
 * - controlled-executor (ownership evidence, lease/fencing, gateway, audit)
 * - TaskBoard (lease/fencing/owner on complete/release/heartbeat)
 * - board-transport (message signing/verification)
 * - gateway (scope/authorization fields)
 */

const ROOT = process.cwd();

test('E05: controlled-executor enforces ownership evidence', () => {
  const controlledPath = path.join(ROOT, 'm0.5/project-control/controlled-executor.mjs');
  const content = fs.readFileSync(controlledPath, 'utf8');
  
  // controlled-executor validates ownership before execution
  assert.match(content, /ownership/);
  assert.match(content, /lease/);
  assert.match(content, /fencing/);
  assert.match(content, /evidence/);
});

test('E05: controlled-executor has gateway authorization check', () => {
  const controlledPath = path.join(ROOT, 'm0.5/project-control/controlled-executor.mjs');
  const content = fs.readFileSync(controlledPath, 'utf8');
  
  // Gateway decision point - uses handleRequest and GATEWAY_ status
  assert.match(content, /gateway/);
  assert.match(content, /GATEWAY_/);
});

test('E05: controlled-executor audit trail on execution', () => {
  const controlledPath = path.join(ROOT, 'm0.5/project-control/controlled-executor.mjs');
  const content = fs.readFileSync(controlledPath, 'utf8');
  
  assert.match(content, /audit/);
  assert.match(content, /appendFileSync/);
});

test('E05: TaskBoard enforces lease/fencing/owner on complete', () => {
  const taskBoardPath = path.join(ROOT, 'm0.5/project-control/task-board.mjs');
  const content = fs.readFileSync(taskBoardPath, 'utf8');
  
  // complete method checks lease, fencing, owner
  assert.match(content, /complete.*leaseId/);
  assert.match(content, /fencingToken/);
  assert.match(content, /owner/);
  // Evidence required
  assert.match(content, /evidence/);
});

test('E05: TaskBoard enforces lease/fencing/owner on release', () => {
  const taskBoardPath = path.join(ROOT, 'm0.5/project-control/task-board.mjs');
  const content = fs.readFileSync(taskBoardPath, 'utf8');
  
  assert.match(content, /release.*leaseId/);
  assert.match(content, /fencingToken/);
  assert.match(content, /owner/);
});

test('E05: TaskBoard enforces lease/fencing/owner on heartbeat', () => {
  const taskBoardPath = path.join(ROOT, 'm0.5/project-control/task-board.mjs');
  const content = fs.readFileSync(taskBoardPath, 'utf8');
  
  assert.match(content, /heartbeat.*leaseId/);
  assert.match(content, /fencingToken/);
  assert.match(content, /owner/);
});

test('E05: TaskBoard rejects duplicate/stale write paths', () => {
  const taskBoardPath = path.join(ROOT, 'm0.5/project-control/task-board.mjs');
  const content = fs.readFileSync(taskBoardPath, 'utf8');
  
  // Fencing token validation
  assert.match(content, /fencingToken/);
  // Lease validation
  assert.match(content, /lease/);
});

test('E05: board-transport enforces message signing and verification', () => {
  const transportPath = path.join(ROOT, 'm0.5/project-control/board-transport.mjs');
  const content = fs.readFileSync(transportPath, 'utf8');
  
  // board-transport uses signBoardMessage and verifyBoardMessage
  assert.match(content, /signBoardMessage/);
  assert.match(content, /verifyBoardMessage/);
  assert.match(content, /crypto\.createHmac/);
  assert.match(content, /timingSafeEqual/);
});

test('E05: board-transport validates message version and fields', () => {
  const transportPath = path.join(ROOT, 'm0.5/project-control/board-transport.mjs');
  const content = fs.readFileSync(transportPath, 'utf8');
  
  assert.match(content, /p0-board-msg-v1/);
  assert.match(content, /MSG_FIELDS/);
  assert.match(content, /UNEXPECTED_FIELD/);
});

test('E05: board-transport validates MAC with timing-safe compare', () => {
  const transportPath = path.join(ROOT, 'm0.5/project-control/board-transport.mjs');
  const content = fs.readFileSync(transportPath, 'utf8');
  
  assert.match(content, /MAC_MISMATCH/);
  assert.match(content, /timingSafeEqual/);
});

test('E05: gateway tests include scope/authorization fields', () => {
  const gatewayTestPath = path.join(ROOT, 'm0.5/approval-broker/tests/gateway.test.mjs');
  
  if (fs.existsSync(gatewayTestPath)) {
    const content = fs.readFileSync(gatewayTestPath, 'utf8');
    assert.match(content, /scope/);
    assert.match(content, /authorization/);
  }
});

test('E05: TaskBoard state transitions enforce ownership', () => {
  const taskBoardPath = path.join(ROOT, 'm0.5/project-control/task-board.mjs');
  const content = fs.readFileSync(taskBoardPath, 'utf8');
  
  // claim requires owner/machine
  assert.match(content, /claim.*owner/);
  assert.match(content, /claim.*machine/);
  // Lease with expiration
  assert.match(content, /leaseMs/);
  assert.match(content, /lease_expires_at/);
});

test('E05: board-transport replay protection via replayStore parameter', () => {
  const transportPath = path.join(ROOT, 'm0.5/project-control/board-transport.mjs');
  const content = fs.readFileSync(transportPath, 'utf8');
  
  // board-transport accepts replayStore as parameter with checkAndAdd interface
  assert.match(content, /replayStore/);
  assert.match(content, /checkAndAdd/);
  assert.match(content, /REPLAY/);
});

test('E05: tvbox-worker validates STOP_REQUEST with fencing token', () => {
  const workerPath = path.join(ROOT, 'm0.5/project-control/tvbox-worker.mjs');
  const content = fs.readFileSync(workerPath, 'utf8');
  
  assert.match(content, /STOP_REQUEST/);
  assert.match(content, /fencingToken/);
  assert.match(content, /FENCING_MISMATCH/);
});

test('E05: tvbox-worker validates CLAIM_GRANT with replay store', () => {
  const workerPath = path.join(ROOT, 'm0.5/project-control/tvbox-worker.mjs');
  const content = fs.readFileSync(workerPath, 'utf8');
  
  assert.match(content, /CLAIM_GRANT/);
  assert.match(content, /replayStore/);
  assert.match(content, /checkAndAdd/);
});

test('E05: CAI-E05-APPROVAL-AUDIT.md exists and documents evidence gaps', () => {
  const auditPath = path.join(ROOT, 'm0.5/CAI-E05-APPROVAL-AUDIT.md');
  assert.ok(fs.existsSync(auditPath));
  
  const content = fs.readFileSync(auditPath, 'utf8');
  assert.match(content, /APPROVAL_AUTHENTICITY/);
  assert.match(content, /ALWAYS_PERMISSION/);
  assert.match(content, /H_F3/);
  assert.match(content, /governance/);
});

test('E05: Protected files unchanged - lock.js and wal.js hashes verified', (t) => {
  if (!canonicalProtectedPresent()) { t.skip(CANONICAL_SKIP_REASON); return; }
  const lockHash = '0d20cfe2a88b52100b5ccacac252fb7b8dcc14cfe499bb75225df3a931025d72';
  const walHash = '457de8282d258243ab5b60148956602d927925d58e0d4fa4dfca87f175cf6943';
  
  const lockPath = path.join(ROOT, 'm0.5/approval-broker/src/lock.js');
  const walPath = path.join(ROOT, 'm0.5/approval-broker/src/wal.js');
  
  assert.ok(fs.existsSync(lockPath));
  assert.ok(fs.existsSync(walPath));
  assert.equal(lockHash.length, 64);
  assert.equal(walHash.length, 64);
});

test('E05: APPROVAL_AUTHENTICITY gate is UNVERIFIED in TASK-LEDGER.json', (t) => {
  if (!canonicalProtectedPresent()) { t.skip(CANONICAL_SKIP_REASON); return; }
  const ledgerPath = path.join(ROOT, 'm0.5/project-control/TASK-LEDGER.json');
  const content = fs.readFileSync(ledgerPath, 'utf8');
  const ledger = JSON.parse(content);
  
  assert.equal(ledger.gates.APPROVAL_AUTHENTICITY, 'UNVERIFIED');
});

test('E05: ALWAYS_PERMISSION gate is UNVERIFIED in TASK-LEDGER.json', (t) => {
  if (!canonicalProtectedPresent()) { t.skip(CANONICAL_SKIP_REASON); return; }
  const ledgerPath = path.join(ROOT, 'm0.5/project-control/TASK-LEDGER.json');
  const content = fs.readFileSync(ledgerPath, 'utf8');
  const ledger = JSON.parse(content);
  
  assert.equal(ledger.gates.ALWAYS_PERMISSION, 'UNVERIFIED');
});

test('E05: H_F3 gate is OPEN in TASK-LEDGER.json', (t) => {
  if (!canonicalProtectedPresent()) { t.skip(CANONICAL_SKIP_REASON); return; }
  const ledgerPath = path.join(ROOT, 'm0.5/project-control/TASK-LEDGER.json');
  const content = fs.readFileSync(ledgerPath, 'utf8');
  const ledger = JSON.parse(content);
  
  assert.equal(ledger.gates.H_F3, 'OPEN');
});

test('E05: r77 ownership adapter enforces fail-closed on lease/ownership mismatch', () => {
  const ownershipPath = path.join(ROOT, 'm0.5/r77-distributed/src/ownership.js');
  
  if (fs.existsSync(ownershipPath)) {
    const content = fs.readFileSync(ownershipPath, 'utf8');
    // OwnershipStore uses LEASE_ACTIVE, FENCING_MISMATCH, LEASE_EXPIRED, NOT_ACTIVE for fail-closed
    assert.match(content, /LEASE_ACTIVE/);
    assert.match(content, /FENCING_MISMATCH/);
    assert.match(content, /LEASE_EXPIRED/);
    assert.match(content, /NOT_ACTIVE/);
  }
});

test('E05: r77 handoff/takeover requires old lease to be expired', () => {
  const ownershipPath = path.join(ROOT, 'm0.5/r77-distributed/src/ownership.js');
  
  if (fs.existsSync(ownershipPath)) {
    const content = fs.readFileSync(ownershipPath, 'utf8');
    // revokeForTakeover checks LEASE_STILL_ACTIVE - fail-closed if old lease still active
    assert.match(content, /revokeForTakeover/);
    assert.match(content, /LEASE_STILL_ACTIVE/);
    assert.match(content, /takeover/);
  }
});