// WS953: Doc truyen phan vai + ghi nho vi tri doc.
// Tach loi dan/thoai, gan giong nguoi dan + tung nhan vat, nho
// anh xa nhan vat->giong va vi tri doc theo tung truyen (hash noi dung).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { VIENEU_VOICES, VIENEU_SUGGESTED } from './product-vieneu-tts.mjs';

export const NARRATOR = 'Người dẫn';


export const STORY_SAMPLE = [
  'Chương 1: Buổi sáng ở Hà Nội. Trời vừa sáng, Lan mở cửa sổ và hít một hơi thật sâu.',
  'Lan nói: "Hôm nay mình sẽ thử đọc truyện phân vai bằng CAI, nghe xem có hay không nhé!"',
  '— Nghe hay đấy, nhưng nhớ đọc cả đoạn tiếng Anh này nữa — Minh cười đáp.',
  'Minh nói: "Hello everyone, today we test streaming voices, mixed with tiếng Việt trong cùng một câu."',
  'Người dẫn khép lại: CAI ghi nhớ vị trí đọc, tắt máy mở lại vẫn đọc tiếp đúng chỗ.',
].join('\n');

export function storyHash(text) {
  return crypto.createHash('sha256').update(String(text ?? '').replace(/\s+/g, ' ').trim()).digest('hex');
}

// Tach cau khong rot/trung, giu nguyen thu tu.
function splitSentences(text) {
  const out = [];
  for (const s of String(text).split(/(?<=[.!?…])\s+/)) if (s.trim()) out.push(s.trim());
  return out.length ? out : [String(text).trim()].filter(Boolean);
}

const NAME_RE = /^([\p{Lu}][\p{L} ]{0,28}?)\s*(?:nói|đáp|hỏi|kêu|thì thầm|cười|bảo|quát|gọi|trả lời)\s*[:：]\s*/u;
const NAME_AFTER_RE = /(?:^|[.!?…]\s*)([\p{Lu}][\p{L} ]{0,28}?)\s+(?:nói|đáp|hỏi|kêu|thì thầm|cười|bảo|quát|gọi|trả lời)\b/u;

