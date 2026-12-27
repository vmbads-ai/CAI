// WS956: giu 3 bo doc offline, ViVut mac dinh, bo Piper/ZeroTTS.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { TTS_ENGINES, DEFAULT_TTS_ENGINE, TTS_FALLBACK_ORDER, pickEngineVoice, ttsEnginesStatus, streamTtsSpeech } from '../product-tts-engines.mjs';
import { parseStoryCast } from '../product-story-cast.mjs';

test('chi 3 engine, vivut mac dinh dau tien', () => {
  assert.deepEqual(Object.keys(TTS_ENGINES).sort(), ['donglao', 'vieneu', 'vivut']);
  assert.equal(DEFAULT_TTS_ENGINE, 'vivut');
  assert.deepEqual([...TTS_FALLBACK_ORDER], ['vivut', 'donglao', 'vieneu']);
  assert.equal(TTS_ENGINES.vivut.isDefault, true);
  assert.match(TTS_ENGINES.vivut.note, /Chưa có giọng Trung/);
  assert.match(TTS_ENGINES.vivut.note, /tiếng Anh đọc gần âm/);
});

test('vivut vai Trung dung giong du phong cung gioi tinh', () => {
  assert.equal(pickEngineVoice('vivut', { region: 'trung', gender: 'female' }).id, 'mai-anh');
  assert.equal(pickEngineVoice('vivut', { region: 'trung', gender: 'male' }).id, 'duc-tri');
  assert.equal(pickEngineVoice('donglao', { region: 'trung', gender: 'female' }).id, 'ha-ly');
});

test('status mac dinh vivut, khong piper/zerotts', () => {
  const s = ttsEnginesStatus({ home: '/nonexistent-home', env: {}, cwd: '/nonexistent' });
  assert.equal(s.defaultEngine, 'vivut');
  assert.deepEqual(s.engines.map((e) => e.id), ['vivut', 'donglao', 'vieneu']);
  assert.equal(s.engines[0].ready, false);
});

test('phan vai theo giong vivut', () => {
  const e = TTS_ENGINES.vivut;
  const r = parseStoryCast('Chương 1. Trời sáng.\nLan nói: "Chào bạn!"\n— Ừ, chào Lan — Minh đáp.',
    { voices: e.voices, suggested: e.suggested });
  assert.ok(r.segments.length >= 3);
  for (const seg of r.segments) assert.ok(e.voices.some((v) => v.id === seg.voiceId), seg.voiceId);
});

test('chua tai goi nao thi bao ro, khong doc gia', async () => {
  const r = await streamTtsSpeech('Xin chào.', { env: { HOME: '/nonexistent-home' } });
  assert.equal(r.ok, false);
  assert.equal(r.requestedEngine, 'vivut');
});

test('monitor UI chon bo doc mac dinh vivut, khong con Piper', () => {
  const src = fs.readFileSync(new URL('../../../tools/cai-monitor/cai-monitor.mjs', import.meta.url), 'utf8');
  assert.match(src, /Nhanh nhẹ \(ViVút\) — mặc định/);
  assert.match(src, /Cân bằng \(DongLao\)/);
  assert.match(src, /Giọng ba miền \(VieNeu\)/);
  assert.doesNotMatch(src, /value=piper/);
  assert.doesNotMatch(src, /zerotts/i);
});
