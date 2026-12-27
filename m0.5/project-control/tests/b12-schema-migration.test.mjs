import { canonicalProtectedPresent, CANONICAL_SKIP_REASON, brokerEnvAvailable, BROKER_ENV_SKIP_REASON } from './helpers/ws608-protected-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { TaskBoard, migrateLedgerV1ToV2, normalizeBoardState, validateBoard } from '../task-board.mjs';

/**
 * B12: Schema/version compatibility and migration note
 * 
 * Validates that TaskBoard v2 schema migration works correctly,
 * TASK-LEDGER.json v1 is protected, and migration notes are recorded.
 */

const ROOT = process.cwd();

test('B12: TaskBoard has migrateIfNeeded method', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'b12-'));
  const p = path.join(d, 'TASK-LEDGER.json');
  fs.writeFileSync(p, JSON.stringify({schema: 'cai-task-board-v2', version: '2.0.0', updatedAt: new Date().toISOString(), tasks: []}, null, 2));
  const b = new TaskBoard(p);
  const result = b.migrateIfNeeded();
  assert.equal(result.migrated, false);
  assert.ok(result.ledger);
});

test('B12: migrateLedgerV1ToV2 upgrades v1 ledger to v2', () => {
  const v1 = {
    schema: 'cai-task-board-v1',
    version: '1.0.0',
    updatedAt: new Date().toISOString(),
    tasks: [{
      id: 'T1',
      title: 'Test task',
      state: 'NOT_STARTED',
      priority: 'P1',
      dependencies: []
    }]
  };
  
  const v2 = migrateLedgerV1ToV2(v1);
  
  assert.equal(v2.schema, 'cai-task-board-v2');
  assert.equal(v2.version, '2.0.0');
  assert.ok(v2.updatedAt);
  assert.ok(Array.isArray(v2.migration_notes));
  assert.equal(v2.tasks.length, 1);
  assert.equal(v2.tasks[0].task_id, 'T1');
  assert.equal(v2.tasks[0].description, 'Test task');
  assert.equal(v2.tasks[0].work_package, 'UNKNOWN');
  assert.equal(v2.tasks[0].state, 'READY'); // NOT_STARTED -> READY
  assert.equal(v2.tasks[0].legacy_state, 'NOT_STARTED');
});

test('B12: migrateLedgerV1ToV2 normalizes DONE/COMPLETED to VERIFIED (not DONE_VERIFIED)', () => {
  // DONE without evidence -> VERIFIED (not DONE_VERIFIED)
  // Per normalizeBoardState: DONE/COMPLETED/COMPLETE -> VERIFIED
  const v1 = {
    schema: 'cai-task-board-v1',
    version: '1.0.0',
    updatedAt: new Date().toISOString(),
    tasks: [{
      id: 'T1',
      title: 'Test task',
      state: 'DONE',
      priority: 'P1',
      dependencies: [],
      evidence: [],
      tests: []
    }]
  };
  
  const v2 = migrateLedgerV1ToV2(v1);
  assert.equal(v2.tasks[0].state, 'VERIFIED');
  // No ELEVATION_BLOCKED because DONE maps to VERIFIED, not DONE_VERIFIED
});

test('B12: migrateLedgerV1ToV2 maps COMPLETED to VERIFIED without evidence', () => {
  // COMPLETED -> VERIFIED via normalizeBoardState (not DONE_VERIFIED)
  // VERIFYING is only used when normalized would be DONE_VERIFIED but no evidence
  const v1 = {
    schema: 'cai-task-board-v1',
    version: '1.0.0',
    updatedAt: new Date().toISOString(),
    tasks: [{
      id: 'T1',
      title: 'Test task',
      state: 'COMPLETED',
      priority: 'P1',
      dependencies: [],
      evidence: [],
      tests: []
    }]
  };
  
  const v2 = migrateLedgerV1ToV2(v1);
  assert.equal(v2.tasks[0].state, 'VERIFIED');
});

test('B12: migrateLedgerV1ToV2 allows DONE_VERIFIED with evidence', () => {
  const v1 = {
    schema: 'cai-task-board-v1',
    version: '1.0.0',
    updatedAt: new Date().toISOString(),
    tasks: [{
      id: 'T1',
      title: 'Test task',
      state: 'COMPLETED',
      priority: 'P1',
      dependencies: [],
      evidence: ['evidence1'],
      tests: []
    }]
  };
  
  const v2 = migrateLedgerV1ToV2(v1);
  assert.equal(v2.tasks[0].state, 'VERIFIED');
});

test('B12: migrateLedgerV1ToV2 flags DONE_VERIFIED without evidence in v1', () => {
  const v1 = {
    schema: 'cai-task-board-v1',
    version: '1.0.0',
    updatedAt: new Date().toISOString(),
    tasks: [{
      id: 'T1',
      title: 'Test task',
      state: 'DONE_VERIFIED',
      priority: 'P1',
      dependencies: [],
      evidence: [],
      tests: []
    }]
  };
  
  const v2 = migrateLedgerV1ToV2(v1);
  assert.equal(v2.tasks[0].state, 'DONE_VERIFIED');
  assert.ok(v2.migration_notes.some(n => n.type === 'DONE_VERIFIED_UNVERIFIED'));
});

