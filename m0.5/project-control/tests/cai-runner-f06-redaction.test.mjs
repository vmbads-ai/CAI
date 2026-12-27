import test from 'node:test';
import assert from 'node:assert/strict';
import { parseResult } from '../cai-runner.mjs';

test('F06: parseResult redacts obvious secret patterns and caps raw', () => {
  const stdout = JSON.stringify({type:'text',sessionID:'s',part:{type:'text',text:'STATUS: COMPLETED\nEVIDENCE: ok\nNOTES: sk-abcdefghijklmnopqrstuvwxyz api_key=supersecret Bearer abcdefghijklmnop'}});
  const r = parseResult(stdout,'');
  assert.equal(r.status,'COMPLETED');
  assert.doesNotMatch(r.raw,/sk-[A-Za-z0-9_-]{8,}/);
  assert.match(r.raw,/REDACTED/);
  assert.ok(r.raw.length <= 4000);
});
