import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  BASIC_COMMAND_CORPUS, chooseVoice, discoverVoiceTools, matchVoiceCommand,
  nativeVoices, scoreTranscripts, scoreWakeTranscripts, synthesizeSpeech,
  transcribeSpeech, voiceNativeStatus, wordErrorRate,
} from "../product-voice-native.mjs";
import { parseVoiceCommand } from "../product-onboarding.mjs";
import { loadSettings, saveSettings } from "../product-personality.mjs";
import { linuxVoiceProbe } from "../product-linux-beta.mjs";
import { createMonitorServer, renderStartHtml } from "../../../tools/cai-monitor/cai-monitor.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "cai-ws834-"));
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

test("ws834: 10 lenh co ban dung y ca co dau/khong dau, offline 0 token", () => {
  for (const [text, want] of BASIC_COMMAND_CORPUS) {
    const r = parseVoiceCommand(text);
    assert.equal(r.intent, want, text);
    assert.equal(r.offlineBasic, true, text);
  }
  assert.equal(parseVoiceCommand("dang lam toi dau roi").intent, "progress");
  assert.equal(parseVoiceCommand("doc lai giup toi").intent, "readback");
});

test("ws834: khop mo lenh ngan nghe lech, cau giao viec dai khong bi ep", () => {
  assert.equal(matchVoiceCommand("Sừng lại").intent, "stop");
  assert.equal(matchVoiceCommand("Chợ giúp").intent, "help");
  assert.equal(matchVoiceCommand("Cắt tiếng").intent, "mute");
  assert.equal(matchVoiceCommand("Tóm tắt tài liệu này giúp tôi").intent, "task");
  assert.equal(matchVoiceCommand("Hôm nay trời đẹp quá").intent, "task");
  assert.equal(matchVoiceCommand("Kiểm tra máy có chậm không").intent, "task");
  const risky = matchVoiceCommand("Xóa file này đi");
  assert.equal(risky.intent, "task");
  assert.equal(risky.needsConfirmation, true);
});

test("ws834: tim cong cu user-local truoc PATH, thieu thi bao that", () => {
  const home = "/home/u";
  const present = new Set([
    "/home/u/.local/opt/cai-voice/espeak/usr/bin/espeak-ng",
    "/home/u/.local/opt/cai-voice/piper-venv/bin/piper",
    "/home/u/.local/opt/cai-voice/voices/vi_VN-vais1000-medium.onnx",
    "/home/u/.local/opt/cai-voice/whisper-build/bin/whisper-cli",
    "/home/u/.local/opt/cai-voice/models/ggml-base.bin",
    "/usr/bin/ffmpeg",
  ]);
  const tools = discoverVoiceTools({ home, env: { PATH: "/usr/bin" }, exists: (p) => present.has(p) });
  assert.equal(tools.ttsNative, true);
  assert.equal(tools.asrNative, true);
  assert.match(tools.espeak, /cai-voice/);
  const none = discoverVoiceTools({ home, env: { PATH: "/usr/bin" }, exists: () => false });
  assert.equal(none.ttsNative, false);
  assert.equal(none.asrNative, false);
  const st = voiceNativeStatus({ tools: none });
  assert.equal(st.fallback, "browser-or-text");
  assert.match(st.notice, /chưa có giọng/);
  assert.equal(st.tokensWhileWaiting, 0);
  assert.equal(st.audioSentOut, false);
  assert.equal(st.wakeDefaultOff, true);
});

