import test from 'node:test';
import assert from 'node:assert/strict';
import { needsModelAnswer, converse } from '../product-personality.mjs';
import { runChatAnswer } from '../product-free-task.mjs';

test('ws1052 cau hoi don gian can model tra loi that', () => {
  assert.equal(needsModelAnswer('thủ đô của Việt Nam là gì'), true);
  assert.equal(needsModelAnswer('tại sao trời mưa?'), true);
  assert.equal(needsModelAnswer('xin chào'), false);
  assert.equal(needsModelAnswer('tôi buồn quá'), false);
  assert.equal(needsModelAnswer('đổi tên thành Mít'), false);
});
test('ws1052 chat tra loi that, khong cau mau xin loi', async () => {
  const r = await runChatAnswer({ text: 'thủ đô của Việt Nam là gì',
    runner: async () => ({ ok: true, text: 'Thủ đô của Việt Nam là Hà Nội.' }) });
  assert.equal(r.ok, true);
  assert.match(r.text, /Hà Nội/);
  assert.doesNotMatch(r.text, /xin lỗi|giao việc/i);
});
test('ws1052 loi model kem nguyen nhan va cach thu lai', async () => {
  const r = await runChatAnswer({ text: 'thủ đô của Việt Nam là gì',
    runner: async () => ({ ok: false, error: 'quota exceeded 429' }) });
  assert.equal(r.ok, false);
  assert.match(r.notice, /quota|hết lượt/i);
  assert.match(r.notice, /Gửi lại/);
});
test('ws1052 tra ve trong thi noi ro, khong xin loi chung', async () => {
  const r = await runChatAnswer({ text: 'thủ đô của Việt Nam là gì',
    runner: async () => ({ ok: true, text: '  ' }) });
  assert.equal(r.ok, false);
  assert.match(r.notice, /chưa trả lời được/);
});
