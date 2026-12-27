import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../../..');

const required = [
  'm0.5/project-control/tests/core-e2e.integration.test.mjs',
  'm0.5/project-control/tests/d07-final-parity.test.mjs',
  'm0.5/project-control/tests/b06-g05-conformance.test.mjs',
  'm0.5/project-control/tests/b11-conformance.test.mjs',
  'm0.5/project-control/tests/blk010-recovery.test.mjs',
  'm0.5/project-control/tests/phase1-autonomous-operation.test.mjs',
  'm0.5/r77-distributed/tests/c06-cross-package-vectors.test.mjs',
];
test('D10: conformance suite key files exist', () => {
  for (const f of required) assert.ok(fs.existsSync(path.resolve(repoRoot, f)), f);
});
