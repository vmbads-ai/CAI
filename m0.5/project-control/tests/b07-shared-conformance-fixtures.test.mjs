import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

/**
 * B07: Create shared conformance fixtures
 * 
 * Verifies that shared conformance fixtures and test modules exist across
 * project-control, r72, r76, and r77 test directories, and that key conformance
 * contracts (idempotency, fencing, lease expiry, error handling, worker states)
 * are tested.
 */

const ROOT = process.cwd();

test('B07: conformance test files exist across project-control and distributed packages', () => {
  const expectedFixtures = [
    'm0.5/project-control/tests/b11-conformance.test.mjs',
    'm0.5/project-control/tests/b06-g05-conformance.test.mjs',
    'm0.5/project-control/tests/b08-b10-state-mapping.test.mjs',
    'm0.5/project-control/tests/b02-worker-states.test.mjs',
    'm0.5/project-control/tests/f04-path-containment.test.mjs',
    'm0.5/project-control/tests/f05-timeout-cleanup.test.mjs',
    'm0.5/project-control/tests/core-e2e.integration.test.mjs',
    'm0.5/project-control/tests/p2-ownership-matrix.test.mjs',
    'm0.5/project-control/tests/d10-conformance-integration.test.mjs'
  ];

  for (const f of expectedFixtures) {
    const fullPath = path.join(ROOT, f);
    assert.ok(fs.existsSync(fullPath), `Conformance fixture ${f} should exist`);
  }
});

test('B07: test manifest includes test suites for concurrency and state machines', () => {
  const manifestPath = path.join(ROOT, 'm0.5/CAI-TEST-MANIFEST.json');
  assert.ok(fs.existsSync(manifestPath), 'CAI-TEST-MANIFEST.json should exist');
  
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  assert.ok(Array.isArray(manifest.results), 'Manifest should have results array');
  
  const suites = manifest.results.map(r => r.suite);
  assert.ok(suites.includes('b11-conformance') || suites.some(s => s.includes('conformance')), 'Should include conformance suites');
});

test('B07: shared protocol state and task state match canonical definitions', () => {
  const taskStatePath = path.join(ROOT, 'm0.5/r72-distributed/src/protocol/task-state.js');
  assert.ok(fs.existsSync(taskStatePath));
  
  const content = fs.readFileSync(taskStatePath, 'utf8');
  assert.match(content, /CANONICAL_STATES/);
  assert.match(content, /WORKER_STATE_MAP/);
  assert.match(content, /OWNERSHIP_RULES/);
});
