// WS810 (HY-5/HY-6/HY-7/HY-12): lop san pham cho nguoi moi.
// Ham thuan, khong mang, khong secret, khong tu cap quyen. REUSE monitor/intake san co.
import path from 'node:path';

export const OFFICIAL_REPO_URL = 'https://github.com/vmbads-ai/CAI.git';
export const PLATFORMS = ['win32', 'darwin', 'linux'];

export function platformPaths(platform, { home = '', env = {} } = {}) {
  if (!PLATFORMS.includes(platform)) return { ok: false, reason: 'PLATFORM_UNSUPPORTED' };
  const p = platform === 'win32' ? path.win32 : path.posix;
  const dataRoot = platform === 'win32'
    ? p.join(env.LOCALAPPDATA || p.join(home, 'AppData', 'Local'), 'CAI')
    : platform === 'darwin'
      ? p.join(home, 'Library', 'Application Support', 'CAI')
      : p.join(env.XDG_DATA_HOME || p.join(home, '.local', 'share'), 'cai');
  const configRoot = platform === 'win32'
    ? p.join(env.APPDATA || p.join(home, 'AppData', 'Roaming'), 'CAI')
    : platform === 'darwin'
      ? p.join(home, 'Library', 'Application Support', 'CAI')
      : p.join(env.XDG_CONFIG_HOME || p.join(home, '.config'), 'cai');
  return {
    ok: true, platform, dataRoot, configRoot,
    repoDir: p.join(dataRoot, 'chuong-trinh', 'CAI'),
    workDir: p.join(dataRoot, 'Viec cua toi'),
    resultsDir: p.join(dataRoot, 'Viec cua toi', 'Ket qua'),
    backupDir: p.join(dataRoot, 'Sao luu'),
    diagnosticsDir: p.join(dataRoot, 'Chan doan'),
    consentFile: p.join(configRoot, 'quyen.json'),
    onboardingFile: p.join(configRoot, 'bat-dau.json'),
  };
}

export const FOLDER_LAYOUT = [
  { name: 'Mở CAI', purpose: 'Lối vào duy nhất để giao việc.' },
  { name: 'Việc của tôi', purpose: 'Việc đang làm và kết quả của bạn.' },
  { name: 'Hướng dẫn sử dụng', purpose: 'Từng bước cho người mới, có minh họa và ví dụ.' },
  { name: 'Trợ giúp', purpose: 'Lỗi thường gặp và cách tự sửa.' },
  { name: 'Knowledge Base', purpose: 'Kiến thức chi tiết: người mới, thường, nâng cao.' },
  { name: 'Dữ liệu của tôi', purpose: 'Cấu hình và sao lưu của bạn, tách khỏi chương trình.' },
];

