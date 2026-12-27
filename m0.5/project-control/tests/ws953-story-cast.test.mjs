import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseStoryCast, STORY_SAMPLE, storyHash, saveStoryPosition, loadStoryPosition, resolveResumePosition, NARRATOR } from '../product-story-cast.mjs';

test('WS953 phan vai: dan, Ten noi, gach thoai, ngoac kep, chuong', () => {
  const r = parseStoryCast(STORY_SAMPLE, { narratorVoiceId: 'thuy_dung' });
  assert.equal(r.ok, true);
  assert.ok(r.segments.some((s) => s.kind === 'chapter' && s.chapter === 1));
  assert.ok(r.segments.some((s) => s.speaker === NARRATOR && s.voiceId === 'thuy_dung'));
  const names = r.characters.map((c) => c.name);
  assert.ok(names.includes('Lan') && names.includes('Minh'), names.join(','));
  const lan = r.segments.filter((s) => s.speaker === 'Lan');
  const minh = r.segments.filter((s) => s.speaker === 'Minh');
  assert.ok(lan.length && minh.length);
  assert.notEqual(lan[0].voiceId, minh[0].voiceId);
  // Khong rot chu: moi doan co text va voiceId hop le
  assert.ok(r.segments.every((s) => s.text && s.voiceId));
  // Hon hop Viet-Anh giu nguyen
  assert.ok(r.segments.some((s) => s.text.includes('Hello everyone')));
});

test('WS953 voiceMap nguoi dung sua duoc, nho theo truyen', () => {
  const r = parseStoryCast(STORY_SAMPLE, { voiceMap: { Lan: 'truc_ly', Minh: 'minh_duc' } });
  assert.equal(r.characters.find((c) => c.name === 'Lan').voiceId, 'truc_ly');
  assert.equal(r.characters.find((c) => c.name === 'Minh').voiceId, 'minh_duc');
});

test('WS953 ghi nho vi tri: luu ben, restart doc lai, doi noi dung tim doan gan nhat', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cai-story-'));
  const r = parseStoryCast(STORY_SAMPLE);
  const seg = r.segments[3];
  const saved = saveStoryPosition(dir, { hash: r.hash, title: 'Mau', chapter: seg.chapter, segmentIndex: 3, segmentText: seg.text, offsetSeconds: 2.5, voiceMap: { Lan: 'truc_ly' } });
  assert.equal(saved.ok, true);
  // Mo phong restart: doc lai tu dia
  const loaded = loadStoryPosition(dir, r.hash);
  assert.equal(loaded.segmentIndex, 3);
  assert.equal(loaded.voiceMap.Lan, 'truc_ly');
  const resume = resolveResumePosition(r.segments, loaded, r.hash);
  assert.equal(resume.segmentIndex, 3);
  assert.match(resume.notice, /Nghe tiếp từ chương 1 đoạn 4/);
  // File doi noi dung: hash khac, tim doan gan nhat theo text
  const changed = parseStoryCast('Chương 1: Mở đầu mới hoàn toàn khác.\n' + STORY_SAMPLE);
  const resume2 = resolveResumePosition(changed.segments, loaded, changed.hash);
  assert.ok(resume2.segmentIndex > 0);
  assert.match(resume2.notice, /gần nhất/);
  // Khong tim thay: ve dau, bao ro
  const other = parseStoryCast('Một truyện khác hẳn, không liên quan gì cả.');
  const resume3 = resolveResumePosition(other.segments, loaded, other.hash);
  assert.equal(resume3.segmentIndex, 0);
  assert.match(resume3.notice, /đọc lại từ đầu/);
  fs.rmSync(dir, { recursive: true, force: true });
});