// parseStoryCast: tra segments [{text,speaker,kind,voiceId,chapter,index}]
// va characters [{name,voiceId,lines}]. voiceMap nguoi dung sua duoc;
// nhan vat chua ro dung giong luan phien du phong, khong doan gioi tinh.
export function parseStoryCast(text, { narratorVoiceId = null, voiceMap = {}, voices = VIENEU_VOICES, suggested = VIENEU_SUGGESTED, speakerEdits = {} } = {}) {
  const validVoice = (id) => voices.some((v) => v.id === id);
  const narratorVoice = validVoice(narratorVoiceId) ? narratorVoiceId : (suggested.find(validVoice) ?? voices[0]?.id);
  const rawSegments = [];
  let chapter = 1;
  let lastSpeaker = null;
  const push = (t, speaker, kind, needsReview = false) => {
    const clean = String(t ?? '').trim();
    if (!clean) return;
    for (const s of splitSentences(clean)) rawSegments.push({ text: s, speaker, kind, chapter,
      speaker_source: needsReview ? 'guess' : 'rule', needs_review: needsReview });
  };
  for (const paraRaw of String(text ?? '').split(/\n+/)) {
    let para = paraRaw.trim();
    if (!para) continue;
    const ch = para.match(/^(?:chương|chapter|phần|hồi)\s+(\d+|[IVX]+)\b[:.\s-]*/i);
    if (ch) {
      const n = parseInt(ch[1], 10);
      if (Number.isFinite(n)) chapter = n;
      push(para, NARRATOR, 'chapter');
      continue;
    }
    // Gach dau dong thoai: — ... hoac - ...
    const dash = para.match(/^[—–-]\s+(.+)$/);
    if (dash) {
      let body = dash[1];
      let speaker = null;
      const after = body.match(/\s*[—–-]\s*([\p{Lu}][\p{L} ]{0,28}?)\s+(?:nói|đáp|hỏi|kêu|cười|bảo|trả lời)\b.*$/u);
      if (after) { speaker = after[1].trim(); body = body.slice(0, after.index).trim(); }
      push(body, speaker ?? lastSpeaker ?? 'Nhân vật 1', 'dialogue', !speaker);
      if (speaker) lastSpeaker = speaker;
      continue;
    }
    // Ten noi: "..." hoac Ten noi: ...
    const named = para.match(NAME_RE);
    if (named) {
      const speaker = named[1].trim();
      lastSpeaker = speaker;
      let rest = para.slice(named[0].length).trim();
      const quoted = rest.match(/^[“"«](.+?)[”"»]\s*(.*)$/s);
      if (quoted) { push(quoted[1], speaker, 'dialogue'); if (quoted[2]) push(quoted[2], NARRATOR, 'narration'); }
      else push(rest, speaker, 'dialogue');
      continue;
    }
    // Ngoac kep trong doan: dan + thoai + dan, ten gan thoai neu co.
    if (/[“"«]/.test(para)) {
      const parts = para.split(/([“"«][^”"»]+[”"»])/g).filter((p) => p.trim());
      for (const part of parts) {
        const q = part.match(/^[“"«](.+)[”"»]$/s);
        if (q) {
          push(q[1], lastSpeaker ?? 'Nhân vật 1', 'dialogue', !lastSpeaker);
        } else {
          const after = part.match(NAME_AFTER_RE);
          if (after) lastSpeaker = after[1].trim();
          push(part, NARRATOR, 'narration');
        }
      }
      continue;
    }
    push(para, NARRATOR, 'narration');
  }
  // Gan giong: nguoi dan rieng, nhan vat theo voiceMap hoac luan phien.
  const characters = new Map();
  let fallbackIdx = 0;
  const voiceFor = (name) => {
    if (name === NARRATOR) return narratorVoice;
    if (!characters.has(name)) {
      const mapped = voiceMap?.[name];
      const pool = [...suggested, ...voices.map((v) => v.id)].filter((id, i, a) => validVoice(id) && id !== narratorVoice && a.indexOf(id) === i);
      const voiceId = validVoice(mapped) ? mapped : pool[fallbackIdx++ % pool.length];
      characters.set(name, { name, voiceId, lines: 0 });
    }
    return characters.get(name).voiceId;
  };
  const segments = rawSegments.map((s, i) => {
    const edit = speakerEdits?.[i] ?? speakerEdits?.[String(i)];
    if (edit?.speaker) { s = { ...s, speaker: String(edit.speaker).slice(0, 60),
      speaker_source: 'manual', needs_review: false }; }
    const voiceId = voiceFor(s.speaker);
    if (s.speaker !== NARRATOR) characters.get(s.speaker).lines += 1;
    return { ...s, voiceId, index: i };
  });
  return {
    ok: segments.length > 0,
    hash: storyHash(text),
    narrator: { name: NARRATOR, voiceId: narratorVoice },
    characters: [...characters.values()],
    segments,
    notice: segments.length
      ? `Đã phân vai ${segments.length} đoạn, ${characters.size} nhân vật. Bạn sửa giọng từng nhân vật trước khi đọc.`
      : 'Chưa có truyện để phân vai. Dán truyện hoặc mở file txt rồi bấm Phân vai.',
  };
}

// --- Ghi nho vi tri doc theo tung truyen, luu ben (atomic write). ---
function positionsFile(dir) { return path.join(dir, 'story-positions.json'); }
export function loadStoryPositions(dir) {
  try { return JSON.parse(fs.readFileSync(positionsFile(dir), 'utf8')) ?? {}; } catch { return {}; }
}
export function saveStoryPosition(dir, pos) {
  if (!dir || !pos?.hash) return { ok: false, reason: 'NO_POSITION' };
  fs.mkdirSync(dir, { recursive: true });
  const all = loadStoryPositions(dir);
  all[pos.hash] = {
    hash: pos.hash, libraryId: pos.libraryId ?? all[pos.hash]?.libraryId ?? null,
    title: String(pos.title ?? '').slice(0, 120),
    chapter: pos.chapter ?? 1, segmentIndex: pos.segmentIndex ?? 0,
    segmentText: String(pos.segmentText ?? '').slice(0, 200),
    offsetSeconds: pos.offsetSeconds ?? 0, voiceMap: pos.voiceMap ?? {},
    totalSegments: pos.totalSegments ?? all[pos.hash]?.totalSegments ?? null,
    charsDone: pos.charsDone ?? all[pos.hash]?.charsDone ?? null,
    totalChars: pos.totalChars ?? all[pos.hash]?.totalChars ?? null,
    speakerEdits: pos.speakerEdits ?? all[pos.hash]?.speakerEdits ?? {},
    narratorVoiceId: pos.narratorVoiceId ?? null,
    updatedAt: new Date().toISOString(),
  };
  const tmp = `${positionsFile(dir)}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(all, null, 1));
  fs.renameSync(tmp, positionsFile(dir));
  return { ok: true, position: all[pos.hash] };
}
export function loadStoryPosition(dir, hash) {
  return loadStoryPositions(dir)[hash] ?? null;
}
// File doi noi dung: hash khac thi tim doan gan nhat theo text da luu,
// khong nhay sai cho; khong tim thay thi ve dau va bao ro.
export function resolveResumePosition(segments, saved, currentHash) {
  if (!saved || !segments?.length) return { segmentIndex: 0, exact: false, notice: null };
  if (saved.hash === currentHash) {
    const idx = Math.min(Math.max(0, saved.segmentIndex ?? 0), segments.length - 1);
    return { segmentIndex: idx, exact: true, chapter: segments[idx].chapter ?? saved.chapter ?? 1,
      notice: `Nghe tiếp từ chương ${segments[idx].chapter ?? saved.chapter ?? 1} đoạn ${idx + 1}` };
  }
  const needle = String(saved.segmentText ?? '').trim();
  if (needle) {
    const idx = segments.findIndex((s) => s.text.includes(needle.slice(0, 60)) || needle.includes(s.text.slice(0, 60)));
    if (idx >= 0) return { segmentIndex: idx, exact: false, chapter: segments[idx].chapter ?? 1,
      notice: `Truyện đã đổi nội dung, CAI tìm thấy đoạn gần nhất: chương ${segments[idx].chapter ?? 1} đoạn ${idx + 1}` };
  }
  // WS1026: cung so doan = cung cau truc sach, tin chi so da luu
  // du hash lech (vd doi cach ghi tep), khong bat nghe lai tu dau.
  if (saved.totalSegments === segments.length && Number.isFinite(saved.segmentIndex)) {
    const idx = Math.min(Math.max(0, saved.segmentIndex), segments.length - 1);
    if (idx > 0) return { segmentIndex: idx, exact: false, chapter: segments[idx].chapter ?? saved.chapter ?? 1,
      notice: `Nghe tiếp từ chương ${segments[idx].chapter ?? saved.chapter ?? 1} đoạn ${idx + 1}` };
  }
  return { segmentIndex: 0, exact: false, notice: 'Truyện đã đổi nội dung và không tìm thấy đoạn cũ, CAI đọc lại từ đầu.' };
}
