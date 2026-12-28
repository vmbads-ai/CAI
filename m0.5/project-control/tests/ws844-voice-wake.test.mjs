import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  confirmWakeTranscript, detectWakeAudio, enrollWakeTemplates,
  matchVoiceCommand, mfccFrames, parseWavPcm, scopedVoiceRunner, transcribeSpeech,
  voiceNativeStatus, wavDurationSec, WAKE_THRESHOLD,
} from "../product-voice-native.mjs";
import { wakeWord } from "../product-onboarding.mjs";
import { createMonitorServer } from "../../../tools/cai-monitor/cai-monitor.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "cai-ws844-"));
const fakeTools = (over = {}) => ({
  root: "/home/u/.local/opt/cai-voice",
  espeak: "/home/u/.local/opt/cai-voice/espeak/usr/bin/espeak-ng",
  espeakLocalRoot: "/home/u/.local/opt/cai-voice/espeak/usr",
  piper: "/home/u/.local/opt/cai-voice/piper-venv/bin/piper",
  piperVoice: "/home/u/.local/opt/cai-voice/voices/vi_VN-vais1000-medium.onnx",
  whisper: "/home/u/.local/opt/cai-voice/whisper-build/bin/whisper-cli",
  whisperModel: "/home/u/.local/opt/cai-voice/models/ggml-base.bin",
  ffmpeg: "/usr/bin/ffmpeg", ttsNative: true, asrNative: true, ...over,
});
const noTools = () => fakeTools({
  espeak: null, espeakLocalRoot: null, piper: null, piperVoice: null,
  whisper: null, whisperModel: null, ffmpeg: null, ttsNative: false, asrNative: false,
});

// WAV PCM16 16k tat dinh: chuoi am sac (formant gia) de kiem tra
// MFCC/DTW khong can cong cu giong that tren CI.
function makeWav(segments, { rate = 16000, silenceSec = 0.05 } = {}) {
  const samples = [];
  const pushSilence = (sec) => { for (let i = 0; i < rate * sec; i++) samples.push(0); };
  pushSilence(silenceSec);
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
  pushSilence(silenceSec);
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
const otherLike = () => makeWav([[220, 0.25], [330, 0.25], [180, 0.3]]);

test("ws844: cau goi mac dinh tat khong xu ly am thanh, bat moi khop MFCC/DTW", () => {
  const templates = enrollWakeTemplates([wakeLike(1), wakeLike(0.9)]);
  assert.equal(templates.length, 2);
  const off = detectWakeAudio(wakeLike(1), { templates });
  assert.equal(off.listening, false);
  assert.equal(off.processed, false);
  assert.equal(off.reason, "WAKE_DISABLED");
  assert.equal(off.waitingTokenCost, 0);
  assert.equal(off.preWakeAudioStored, false);
  assert.equal(off.preWakeAudioSent, false);
  const on = detectWakeAudio(wakeLike(1.15), { enabled: true, templates, name: "CAI" });
  assert.equal(on.gate, true, `score=${on.score}`);
  assert.equal(on.listening, true);
  assert.equal(on.indicator, "Đang nghe…");
  const other = detectWakeAudio(otherLike(), { enabled: true, templates, name: "CAI" });
  assert.equal(other.listening, false);
  assert.ok(other.score > on.score);
  const noTpl = detectWakeAudio(wakeLike(1), { enabled: true, templates: [] });
  assert.equal(noTpl.reason, "NO_WAKE_TEMPLATES");
  assert.equal(noTpl.listening, false);
  assert.ok(WAKE_THRESHOLD > 0 && WAKE_THRESHOLD < 1);
});

test("ws844: parse WAV/MFCC tat dinh, doan dai khong tu mo", () => {
  const wav = wakeLike(1);
  const parsed = parseWavPcm(wav);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.sampleRate, 16000);
  assert.ok(parsed.durationSec > 0.4 && parsed.durationSec < 0.7);
  assert.ok(Math.abs(wavDurationSec(wav) - parsed.durationSec) < 0.05);
  assert.ok(mfccFrames(parsed.samples).length >= 20);
  assert.equal(parseWavPcm(Buffer.from("khong phai wav")).ok, false);
  const templates = enrollWakeTemplates([wakeLike(1)]);
  const long = makeWav([[500, 0.18], [900, 0.3], [300, 0.9], [700, 0.6]]);
  const r = detectWakeAudio(long, { enabled: true, templates });
  assert.equal(r.listening, false);
  assert.ok(["WAKE_GATE_ASR_CONFIRM", "NO_WAKE_MATCH"].includes(r.reason), r.reason); // WS1039: dai qua xac nhan ASR, khong tu mo
});

