import test from "node:test";
import assert from "node:assert/strict";
import {
  createAdaptiveVad, endpointDelayForPartial, VOICE_VAD_DEFAULTS,
  detectWakeAudio, enrollWakeTemplates, transcribeSpeech,
} from "../product-voice-native.mjs";

// WS1039: VAD thich nghi + cong cau goi theo do dai tieng noi.
// Baseline cu (giao dien): RMS co dinh >0,02 moi la tieng noi,
// im 768ms chot cau, ngat loi RMS>0,07 x2 khung 256ms va mat
// dau cau; cua so cau goi 2,5s bi cong <=1,45s chan thang.
const feed = (vad, rms, frames, opts) => {
  let last = null; const events = [];
  for (let i = 0; i < frames; i++) { last = vad.push(rms, opts); if (last.event) events.push(last.event); }
  return { last, events };
};

test("ws1039: noi nho phong yen duoc nghe, baseline RMS co dinh bo sot", () => {
  const vad = createAdaptiveVad();
  feed(vad, 0.002, 30); // nen on phong yen
  const { events } = feed(vad, 0.012, 10); // noi nho RMS 0,012 < 0,02 cu
  assert.ok(events.includes("speech-start"), events.join(","));
  const end = feed(vad, 0.002, 20);
  assert.ok(end.events.includes("speech-end"));
});

test("ws1039: phong on khong kich nham, tieng dong ngan khong mo luot", () => {
  const vad = createAdaptiveVad();
  const noise = feed(vad, 0.015, 60); // on nen 0,015 gan nguong cu 0,02
  assert.equal(noise.events.includes("speech-start"), false);
  const click = feed(vad, 0.2, 2); // tieng dong 64ms
  assert.equal(click.events.includes("speech-start"), false);
  const speech = feed(vad, 0.06, 12); // noi that tren nen on
  assert.ok(speech.events.includes("speech-start"), speech.events.join(","));
});

test("ws1039: chot cau 512ms thay 768ms, dem truoc giu dau cau", () => {
  assert.equal(VOICE_VAD_DEFAULTS.endpointSilenceMs, 512);
  assert.ok(VOICE_VAD_DEFAULTS.prerollMs >= 500);
  const vad = createAdaptiveVad();
  feed(vad, 0.002, 20);
  feed(vad, 0.05, 15);
  const pause = feed(vad, 0.002, 15); // im 480ms: chua chot
  assert.equal(pause.events.includes("speech-end"), false);
  const end = feed(vad, 0.002, 2); // du 512ms+
  assert.ok(end.events.includes("speech-end"));
});

test("ws1039: ngat loi hai giai doan duck 160ms, xac nhan 416ms, ngat gia noi tiep", () => {
  const vad = createAdaptiveVad();
  feed(vad, 0.03, 40, { ttsSpeaking: true }); // vong loa CAI dang noi
  const duck = feed(vad, 0.09, 6, { ttsSpeaking: true });
  assert.ok(duck.events.includes("duck"), duck.events.join(","));
  const confirm = feed(vad, 0.09, 8, { ttsSpeaking: true });
  assert.ok(confirm.events.includes("barge-confirm"), confirm.events.join(","));

  const vad2 = createAdaptiveVad();
  feed(vad2, 0.03, 40, { ttsSpeaking: true });
  feed(vad2, 0.09, 6, { ttsSpeaking: true }); // "u" ngan roi yen
  const resume = feed(vad2, 0.03, 30, { ttsSpeaking: true });
  assert.ok(resume.events.includes("false-barge-resume"), resume.events.join(","));
  assert.equal(resume.events.includes("barge-confirm"), false);
});

test("ws1039: cho chot cau theo chu mot phan", () => {
  assert.equal(endpointDelayForPartial(""), 512);
  assert.equal(endpointDelayForPartial("mở giúp tôi tập tin và"), 900);
  assert.equal(endpointDelayForPartial("số điện thoại là 090"), 900);
  assert.equal(endpointDelayForPartial("hôm nay trời thế nào?"), 400);
  assert.equal(endpointDelayForPartial("dừng lại"), 512);
});