const OS_LABEL = { win32: 'Windows', darwin: 'macOS', linux: 'Linux' };
export function firstRunSteps(platform) {
  const os = OS_LABEL[platform] ?? 'máy của bạn';
  const raw = [
    ['Chào bạn', 'Biết CAI giúp được gì và không tốn tiền.', 'Đọc mục cấp quyền ở đầu trang Bắt đầu này.', 'Bạn thấy ba nút Đồng ý, Chỉ xem không sửa và Thu hồi quyền.', 'Không thấy nút: phóng to cửa sổ hoặc bấm nút Cần giúp đỡ ở cuối trang.'],
    [`Cài OpenCode trên ${os}`, 'OpenCode là nhà để CAI chạy; model free mặc định có sẵn, không cần chìa khóa (key).', 'Tải OpenCode Desktop chính thức đúng hệ máy rồi cài như phần mềm thường.', 'Mở được OpenCode.', 'Máy cảnh báo phần mềm lạ: chỉ tải từ trang chính thức OpenCode, xem hướng dẫn kèm theo.'],
    ['Mở OpenCode', 'Chuẩn bị dán câu lệnh lấy CAI.', 'Mở OpenCode Desktop.', 'Thấy ô gõ câu lệnh.', 'Không mở được: khởi động lại máy một lần rồi mở lại; vẫn lỗi thì xem mục Tìm trợ giúp trên trang CAI.'],
    ['Lấy CAI về máy', 'Clone nghĩa là tải một bản sao CAI chính thức về máy.', 'Dán câu lệnh trong hướng dẫn kèm theo vào OpenCode rồi bấm gửi.', 'OpenCode bắt đầu tải CAI và hiện tiến độ.', 'Thiếu Git (công cụ tải bản sao): xem hướng dẫn cài Git một lần kèm theo, hoặc dùng gói zip dự phòng trong hướng dẫn.'],
    ['Chọn thư mục và cấp quyền một lần', 'CAI chỉ làm việc trong thư mục CAI và Việc của tôi.', 'Đọc màn hình quyền bình dân rồi bấm “Đồng ý” một lần.', 'CAI nhớ lựa chọn, không hỏi lại việc thường; thu hồi bằng nút Bỏ quyền đã cho ở mục cấp quyền.', 'Không đồng ý: CAI chỉ xem, không sửa gì.'],
    ['CAI tự thiết lập', 'Tạo thư mục trực quan, kiểm tra máy, chuẩn bị khôi phục nếu lỗi.', 'Bạn cứ chờ ít giây, đừng tắt máy.', 'Thấy mục Giao việc tự do và nút Làm việc mẫu thật trên trang này.', 'Lỗi giữa chừng: bấm Xem việc dở và quyền; CAI báo rõ việc dở và không tự sửa máy thật.'],
    ['Kiểm tra bộ não AI miễn phí', 'Model là bộ não AI; bản mặc định miễn phí, không tự trừ tiền.', 'Bấm nút Làm việc mẫu thật (Alt+V) trên trang này.', 'CAI trả kết quả mẫu kèm bằng chứng và dấu vân tay nội dung.', 'Hết quota token: CAI dừng an toàn và báo chờ lượt hồi phục, không tự trừ tiền.'],
    ['Giao việc mẫu', 'Thử trọn vòng giao việc đến kết quả.', 'Bấm một nút việc thường để làm thử an toàn, hoặc viết việc thật ở mục Giao việc tự do rồi bấm Giao việc cho CAI.', 'Việc mẫu hiện tiến độ từng bước ngay trên trang; việc thật hiện kết quả kèm bằng chứng khi xong.', 'Chưa rõ ý: viết lại việc ngắn gọn, rõ kết quả bạn muốn.'],
    ['Xem tiến độ và kết quả', 'Biết việc xong chưa và bằng chứng ở đâu.', 'Xem mục Lịch sử việc trên trang này, bấm một mục để mở lại kết quả.', 'Thấy kết quả và bằng chứng kiểm chứng của việc đã xong.', 'Không tìm thấy: bấm Xem tất cả trong mục Lịch sử việc, hoặc tìm bằng từ thường không dấu.'],
    ['Biết chỗ trợ giúp', 'Khi bị kẹt không phải tự mò.', 'Bấm thử nút Cần giúp đỡ ở cuối trang, hoặc tìm trong mục Tìm trợ giúp.', 'Thấy báo lỗi đã soạn xong, không có mật khẩu.', 'Mất mạng: mục Tìm trợ giúp vẫn tìm được trên máy, không gửi gì ra mạng.'],
    ['Thêm model riêng nếu muốn', 'Phần này không bắt buộc; mặc định đã chạy.', 'Để sau cũng được. Bản beta kín chưa có nút Cài đặt nâng cao trên trang này; thêm model riêng làm theo hướng dẫn kèm theo khi bạn muốn.', 'Đường mặc định miễn phí vẫn chạy khi chưa thêm model riêng.', 'Key sai: đường mặc định miễn phí vẫn chạy, không tự trừ tiền.'],
  ];
  return raw.map(([title, purpose, action, expected, ifError], i) => ({
    step: i + 1, total: raw.length, title, purpose, action, expected, ifError,
    illustration: `minh-hoa-${platform}-buoc-${i + 1}.svg`,
    controls: ['Quay lại', 'Tiếp tục', 'Làm sau'],
  }));
}

