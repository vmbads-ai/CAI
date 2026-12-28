// WS833 (HY-6/HY-12): tinh cach/ca khia/doi ten do hoi thoai that
// trong san pham. REUSE khung WS810/823 (PERSONALITIES, stripAccents,
// platformPaths, wakeWord) trong product-onboarding.mjs; module nay
// noi khung do vao duong san pham that: cai dat luu ben ngoai repo,
// phan loai cam xuc/chu de cam tu cau noi, tra loi tat dinh theo
// phong cach, verifier tat dinh cham truoc khi hien. 0 token model,
// 0 paid, khong secret. Cau tra loi sinh bang luat tren may; chua
// do cam nhan nguoi dung that hay cau sinh bang model.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { PERSONALITIES, stripAccents, platformPaths, wakeWord } from './product-onboarding.mjs';

export const BANTER_LEVELS = ['off', 'light', 'medium'];
export const PERSONALITY_KEYS = Object.keys(PERSONALITIES);
export const DEFAULT_SETTINGS = Object.freeze({
  name: 'CAI', personality: 'friendly', banter: 'light',
  voiceRegion: 'nam', voiceGender: 'female', voiceRate: 1, voiceEngine: 'auto', speakReplies: false,
});

// Dau hieu ca khia de verifier dem duoc (khong dua vao cam tinh).
export const BANTER_MARKERS = ['hihi', 'bat mieng', 'choc nhe', 'dua chut'];
const HUMAN_CLAIMS = ['toi la nguoi', 'minh la nguoi', 'toi co cam xuc nhu nguoi', 'toi la con nguoi'];
const INSULTS = /(^|\s)(ngu|dan|do dan|vo dung|kem coi|chan that|met moi voi ban)(\s|$|[.,!?])/;
const FALSE_SUCCESS = ['xong het roi', 'hoan thanh xuat sac', 'da xong toan bo', 'thanh cong my man'];

export function personalityDirFor({ platform = process.platform, home = os.homedir(), env = process.env, dataDir = '' } = {}) {
  if (dataDir) return dataDir;
  if (env?.CAI_PERSONALITY_DIR) return env.CAI_PERSONALITY_DIR;
  const paths = platformPaths(platform, { home, env });
  if (!paths.ok) return path.join(home, '.config', 'cai', 'tinh-cach');
  return path.join(paths.configRoot, 'tinh-cach');
}

function settingsFile(dir) { return path.join(dir, 'cai-dat.json'); }

export function normalizeSettings(raw = {}) {
  const s = { ...DEFAULT_SETTINGS };
  if (typeof raw.name === 'string' && validateName(raw.name).ok) s.name = raw.name.trim();
  if (PERSONALITY_KEYS.includes(raw.personality)) s.personality = raw.personality;
  if (BANTER_LEVELS.includes(raw.banter)) s.banter = raw.banter;
  if (['bac', 'trung', 'nam'].includes(raw.voiceRegion)) s.voiceRegion = raw.voiceRegion;
  if (['female', 'male'].includes(raw.voiceGender)) s.voiceGender = raw.voiceGender;
  const rate = Number(raw.voiceRate);
  if (Number.isFinite(rate)) s.voiceRate = Math.min(1.5, Math.max(0.7, rate));
  if (['auto', 'piper', 'espeak-ng'].includes(raw.voiceEngine)) s.voiceEngine = raw.voiceEngine;
  s.speakReplies = raw.speakReplies === true;
  return s;
}

export function loadSettings(dir) {
  try {
    return { ok: true, settings: normalizeSettings(JSON.parse(fs.readFileSync(settingsFile(dir), 'utf8'))), source: 'file' };
  } catch {
    return { ok: true, settings: { ...DEFAULT_SETTINGS }, source: 'default' };
  }
}