function makeWav(segments, { silenceBefore = 0.05, silenceAfter = 0.05 } = {}) {
  const rate = 16000; const samples = [];
  const sil = (sec) => { for (let i = 0; i < rate * sec; i++) samples.push(0); };
  sil(silenceBefore);
  for (const [freq, sec] of segments) {
    const n = Math.round(rate * sec);
    for (let i = 0; i < n; i++) {
      const t = i / rate;
      const env = Math.min(1, i / (rate * 0.02), (n - i) / (rate * 0.02));
      samples.push(env * 0.5 * (Math.sin(2 * Math.PI * freq * t)
        + 0.5 * Math.sin(2 * Math.PI * freq * 2.7 * t)
        + 0.25 * Math.sin(2 * Math.PI * freq * 4.1 * t)));
    }
  }
  sil(silenceAfter);
  const data = Buffer.alloc(samples.length * 2);
  samples.forEach((v, i) => data.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(v * 32767))), i * 2));
  const header = Buffer.alloc(44);
  header.write("RIFF", 0); header.writeUInt32LE(36 + data.length, 4);
  header.write("WAVE", 8); header.write("fmt ", 12);
  header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22); header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * 2, 28); header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34); header.write("data", 36);
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}
const wakeLike = (scale = 1) => makeWav([[500, 0.18 * scale], [900, 0.3 * scale]]);

test("ws1039: cua so cau goi 2,5s cua giao dien mo duoc, khong bi cong do dai chan", () => {
  const templates = enrollWakeTemplates([wakeLike(1), wakeLike(0.9)]);
  // Giao dien gui dung 40000 mau = 2,5s, cau goi nam giua im lang.
  const win = makeWav([[500, 0.2], [900, 0.33]], { silenceBefore: 1.0, silenceAfter: 0.97 });
  const r = detectWakeAudio(win, { enabled: true, templates, name: "CAI" });
  assert.ok(r.durationSec > 2.4, `duration=${r.durationSec}`);
  assert.ok(r.speechSec <= 1.2, `speech=${r.speechSec}`);
  assert.equal(r.gate, true, `score=${r.score}`);
  assert.equal(r.listening, true, r.reason);
});

test("ws1039: cau goi kem lenh dai qua xac nhan ASR thay vi bo thang", () => {
  const templates = enrollWakeTemplates([wakeLike(1)]);
  const long = makeWav([[500, 0.18], [900, 0.3], [300, 0.9], [700, 0.6]],
    { silenceBefore: 0.3, silenceAfter: 0.22 });
  const r = detectWakeAudio(long, { enabled: true, templates });
  assert.equal(r.listening, false);
  if (r.gate) assert.equal(r.needsAsrConfirm, true, r.reason);
});

test("ws1039: prompt lenh chi doan ngan, -sns bo token khong phai tieng noi", async () => {
  const tools = {
    whisper: "/x/whisper-cli", whisperModel: "/x/ggml-base.bin", ffmpeg: null,
  };
  const calls = [];
  const runner = async (cmd, args) => { calls.push({ cmd, args }); return { ok: true, stdout: "hôm nay trời đẹp và tôi muốn đi dạo quanh hồ rồi về nhà nấu cơm tối nay nhé bạn ơi" }; };
  const longWav = makeWav([[440, 6]], { silenceBefore: 0, silenceAfter: 0 });
  const r = await transcribeSpeech(longWav, { tools, runner, denoise: false });
  assert.equal(r.ok, true);
  const call = calls.find((c) => c.cmd.endsWith("whisper-cli"));
  assert.ok(call.args.includes("-sns"));
  assert.equal(call.args.includes("--prompt"), false, "cau dai khong bi prompt lenh keo chu");
  calls.length = 0;
  const shortWav = makeWav([[440, 1]], { silenceBefore: 0, silenceAfter: 0 });
  await transcribeSpeech(shortWav, { tools, runner, denoise: false });
  const call2 = calls.find((c) => c.cmd.endsWith("whisper-cli"));
  assert.ok(call2.args.includes("--prompt"), "doan ngan giu prompt lenh");
});