test("ws844: xac nhan ASR cau goi + sua loi dau cau wakeWord", () => {
  assert.equal(wakeWord({ enabled: true, name: "CAI" }, { transcript: "Ê CAI.", confidence: 0.9 }).listening, true);
  assert.equal(wakeWord({ enabled: true, name: "CAI" }, { transcript: "OK CAI!", confidence: 0.9 }).listening, true);
  assert.equal(wakeWord({ enabled: true, name: "CAI" }, { transcript: "Ê cái máy này chậm quá", confidence: 0.9 }).listening, false);
  assert.equal(confirmWakeTranscript("Ê CAI.", { name: "CAI" }).listening, true);
  const withCmd = confirmWakeTranscript("Ê CAI dừng lại.", { name: "CAI" });
  assert.equal(withCmd.listening, true);
  assert.equal(withCmd.command, "dung lai");
  assert.equal(confirmWakeTranscript("Ê cai nghiện khó lắm", { name: "CAI" }).listening, false);
  assert.equal(confirmWakeTranscript("Hôm nay trời đẹp", { name: "CAI" }).listening, false);
  assert.equal(confirmWakeTranscript("Ê Miu.", { name: "Miu" }).listening, true);
  // Diem khop yeu o vung mo rong: cau goi tron chua du, phai kem lenh.
  assert.equal(confirmWakeTranscript("Ê CAI.", { name: "CAI", score: 0.33 }).listening, false);
  assert.equal(confirmWakeTranscript("Ê CAI dừng lại.", { name: "CAI", score: 0.33 }).listening, true);
});

test("ws844: nham lan ASR Dung lai/Hoan tac, Hoan tac can xac nhan, cau dai khong ep", () => {
  for (const heard of ["Sớm lại.", "Sơn lạy", "Tớm lại", "Thơm lại", "Thực lại", "Dừng lại"]) {
    assert.equal(matchVoiceCommand(heard).intent, "stop", heard);
  }
  for (const heard of ["1 tạc.", "Đóng tàc", "Văn tá", "Hoàn tác"]) {
    const r = matchVoiceCommand(heard);
    assert.equal(r.intent, "undo", heard);
  }
  assert.equal(matchVoiceCommand("1 tạc.").needsConfirmation, true);
  assert.equal(matchVoiceCommand("Đóng tàc").matchedBy, "asr-confusion");
  // Cau dai/gan giong khong bi ep thanh lenh co ban.
  assert.equal(matchVoiceCommand("Thơm lại gần đây xem nào").intent, "task");
  assert.equal(matchVoiceCommand("Một tác phẩm hay lắm").intent, "task");
  assert.equal(matchVoiceCommand("Tóm tắt tài liệu này giúp tôi").intent, "task");
  assert.equal(matchVoiceCommand("Sớm mai mình đi chơi nhé bạn").intent, "task");
  assert.equal(matchVoiceCommand("Chẳng thúc").intent, "task");
});