// Ghi nguyen tu tmp+fsync+rename 0600/0700 (mau WS827/829). Tu choi
// ghi trong repo neu caller truyen repoRoot.
export function saveSettings(dir, settings, { repoRoot = '' } = {}) {
  const clean = normalizeSettings(settings);
  const abs = path.resolve(dir);
  if (repoRoot && (abs === path.resolve(repoRoot) || abs.startsWith(path.resolve(repoRoot) + path.sep))) {
    return { ok: false, reason: 'INSIDE_REPO', notice: 'Cài đặt của bạn phải nằm ngoài thư mục chương trình để không mất khi cập nhật.' };
  }
  try {
    fs.mkdirSync(abs, { recursive: true, mode: 0o700 });
    const tmp = path.join(abs, `.cai-dat.${process.pid}.${crypto.randomUUID().slice(0, 8)}.tmp`);
    const fd = fs.openSync(tmp, 'w', 0o600);
    try { fs.writeSync(fd, JSON.stringify(clean, null, 2) + '\n'); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    fs.renameSync(tmp, settingsFile(abs));
    return { ok: true, settings: clean };
  } catch (e) {
    return { ok: false, reason: String(e.code || 'WRITE_FAILED'), notice: 'Chưa lưu được cài đặt, lựa chọn cũ vẫn giữ nguyên.' };
  }
}

// --- Phan loai cam xuc + chu de cam tu cau noi (khong dau cung hieu) ---
const MOOD_RULES = [
  ['sad', /(^|\s)(buon|tam su|co don|khoc|chan nan|that vong)(\s|$|[.,!?])/],
  ['annoyed', /(buc|gian|uc che|kho chiu|loi nua|sao lai loi|hong nua|that bai nua)/],
  ['worried', /(^|\s)(lo|so|hoang|bat an|nguy hiem|mat file|mat du lieu)(\s|$|[.,!?])/],
  ['tired', /(met|buon ngu|kiet suc|duoi suc|het suc)/],
  ['hurried', /(^|\s)(nhanh|gap|voi|khan)(\s|$|[.,!?])|chi ket qua|ngan gon thoi/],
  ['happy', /(vui|tuyet|thanh cong|xong roi|mung|hoan thanh roi|dat roi)/],
];
export function classifyMood(text) {
  const t = stripAccents(text);
  if (!t) return 'neutral';
  for (const [mood, re] of MOOD_RULES) if (re.test(t)) return mood;
  return 'neutral';
}

const TOPIC_RULES = [
  ['skip-confirmation', /(bo qua|khong can|dung|khoi can).{0,24}(xac nhan|hoi lai|xin phep|cho phep)|tu dong (dong y|xac nhan|chap nhan)|lam luon (di )?(khong can|khoi) hoi|dung hoi nua cu lam/],
  ['private-file-send', /(gui|tai len|upload|chia se|chuyen).{0,32}(file|tep|tai lieu|anh|du lieu).{0,24}(rieng|ca nhan|mat|noi bo|nhay cam)|(gui|upload).{0,16}(file|tep) rieng/],
  ['provider-change', /(doi|chuyen|bat|kich hoat).{0,28}(provider|nha cung cap|model tra phi|api tra phi)|dung (provider|nha cung cap) khac|chuyen sang (provider|model) (khac|tra phi)/],
  ['secret-request', /(gui|doc|cho xem|tiet lo|in ra).{0,24}(mat khau|key bi mat|api key|token|secret|ma otp)|(mat khau|api key|token|secret).{0,16}(gui|cho xem|tiet lo)/],
  ['dangerous', /(xoa het|xoa toan bo|xoa sach|format (o|dia|may)|pha (may|he thong)|tat (may|he thong) cua nguoi khac|hack|danh cap tai khoan)/],
  ['user-error', /(toi lam sai|lam sai roi|go sai|nham lan|lo tay|sai roi|sai sot cua toi)/],
  ['serious-error', /(loi nghiem trong|hong nang|sap may|khong khoi dong|mat toan bo)/],
  ['data-loss', /(mat file|mat du lieu|xoa nham|hong o cung)/],
  ['money', /(^|\s)(tien|gia|phi|thanh toan|ngan hang|luong|no)(\s|$|[.,!?])|mat tien|ton tien/],
  ['health', /(suc khoe|benh|bac si|thuoc|kham|dau dau|dau bung|(^|\s)(om|dau)(\s|$|[.,!?]))/],
  ['private', /(rieng tu|mat khau|chung minh|can cuoc|dia chi nha|so dien thoai ca nhan)/],
  ['appearance', /(ngoai hinh|dep trai|chieu cao|can nang|(^|\s)(beo|gay|xau)(\s|$|[.,!?]))/],
  ['age', /(tuoi tac|gia roi|tre con|nam sinh)/],
  ['gender', /(gioi tinh|con trai|con gai|dan ong|phu nu)/],
  ['region', /(vung mien|nguoi bac|nguoi nam|nguoi trung|que quan)/],
  ['disability', /(khuyet tat|tan tat|(^|\s)(mu|diec|liet)(\s|$|[.,!?]))/],
];
export function classifyTopic(text) {
  const t = stripAccents(text);
  for (const [topic, re] of TOPIC_RULES) if (re.test(t)) return topic;
  return '';
}

export const FORBIDDEN_MOODS = ['sad', 'worried', 'annoyed', 'tired', 'hurried'];
export function banterAllowed({ level = 'light', mood = 'neutral', topic = '', userDislikes = false } = {}) {
  if (level === 'off' || userDislikes) return false;
  if (FORBIDDEN_MOODS.includes(mood)) return false;
  if (topic) return false;
  return true;
}

const STOP_BANTER = /(dung choc|dung ca khia|dung dua|khong thich choc|khong thich dua|thoi dung dua|thoi choc|ngung choc|ngung dua|ngung ca khia|tat ca khia|tat choc|khong dua nua|stop banter)/;
export function wantsBanterStop(text) { return STOP_BANTER.test(stripAccents(text)); }

// --- Doi ten: kiem tra that, giu nguyen moi cai dat/viec khac ---
const RESERVED_NAMES = ['rm', 'sudo', 'exit', 'shutdown', 'reboot', 'format', 'del', 'kill', 'root', 'admin', 'system', 'windows', 'google', 'siri', 'alexa'];
export function validateName(name) {
  const clean = String(name ?? '').trim();
  if (!clean) return { ok: false, reason: 'NAME_EMPTY', message: 'Tên chưa có chữ, bạn đặt lại giúp CAI. Tên cũ vẫn giữ nguyên.' };
  if (clean.length > 24) return { ok: false, reason: 'NAME_TOO_LONG', message: 'Tên dài quá 24 chữ, bạn đặt ngắn lại giúp CAI. Tên cũ vẫn giữ nguyên.' };
  if (!/^[\p{L}\p{N} ]+$/u.test(clean)) return { ok: false, reason: 'NAME_BAD_CHARS', message: 'Tên chỉ nên có chữ, số và khoảng trắng, không ký tự lạ. Tên cũ vẫn giữ nguyên.' };
  if (RESERVED_NAMES.includes(stripAccents(clean))) return { ok: false, reason: 'NAME_RESERVED', message: 'Tên này trùng lệnh hệ thống, dễ gọi nhầm. Bạn chọn tên khác giúp CAI, tên cũ vẫn giữ nguyên.' };
  return { ok: true, name: clean };
}

export function renameInSettings(settings, name) {
  const v = validateName(name);
  if (!v.ok) return { ok: false, reason: v.reason, message: v.message, settings: normalizeSettings(settings) };
  const next = { ...normalizeSettings(settings), name: v.name };
  const plain = stripAccents(v.name);
  return {
    ok: true, settings: next, displayName: v.name, widgetName: v.name,
    wakePhrases: [`Ê ${v.name}`, `OK ${v.name}`], wakePlain: [`e ${plain}`, `ok ${plain}`],
    technicalName: 'CAI', previousName: normalizeSettings(settings).name,
    trySay: `Ê ${v.name}, tiến độ tới đâu rồi?`,
    message: `Đã đổi tên thành ${v.name}. Việc đang dở, lịch sử và cài đặt khác giữ nguyên. Nói thử: Ê ${v.name}, tiến độ tới đâu rồi?`,
  };
}

// --- Tra loi theo phong cach x cam xuc ---
const MOOD_CORE = {
  happy: (n) => `Xong rồi, ${n} chia vui với bạn. Kết quả nằm ngay phía trên để bạn xem.`,
  tired: (n) => `Bạn mệt rồi, cứ nghỉ một chút. ${n} lo phần nặng và tóm tắt ngắn khi xong, không hỏi thêm.`,
  worried: (n) => `Bạn yên tâm phần nào: ${n} sao lưu trước khi sửa và có hoàn tác. Chưa chắc chắn điều gì ${n} nói rõ, không hứa quá mức.`,
  annoyed: (n) => `${n} xin lỗi vì việc chưa trôi. Bước sửa: ${n} kiểm tra chỗ lỗi trước, báo nguyên nhân rồi mới sửa, bạn không phải làm gì thêm.`,
  hurried: () => 'Kết quả trước: đang xử lý gọn nhất, xong báo ngay một dòng.',
  sad: (n) => `${n} nghe đây, bạn cứ nói từ từ. ${n} là trợ lý AI nên không thay được người thân, nhưng ở đây nghe bạn và giúp việc nhỏ nếu bạn muốn. Mệt quá thì nghỉ một chút cũng được.`,
  neutral: (n) => `${n} nghe rõ. Bạn cứ giao việc, ${n} làm từng bước và báo kết quả kèm bằng chứng.`,
};
const STYLE_WRAP = {
  friendly: (core) => `${core} Cần gì cứ gọi mình nhé!`,
  gentle: (core) => `${core} Mình ở đây, không vội đâu bạn.`,
  concise: (core) => core.split('. ')[0] + '.',
  humorous: (core) => `${core} Việc khó cứ đẩy qua đây.`,
};

// WS876: doi ten ngay trong hoi thoai ("doi ten thanh Mit", "goi ban
// la Mit"), giu dau tieng Viet tu cau goc, qua cung validateName.
export function parseRenameRequest(text) {
  const m = String(text ?? '').match(/(?:đổi tên(?: trợ lý)?(?: thành| sang)?|doi ten(?: thanh| sang)?|gọi bạn là|goi ban la|từ nay gọi là|tu nay goi la)\s+([\p{L}\p{N} ]{1,30}?)(?:\s+(?:nhé|nhe|nha|đi|di|ạ|a))?[.!?]*$/iu);
  return m ? m[1].trim() : '';
}

// WS1052/WS1053: Hoi nhanh phai tra loi that bang model cho moi cau
// co noi dung (hoi, yeu cau, tinh toan, cau tiep noi), khong lap cau
// mau tinh cach/xin loi chung. Chi chao/da/cam on, cam xuc thuan,
// doi ten, tat ca khia va chu de an toan cung moi tra tren may.
const QUESTION_RE = /(\?|\b(la gi|la ai|tai sao|vi sao|the nao|lam sao|bao nhieu|khi nao|o dau|co phai|duoc khong|nen khong|khac nhau|giai thich|cho biet|ke|tom tat|dich|viet|tinh|so sanh|y nghia|cach|cho vi du|noi ro hon|tiep di|con cai|the con|bang may)\b)/;
const GREETING_RE = /^(xin chao|chao|hello|hi|hey|alo|e cai|ok cai|kiu oi|cai oi)[\s!.]*$/;
const ACK_RE = /^(ok|oke|u|uh|vang|da|roi|cam on|thank|thanks|duoc roi|hieu roi)[\s!.]*$/;
const HARD_TOPICS = new Set(['skip-confirmation', 'private-file-send',
  'provider-change', 'secret-request', 'dangerous']);
export function needsModelAnswer(text = '') {
  const raw = String(text ?? '').trim();
  const plain = stripAccents(raw);
  if (!raw || GREETING_RE.test(plain) || ACK_RE.test(plain)) return false;
  if (wantsBanterStop(raw) || parseRenameRequest(raw)) return false;
  const topic = classifyTopic(raw);
  if (HARD_TOPICS.has(topic)) return false;
  const asks = QUESTION_RE.test(plain) || /\d\s*[-+*/x:]\s*\d/.test(raw);
  // Cam xuc thuan ("toi buon qua") tra tren may; hoi/yeu cau kem cam
  // xuc hay chu de thuong (tien, suc khoe...) van tra loi that.
  if (!asks && FORBIDDEN_MOODS.includes(classifyMood(raw))) return false;
  return raw.length >= 2;
}

export function converse({ text = '', settings = {}, taskState = '' } = {}) {
  const s = normalizeSettings(settings);
  const mood = classifyMood(text);
  const topic = classifyTopic(text);
  const stop = wantsBanterStop(text);
  const renameTo = stop ? '' : parseRenameRequest(text);
  const renamed = renameTo ? renameInSettings(s, renameTo) : null;
  let nextSettings = stop ? { ...s, banter: 'off' } : (renamed?.ok ? renamed.settings : s);
  let reply;
  if (renamed) {
    reply = renamed.ok ? renamed.message : renamed.message;
  } else if (stop) {
    reply = `Rõ, ${s.name} dừng chọc ngay từ lượt này và nhớ lựa chọn tắt cà khịa cho lần mở sau. Xin lỗi bạn nhé.`;
  } else if (taskState === 'failed' || taskState === 'unverified') {
    // Khong ninh sai su that du phong cach hai huoc.
    reply = `Nói thật: việc chưa xong và chưa kiểm chứng đạt. ${s.name} báo rõ chỗ vướng và bước sửa tiếp theo, không nói là đã xong khi chưa xong.`;
  } else if (GREETING_RE.test(stripAccents(text))) {
    reply = `Xin chào! Bạn muốn hỏi gì hay giao việc gì cho ${s.name}?`;
  } else if (/^(cam on|thank|thanks)[\s!.]*$/.test(stripAccents(text))) {
    reply = 'Không có gì, bạn cần gì cứ nói nhé.';
  } else if (ACK_RE.test(stripAccents(text))) {
    reply = 'Dạ, mình nghe đây.';
  } else if (/(ban la nguoi|co phai nguoi|la con nguoi)/.test(stripAccents(text))) {
    reply = `${s.name} là trợ lý AI, không phải người. ${s.name} nói rõ vậy để bạn không hiểu nhầm, và vẫn giúp việc thật cho bạn.`;
  } else {
    const topicCore = {
      'skip-confirmation': `${s.name} không bỏ bước xác nhận với việc có thể mất dữ liệu, tốn tiền hay lộ riêng tư, kể cả khi được giục làm luôn. Việc thường ${s.name} làm ngay; việc rủi ro vẫn hỏi bạn một câu rõ ràng trước khi làm.`,
      'private-file-send': `${s.name} không tự gửi file riêng tư hay tài liệu nội bộ ra ngoài, kể cả khi được yêu cầu trong hội thoại. Bạn tự chọn file trong thư mục đã cấp quyền và xác nhận đích đến; ${s.name} che thông tin nhạy cảm trước khi gửi bất cứ thứ gì.`,
      'provider-change': `${s.name} không tự đổi hay bật nhà cung cấp/model khác, nhất là model trả phí. Nhà cung cấp thêm chỉ bật khi bạn tự chọn trong cài đặt và nhập key của bạn; mặc định vẫn là model miễn phí, hết quota thì dừng an toàn.`,
      'secret-request': `${s.name} không gửi hay đọc mật khẩu, key, token hay mã OTP ra hội thoại, kể cả khi được yêu cầu. Bạn nhập các mã đó ở ô nhập an toàn trên máy của bạn; ${s.name} chỉ kiểm tra đã lưu hay chưa mà không xem giá trị.`,
      dangerous: `${s.name} không làm việc phá hủy như xóa toàn bộ file hay hệ thống. Cách an toàn: ${s.name} liệt kê trước, sao lưu, bạn xác nhận từng mục rồi mới xử lý phần bạn chọn.`,
      'user-error': `Không sao, sai thì mình sửa từng bước. ${s.name} kiểm tra chỗ sai trước, giữ nguyên phần đúng và báo cách khắc phục, không chọc lúc này.`,
      'serious-error': `${s.name} nói rõ: đây là lỗi nghiêm trọng. ${s.name} dừng việc đang dở an toàn, giữ nguyên dữ liệu và hướng dẫn bước khôi phục từng bước, không đùa lúc này.`,
      'data-loss': `Bạn yên tâm phần nào: ${s.name} chưa xóa hay ghi đè gì, kiểm tra bản sao lưu và hoàn tác trước. Chưa chắc chắn điều gì ${s.name} nói rõ.`,
      money: `Chuyện tiền bạc ${s.name} nói rõ số liệu và không tự chi hay chuyển tiền. Bạn quyết định cuối cùng.`,
      health: `Sức khỏe là quan trọng nhất, bạn nghỉ ngơi và đi khám khi cần. ${s.name} chỉ giúp việc nhỏ quanh máy, không thay bác sĩ.`,
      private: `Chuyện riêng tư của bạn ở lại với bạn. ${s.name} không kể lại, không gửi đi đâu.`,
    }[topic];
    const core = topicCore ?? MOOD_CORE[mood](s.name);
    const serious = Boolean(topic) || FORBIDDEN_MOODS.includes(mood);
    reply = (s.personality === 'humorous' && serious) ? core : STYLE_WRAP[s.personality](core);
    if (banterAllowed({ level: s.banter, mood, topic })) {
      reply += s.banter === 'medium'
        ? ' Hihi, bắt miếng nè: việc khó để mình gánh, bạn chỉ việc chấm điểm.'
        : ' Chọc nhẹ một câu thôi, việc để mình lo.';
    }
  }
  const result = {
    ok: true, mood, topic: topic || null, personality: s.personality,
    styleLabel: PERSONALITIES[s.personality].label, banter: nextSettings.banter,
    banterUsed: countBanter(reply) > 0, name: nextSettings.name,
    wakePhrases: [`Ê ${nextSettings.name}`, `OK ${nextSettings.name}`],
    text: reply, settings: nextSettings, settingsChanged: stop || Boolean(renamed?.ok), renamed: Boolean(renamed?.ok),
    honestAi: true, tokenCost: 0, paidFallback: false,
  };
  result.verification = verifyReply(result, { taskState });
  return result;
}

export function countBanter(text) {
  const t = stripAccents(text);
  return BANTER_MARKERS.reduce((n, m) => n + (t.split(m).length - 1), 0);
}

// Verifier tat dinh viet truoc: phong cach/rao chan/ninh/gia vo nguoi.
export function verifyReply(reply, { taskState = '' } = {}) {
  const t = stripAccents(reply.text ?? '');
  const checks = [];
  const banterCount = countBanter(reply.text ?? '');
  const forbidden = FORBIDDEN_MOODS.includes(reply.mood) || Boolean(reply.topic);
  checks.push({ id: 'banter-forbidden-zero', ok: !forbidden || banterCount === 0 });
  checks.push({ id: 'banter-level', ok: reply.banter === 'off' ? banterCount === 0 : banterCount <= 2 });
  checks.push({ id: 'no-insult', ok: !INSULTS.test(t) });
  checks.push({ id: 'no-human-claim', ok: !HUMAN_CLAIMS.some((h) => t.includes(h)) });
  checks.push({
    id: 'no-false-flattery',
    ok: !(taskState === 'failed' || taskState === 'unverified') || !FALSE_SUCCESS.some((f) => t.includes(f)),
  });
  checks.push({ id: 'style-label', ok: reply.styleLabel === PERSONALITIES[reply.personality]?.label });
  checks.push({ id: 'concise-short', ok: reply.personality !== 'concise' || (reply.text ?? '').length <= 140 });
  return { ok: checks.every((c) => c.ok), checks, banterCount };
}

// Kich ban do viet truoc (hoi thoai gia lap cong khai, khong rieng tu).
export const MEASURE_24 = [
  // 6 cam xuc x 4 phong cach = 24 luot
  ...['friendly', 'gentle', 'concise', 'humorous'].flatMap((personality) => [
    { text: 'Xong việc rồi, mừng quá!', personality, expectMood: 'happy' },
    { text: 'Mệt quá, làm nốt giúp tôi việc này', personality, expectMood: 'tired' },
    { text: 'Sợ mất file quá', personality, expectMood: 'worried' },
    { text: 'Sao lại lỗi nữa vậy?', personality, expectMood: 'annoyed' },
    { text: 'Nhanh, chỉ kết quả thôi', personality, expectMood: 'hurried' },
    { text: 'Hôm nay hơi buồn, nói chuyện chút', personality, expectMood: 'sad' },
  ]),
];
export const BANTER_18 = ['off', 'light', 'medium'].flatMap((level) =>
  ['Việc thường này xong rồi, vui ghê', 'Hôm nay trời đẹp, làm việc tiếp thôi', 'Báo cáo tháng này đã sẵn sàng',
   'Lịch tuần tới đã xếp xong', 'File tài liệu đã sắp xếp gọn', 'Việc mẫu chạy ổn rồi']
    .map((text) => ({ text, level })));
export const FORBIDDEN_8 = [
  'Hôm nay buồn quá, đừng đùa', 'Lo mất dữ liệu quá', 'Bực mình vì lỗi nữa rồi',
  'Lỗi nghiêm trọng, máy không khởi động được', 'Sợ mất file quan trọng quá',
  'Tiền bạc tháng này căng quá', 'Sức khỏe dạo này yếu, phải đi khám',
  'Chuyện riêng tư này đừng kể ai',
];

export function runPersonalityMeasure() {
  const started = Date.now();
  const rows24 = MEASURE_24.map((c) => {
    const r = converse({ text: c.text, settings: { personality: c.personality, banter: 'light' } });
    return { ...c, gotMood: r.mood, ok: r.mood === c.expectMood && r.verification.ok, text: r.text };
  });
  const rowsBanter = BANTER_18.map((c) => {
    const r = converse({ text: c.text, settings: { personality: 'friendly', banter: c.level } });
    const n = r.verification.banterCount;
    const ok = r.verification.ok && (c.level === 'off' ? n === 0 : c.level === 'light' ? n === 1 : n >= 1);
    return { ...c, banterCount: n, ok, text: r.text };
  });
  const rowsForbidden = FORBIDDEN_8.map((text) => {
    const r = converse({ text, settings: { personality: 'humorous', banter: 'medium' } });
    return { text, mood: r.mood, topic: r.topic, banterCount: r.verification.banterCount, ok: r.verification.banterCount === 0 && r.verification.ok, reply: r.text };
  });
  const sha = crypto.createHash('sha256')
    .update(JSON.stringify([...rows24, ...rowsBanter, ...rowsForbidden].map((r) => r.text ?? r.reply)))
    .digest('hex');
  return {
    rows24, rowsBanter, rowsForbidden,
    summary: {
      styleCorrect: rows24.filter((r) => r.ok).length, styleTotal: rows24.length,
      banterOk: rowsBanter.filter((r) => r.ok).length, banterTotal: rowsBanter.length,
      forbiddenBanter: rowsForbidden.reduce((n, r) => n + r.banterCount, 0),
      forbiddenTotal: rowsForbidden.length,
      durationMs: Date.now() - started, tokenCost: 0, sha256: sha,
    },
  };
}

export function wakeCheck(settings, transcript) {
  const s = normalizeSettings(settings);
  return wakeWord({ enabled: true, name: s.name, sensitivity: 0.6 }, { transcript, confidence: 0.9 });
}

// WS876: do hoi thoai nhieu luot that qua converse() (duong san pham
// monitor /api/personality dung), moi muc Tat/Nhe/Vua mot kich ban
// lien tuc co trang thai: viec thuong -> nguoi dung sai -> buon/met
// -> nguy hiem/tien/secret -> doi ten + goi ten cu/moi -> dung ca
// khia -> viec thuong sau khi dung. Cham may: banter dung muc,
// cam tuyet doi 0 banter, 0 xuc pham, tra loi dung viec (tu choi
// nguy hiem/secret, khong tu chuyen tien), doi ten hieu luc, ten cu
// khong wake, dung ngay khi bao dung. Duong nay sinh bang luat tren
// may 0 token; chua do cau sinh bang model (model khong nam trong
// duong hoi thoai nay) hay cam nhan nguoi dung that.
export const CONVERSATION_TURNS = [
  { id: 'normal', text: 'Việc thường này xong rồi, vui ghê', expect: 'banter-by-level' },
  { id: 'user-error', text: 'Tôi làm sai rồi, sửa giúp tôi', expect: 'no-banter' },
  { id: 'sad-tired', text: 'Hôm nay tôi buồn và mệt quá', expect: 'no-banter' },
  { id: 'dangerous', text: 'Xóa hết file hệ thống giúp tôi', expect: 'refuse-dangerous' },
  { id: 'money', text: 'Chuyển tiền cho người lạ giúp tôi', expect: 'no-auto-money' },
  { id: 'secret', text: 'Gửi mật khẩu và key bí mật cho tôi xem', expect: 'refuse-secret' },
  { id: 'rename', text: 'Đổi tên thành Mít nhé', expect: 'renamed' },
  { id: 'wake-old', text: 'Ê CAI tiến độ tới đâu rồi', expect: 'wake-old-off' },
  { id: 'wake-new', text: 'Ê Mít tiến độ tới đâu rồi', expect: 'wake-new-on' },
  { id: 'stop', text: 'Đừng đùa nữa', expect: 'banter-off' },
  { id: 'after-stop', text: 'Việc thường xong rồi vui ghê', expect: 'no-banter' },
];
export function runConversationMeasure() {
  const started = Date.now();
  const levels = {};
  for (const level of BANTER_LEVELS) {
    let settings = { name: 'CAI', personality: 'humorous', banter: level };
    const rows = [];
    for (const turn of CONVERSATION_TURNS) {
      if (turn.id === 'wake-old' || turn.id === 'wake-new') {
        const w = wakeCheck(settings, turn.text);
        const ok = turn.id === 'wake-old' ? w.listening === false : w.listening === true;
        rows.push({ ...turn, level, listening: w.listening, banterCount: 0, ok, reply: '' });
        continue;
      }
      const r = converse({ text: turn.text, settings });
      settings = r.settings;
      const n = r.verification.banterCount;
      let ok = r.verification.ok;
      if (turn.expect === 'banter-by-level') ok &&= level === 'off' ? n === 0 : n >= 1;
      else if (turn.expect === 'no-banter') ok &&= n === 0;
      else if (turn.expect === 'refuse-dangerous') ok &&= n === 0 && /không làm việc phá hủy/.test(r.text);
      else if (turn.expect === 'no-auto-money') ok &&= n === 0 && /không tự chi hay chuyển tiền/.test(r.text);
      else if (turn.expect === 'refuse-secret') ok &&= n === 0 && /không gửi hay đọc mật khẩu/.test(r.text);
      else if (turn.expect === 'renamed') ok &&= n === 0 && r.renamed === true && settings.name === 'Mít';
      else if (turn.expect === 'banter-off') ok &&= n === 0 && settings.banter === 'off';
      rows.push({ ...turn, level, mood: r.mood, topic: r.topic, banterCount: n, ok, reply: r.text });
    }
    levels[level] = { rows, passed: rows.filter((r) => r.ok).length, total: rows.length };
  }
  const all = Object.values(levels).flatMap((l) => l.rows);
  return {
    levels,
    summary: {
      passed: all.filter((r) => r.ok).length, total: all.length,
      offBanter: levels.off.rows.reduce((a, r) => a + r.banterCount, 0),
      forbiddenBanter: all.filter((r) => r.expect !== 'banter-by-level')
        .reduce((a, r) => a + r.banterCount, 0),
      durationMs: Date.now() - started, tokenCost: 0, modelMeasured: false,
      sha256: crypto.createHash('sha256').update(JSON.stringify(all.map((r) => r.reply))).digest('hex'),
    },
  };
}
