import test from 'node:test';
import assert from 'node:assert/strict';
import { BOARD_MSG_VERSION, signBoardMessage, verifyBoardMessage } from '../board-transport.mjs';
test('G03: board protocol version constant exists and enforced', () => {
  assert.equal(BOARD_MSG_VERSION,'p0-board-msg-v1');
  const secret=Buffer.from('0123456789abcdef0123456789abcdef');
  const env=signBoardMessage({type:'REPORT',taskId:'T1',payload:{},secret});
  assert.equal(env.version,BOARD_MSG_VERSION);
  const bad={...env,version:'v0'}; bad.mac=env.mac;
  const v=verifyBoardMessage(bad,secret);
  assert.equal(v.ok,false);
  assert.equal(v.reason,'BAD_VERSION');
});
