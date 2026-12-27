import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

/**
 * A08: Acceptance matrix and dependency graph verification test
 */

const ROOT = process.cwd();

test('A08: ACCEPTANCE-MATRIX.md and DEPENDENCY-GRAPH.md exist and are up to date', () => {
  const matrixPath = path.join(ROOT, 'm0.5/project-control/ACCEPTANCE-MATRIX.md');
  const graphPath = path.join(ROOT, 'm0.5/project-control/DEPENDENCY-GRAPH.md');
  
  assert.ok(fs.existsSync(matrixPath), 'ACCEPTANCE-MATRIX.md should exist');
  assert.ok(fs.existsSync(graphPath), 'DEPENDENCY-GRAPH.md should exist');
  
  const matrixContent = fs.readFileSync(matrixPath, 'utf8');
  assert.match(matrixContent, /STATE_LOCK/);
  assert.match(matrixContent, /TVBox ingress parity/);
  assert.match(matrixContent, /Regression/);
  assert.match(matrixContent, /Protected hashes/);
  
  const graphContent = fs.readFileSync(graphPath, 'utf8');
  assert.match(graphContent, /Wave 0/);
  assert.match(graphContent, /Wave 1/);
  assert.match(graphContent, /Critical path/);
});

test('A08: CAI candidate registry has status and acceptance tracking', () => {
  const candidatesPath = path.join(ROOT, 'm0.5/CAI-VALIDATED-CANDIDATES.json');
  assert.ok(fs.existsSync(candidatesPath));
  
  const registry = JSON.parse(fs.readFileSync(candidatesPath, 'utf8'));
  assert.ok(Array.isArray(registry.items));
  assert.ok(registry.counts);
  assert.equal(registry.items.find(i => i.task_id === 'A08').validated, 'WORKSPACE_EVIDENCE_CREATED');
  assert.equal(registry.items.find(i => i.task_id === 'B02').validated, 'WORKSPACE_EVIDENCE_CREATED');
  assert.equal(registry.items.find(i => i.task_id === 'B07').validated, 'WORKSPACE_EVIDENCE_CREATED');
});