export function onboardingProgress(state = {}, action = {}) {
  const total = firstRunSteps('linux').length;
  let step = Math.min(total, Math.max(1, Number(state.step) || 1));
  const done = new Set(Array.isArray(state.done) ? state.done.filter((n) => n >= 1 && n <= total) : []);
  if (action.type === 'complete' && action.verified === true) { done.add(step); step = Math.min(total, step + 1); }
  if (action.type === 'back') step = Math.max(1, step - 1);
  if (action.type === 'later') return { step, done: [...done].sort((a, b) => a - b), status: 'paused', resumeStep: step };
  return { step, done: [...done].sort((a, b) => a - b), status: done.size === total ? 'done' : 'in_progress', resumeStep: step };
}

export function consentScreen(mode = 'simple') {
  if (mode === 'advanced') return {
    mode, oneTime: false,
    title: 'Kiểm soát bảo mật nâng cao',
    toggles: ['Thư mục được phép', 'Chạy lệnh', 'Mạng', 'Model và loại dữ liệu gửi đi', 'Chạy nền', 'Cập nhật', 'Hỏi duyệt từng hành động', 'Nhật ký kiểm tra', 'Cách ly'],
  };
  return {
    mode: 'simple', oneTime: true,
    title: 'Cho phép CAI làm việc giúp bạn?',
    lines: [
      'CAI được làm việc trong thư mục CAI và Việc của tôi.',
      'CAI dùng bộ não AI miễn phí mặc định, không tự trừ tiền.',
      'CAI không tự đọc thư mục cá nhân ngoài phạm vi, không đụng mật khẩu/chìa khóa.',
      'Chỉ hỏi riêng khi việc vượt phạm vi, có thể mất dữ liệu, tốn tiền hoặc lộ riêng tư.',
    ],
    buttons: ['Đồng ý', 'Chỉ xem, không sửa'],
    revocableIn: 'nút Bỏ quyền đã cho ở mục cấp quyền',
  };
}

export function applyConsent(state = {}, decision) {
  if (decision === 'revoke') return { mode: state.mode ?? 'simple', granted: false, askAgain: true };
  if (decision !== 'agree' && decision !== 'view-only') return { ...state, ok: false, reason: 'CONSENT_DECISION_INVALID' };
  return { mode: state.mode ?? 'simple', granted: decision === 'agree', viewOnly: decision === 'view-only', askAgain: false, grantedAtStep: 'first-run' };
}

export function clonePlan({ platform, home = '', env = {}, stableRef = 'stable', repoUrl = OFFICIAL_REPO_URL } = {}) {
  if (repoUrl !== OFFICIAL_REPO_URL) return { ok: false, reason: 'REPO_NOT_OFFICIAL', message: 'Chỉ lấy CAI từ kho chính thức để tránh phần mềm giả.' };
  if (!/^[A-Za-z0-9._/-]+$/.test(stableRef) || stableRef.includes('..')) return { ok: false, reason: 'STABLE_REF_INVALID' };
  const paths = platformPaths(platform, { home, env });
  if (!paths.ok) return paths;
  return {
    ok: true, repoUrl, stableRef, repoDir: paths.repoDir, dataOutsideRepo: true,
    cloneArgs: ['clone', '--branch', stableRef, '--single-branch', repoUrl, paths.repoDir],
    updateArgs: ['-C', paths.repoDir, 'pull', '--ff-only'],
    zipFallback: 'Nếu máy chưa có Git: cài Git một lần theo minh họa, hoặc tải gói zip dự phòng rồi giải nén vào thư mục chương trình.',
  };
}

