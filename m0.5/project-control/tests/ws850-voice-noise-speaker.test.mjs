// WS850: loc tieng on + giong chu may + chong nghe nham.
// Am thanh tong hop tat dinh, khong can cong cu giong that tren CI.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  analyzeVoiceAudio, deleteSpeakerProfile, encodeWavPcm16,
  enrollSpeakerProfile, isolateOwnerSpeech, loadSpeakerProfile,
  parseWavPcm, saveSpeakerProfile, speakerScore,
  suppressNoiseSamples, voiceGateDecision,
} from "../product-voice-native.mjs";
import { createMonitorServer } from "../../../tools/cai-monitor/cai-monitor.mjs";

function toneWav(freq, sec = 1.2, { noiseAmp = 0, seed = 3 } = {}) {
  const rate = 16000; const n = Math.round(rate * sec);
  const samples = new Float32Array(n + rate / 2);
  let state = seed; let pink = 0;
  for (let i = 0; i < samples.length; i++) {
    state = (state * 1103515245 + 12345) % 2147483648;
    pink = 0.98 * pink + 0.02 * (state / 1073741824 - 1) * 8;
    const inTone = i > rate / 4 && i < rate / 4 + n;
    const t = i / rate;
    const env = inTone ? Math.min(1, (i - rate / 4) / 800, (rate / 4 + n - i) / 800) : 0;
    samples[i] = env * 0.45 * (Math.sin(2 * Math.PI * freq * t)
      + 0.5 * Math.sin(2 * Math.PI * freq * 2.7 * t)
      + 0.25 * Math.sin(2 * Math.PI * freq * 4.1 * t)) + pink * noiseAmp;
  }
  return encodeWavPcm16(samples);
}
function concat(wavs, gapSec = 0.4) {
  const parts = [];
  for (const w of wavs) {
    if (parts.length) parts.push(new Float32Array(16000 * gapSec));
    parts.push(parseWavPcm(w).samples);
  }
  const total = parts.reduce((s, p) => s + p.length, 0);
  const joined = new Float32Array(total);
  let off = 0;
  for (const p of parts) { joined.set(p, off); off += p.length; }
  return encodeWavPcm16(joined);
}

test("ws850: loc on tru pho cai thien SNR do duoc", () => {
  const noisy = parseWavPcm(toneWav(220, 1.5, { noiseAmp: 0.5 })).samples;
  const before = analyzeVoiceAudio(noisy);
  const cleaned = suppressNoiseSamples(noisy);
  assert.equal(cleaned.applied, true);
  assert.ok(cleaned.after.snrDb > before.snrDb + 3,
    `SNR ${before.snrDb} -> ${cleaned.after.snrDb}`);
});

test("ws850: ghi mau giong chi vector, cham chu may cao hon nguoi khac", () => {
  const enrolled = enrollSpeakerProfile([toneWav(140, 1.6), toneWav(145, 1.4)]);
  assert.equal(enrolled.ok, true);
  assert.equal(enrolled.profile.audioStored, false);
  assert.ok(enrolled.profile.vector.length >= 20);
  const owner = speakerScore(enrolled.profile,
    suppressNoiseSamples(parseWavPcm(toneWav(142, 1)).samples).samples);
  const other = speakerScore(enrolled.profile,
    suppressNoiseSamples(parseWavPcm(toneWav(320, 1)).samples).samples);
  assert.ok(owner > other + 0.1, `owner=${owner} other=${other}`);
});

test("ws850: dong nguoi chi giu doan chu may, nguoi khac mot minh bi chan", () => {
  const { profile } = enrollSpeakerProfile([toneWav(140, 1.6), toneWav(145, 1.4)]);
  const mixed = isolateOwnerSpeech(concat([toneWav(142, 1), toneWav(330, 1)]), { profile });
  assert.equal(mixed.ok, true);
  assert.equal(mixed.keptSegments, 1);
  assert.equal(mixed.droppedSegments, 1);
  assert.equal(mixed.audioStored, false);
  assert.equal(mixed.audioSentOut, false);
  const alone = isolateOwnerSpeech(toneWav(330, 1), { profile });
  assert.equal(alone.ok, false);
  assert.equal(alone.reason, "OTHER_SPEAKER_ONLY");
  const noProfile = isolateOwnerSpeech(toneWav(330, 1), {});
  assert.equal(noProfile.ok, true);
  assert.equal(noProfile.ownerFilter, "no-profile");
  assert.match(noProfile.notice, /Chưa ghi mẫu giọng/);
});

test("ws850: cong chong nghe nham bat xac nhan khi on/giong chua chac/lenh rui ro", () => {
  assert.equal(voiceGateDecision({ snrDb: 18, speakerScore: 0.95, hasProfile: true, command: { intent: "result" } }).action, "proceed");
  assert.equal(voiceGateDecision({ snrDb: 3, command: { intent: "result" } }).needsConfirm, true);
  assert.equal(voiceGateDecision({ snrDb: 18, speakerScore: 0.5, hasProfile: true, command: { intent: "result" } }).needsConfirm, true);
  assert.equal(voiceGateDecision({ snrDb: 18, command: { intent: "undo", needsConfirm: true } }).needsConfirm, true);
});

test("ws850: ho so giong luu 0600, nap lai, xoa sach", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cai-ws850-"));
  const { profile } = enrollSpeakerProfile([toneWav(140, 1.6)]);
  assert.equal(saveSpeakerProfile(dir, profile).ok, true);
  const file = path.join(dir, "owner-voice-profile.json");
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.equal(loadSpeakerProfile(dir).kind, "owner-voice-mfcc");
  assert.equal(deleteSpeakerProfile(dir).ok, true);
  assert.equal(loadSpeakerProfile(dir), null);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("ws850: monitor ghi mau giong can dong y, trang thai khong lo vector", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cai-ws850-mon-"));
  const server = createMonitorServer(process.cwd(), { personalityDir: dir, resilienceDir: fs.mkdtempSync(path.join(os.tmpdir(),"cai-ws850-res-")) });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    await fetch(`${base}/api/resilience`,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({action:"grant"})});
    const wavBase64 = toneWav(140, 1.6).toString("base64");
    const noConsent = await (await fetch(`${base}/api/voice-native/enroll-speaker`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ wavBase64 }),
    })).json();
    assert.equal(noConsent.reason, "CONSENT_REQUIRED");
    const enrolled = await (await fetch(`${base}/api/voice-native/enroll-speaker`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ consent: true, wavBase64 }),
    })).json();
    assert.equal(enrolled.ok, true);
    assert.equal(enrolled.audioStored, false);
    const status = await (await fetch(`${base}/api/voice-native`)).json();
    assert.equal(status.speaker.enrolled, true);
    assert.equal(status.speaker.vector, undefined);
    const forgotten = await (await fetch(`${base}/api/voice-native/forget-speaker`, {
      method: "POST", headers: { "content-type": "application/json" }, body: "{}",
    })).json();
    assert.equal(forgotten.enrolled, false);
  } finally {
    await new Promise((r) => server.close(r));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
