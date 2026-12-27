import test from 'node:test';
import assert from 'node:assert/strict';
import { signBoardMessage, verifyBoardMessage } from '../board-transport.mjs';

test('sign/verify board message roundtrip', () => {
  const secret=Buffer.alloc(32,7);
  const env=signBoardMessage({type:'REPORT',taskId:'T1',payload:{status:'ok'},secret});
  const v=verifyBoardMessage(env,secret);
  assert.equal(v.ok,true);
  assert.equal(v.type,'REPORT');
  assert.equal(v.taskId,'T1');
});

test('tampered board message rejected', () => {
  const secret=Buffer.alloc(32,7);
  const env=signBoardMessage({type:'CLAIM_REQUEST',taskId:'T1',payload:{},secret});
  env.payload={evil:true};
  const v=verifyBoardMessage(env,secret);
  assert.equal(v.ok,false);
});
