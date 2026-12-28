import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  VIENEU_PIN, VIENEU_VOICES, VIENEU_DISABLED_VOICES, VIENEU_CATALOG_VOICES,
  VIENEU_ALLOWLIST, VIENEU_SUGGESTED, pickVieneuVoice, splitVieneuSegments,
  vieneuStatus,
} from '../product-vieneu-tts.mjs';
import { parseStoryCast, STORY_SAMPLE } from '../product-story-cast.mjs';
import { VETTED_ENABLED, evaluate } from '../../../tools/cai-catalog-collector/src/collector.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const ALLOW20 = ['mai_anh','minh_duc','ngoc_huyen','ngoc_linh','pham_tuyen','quynh_anh','thanh_binh','truc_ly','xuan_vinh','doan_trang','ngoc_tran','quang_son','adam','kim_thanh','minh_triet','my_duyen','thai_son','thuy_dung','thuc_doan','duc_tri'];
const DISABLED13 = ['adam_bua','thien_minh','hai_dang','thien_tam_duc','huu_duc','quang_minh','quoc_tuan','tien_dat','bao_trang','ha_my','mai_chi','gia_huy','kim_oanh'];

test('ws975c allowlist 20 bat, 13 tat chua ro nguon goc, khong chong', () => {
  assert.deepEqual([...VIENEU_ALLOWLIST].sort(), [...ALLOW20].sort());
  assert.deepEqual(VIENEU_VOICES.map((v) => v.id).sort(), [...ALLOW20].sort());
  assert.deepEqual(VIENEU_DISABLED_VOICES.map((v) => v.id).sort(), [...DISABLED13].sort());
  assert.equal(VIENEU_CATALOG_VOICES.length, 33);
  for (const v of VIENEU_VOICES) { assert.equal(v.enabled, true); assert.equal(v.license, 'Apache-2.0'); }
  for (const v of VIENEU_DISABLED_VOICES) {
    assert.equal(v.enabled, false);
    assert.match(v.reason_vi, /Chưa rõ nguồn gốc\/giấy phép/);
  }
  for (const id of VIENEU_SUGGESTED) assert.ok(ALLOW20.includes(id), id);
  assert.ok(!VIENEU_SUGGESTED.includes('hai_dang') && !VIENEU_SUGGESTED.includes('gia_huy'));
});

test('ws975c giong tat khong chon duoc o picker/phan vai/chia doan, clone tat', () => {
  for (const id of DISABLED13) assert.notEqual(pickVieneuVoice({ voiceId: id }).id, id);
  const segs = splitVieneuSegments('Mot. Hai.', ['hai_dang', 'gia_huy']);
  assert.ok(segs.every((s) => ALLOW20.includes(s.voiceId)));
  const cast = parseStoryCast(STORY_SAMPLE, { narratorVoiceId: 'hai_dang', voiceMap: { Lan: 'gia_huy', Minh: 'kim_oanh' } });
  assert.ok(ALLOW20.includes(cast.narrator.voiceId));
  for (const c of cast.characters) assert.ok(ALLOW20.includes(c.voiceId), c.voiceId);
  assert.equal(VIENEU_PIN.cloneDefaultOff, true);
  const st = vieneuStatus({ home: '/khong-co', cwd: '/khong-co', env: {} });
  assert.equal(st.cloneDefaultOff, true);
  assert.equal(st.voices.length, 20);
  assert.equal(st.disabledVoices.length, 13);
});

test('ws975c collector trong repo, VETTED 17 khop enabled, timer canh bao han', () => {
  assert.deepEqual(VETTED_ENABLED.map((e) => e.id).sort(), [
    'ai-horde-anonymous','apertium','edge-tts','frankfurter','gtts','jina-reader',
    'kilo-anonymous','mymemory','nager-date','npm-registry','open-library','open-meteo',
    'ovh-anonymous','pollinations-image','pypi','vlmrun-ocr','wikimedia',
  ]);
  const c = evaluate([], new Date('2026-12-27T00:00:00Z'));
  assert.equal(c.entries.filter((e) => e.status === 'enabled').length, 11) // catalog ky hien tai 11; VETTED 17 cho lan ky lai WS1028;
  const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
  assert.match(read('tools/cai-catalog-collector/deploy/cai-catalog-collector.timer'), /OnUnitActiveSec=6h/);
  assert.match(read('tools/cai-catalog-collector/deploy/cai-catalog-expiry.service'), /CAI_CATALOG_WARN_DAYS=3/);
  assert.match(read('tools/cai-catalog-collector/deploy/cai-catalog-expiry.timer'), /OnCalendar=daily/);
  assert.match(read('docs/WS975C-EVIDENCE.md'), /2027-01-07/);
  assert.match(read('docs/user/DOCKER.md'), /Chưa build thử thật/);
  assert.match(read('docs/user/DOCKER.md'), /cai-docker-test\.sh/);
});