test("ws834: giong co that ghi that, khong gia danh mien/gioi Piper", () => {
  const voices = nativeVoices(fakeTools());
  assert.equal(voices.length, 7);
  const piper = voices.find((v) => v.engine === "piper");
  assert.equal(piper.region, null);
  assert.equal(piper.gender, null);
  const regions = voices.filter((v) => v.engine === "espeak-ng").map((v) => `${v.region}/${v.gender}`);
  assert.deepEqual(regions.sort(), ["bac/female", "bac/male", "nam/female", "nam/male", "trung/female", "trung/male"]);
  const auto = chooseVoice(fakeTools(), { region: "nam", gender: "female", rate: 1 });
  assert.equal(auto.voice.engine, "piper");
  assert.equal(auto.exact, false);
  assert.match(auto.notice, /gần nhất/);
  const exact = chooseVoice(fakeTools(), { region: "trung", gender: "female", rate: 1.25, engine: "espeak-ng" });
  assert.equal(exact.exact, true);
  assert.equal(exact.voice.id, "vi-vn-x-central+f2");
  assert.equal(chooseVoice(noTools(), {}).ok, false);
});

test("ws834: doc TTS local file tam xoa ngay, thieu cong cu du phong", async () => {
  const calls = [];
  const runner = async (cmd, args, opts) => {
    calls.push({ cmd, args, input: opts?.input });
    const out = args.includes("-f") ? args[args.indexOf("-f") + 1] : args[args.indexOf("-w") + 1];
    fs.writeFileSync(out, Buffer.from("RIFFfake-wav"));
    return { ok: true, stdout: "", stderr: "" };
  };
  const r = await synthesizeSpeech("Xin chào", { tools: fakeTools(), settings: { voiceRate: 1.25 }, runner });
  assert.equal(r.ok, true);
  assert.equal(r.engine, "piper");
  assert.equal(r.stored, false);
  assert.equal(r.tokenCost, 0);
  assert.ok(calls[0].args.includes("--length-scale"));
  assert.ok(calls[0].args.includes("0.8"));
  const e = await synthesizeSpeech("Xin chào", {
    tools: fakeTools(), runner,
    settings: { voiceEngine: "espeak-ng", voiceRegion: "bac", voiceGender: "male", voiceRate: 0.8 },
  });
  assert.equal(e.voiceId, "vi");
  assert.ok(calls[1].args.includes("128"));
  const missing = await synthesizeSpeech("Xin chào", { tools: noTools(), runner });
  assert.equal(missing.ok, false);
  assert.equal(missing.fallback, "browser-or-text");
  assert.equal((await synthesizeSpeech("  ", { tools: fakeTools(), runner })).ok, false);
});

test("ws834: nghe ASR local dem+prompt, file tam xoa, gioi han dung luong", async () => {
  const calls = [];
  const runner = async (cmd, args) => {
    calls.push({ cmd, args });
    if (cmd.endsWith("ffmpeg")) { fs.writeFileSync(args[args.length - 1], Buffer.from("wav")); return { ok: true, stdout: "", stderr: "" }; }
    return { ok: true, stdout: " Sừng lại. \n", stderr: "" };
  };
  const r = await transcribeSpeech(Buffer.from("RIFFfake"), { tools: fakeTools(), runner });
  assert.equal(r.ok, true);
  assert.equal(r.transcript, "Sừng lại.");
  assert.equal(r.command.intent, "stop");
  assert.equal(r.stored, false);
  assert.equal(r.audioSentOut, false);
  const whisperCall = calls.find((c) => c.cmd.endsWith("whisper-cli"));
  assert.ok(whisperCall.args.includes("--prompt"));
  assert.ok(whisperCall.args.includes("vi"));
  const ffmpegCall = calls.find((c) => c.cmd.endsWith("ffmpeg"));
  assert.ok(ffmpegCall.args.join(" ").includes("adelay=500"));
  assert.equal((await transcribeSpeech(Buffer.alloc(3 * 1024 * 1024), { tools: fakeTools(), runner })).reason, "AUDIO_TOO_LARGE");
  assert.equal((await transcribeSpeech(Buffer.from("x"), { tools: noTools(), runner })).fallback, "browser-or-text");
});

