import test from 'node:test'; import assert from 'node:assert/strict';
import { generateSprintReport } from '../sprint-report.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
test('J07: sprint report generator returns counts and NO_GO status', () => {
  const r=generateSprintReport({root:ROOT});
  assert.equal(r.project_completed,'NO');
  assert.equal(r.production_readiness,'NO_GO');
  assert.ok(r.candidate_counts && typeof r.candidate_counts === 'object');
});