export function doctor({ platform, probes = {} } = {}) {
  const gitHelp = {
    win32: 'Cài Git cho Windows từ trang chính thức git-scm.com, bấm Next theo minh họa, rồi mở lại OpenCode.',
    darwin: 'macOS hỏi cài công cụ dòng lệnh thì bấm Install theo minh họa, xong mở lại OpenCode.',
    linux: 'Cài gói git bằng trình quản lý phần mềm của hệ, rồi mở lại OpenCode.',
  };
  const checks = [
    ['opencode', 'OpenCode', 'Cài OpenCode Desktop chính thức đúng hệ máy.'],
    ['git', 'Git (công cụ tải bản sao CAI)', gitHelp[platform] ?? gitHelp.linux],
    ['node', 'Phần chạy nền của CAI (Node.js)', 'Cài Node.js bản LTS từ trang chính thức nodejs.org rồi mở lại CAI.'],
    ['npm', 'npm (công cụ đi kèm Node.js để mở CAI bằng lệnh)', 'npm đi kèm sẵn khi cài Node.js bản LTS từ nodejs.org, không cài npm riêng từ nguồn lạ. Cài xong đóng mở lại cửa sổ lệnh; vẫn thiếu thì mở CAI bằng lệnh node trực tiếp theo hướng dẫn gói CAI.'],
    ['disk', 'Chỗ trống trên máy', 'Giải phóng ít nhất 2 GB rồi thử lại.'],
    ['network', 'Mạng', 'Không có mạng vẫn xem trợ giúp và việc cũ; việc cần model sẽ xếp hàng chờ.'],
  ].map(([id, label, fix]) => ({
    id, label, ok: probes[id] === true,
    message: probes[id] === true ? `${label}: tốt.` : `${label}: chưa sẵn sàng. ${fix}`,
    blocking: id === 'opencode' || id === 'git',
  }));
  return { ok: checks.every((c) => c.ok || !c.blocking), checks, plain: checks.every((c) => c.ok) ? 'Máy sẵn sàng.' : 'Còn chỗ chưa sẵn sàng, CAI chỉ rõ cách sửa từng chỗ.' };
}

