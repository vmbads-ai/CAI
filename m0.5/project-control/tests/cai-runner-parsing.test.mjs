import test from 'node:test';
import assert from 'node:assert/strict';
import { parseOpenCodeJsonOutput, parseResult, classifyRunResult } from '../cai-runner.mjs';

test('parseOpenCodeJsonOutput extracts sessionID, text, finishReason', () => {
  const stdout = [
    JSON.stringify({type:'step_start',sessionID:'ses_1',part:{type:'step-start'}}),
    JSON.stringify({type:'text',sessionID:'ses_1',part:{type:'text',text:'STATUS: COMPLETED\nEVIDENCE: foo\nNOTES: ok'}}),
    JSON.stringify({type:'step_finish',sessionID:'ses_1',part:{type:'step-finish',reason:'stop'}}),
  ].join('\n');
  const p = parseOpenCodeJsonOutput(stdout);
  assert.equal(p.sessionID,'ses_1');
  assert.match(p.text,/STATUS: COMPLETED/);
  assert.equal(p.finishReason,'stop');
});

test('parseResult prefers structured status', () => {
  const stdout = JSON.stringify({type:'text',sessionID:'s',part:{type:'text',text:'STATUS: BLOCKED\nEVIDENCE: none\nNOTES: missing dep'}});
  const r = parseResult(stdout,'');
  assert.equal(r.status,'BLOCKED');
  assert.equal(r.sessionID,'s');
});

test('classifyRunResult distinguishes turn end vs process exit', () => {
  const natural = classifyRunResult({exitCode:0, signal:null, timedOut:false, parsed:{status:'COMPLETED', finishReason:'stop'}});
  assert.equal(natural.type,'MODEL_STATUS');
  const unparseable = classifyRunResult({exitCode:0, signal:null, timedOut:false, parsed:{status:null, finishReason:'stop'}});
  assert.equal(unparseable.type,'MODEL_NATURAL_TURN_END_UNPARSEABLE');
  const crash = classifyRunResult({exitCode:1, signal:null, timedOut:false, parsed:{status:null}});
  assert.equal(crash.type,'PROCESS_EXIT');
  const sig = classifyRunResult({exitCode:null, signal:'SIGKILL', timedOut:false, parsed:{}});
  assert.equal(sig.type,'PROCESS_SIGNAL');
  const to = classifyRunResult({exitCode:null, signal:null, timedOut:true, parsed:{}});
  assert.equal(to.type,'TIMEOUT');
});