test("ws844: ASR hai luot keo cham khi chua nhan lenh, cau dai khong luot hai", async () => {
  const calls = [];
  const runner = async (cmd, args) => {
    calls.push({ cmd, args: [...args] });
    if (cmd.endsWith("ffmpeg")) {
      fs.writeFileSync(args[args.length - 1], Buffer.from("wav"));
      return { ok: true, stdout: "", stderr: "" };
    }
    const input = args[args.length - 1];
    return { ok: true, stdout: input.includes("slow") ? "Đóng tàc." : "Đó.", stderr: "" };
  };
  const short = await transcribeSpeech(wakeLike(1), { tools: fakeTools(), runner });
  assert.equal(short.ok, true);
  assert.equal(short.passes, 2);
  assert.equal(short.command.intent, "undo");
  assert.equal(short.command.needsConfirmation, true);
  assert.equal(short.firstTranscript, "Đó.");
  const slowCall = calls.find((c) => c.cmd.endsWith("ffmpeg") && c.args.join(" ").includes("atempo=0.75"));
  assert.ok(slowCall);
  // Doan dai hon 4s: chi mot luot, khong ep cau giao viec dai.
  calls.length = 0;
  const longRunner = async (cmd, args) => {
    calls.push({ cmd, args: [...args] });
    if (cmd.endsWith("ffmpeg")) {
      fs.writeFileSync(args[args.length - 1], Buffer.from("wav"));
      return { ok: true, stdout: "", stderr: "" };
    }
    return { ok: true, stdout: "Kiểm tra máy và tóm tắt tài liệu giúp tôi", stderr: "" };
  };
  const long = await transcribeSpeech(makeWav([[400, 5]]), { tools: fakeTools(), runner: longRunner });
  assert.equal(long.passes, 1);
  assert.equal(long.command.intent, "task");
});

test("ws844: status cau goi + monitor wake mac dinh tat", async () => {
  const st = voiceNativeStatus({ tools: fakeTools() });
  assert.equal(st.wake.detector, "mfcc-dtw-on-device");
  assert.equal(st.wake.defaultOff, true);
  assert.equal(st.wake.canEnroll, true);
  assert.equal(st.wake.waitingTokenCost, 0);
  const server = createMonitorServer(ROOT, {
    personalityDir: tmp(), historyDir: tmp(), resilienceDir: tmp(), voiceTools: noTools(),
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    await fetch(`${base}/api/resilience`,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({action:"grant"})});
    const status = await (await fetch(`${base}/api/voice-native`)).json();
    assert.equal(status.wake.defaultOff, true);
    const off = await (await fetch(`${base}/api/voice-native/wake`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ enabled: false, wavBase64: wakeLike(1).toString("base64") }),
    })).json();
    assert.equal(off.ok, true);
    assert.equal(off.listening, false);
    assert.equal(off.processed, false);
    assert.equal(off.reason, "WAKE_DISABLED");
    const onNoTools = await (await fetch(`${base}/api/voice-native/wake`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ enabled: true, wavBase64: wakeLike(1).toString("base64") }),
    })).json();
    assert.equal(onNoTools.listening, false);
    assert.equal(onNoTools.reason, "NO_WAKE_TEMPLATES");
  } finally {
    await new Promise((r) => server.close(r));
  }
});

test("ws844: cong cu nang chay systemd scope rieng, tranh OOM monitor 128M", async () => {
  const calls = [];
  const base = async (cmd, args) => { calls.push({ cmd, args }); return { ok: true, stdout: "", stderr: "" }; };
  const tools = fakeTools({ systemdRun: "/usr/bin/systemd-run" });
  const runner = scopedVoiceRunner(tools, base);
  await runner(tools.piper, ["-m", "voice.onnx"], {});
  assert.equal(calls[0].cmd, "/usr/bin/systemd-run");
  assert.ok(calls[0].args.includes("MemoryMax=768M"));
  assert.ok(calls[0].args.includes(tools.piper));
  await runner(tools.espeak, ["-v", "vi"], {});
  assert.equal(calls[1].cmd, tools.espeak);
  const noScope = scopedVoiceRunner(fakeTools({ systemdRun: null }), base);
  await noScope(tools.whisper, ["-m", "base.bin"], {});
  assert.equal(calls[2].cmd, tools.whisper);
  // Scope loi thi thu thang mot lan.
  let n = 0;
  const flaky = async (cmd) => { n++; return { ok: cmd !== "/usr/bin/systemd-run", stdout: "", stderr: "" }; };
  const r = await scopedVoiceRunner(tools, flaky)(tools.whisper, [], {});
  assert.equal(r.ok, true);
  assert.equal(n, 2);
});