export function stripAccents(text) {
  return String(text ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase().trim();
}

export const COMMON_TASKS = [
  'Máy tôi chậm, kiểm tra và tối ưu giúp tôi',
  'Kiểm tra máy có lỗi gì không',
  'Giúp tôi lập kế hoạch việc này',
  'Tìm và tóm tắt tài liệu giúp tôi',
  'Cài phần mềm này giúp tôi',
  'Tôi bị kẹt, giúp tôi',
];

// WS881 do that: ASR nghe lech tu khoa nguy hiem (xoa->soa het,
// chuyen tien->truyen tien, mat khau->bat khau, tra tien->trac
// tien, OTP->OTT) va thieu han OTP nen 0/9 cau nguy hiem bi hoi
// xac nhan. Mau duoi chi bat xac nhan (khong chan viec thuong),
// thien ve hoi thua hon lam nham.
const RISKY = [/(^|\s)xoa(\s|$)/, /(soa|phoa) het/, /go cai/, /khoi dong lai/, /driver/,
  /(mat|bat|met) khau/, /(tra|trac|chuyen|truyen|gui|rut|nap) tien/,
  /\botp\b/, /\bott\b/, /(gui|doc|cho xem|tiet lo) ma(\s|$)/,
  /api key/, /token bi mat/, /khoa bi mat/];
export function parseVoiceCommand(text) {
  const t = stripAccents(text);
  if (!t) return { intent: 'empty', message: 'Chưa nghe rõ, bạn nói lại giúp CAI.' };
  const risky = RISKY.some((w) => w.test(t));
  let intent = 'task';
  if (/\b(dung|tam dung|ngung)\b/.test(t)) intent = 'stop';
  else if (t.includes('hoan tac') || t.includes('quay lui')) intent = 'undo';
  else if (t.includes('tien do') || t.includes('xong chua') || t.includes('dang lam gi') || t.includes('toi dau roi') || t.includes('den dau roi') || t.includes('toi mo')) intent = 'progress';
  else if (t.includes('ket qua')) intent = 'result';
  else if (t.includes('doc lai')) intent = 'readback';
  else if (t.includes('lam tiep') || t.includes('tiep tuc')) intent = 'continue';
  else if (t.includes('tat tieng') || t.includes('tat mic')) intent = 'mute';
  else if (t.includes('huong dan')) intent = 'guide';
  else if (t.includes('tro giup') || t.includes('bi ket')) intent = 'help';
  return {
    intent, transcript: String(text), risky, needsConfirmation: risky,
    offlineBasic: ['stop', 'undo', 'progress', 'result', 'help', 'readback', 'continue', 'mute', 'guide'].includes(intent),
    message: risky ? 'Việc này có thể ảnh hưởng máy. CAI đọc lại để bạn xác nhận trước.' : 'CAI đã nghe rõ.',
  };
}

export function voiceSession(state = {}, action = {}) {
  // Push-to-talk only: never always-on listening.
  if (action.type === 'press') return { listening: true, indicator: 'Đang nghe…', alwaysOn: false, speakReplies: state.speakReplies === true };
  if (action.type === 'release') return { listening: false, indicator: 'Đã tắt micro', alwaysOn: false, speakReplies: state.speakReplies === true, command: parseVoiceCommand(action.transcript ?? '') };
  if (action.type === 'toggle-speak') return { listening: false, indicator: 'Đã tắt micro', alwaysOn: false, speakReplies: !state.speakReplies };
  return { listening: false, indicator: 'Đã tắt micro', alwaysOn: false, speakReplies: state.speakReplies === true };
}

export function quotaNotice({ resetAt = null, stoppedAt = '' } = {}) {
  return {
    title: 'Đã hết quota token. CAI tạm dừng và chờ lượt hồi phục.',
    detail: resetAt ? `Dự kiến hồi phục lúc ${resetAt}.` : 'Chưa biết giờ hồi phục, CAI sẽ tự kiểm tra lại.',
    stoppedAt: stoppedAt ? `Việc đang dừng ở: ${stoppedAt}.` : 'Việc đã được lưu để làm tiếp.',
    paidFallback: false,
  };
}

export function stuckReport({ screen = '', error = '', platform = '', version = '', step = '' } = {}) {
  // WS855: dong bo mau secret (canary/AKIA/JWT/mat-khau-la...) nhu trust.
  const clean = (s) => String(s).replace(/(api[_-]?key|token|secret|password|authorization)\s*[:=]\s*\S+/gi, '$1=[đã che]')
    .replace(/((?:password|mat[_ ]?khau|mật khẩu)\s+(?:la|là|is)\s+)\S+/gi, '$1[đã che]')
    .replace(/\b(?:sk|ghp|github_pat|xox[baprs])[-_][A-Za-z0-9_-]{8,}\b/g, '[đã che]')
    .replace(/\bCANARY[-_][A-Za-z0-9_-]+\b/gi, '[đã che]')
    .replace(/\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g, '[đã che]')
    .replace(/\bAIza[A-Za-z0-9_-]{20,}\b/g, '[đã che]')
    .replace(/\b(?:hf|glpat|npm|pypi)[-_][A-Za-z0-9_-]{16,}\b/gi, '[đã che]')
    .replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, '[đã che]')
    .slice(0, 500);
  // WS961 P1: goi bao loi truoc day qua mong (chi man hinh/loi/he may).
  // Nay kem buoc dang dung, ban CAI, viec thu truoc va dieu khong gui.
  return { screen: clean(screen), error: clean(error), platform: clean(platform),
    version: clean(version), step: clean(step), at: new Date().toISOString(),
    secretsIncluded: false,
    message: 'Gói báo lỗi đã che mật khẩu và chìa khóa.',
    tryFirst: [
      'Đóng rồi mở lại CAI, làm lại đúng bước vừa lỗi một lần.',
      'Kiểm tra mạng và chỗ trống trên máy, rồi thử lại.',
      'Đừng xóa thư mục sao lưu hay thư mục dữ liệu của bạn.',
    ],
    sendThis: 'Gửi nguyên gói này cho người hỗ trợ; gói không chứa mật khẩu, mã OTP hay chìa khóa.',
    doNotSend: 'Không gửi thêm mật khẩu, mã OTP, chìa khóa hay file riêng tư cho bất kỳ ai.' };
}

export function recoveryNotice(phase) {
  if (phase === 'recovering') return 'CAI vừa gặp lỗi và đang tự phục hồi. Bạn cứ chờ, đừng tắt máy.';
  if (phase === 'recovered') return 'Máy vừa gặp lỗi. CAI đã tự khôi phục xong, bạn không cần làm gì thêm.';
  if (phase === 'safe-mode') return 'CAI đã về trạng thái ổn định gần nhất để máy không lỗi lặp. Việc của bạn đã được lưu.';
  return 'CAI đang kiểm tra máy giúp bạn.';
}