test('B12: normalizeBoardState maps legacy states correctly', () => {
  assert.equal(normalizeBoardState('NOT_STARTED'), 'READY');
  assert.equal(normalizeBoardState('PENDING'), 'READY');
  assert.equal(normalizeBoardState('IN_PROGRESS'), 'RUNNING');
  assert.equal(normalizeBoardState('DONE'), 'VERIFIED');
  assert.equal(normalizeBoardState('COMPLETE'), 'VERIFIED');
  assert.equal(normalizeBoardState('COMPLETED'), 'VERIFIED');
  assert.equal(normalizeBoardState('READY'), 'READY');
  assert.equal(normalizeBoardState('RUNNING'), 'RUNNING');
  assert.equal(normalizeBoardState('VERIFIED'), 'VERIFIED');
  assert.equal(normalizeBoardState('DONE_VERIFIED'), 'DONE_VERIFIED');
  assert.equal(normalizeBoardState('UNKNOWN_STATE'), 'UNKNOWN'); // WS759: unknown -> UNKNOWN fail-closed
});

test('B12: validateBoard validates schema and tasks', () => {
  const valid = {
    schema: 'cai-task-board-v2',
    version: '2.0.0',
    updatedAt: new Date().toISOString(),
    tasks: [{
      task_id: 'T1',
      state: 'READY',
      priority: 'P1',
      dependencies: [],
      evidence: [],
      tests: [],
      outputs: []
    }]
  };
  
  const result = validateBoard(valid);
  assert.equal(result.ok, true);
});

test('B12: validateBoard rejects invalid state', () => {
  const invalid = {
    schema: 'cai-task-board-v2',
    version: '2.0.0',
    updatedAt: new Date().toISOString(),
    tasks: [{
      task_id: 'T1',
      state: 'INVALID_STATE',
      priority: 'P1',
      dependencies: [],
      evidence: [],
      tests: [],
      outputs: []
    }]
  };
  
  const result = validateBoard(invalid);
  assert.equal(result.ok, false);
  assert.ok(result.errors.some(e => e.includes('bad state')));
});

test('B12: validateBoard rejects duplicate task_id', () => {
  const invalid = {
    schema: 'cai-task-board-v2',
    version: '2.0.0',
    updatedAt: new Date().toISOString(),
    tasks: [
      { task_id: 'T1', state: 'READY', priority: 'P1', dependencies: [], evidence: [], tests: [], outputs: [] },
      { task_id: 'T1', state: 'READY', priority: 'P1', dependencies: [], evidence: [], tests: [], outputs: [] }
    ]
  };
  
  const result = validateBoard(invalid);
  assert.equal(result.ok, false);
  assert.ok(result.errors.some(e => e.includes('duplicate task_id')));
});

test('B12: validateBoard rejects missing dependency', () => {
  const invalid = {
    schema: 'cai-task-board-v2',
    version: '2.0.0',
    updatedAt: new Date().toISOString(),
    tasks: [{
      task_id: 'T1',
      state: 'READY',
      priority: 'P1',
      dependencies: ['T2'], // T2 doesn't exist
      evidence: [],
      tests: [],
      outputs: []
    }]
  };
  
  const result = validateBoard(invalid);
  assert.equal(result.ok, false);
  assert.ok(result.errors.some(e => e.includes('missing dep')));
});

test('B12: TASK-LEDGER.json is protected (governance-controlled)', (t) => {
  if (!canonicalProtectedPresent()) { t.skip(CANONICAL_SKIP_REASON); return; }
  const ledgerPath = path.join(ROOT, 'm0.5/project-control/TASK-LEDGER.json');
  assert.ok(fs.existsSync(ledgerPath));
  
  const ledger = JSON.parse(fs.readFileSync(ledgerPath, 'utf8'));
  // Canonical ledger is protected - has protected_hashes and governance gates
  assert.ok(ledger.protected_hashes);
  assert.ok(ledger.protected_hashes['approval-broker/src/lock.js']);
  assert.ok(ledger.protected_hashes['approval-broker/src/wal.js']);
  assert.ok(ledger.gates);
  assert.equal(ledger.workspace, '/home/user/linux-setup/m0.5');
});

test('B12: migration creates backup of v1 ledger', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'b12-backup-'));
  const p = path.join(d, 'TASK-LEDGER.json');
  
  const v1 = {
    schema: 'cai-task-board-v1',
    version: '1.0.0',
    updatedAt: new Date().toISOString(),
    tasks: [{ id: 'T1', title: 'Test', state: 'NOT_STARTED', priority: 'P1', dependencies: [] }]
  };
  fs.writeFileSync(p, JSON.stringify(v1, null, 2));
  
  const b = new TaskBoard(p);
  const result = b.migrateIfNeeded();
  
  assert.equal(result.migrated, true);
  assert.ok(result.backup);
  assert.ok(fs.existsSync(result.backup));
  assert.match(result.backup, /\.bak\.v1\.\d+/);
  
  // Backup should contain original v1
  const backupContent = JSON.parse(fs.readFileSync(result.backup, 'utf8'));
  assert.equal(backupContent.schema, 'cai-task-board-v1');
  
  // Ledger should now be v2
  const ledger = b.load();
  assert.equal(ledger.schema, 'cai-task-board-v2');
});

test('B12: migration preserves unknown top-level fields', () => {
  const v1 = {
    schema: 'cai-task-board-v1',
    version: '1.0.0',
    updatedAt: new Date().toISOString(),
    custom_field: 'preserved',
    tasks: [{ id: 'T1', title: 'Test', state: 'NOT_STARTED', priority: 'P1', dependencies: [] }]
  };
  
  const v2 = migrateLedgerV1ToV2(v1);
  assert.equal(v2.custom_field, 'preserved');
});

test('B12: migration preserves unknown task fields', () => {
  const v1 = {
    schema: 'cai-task-board-v1',
    version: '1.0.0',
    updatedAt: new Date().toISOString(),
    tasks: [{ id: 'T1', title: 'Test', state: 'NOT_STARTED', priority: 'P1', dependencies: [], custom_task_field: 'preserved' }]
  };
  
  const v2 = migrateLedgerV1ToV2(v1);
  assert.equal(v2.tasks[0].custom_task_field, 'preserved');
});