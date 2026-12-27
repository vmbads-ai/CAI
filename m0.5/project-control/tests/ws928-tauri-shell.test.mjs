// WS928: vo app Tauri tach khoi trinh duyet. Test cach ly: HOME tam,
// spawn gia, khong dung monitor/bieu tuong that cua Owner. Phan Rust
// kiem bang bat bien nguon + bien dich that ghi o docs/WS928-EVIDENCE.md.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  planWindow, openUnifiedApp, findTauriShell, tauriShellCandidates,
} from '../product-unified-app.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const tmpHome = () => fs.mkdtempSync(path.join(os.tmpdir(), 'cai-ws928-home-'));
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

function fakeShell(home) {
  const bin = path.join(home, '.local', 'bin', 'cai');
  fs.mkdirSync(path.dirname(bin), { recursive: true });
  fs.writeFileSync(bin, '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  return bin;
}

test('WS928 planWindow: co vo Tauri thi uu tien vo, khong thi duong cu', () => {
  const home = tmpHome();
  const shell = fakeShell(home);
  const win = planWindow({ browser: '/usr/bin/chromium', homeDir: home, tauriShell: shell });
  assert.equal(win.mode, 'tauri');
  assert.equal(win.command, shell);
  assert.deepEqual(win.args, []);
  assert.equal(win.url, 'http://127.0.0.1:49380/bat-dau');
  const fallback = planWindow({ browser: '/usr/bin/chromium', homeDir: home });
  assert.equal(fallback.mode, 'app-window');
  const none = planWindow({ homeDir: home, tauriShell: shell, noWindow: true });
  assert.equal(none.mode, 'none');
});

test('WS928 findTauriShell: thu tu tim, tat bang bien moi truong', () => {
  const home = tmpHome();
  assert.equal(findTauriShell({ root: '/khong-co', homeDir: home, env: {} }), null);
  const shell = fakeShell(home);
  assert.equal(findTauriShell({ root: '/khong-co', homeDir: home, env: {} }), shell);
  assert.equal(
    findTauriShell({ root: '/khong-co', homeDir: home, env: { CAI_APP_NO_TAURI: '1' } }),
    null,
  );
  const cands = tauriShellCandidates({ root: '/repo', homeDir: home, env: { CAI_TAURI_BIN: '/x/cai' } });
  assert.equal(cands[0], '/x/cai');
  assert.ok(cands.some((c) => c.includes(path.join('tauri', 'src-tauri', 'target', 'release', 'cai'))));
});

test('WS928 open: vo Tauri tu co khay, khong chay khay phu, truyen root/port', async () => {
  const home = tmpHome();
  const shell = fakeShell(home);
  const spawned = [];
  const result = await openUnifiedApp({
    root: ROOT, homeDir: home, tauriShell: shell,
    probeImpl: async () => true,
    spawnImpl: (command, args, opts) => {
      spawned.push({ command, args, env: opts.env });
      return { pid: 4242, unref() {} };
    },
  });
  assert.equal(result.ok, true);
  assert.equal(result.windowMode, 'tauri');
  assert.equal(result.tray, 'shell');
  assert.equal(spawned.length, 1, 'chi chay vo, khong chay them gi');
  assert.equal(spawned[0].command, shell);
  assert.equal(spawned[0].env.CAI_ROOT, ROOT);
  assert.equal(spawned[0].env.CAI_MONITOR_PORT, '49380');
});

test('WS928 nguon Rust: khay, dong thu xuong khay, mot phien, monitor khong trung', () => {
  const main = read('tools/cai-app/tauri/src-tauri/src/main.rs');
  assert.match(main, /ksni::Tray/);
  assert.match(main, /prevent_close\(\)/);
  assert.match(main, /window\.hide\(\)/);
  assert.match(main, /tauri_plugin_single_instance/);
  assert.match(main, /ensure_monitor/);
  assert.match(main, /cai-monitor-boot\.mjs/);
  assert.match(main, /127\.0\.0\.1/);
  // Khong nap trang ngoai vao cua so: chi loopback duoc dieu huong.
  assert.match(main, /is_loopback_http/);
  assert.doesNotMatch(main, /https:\/\/(?!schema)/);
});

test('WS928 quyen micro hep: chi loopback, chi tieng, con lai tu choi', () => {
  const main = read('tools/cai-app/tauri/src-tauri/src/main.rs');
  assert.match(main, /connect_permission_request/);
  assert.match(main, /set_enable_media_stream\(true\)/);
  assert.match(main, /is_for_audio_device\(\)/);
  assert.match(main, /!media\.is_for_video_device\(\)/);
  assert.match(main, /request\.allow\(\)/);
  assert.match(main, /request\.deny\(\)/);
});

test('WS928 cau hinh Tauri: AppImage, khong IPC cho trang web, khong Electron', () => {
  const conf = JSON.parse(read('tools/cai-app/tauri/src-tauri/tauri.conf.json'));
  assert.equal(conf.productName, 'CAI');
  assert.deepEqual(conf.bundle.targets, ['appimage']);
  const cap = JSON.parse(read('tools/cai-app/tauri/src-tauri/capabilities/default.json'));
  assert.deepEqual(cap.permissions, []);
  const cargo = read('tools/cai-app/tauri/src-tauri/Cargo.toml');
  assert.match(cargo, /tauri = \{ version = "2/);
  assert.match(cargo, /ksni/);
  assert.doesNotMatch(cargo, /tray-icon/, 'khay Tauri sap khi thieu appindicator');
  assert.doesNotMatch(cargo, /electron/i);
  const build = read('tools/cai-app/tauri/build-appimage.sh');
  assert.match(build, /appimagetool/);
  assert.match(build, /sha256sum -c/);
  const install = read('tools/cai-app/tauri/install-shell.sh');
  assert.match(install, /\.local\/share\/applications\/ai\.vmbads\.cai\.desktop/);
  assert.match(install, /StartupWMClass=ai\.vmbads\.cai/);
  assert.match(install, /gtk-update-icon-cache/);
  const main = read('tools/cai-app/tauri/src-tauri/src/main.rs');
  assert.match(main, /builder\.icon\(icon\)/);
});

test('WS928 giao dien don gian: man dau bam la chay, Nang cao nut rieng', () => {
  const monitor = read('tools/cai-monitor/cai-monitor.mjs');
  // Mot nut Nang cao rieng canh nut Noi, mo khu cai-dat.
  assert.match(monitor, /optionsToggle" aria-label="Nâng cao, cài đặt giọng"[^>]*>⚙<\/button>/);
  assert.match(monitor, /\["cai-dat","Nâng cao","⚙","Cài đặt và chi tiết kỹ thuật/);
  // Man mac dinh: o giao viec + Noi + Giao viec + viec thuong + Toi bi ket.
  assert.match(monitor, /id==="bi-ket"\|\|t\.indexOf\("Việc thường"\)===0\)return"giao-viec"/);
  assert.match(monitor, /🎤<\/button>/);
  assert.match(monitor, /Giao việc cho CAI/);
  // Key/cai dat khong o man dau: keyEntry thuoc khu Nang cao, chi tu
  // mo khu do khi that su can key.
  assert.match(monitor, /id==="keyEntry"\|\|t\.indexOf\("Dễ nhìn"\)===0\)return"cai-dat"/);
  assert.doesNotMatch(monitor, /id==="keyEntry"\|\|t\.indexOf\("Việc thường"\)/);
  assert.match(monitor, /caiShowScreen\("cai-dat"\)/);
  // Man dau khong thuat ngu quota o muc viec thuong.
  assert.match(monitor, /<summary>Mẫu để thử<\/summary>/);
});

test('WS928 chay viec tung muc: danh sach buoc loi thuong, chi hien khi chay', () => {
  const monitor = read('tools/cai-monitor/cai-monitor.mjs');
  assert.match(monitor, /id="runSteps" hidden/);
  assert.match(monitor, /Đang chạy việc/);
  for (const step of ['Nhận việc của bạn', 'Chọn cách làm an toàn, miễn phí',
    'Đang làm việc', 'Kiểm tra lại kết quả', 'Báo kết quả cho bạn']) {
    assert.ok(monitor.includes(step), `thieu buoc ${step}`);
  }
  assert.match(monitor, /box\.hidden=false;draw\(2,false\)/);
  assert.match(monitor, /draw\(r\.ok===false\?2:5,r\.ok===false\)/);
  assert.match(monitor, /runClock/);
});

test('WS928 nghe nhanh: mot luot nghe, tu dung som khi im lang', () => {
  const voice = read('m0.5/project-control/product-voice-native.mjs');
  assert.match(voice, /'-bs', '1', '-bo', '1'/);
  assert.match(voice, /words <= 2 && \(!first\.ok \|\| !transcript/);
  const monitor = read('tools/cai-monitor/cai-monitor.mjs');
  assert.match(monitor, /silentMs>=768/);
});

test('WS928 nut Noi tu nhan biet ngung, khong bam lai', () => {
  const monitor = read('tools/cai-monitor/cai-monitor.mjs');
  assert.match(monitor, /Đang nghe, nói xong ngừng một lúc CAI tự tắt micro/);
  assert.match(monitor, /setLamp\("on",mode==="chat"/);
  assert.match(monitor, /const flush=\(\)=>/);
  assert.match(monitor, /silentMs>=768\)\{if\(mode==="chat"\)flush\(\);else stop\(\);\}/);
  assert.match(monitor, /queue=queue\.then/);
  assert.match(monitor, /Bạn kiểm tra rồi bấm Giao việc/);
});

test('WS928 noi chuyen qua lai: mic luon mo, CAI tra loi bang giong', () => {
  const monitor = read('tools/cai-monitor/cai-monitor.mjs');
  assert.match(monitor, /caiTalkToggle/);
  assert.match(monitor, /Đang nói chuyện, micro luôn mở/);
  assert.match(monitor, /recordFallback\("chat"\)/);
  assert.match(monitor, /const converse=async/);
  assert.match(monitor, /micro vẫn mở, bạn nói tiếp/);
  assert.match(monitor, /if\(stopped\|\|speaking\)return;/);
  assert.match(monitor, /a\.onended=done/);
});

test('WS928 cai dat giong vao Nang cao, man Noi chuyen gon', () => {
  const monitor = read('tools/cai-monitor/cai-monitor.mjs');
  assert.match(monitor, /id="giong-cai-dat"><h2>Giọng đọc và cách nói chuyện/);
  assert.match(monitor, /id==="giong-cai-dat"\|\|id==="ca-nhan-hoa"\|\|id==="dich-vu-mien-phi"\|\|id==="api-tra-phi"\|\|id==="tu-hoc"\)return"cai-dat"/); // WS960/WS963/WS968 muc Dich vu mien phi + API tra phi cua nguoi dung o Nang cao
  assert.doesNotMatch(monitor, /id="noi"|noi-chuyen/); // WS978 gop Tro chuyen vao Nhan cho CAI
  assert.doesNotMatch(monitor, /<h2>Nói để giao việc<\/h2>/);
});

test('WS928 nhan giong mien theo y Ethan', () => {
  const monitor = read('tools/cai-monitor/cai-monitor.mjs');
  assert.match(monitor, /<label>Giọng miền: <select id=voiceRegion/);
});

test('WS928 nut giu de noi: bam giu ghi, tha dung', () => {
  const monitor = read('tools/cai-monitor/cai-monitor.mjs');
  assert.match(monitor, /Chạm để trò chuyện qua lại/);
  assert.match(monitor, /mic\.onpointerdown/);
  assert.match(monitor, /mic\.onpointerup=micUp/);
  assert.match(monitor, /Bấm giữ để ghi vài câu, thả ra là kết thúc/);
});

test('WS928 giao dien hien dai, nut send tron sat o giao viec', () => {
  const monitor = read('tools/cai-monitor/cai-monitor.mjs');
  assert.match(monitor, /class="promptRow"/);
  assert.match(monitor, /id="freeRun" aria-label="Gửi cho CAI"[^>]*>➤<\/button>/);
  assert.match(monitor, /#freeRun\{[^}]*border-radius:50%/);
  assert.match(monitor, /backdrop-filter:blur/);
  assert.doesNotMatch(monitor, /Đừng dán mật khẩu\. Hết lượt miễn phí/);
});

test('WS928 bo dong mien phi duoi tieu de theo y Ethan', () => {
  const monitor = read('tools/cai-monitor/cai-monitor.mjs');
  assert.doesNotMatch(monitor, /Miễn phí\. Hết lượt, CAI tự dừng, không trừ tiền\./);
});

test('WS928 bieu tuong song dong thay chu Da tat micro', () => {
  const monitor = read('tools/cai-monitor/cai-monitor.mjs');
  assert.doesNotMatch(monitor, />Đã tắt micro</);
  assert.match(monitor, /class="micIcon"/);
  assert.match(monitor, /@keyframes micEq/);
  assert.match(monitor, /const setLamp=/);
  assert.match(monitor, /aria-label="Micro đang tắt"/);
});

test('WS928 mau doi theo he thong toi sang', () => {
  const monitor = read('tools/cai-monitor/cai-monitor.mjs');
  assert.match(monitor, /color-scheme:light dark/);
  assert.match(monitor, /@media\(prefers-color-scheme:dark\)/);
});

test('WS938 cau chu pho bien, bo thuat ngu o man thuong', () => {
  const monitor = read('tools/cai-monitor/cai-monitor.mjs');
  assert.match(monitor, /Yêu cầu đã làm/);
  assert.match(monitor, /Kiểm tra máy của tôi/);
  assert.match(monitor, /Thử khi hết lượt miễn phí/);
  assert.doesNotMatch(monitor, /Diễn tập hết lượt miễn phí|chẩn đoán an toàn|Lịch sử việc, tìm lại kết quả/);
});

test('WS938c tieu de ngau nhien, nhan yeu cau thay viec', () => {
  const monitor = read('tools/cai-monitor/cai-monitor.mjs');
  assert.match(monitor, /id="heroTitle"/);
  assert.match(monitor, /heroPhrases=\[/);
  assert.match(monitor, /Math\.random\(\)\*heroPhrases\.length/);
  assert.match(monitor, /Nhắn cho CAI/);
  assert.match(monitor, /Nhắn gì đó cho CAI/);
});

test('WS938d tro chuyen nhe mac dinh, nhiem vu theo hang khi chon', () => {
  const monitor = read('tools/cai-monitor/cai-monitor.mjs');
  assert.match(monitor, /id="modeChat" class="modeBtn active" role="tab"/);
  assert.match(monitor, /📋 Làm việc/);
  assert.match(monitor, /let sendMode="chat"/);
  assert.match(monitor, /if\(sendMode!=="chat"&&sendMode!=="hands"\)\{/);
  assert.match(monitor, /persPost\(\{action:"chat",text\}\)/);
});

test('WS938e linh vat hoat hinh va ca nhan hoa giao dien', () => {
  const monitor = read('tools/cai-monitor/cai-monitor.mjs');
  assert.match(monitor, /class="mascot"/);
  assert.match(monitor, /@keyframes mascotBlink/);
  assert.match(monitor, /@keyframes mascotWave/);
  assert.match(monitor, /Cá nhân hóa giao diện/);
  assert.match(monitor, /data-theme-choice="system"/);
  assert.match(monitor, /data-accent="#6d5bd0"/);
  assert.match(monitor, /id="mascotOn"/);
  assert.match(monitor, /cai-personal/);
});

test('WS938f dinh kem file hinh tai lieu', () => {
  const monitor = read('tools/cai-monitor/cai-monitor.mjs');
  assert.match(monitor, /id="attach" aria-label="Đính kèm file/);
  assert.match(monitor, /id="attachInput" aria-label="Đính kèm file, hình hoặc tài liệu" multiple hidden accept="image\/\*/);
  assert.match(monitor, /const attachments=\[\]/);
  assert.match(monitor, /attachmentText/);
});

test('WS938l cac che do ro rang, ranh tay giong noi', () => {
  const monitor = read('tools/cai-monitor/cai-monitor.mjs');
  for (const label of ['🛠 Sửa máy','Cài đặt máy &amp; phần mềm','🖥 Điều khiển màn hình','🌐 Duyệt web','🎧 Rảnh tay','Công cụ khác'])
    assert.match(monitor, new RegExp(label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  assert.match(monitor, /modeInfo=\{/);
  assert.match(monitor, /e\.target\.value==="hands"/);
});

test('WS938m man dau gon: che do khac trong menu, mau thu gon', () => {
  const monitor = read('tools/cai-monitor/cai-monitor.mjs');
  assert.match(monitor, /id="modeMore" aria-label="Công cụ khác"/);
  assert.match(monitor, /<details class="sampleBox">/);
});

test('WS938n che do xep theo tab', () => {
  const monitor = read('tools/cai-monitor/cai-monitor.mjs');
  assert.match(monitor, /role="tablist" aria-label="Chế độ của CAI"/);
  assert.match(monitor, /aria-selected/);
});

test('WS938p mot nut micro thong minh', () => {
  const monitor = read('tools/cai-monitor/cai-monitor.mjs');
  assert.doesNotMatch(monitor, /id="talk"/);
  assert.doesNotMatch(monitor, /id="hold"/);
  assert.match(monitor, /mic\.onpointerdown/);
  assert.match(monitor, /micTimer=setTimeout/);
});

test('WS938s khung ket qua tren, o nhap duoi', () => {
  const monitor = read('tools/cai-monitor/cai-monitor.mjs');
  assert.match(monitor, /id="resultBox" aria-label="Khung kết quả"/);
  assert.ok(monitor.indexOf('id="resultBox"') < monitor.indexOf('class="promptRow"'));
  assert.match(monitor, /resultBox\.appendChild\(el\)/);
});

test('WS938u mic canh nut gui, cham tro chuyen, giu ghi cau', () => {
  const monitor = read('tools/cai-monitor/cai-monitor.mjs');
  assert.match(monitor, /insertBefore\(document\.getElementById\("mic"\),sendBtn\)/);
  assert.match(monitor, /id="ttsOn" aria-label="Tự đọc câu trả lời" checked> Tự đọc câu trả lời/);
  assert.match(monitor, /micTimer=setTimeout/);
  assert.match(monitor, /window\.caiTalkToggle\(\);\};/);
});

test('WS938w chon TTS tren may hoac truc tuyen', () => {
  const monitor = read('tools/cai-monitor/cai-monitor.mjs');
  assert.match(monitor, /id="ttsWhere"/);
  assert.match(monitor, /Giọng trên máy/);
  assert.match(monitor, /Giọng trực tuyến/);
  assert.match(monitor, /cai-tts-where/);
});

test('WS938y do giong truc tuyen va tren may', () => {
  const monitor = read('tools/cai-monitor/cai-monitor.mjs');
  assert.match(monitor, /id="ttsTest">Đo giọng trực tuyến và trên máy/);
  assert.match(monitor, /id="ttsTestResult"/);
  assert.match(monitor, /performance\.now\(\)/);
  assert.match(monitor, /Nhanh hơn:/);
});

test('WS939 trang thai nut dung goi y bam tiep', () => {
  const monitor = read('tools/cai-monitor/cai-monitor.mjs');
  assert.match(monitor, /id="caiStatus"/);
  assert.match(monitor, /id="caiStop" hidden>⏹ Dừng/);
  assert.match(monitor, /Đang nghe/);
  assert.match(monitor, /Đang nghĩ/);
  assert.match(monitor, /Đang nói/);
  assert.match(monitor, /id="suggestRow"/);
  assert.match(monitor, /Làm việc này/);
});

test('WS939d dong hoi thoai bong bong trong khung ket qua', () => {
  const monitor = read('tools/cai-monitor/cai-monitor.mjs');
  assert.match(monitor, /chatBubble/);
  assert.match(monitor, /addChat\("me",t\)/);
  assert.match(monitor, /addChat\("cai",reply\)/);
});
