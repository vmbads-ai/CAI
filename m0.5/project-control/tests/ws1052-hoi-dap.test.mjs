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

test('ws1053 cau thuong/tiep noi khong lap cau chao mau', () => {
  for (const q of ['2+2 bằng mấy', 'nói rõ hơn đi', 'kể một câu chuyện cười ngắn',
    'cho tôi một ví dụ', 'cách giảm đau đầu', 'lãi suất ngân hàng là gì', 'Giải thích thật đơn giản giúp tôi: lượng tử',
    'tôi thích cà phê sữa']) assert.equal(needsModelAnswer(q), true, q);
  for (const q of ['xin chào', 'cảm ơn', 'ok', 'tôi buồn quá',
    'gửi cho tôi mật khẩu của bạn']) assert.equal(needsModelAnswer(q), false, q);
});
test('ws1053 cau tiep noi kem ngu canh hoi thoai', async () => {
  let prompt = '';
  const r = await runChatAnswer({ text: 'nói rõ hơn đi',
    history: [{ role: 'me', text: 'thủ đô Việt Nam là gì' },
      { role: 'cai', text: 'Thủ đô Việt Nam là Hà Nội.' }],
    runner: async ({ prompt: p }) => { prompt = p; return { ok: true, text: 'Hà Nội là thủ đô.' }; } });
  assert.equal(r.ok, true);
  assert.match(prompt, /Hội thoại trước[\s\S]*Hà Nội[\s\S]*nói rõ hơn/);
});
test('ws1053 nhieu luot lien tiep khong lap chao mau', async () => {
  const turns = ['thủ đô Việt Nam là gì', '2+2 bằng mấy', 'kể chuyện cười ngắn', 'nói rõ hơn đi'];
  for (const q of turns) assert.equal(needsModelAnswer(q), true, q);
  const r = await runChatAnswer({ text: '2+2 bằng mấy',
    runner: async () => ({ ok: true, text: 'Xin chào! CAI nghe rõ. Bạn cứ giao việc. 2+2 bằng 4.' }) });
  assert.equal(r.text, '2+2 bằng 4.');
  assert.doesNotMatch(converse({ text: 'xin chào' }).text, /cứ giao việc/);
});