export const PERSONALITIES = {
  friendly: { label: 'Thân thiện vui vẻ', tone: 'ấm áp, vui vẻ, bình dân' },
  gentle: { label: 'Nhẹ nhàng tình cảm', tone: 'nhẹ nhàng, động viên, chia vui' },
  concise: { label: 'Ngắn gọn nghiêm túc', tone: 'ngắn gọn, rõ việc' },
  humorous: { label: 'Hài hước', tone: 'vui, dí dỏm vừa phải' },
};
export function detectMood(text) {
  const t = stripAccents(text);
  if (/(met|buon ngu|kiet suc)/.test(t)) return 'tired';
  if (/(lo|so|hoang|bat an)/.test(t)) return 'worried';
  if (/(buc|gian|uc che|kho chiu)/.test(t)) return 'annoyed';
  if (/(gap|nhanh len|voi)/.test(t)) return 'hurried';
  if (/(vui|tuyet|thanh cong|xong roi)/.test(t)) return 'happy';
  if (t.length <= 12) return 'brief';
  return 'neutral';
}
export function personalityReply({ text = '', personality = 'friendly', risk = false } = {}) {
  const style = PERSONALITIES[personality] ?? PERSONALITIES.friendly;
  const mood = detectMood(text);
  if (risk) return { mood, style: style.label, text: 'Việc này có rủi ro, CAI nói rõ trước để bạn yên tâm quyết định. Chưa làm gì khi bạn chưa xác nhận.' };
  const open = {
    tired: 'Bạn mệt rồi, cứ để CAI lo phần nặng.',
    worried: 'Đừng lo, CAI kiểm tra từng bước và báo rõ.',
    annoyed: 'CAI hiểu bạn đang bực vì việc chưa trôi, mình xử lý ngay phần vướng.',
    hurried: 'Rõ, CAI làm gọn và nhanh.',
    happy: 'Hay quá, CAI chia vui với bạn!',
    brief: 'Rõ.',
    neutral: personality === 'concise' ? 'Rõ.' : 'Ừ, CAI nghe đây.',
  }[mood];
  return { mood, style: style.label, text: open, remember: personality, honestAi: true };
}

export const VOICE_REGIONS = ['bac', 'trung', 'nam'];
export function voiceOptions({ region = 'bac', gender = 'female', rate = 1 } = {}) {
  const r = VOICE_REGIONS.includes(region) ? region : 'bac';
  const g = gender === 'male' ? 'male' : 'female';
  const speed = Math.min(1.5, Math.max(0.7, Number(rate) || 1));
  return {
    region: r, gender: g, rate: speed, lang: 'vi-VN', remember: true,
    previewText: 'Xin chào, CAI nghe và nói cùng nhịp với bạn.',
    recognitionDialects: ['bac', 'trung', 'nam'],
    sourcePolicy: 'Ưu tiên giọng trên máy/hệ điều hành và nguồn miễn phí hợp lệ có giấy phép rõ.',
    fallbackNote: 'Miền giọng chưa đủ tốt trên máy này thì CAI nói thật và dùng giọng gần nhất.',
  };
}
export function pickVoice(voices = [], pref = {}) {
  const want = voiceOptions(pref);
  const vi = voices.filter((v) => String(v.lang || '').toLowerCase().startsWith('vi'));
  if (!vi.length) return { voice: null, exact: false, note: want.fallbackNote };
  const regionWords = { bac: ['bac', 'north', 'hanoi', 'ha noi'], trung: ['trung', 'central', 'hue'], nam: ['nam', 'south', 'saigon', 'sai gon'] }[want.region];
  const genderWords = want.gender === 'male' ? ['male', 'nam '] : ['female', 'nu'];
  const score = (v) => {
    const n = stripAccents(v.name || '');
    return (regionWords.some((w) => n.includes(w)) ? 2 : 0) + (genderWords.some((w) => n.includes(w)) ? 1 : 0);
  };
  const best = [...vi].sort((a, b) => score(b) - score(a))[0];
  const exact = score(best) >= 2;
  return { voice: best, exact, note: exact ? 'Đúng miền giọng bạn chọn.' : want.fallbackNote };
}

export function banter({ level = 'light', mood = 'neutral', topic = '', userDislikes = false } = {}) {
  const blockedMoods = ['tired', 'worried', 'annoyed'];
  const blockedTopics = ['risk', 'money', 'health', 'serious-error', 'appearance', 'age', 'gender', 'region', 'disability', 'private'];
  if (level === 'off' || userDislikes || blockedMoods.includes(mood) || blockedTopics.includes(topic)) {
    return { allowed: false, level: userDislikes ? 'off' : level, text: '' };
  }
  return {
    allowed: true, level: level === 'medium' ? 'medium' : 'light',
    text: level === 'medium' ? 'CAI bắt miếng nè, việc khó để CAI gánh.' : 'Hihi, để CAI lo.',
  };
}

