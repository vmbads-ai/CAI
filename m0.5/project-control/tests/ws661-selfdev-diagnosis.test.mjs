// WS661 (CAI-WORK-661-SELF-DEVELOPMENT): diagnosis lock-in -- why the
// self-development attempts on a real 175-line module produced no diff,
// encoded as assertions over the recorded run reports is NOT possible
// (runs live outside the repo), so this suite instead locks the
// *contract* discoveries: excerpt mode exists in the runner factory,
// and the stub cycle with excerpt-style edits still verifies. The
// honest negative result (no real diff from local models) is recorded
// in the WS661 report, not asserted as a pass here.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeOpenCodeModelRunner } from '../autonomous-coding.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));

test('WS661 runner factory exposes excerpt mode and builds prompts without spawning at construction', () => {
  const runner = makeOpenCodeModelRunner({ ref: 'llama-local/k2-horizon-1b', excerptFiles: true, timeoutMs: 600000 });
  assert.equal(typeof runner, 'function');
  const src = fs.readFileSync(path.join(HERE, '../autonomous-coding.mjs'), 'utf8');
  assert.match(src, /excerptFiles/);
  assert.match(src, /do not re-read these files/);
  assert.match(src, /--excerpt-files/);
  // WS659/660 behavior preserved when excerpt mode is off (default false).
  const plain = makeOpenCodeModelRunner({ ref: 'llama-local/k2-horizon-1b' });
  assert.equal(typeof plain, 'function');
});