test("ws834: WER + cham y lenh + cau goi kich hoat nham", () => {
  assert.equal(wordErrorRate("Dừng lại", "dung lai"), 0);
  assert.equal(wordErrorRate("Dừng lại", "Sừng lại"), 0.5);
  const sc = scoreTranscripts([
    { text: "Dừng lại", want: "stop", heard: "Sừng lại" },
    { text: "Trợ giúp", want: "help", heard: "Chợ giúp" },
    { text: "Hoàn tác", want: "undo", heard: "hôm nay trời đẹp" },
  ]);
  assert.equal(sc.intentPassed, 2);
  assert.ok(sc.meanWer > 0);
  const wake = scoreWakeTranscripts({
    positives: ["Ê CAI", "OK CAI dừng lại"],
    negatives: ["Ê cái máy này chậm quá", "Hôm nay trời đẹp quá"],
  });
  assert.equal(wake.positivesPassed, 2);
  assert.equal(wake.falseActivations, 0);
  assert.equal(wake.defaultOff, true);
  assert.equal(wake.waitingTokenCost, 0);
});

test("ws834: cai dat giong luu ben + probe Linux thay cong cu user-local", async () => {
  const dir = tmp();
  const saved = saveSettings(dir, {
    voiceRegion: "trung", voiceGender: "male", voiceRate: 1.25,
    voiceEngine: "espeak-ng", speakReplies: true,
  }, { repoRoot: ROOT });
  assert.equal(saved.ok, true);
  const back = loadSettings(dir).settings;
  assert.equal(back.voiceRegion, "trung");
  assert.equal(back.voiceEngine, "espeak-ng");
  assert.equal(back.speakReplies, true);
  assert.equal(loadSettings(tmp()).settings.voiceEngine, "auto");
  const probe = await linuxVoiceProbe({ voiceTools: fakeTools(), which: async () => null });
  assert.equal(probe.ttsNative, true);
  assert.equal(probe.asrNative, true);
  assert.equal(probe.nativeStatus.tools.piper, true);
  const none = await linuxVoiceProbe({ which: async () => null });
  assert.equal(none.ttsNative, false);
});

test("ws834: monitor API giong native + luu giong + UI nghe thu native", async () => {
  const dir = tmp();
  const server = createMonitorServer(ROOT, {
    personalityDir: dir, historyDir: tmp(), resilienceDir: tmp(), voiceTools: noTools(),
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    await fetch(`${base}/api/resilience`,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({action:"grant"})});
    const st = await (await fetch(`${base}/api/voice-native`)).json();
    assert.equal(st.ok, true);
    assert.equal(st.ttsNative, false);
    assert.equal(st.fallback, "browser-or-text");
    assert.equal(st.tokensWhileWaiting, 0);
    const speak = await (await fetch(`${base}/api/voice-native/speak`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "Xin chào" }),
    })).json();
    assert.equal(speak.ok, false);
    assert.equal(speak.fallback, "browser-or-text");
    const asr = await (await fetch(`${base}/api/voice-native/transcribe`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ wavBase64: Buffer.from("x").toString("base64") }),
    })).json();
    assert.equal(asr.ok, false);
    const save = await (await fetch(`${base}/api/personality`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({
        action: "save", personality: "friendly", banter: "light",
        voiceRegion: "bac", voiceGender: "male", voiceRate: 0.8,
        voiceEngine: "espeak-ng", speakReplies: true,
      }),
    })).json();
    assert.equal(save.settings.voiceRegion, "bac");
    assert.equal(save.settings.voiceEngine, "espeak-ng");
    const st2 = await (await fetch(`${base}/api/voice-native`)).json();
    assert.equal(st2.settings.voiceRate, 0.8);
    const html = renderStartHtml();
    assert.match(html, /voiceEngine/);
    assert.match(html, /voice-native\/speak/);
    assert.match(html, /Giọng đọc trên máy/);
  } finally {
    await new Promise((r) => server.close(r));
  }
});
