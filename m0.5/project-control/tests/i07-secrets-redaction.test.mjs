import test from 'node:test';
import assert from 'node:assert/strict';
import { parseResult } from '../cai-runner.mjs';

test('I07: redacts secrets in stdout/stderr', () => {
  const stdout = JSON.stringify({type:'text',sessionID:'s',part:{type:'text',text:'STATUS: FAILED\nEVIDENCE: none\nNOTES: api_key=abc123secret Bearer tokentokentoken sk-ABCDEFGHIJKLMNOPQRSTUVWXYZ'}});
  const r = parseResult(stdout,'ghp_abcdefghijklmnopqrstuvwxyz123456');
  assert.doesNotMatch(r.raw,/abc123secret/);
  assert.doesNotMatch(r.raw,/sk-[A-Za-z0-9_-]{8,}/);
  assert.doesNotMatch(r.raw,/ghp_[A-Za-z0-9]{8,}/);
  assert.match(r.raw,/REDACTED/);
});

test('I07: preserves diagnostic context', () => {
  const stdout = JSON.stringify({type:'text',sessionID:'s',part:{type:'text',text:'STATUS: COMPLETED\nEVIDENCE: file.txt\nNOTES: all good'}});
  const r = parseResult(stdout,'');
  assert.equal(r.status,'COMPLETED');
  assert.match(r.raw,/all good/);
});