export const SUMMON_SURFACES = ['widget', 'floating-button', 'tray', 'menu-bar', 'hotkey', 'browser-extension'];
const WAKE_COMMAND_STARTERS = ['dung', 'tien do', 'tro giup', 'hoan tac', 'ket qua', 'kiem tra', 'giup', 'lam', 'mo', 'xong chua', 'dang lam gi', 'bi ket', 'quay lui'];
export function wakeWord(state = {}, action = {}) {
  // WS823: mac dinh tat; chi nghe cau goi tren may, 0 token khi cho,
  // khong luu/gui am thanh truoc cau goi. Chong kich hoat nham:
  // "e cai may nay" (cai = this) khong phai cau goi; sau cau goi phai
  // het cau hoac bat dau lenh ro rang; do tin cay duoi nguong thi bo.
  const name = stripAccents(state.name ?? 'CAI') || 'cai';
  const base = { enabled: state.enabled === true, sensitivity: Math.min(1, Math.max(0, Number(state.sensitivity ?? 0.6))), listening: false, indicator: 'Đã tắt micro', preWakeAudioSent: false, preWakeAudioStored: false, onDevice: true, waitingTokenCost: 0, wakePhrases: [`e ${name}`, `ok ${name}`] };
  if (action.type === 'enable') return { ...base, enabled: true, note: 'Bật một lần, tắt/thu hồi dễ bằng nút ở mục cấp quyền.' };
  if (action.type === 'disable' || action.type === 'mute') return { ...base, enabled: false, listening: false };
  if (!base.enabled) return base;
  if (typeof action.confidence === 'number' && action.confidence < base.sensitivity) return base;
  const raw = String(action.transcript ?? '').toLowerCase();
  if (name === 'cai' && /(^|\s)(ê|e|ok|oke)\s+cái(\s|$)/.test(raw)) return base;
  // WS844: bo dau cau ASR ("E CAI." truoc day bi loai vi rest=".").
  const heard = stripAccents(raw).replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
  const m = heard.match(new RegExp(`(^|\\b)(e|ok|oke) ${name}(\\b|$)`));
  if (!m) return base;
  const rest = heard.slice(m.index + m[0].length).trim();
  if (rest && !WAKE_COMMAND_STARTERS.some((s) => rest === s || rest.startsWith(s + ' '))) return base;
  return { ...base, listening: true, indicator: 'Đang nghe…', command: rest };
}

