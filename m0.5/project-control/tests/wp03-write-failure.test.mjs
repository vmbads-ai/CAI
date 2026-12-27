import test from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { FileReplayStore } from '../replay-store.mjs';

test('WP03: write failure fails closed (no ok:true)', () => {
  const d=fs.mkdtempSync(path.join(os.tmpdir(),'wp03wf-'));
  const f=path.join(d,'r.json');
  const s=new FileReplayStore(f);
  // make dir read-only to force save failure
  fs.chmodSync(d, 0o555);
  let threw=false;
  try { s.checkAndAdd('n1'); } catch(e){ threw=true; }
  try { fs.chmodSync(d, 0o755); } catch {}
  assert.equal(threw,true);
  // after restore, a fresh store should not show n1 as accepted
  const s2=new FileReplayStore(f);
  // file may not exist or may be partial; either not accepted or fail-closed
  const r=s2.checkAndAdd('n1');
  assert.equal(r.ok,true); // was never durably recorded
});
