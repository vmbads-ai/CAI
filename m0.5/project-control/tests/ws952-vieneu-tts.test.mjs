import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { EventEmitter } from 'node:events';
import {
  VIENEU_PIN, VIENEU_VOICES, VIENEU_SUGGESTED, pickVieneuVoice,
  splitVieneuSegments, discoverVieneu, vieneuStatus, streamVieneuSpeech,
  downloadVieneuPack, deleteVieneuPack,
} from '../product-vieneu-tts.mjs';

test('ws952 ghim ban/SHA, 20 giong allowlist WS975C, 6 goi y can bang, clone tat', () => {
  assert.equal(VIENEU_PIN.version, 'v0.2.8');
  assert.equal(VIENEU_PIN.commit, 'ce1050160097a3ce7b9dddb4010910bd7901f3fb');
  assert.match(VIENEU_PIN.sha256, /^[0-9a-f]{64}$/);
  assert.equal(VIENEU_PIN.cloneDefaultOff, true);
  assert.equal(VIENEU_VOICES.length, 20);
  assert.equal(new Set(VIENEU_VOICES.map((v) => v.id)).size, 20);
  assert.equal(VIENEU_SUGGESTED.length, 6);
  const sug = VIENEU_SUGGESTED.map((id) => VIENEU_VOICES.find((v) => v.id === id));
  assert.deepEqual([...new Set(sug.map((v) => v.region))].sort(), ['bac', 'nam', 'trung']);
  assert.deepEqual([...new Set(sug.map((v) => v.gender))].sort(), ['female', 'male']);
  assert.equal(pickVieneuVoice({ region: 'trung', gender: 'female' }).id, 'ngoc_tran');
});

test('ws952 chia doan luan phien 2-3 giong khong rot/trung', () => {
  const segs = splitVieneuSegments('Doan mot. Doan hai. Doan ba. Doan bon.', ['minh_duc', 'quang_son', 'thuy_dung']);
  assert.equal(segs.length, 4);
  assert.deepEqual(segs.map((s) => s.voiceId), ['minh_duc', 'quang_son', 'thuy_dung', 'minh_duc']);
  assert.equal(segs.map((s) => s.text).join(' '), 'Doan mot. Doan hai. Doan ba. Doan bon.');
  assert.equal(splitVieneuSegments('Mot cau.', ['giong-la']).length, 1);
});

function fakeSpawn(calls) {
  return (bin, args, opts) => {
    calls.push({ bin, args, opts });
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.kill = () => child.emit('close', 143);
    setImmediate(() => {
      child.stdout.emit('data', Buffer.alloc(9600, 1));
      child.stdout.emit('data', Buffer.alloc(9600, 2));
      child.emit('close', 0);
    });
    return child;
  };
}

test('ws952 streaming chunk phat ngay, nhieu giong, khong clone', async () => {
  const calls = []; const chunks = [];
  const tools = { ready: true, bin: '/fake/vieneu', home: '/fake/home' };
  const r = await streamVieneuSpeech('Doan mot. Doan hai.', {
    voiceIds: ['minh_duc', 'thuy_dung'], tools, spawnFn: fakeSpawn(calls),
    onChunk: (b) => chunks.push(b.length),
  });
  assert.equal(r.ok, true);
  assert.equal(r.chunks, 4);
  assert.deepEqual(chunks, [9600, 9600, 9600, 9600]);
  assert.deepEqual(r.voicesUsed, ['minh_duc', 'thuy_dung']);
  assert.ok(r.firstAudioMs !== null);
  for (const c of calls) {
    assert.deepEqual(c.args.slice(0, 4), ['stream', '--raw-stdout', '--model', 'q8']);
    assert.ok(!c.args.includes('clone') && !c.args.includes('--with-clone'));
    assert.equal(c.opts.env.VIENEU_HOME, '/fake/home');
  }
});

test('ws952 chua tai/lỗi -> fallback giong cu, dung duoc', async () => {
  const no = await streamVieneuSpeech('Xin chao.', { tools: { ready: false } });
  assert.equal(no.ok, false); assert.equal(no.fallback, 'old-voice');
  const ac = new AbortController(); ac.abort();
  const stopped = await streamVieneuSpeech('Xin chao.', {
    tools: { ready: true, bin: '/fake/vieneu', home: '/fake' }, signal: ac.signal, spawnFn: fakeSpawn([]),
  });
  assert.equal(stopped.reason, 'STOPPED');
  const st = vieneuStatus({ home: '/khong-co', cwd: '/khong-co', env: {} });
  assert.equal(st.ready, false); assert.equal(st.offlineAfterDownload, true);
  assert.match(st.notice, /260 MB/);
});

test('ws952 tai goi kiem SHA, sai SHA thi bo; xoa chi dung thu muc goi', async () => {
  const bad = await downloadVieneuPack({
    home: fs.mkdtempSync('/tmp/cai-vieneu-test-'), env: {},
    fetchFn: async () => ({ ok: true, arrayBuffer: async () => new TextEncoder().encode('sai').buffer }),
  });
  assert.equal(bad.reason, 'SHA_MISMATCH');
  const home = fs.mkdtempSync('/tmp/cai-vieneu-test-');
  const del = deleteVieneuPack({ home, env: {} });
  assert.equal(del.ok, true);
  assert.equal(discoverVieneu({ home, cwd: home, env: {} }).ready, false);
});

test('ws952 monitor noi stream/download/delete + UX Sunny', () => {
  const mon = fs.readFileSync(new URL('../../../tools/cai-monitor/cai-monitor.mjs', import.meta.url), 'utf8');
  for (const needle of ['speak-stream', 'vieneu-download', 'vieneu-delete', 'Giọng đang dùng', 'Đổi giọng',
    'Nghe thử', 'Dùng giọng này', 'Đang dùng', 'Tải giọng đọc', 'Để sau', 'Xóa gói giọng',
    'Đổi giọng mỗi đoạn', 'Chỉ dùng một giọng', 'Tạm dừng', 'Nghe tiếp', 'Dừng đọc', 'Chậm', 'Nhanh',
    'caiVieneuSpeak', 'AudioContext']) {
    assert.ok(mon.includes(needle), needle);
  }
  const notices = fs.readFileSync(new URL('../../../THIRD-PARTY-NOTICES.md', import.meta.url), 'utf8');
  assert.match(notices, /VieNeu-TTS-Rust/);
  assert.match(notices, /Apache-2\.0/);
});