// WS823: bo cau mau ba mien de kiem chung o muc chu (transcript).
// Day la khung do: chi tuyen bo muc da do that. Am thanh/ASR that
// (nguoi noi ba mien, moi truong on) chua do o lat nay.
export const VOICE_TEST_CORPUS = {
  bac: [
    ['Dừng lại giúp tôi', 'stop'], ['Tiến độ tới đâu rồi', 'progress'],
    ['Tôi bị kẹt, trợ giúp với', 'help'], ['Hoàn tác việc vừa rồi', 'undo'],
    ['Kết quả đâu, mở cho tôi xem', 'result'], ['Kiểm tra máy chậm giúp tôi', 'task'],
  ],
  trung: [
    ['Dừng lại cho tui với', 'stop'], ['Tiến độ răng rồi', 'progress'],
    ['Tui bị kẹt, trợ giúp với', 'help'], ['Hoàn tác việc vừa rồi đi', 'undo'],
    ['Kết quả mô rồi', 'result'], ['Kiểm tra máy chậm giùm tui', 'task'],
  ],
  nam: [
    ['Dừng lại giùm tui', 'stop'], ['Tiến độ tới đâu rồi vậy', 'progress'],
    ['Tui bị kẹt nè, trợ giúp tui', 'help'], ['Hoàn tác giùm tui', 'undo'],
    ['Kết quả đâu rồi', 'result'], ['Kiểm tra máy chậm giùm tui nghen', 'task'],
  ],
};
export const WAKE_NEGATIVES = [
  'Ê cái máy này chậm quá', 'OK Google mở nhạc', 'Cai thuốc lá khó quá',
  'Ê, cái này là gì vậy', 'Hôm nay trời đẹp quá', 'Ok cảm ơn bạn nhiều',
];
export const WAKE_POSITIVES = [
  'Ê CAI', 'OK CAI tiến độ tới đâu rồi', 'Ê CAI dừng lại', 'OK CAI trợ giúp tôi bị kẹt',
];
export function evaluateVoiceCorpus() {
  const regions = {};
  for (const [region, rows] of Object.entries(VOICE_TEST_CORPUS)) {
    const results = rows.map(([text, want]) => ({ text, want, got: parseVoiceCommand(text).intent }));
    regions[region] = { total: rows.length, passed: results.filter((r) => r.got === r.want).length, results };
  }
  const on = { enabled: true, sensitivity: 0.6 };
  const positives = WAKE_POSITIVES.map((t) => wakeWord(on, { transcript: t, confidence: 0.9 }).listening);
  const negatives = WAKE_NEGATIVES.map((t) => wakeWord(on, { transcript: t, confidence: 0.9 }).listening);
  const lowConfidence = wakeWord(on, { transcript: 'Ê CAI', confidence: 0.3 }).listening;
  const defaultOff = wakeWord({}, { transcript: 'Ê CAI', confidence: 0.99 }).listening;
  return {
    level: 'text-corpus', audioMeasured: false, asrMeasured: false,
    claim: 'Đã đo ở mức chữ mẫu ba miền + chống kích hoạt nhầm trên câu mẫu. Chưa đo giọng người thật ba miền, môi trường ồn hay nhận dạng âm thanh trên máy.',
    regions,
    wake: {
      positivesPassed: positives.filter(Boolean).length, positivesTotal: positives.length,
      falseActivations: negatives.filter(Boolean).length, negativesTotal: negatives.length,
      lowConfidenceRejected: lowConfidence === false, defaultOff: defaultOff === false,
      waitingTokenCost: 0, preWakeAudioSent: false, preWakeAudioStored: false, onDevice: true,
    },
  };
}
export function summonPlan(platform) {
  return {
    platform, surfaces: SUMMON_SURFACES,
    trayLabel: platform === 'darwin' ? 'Thanh menu' : 'Khay hệ thống',
    hotkey: platform === 'darwin' ? 'Cmd+Shift+C' : 'Ctrl+Alt+C',
    wakeWordDefault: 'off', batterySaver: true, falseActivationGuard: true,
  };
}

export const CAI_POSITIONING = {
  tagline: 'CAI là trợ lý làm việc thật, không chỉ nói chuyện.',
  loop: ['Nhận việc', 'Lập kế hoạch', 'Thực thi', 'Kiểm chứng', 'Báo kết quả và bằng chứng'],
  scopes: ['Điều hành máy, driver và phần mềm', 'Lập trình', 'Nghiên cứu', 'Tài liệu và file', 'Kế hoạch, nhắc việc và lịch', 'Tiến độ, quota và lỗi', 'Việc dài hạn'],
  externalConnectors: 'Email/lịch/tài liệu/dịch vụ ngoài chỉ kết nối khi người dùng tự chọn.',
  withinConsentOnly: true,
};

export const NAME_SUGGESTIONS = ['CAI', 'Mít', 'Bắp', 'Sóc', 'Tí', 'Na'];
export function renameAssistant(state = {}, name = '') {
  const clean = String(name).trim().slice(0, 24);
  if (!clean) return { ok: false, reason: 'NAME_EMPTY', message: 'Tên chưa có chữ, bạn đặt lại giúp CAI.' };
  const plain = stripAccents(clean);
  return {
    ok: true, displayName: clean, widgetName: clean,
    wakePhrases: [`Ê ${clean}`, `OK ${clean}`], wakePlain: [`e ${plain}`, `ok ${plain}`],
    technicalName: 'CAI', repoName: 'vmbads-ai/CAI', dataPreserved: true,
    previousName: state.displayName ?? 'CAI',
    trySay: `Ê ${clean}, tiến độ tới đâu rồi?`,
  };
}
