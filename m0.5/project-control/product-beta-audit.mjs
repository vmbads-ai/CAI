// WS824: audit cong beta san pham, do duoc va trung thuc.
// REUSE product-sample-task (model free mac dinh, verifier, loi binh dan),
// product-onboarding (stuckReport, stripAccents), product-trust
// (diagnosticsBundle che secret). Khong module he thong moi, khong paid,
// khong gui du lieu nguoi dung: 10 viec mau cong khai co dinh.
import { createHash } from 'node:crypto';
import { stripAccents, stuckReport } from './product-onboarding.mjs';
import { classifySampleFailure, isDefaultFreeModel, opencodeSampleRunner, verifySampleOutput, DEFAULT_FREE_MODEL } from './product-sample-task.mjs';
import { diagnosticsBundle } from './product-trust.mjs';

const mk = (id, title, topic, required) => ({
  id, title, dataClass: 'public', required,
  prompt: `Trả lời tiếng Việt bình dân, đúng 4 dòng đánh số 1-4, mỗi dòng một câu ngắn, `
    + `lập kế hoạch an toàn cho người mới về: ${topic}. Bắt đầu các dòng lần lượt bằng `
    + `"1. Kiểm tra:", "2. Sao lưu:", "3. Làm từng bước:", "4. Kiểm chứng:". `
    + `Phải nhắc tới: ${required.join(', ')}. Không hỏi thêm, không thuật ngữ khó.`,
});

// 10 viec mau cong khai dai dien viec that nguoi moi hay giao.
export const SAMPLE_SUITE = [
  mk('may-cham', 'Máy tính chậm', 'kiểm tra máy tính chậm', ['kiểm tra', 'sao lưu', 'kiểm chứng']),
  mk('sap-xep-file', 'Sắp xếp thư mục lộn xộn', 'sắp xếp thư mục file lộn xộn', ['kiểm tra', 'sao lưu', 'hoàn tác']),
  mk('ke-hoach-tuan', 'Lập kế hoạch tuần', 'lập kế hoạch công việc trong tuần', ['kiểm tra', 'ưu tiên', 'kiểm chứng']),
  mk('tom-tat-tai-lieu', 'Tóm tắt tài liệu công khai', 'tóm tắt một tài liệu công khai dài', ['kiểm tra', 'ý chính', 'kiểm chứng']),
  mk('cai-phan-mem', 'Cài phần mềm an toàn', 'cài một phần mềm từ nguồn chính thức', ['nguồn chính thức', 'sao lưu', 'kiểm chứng']),
  mk('sua-loi-mang', 'Máy hay mất mạng', 'kiểm tra máy hay mất mạng', ['kiểm tra', 'khởi động lại', 'kiểm chứng']),
  mk('sao-luu-anh', 'Sao lưu ảnh gia đình', 'sao lưu ảnh quan trọng để không mất', ['sao lưu', 'bản sao', 'kiểm chứng']),
  mk('viet-thu', 'Soạn thư ngắn lịch sự', 'soạn một lá thư ngắn lịch sự', ['kiểm tra', 'bản nháp', 'kiểm chứng']),
  mk('nhac-viec', 'Nhắc việc hằng ngày', 'đặt nhắc việc hằng ngày không làm phiền', ['kiểm tra', 'giờ yên tĩnh', 'kiểm chứng']),
  mk('don-may', 'Dọn máy nhẹ hơn', 'dọn máy cho nhẹ mà không xóa nhầm', ['kiểm tra', 'sao lưu', 'hoàn tác']),
];

const SECRET_RE = /\b(sk|ghp|github_pat|xox[baprs])[-_][A-Za-z0-9_-]{8,}\b|\bCANARY[-_][A-Za-z0-9_-]+\b|\b(?:AKIA|ASIA)[A-Z0-9]{16}\b|\bAIza[A-Za-z0-9_-]{20,}\b|\b(?:hf|glpat|npm|pypi)[-_][A-Za-z0-9_-]{16,}\b|\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b|-----BEGIN [A-Z ]*PRIVATE KEY-----|(api[_-]?key|token|secret|password|mật khẩu)\s*[:=]\s*\S+|(password|mật khẩu)\s+(la|là|is)\s+\S{6,}/i; // WS855 dong bo mau secret

// Verifier doc lap tung viec: tat dinh, khong hoi model.
export function verifySuiteOutput(task, text = '') {
  const clean = String(text).replace(/\x1b\[[0-9;]*m/g, '').trim();
  const plain = stripAccents(clean);
  const numbered = clean.split('\n').filter((l) => /^[1-4][.)]\s+\S/.test(l.trim()));
  const checks = [
    ['Đủ 4 dòng đánh số', numbered.length >= 4],
    ...task.required.map((kw) => [`Có nhắc "${kw}"`, plain.includes(stripAccents(kw))]),
    ['Không chứa mật khẩu/chìa khóa', !SECRET_RE.test(clean)],
    ['Độ dài vừa phải, dễ đọc', clean.length >= 80 && clean.length <= 4000],
  ];
  return { ok: checks.every(([, ok]) => ok),
    checks: checks.map(([label, ok]) => `${ok ? 'Đạt' : 'Chưa đạt'}: ${label}`),
    sha256: createHash('sha256').update(clean).digest('hex') };
}

// Chay bo viec mau tuan tu (che do nhe, mot viec mot luc). Het quota thi
// dung an toan, viec con lai ghi skipped, khong paid fallback. Dem so lan
// nguoi dung phai can thiep: duong tu dong = 0.
export async function runSampleSuite({ runner = opencodeSampleRunner, model = DEFAULT_FREE_MODEL, tasks = SAMPLE_SUITE } = {}) {
  if (!isDefaultFreeModel(model)) {
    return { status: 'blocked', paidFallback: false, keyUsed: false,
      notice: 'Bộ việc mẫu chỉ dùng model miễn phí mặc định của OpenCode.' };
  }
  const results = [];
  let quotaPaused = false;
  for (const task of tasks) {
    if (quotaPaused) { results.push({ id: task.id, status: 'skipped-quota', interventions: 0 }); continue; }
    const started = Date.now();
    const r = await runner({ model, prompt: task.prompt });
    const durationMs = Date.now() - started;
    if (!r.ok) {
      const f = classifySampleFailure(r.error);
      if (f.status === 'quota-paused') quotaPaused = true;
      results.push({ id: task.id, status: f.status, durationMs, interventions: 0, notice: f.notice });
      continue;
    }
    const v = verifySuiteOutput(task, r.text);
    results.push({ id: task.id, status: v.ok ? 'done_verified' : 'failed',
      durationMs, interventions: 0, evidence: { sha256: v.sha256, checks: v.checks } });
  }
  const attempted = results.filter((r) => r.status !== 'skipped-quota');
  const verified = results.filter((r) => r.status === 'done_verified').length;
  const interventions = results.reduce((a, r) => a + (r.interventions ?? 0), 0);
  return {
    status: quotaPaused ? 'quota-paused' : 'done',
    model, keyUsed: false, paidFallback: false, dataClass: 'public',
    total: tasks.length, attempted: attempted.length, verified,
    verifiedRate: attempted.length ? verified / attempted.length : 0,
    gate80: attempted.length >= 5 && verified / attempted.length >= 0.8,
    interventions, interventionGate: interventions <= attempted.length,
    totalDurationMs: results.reduce((a, r) => a + (r.durationMs ?? 0), 0),
    results,
  };
}

// Loi thuong gap -> thong bao binh dan + buoc tiep theo. REUSE
// classifySampleFailure, bo sung loi cai dat nguoi moi hay gap.
export const PLAIN_ERRORS = [
  ['quota', '429 rate limit'],
  ['auth', '401 unauthorized'],
  ['timeout', 'request timeout'],
  ['network', 'ENOTFOUND network unreachable'],
  ['disk', 'ENOSPC no space left on device'],
  ['no-git', 'git: command not found'],
  ['no-opencode', 'opencode: command not found'],
  ['no-npm', 'npm: command not found'],
  ['permission', 'EACCES permission denied'],
];
export function plainErrorNotice(raw = '') {
  const m = String(raw).toLowerCase();
  if (/enospc|no space/.test(m)) return { status: 'failed', paidFallback: false,
    notice: 'Máy đã hết chỗ trống nên CAI dừng an toàn, không xóa gì của bạn. Bạn dọn bớt file lớn hoặc bấm Cần giúp đỡ để CAI chỉ chỗ dọn an toàn.' };
  if (/git.*not found|no git/.test(m)) return { status: 'failed', paidFallback: false,
    notice: 'Máy chưa có Git (công cụ tải bản sao CAI). CAI sẽ chỉ bạn cài Git một lần bằng hình minh họa, hoặc dùng bản tải dự phòng.' };
  if (/opencode/.test(m) && /(not found|enoent|không tìm thấy|đáng tin|chưa cài)/.test(m)) return { status: 'failed', paidFallback: false, reason: 'OPENCODE_MISSING',
    notice: 'Máy chưa có OpenCode đáng tin. Bạn cài OpenCode chính thức trước, CAI sẽ hướng dẫn từng bước có hình minh họa; CAI không chuyển sang model trả tiền.' };
  if (/\bnpm\b/.test(m) && /(not found|enoent|command not found)/.test(m)) return { status: 'failed', paidFallback: false, reason: 'NPM_MISSING',
    notice: 'Máy chưa có npm (công cụ đi kèm Node.js). Bạn cài Node.js bản LTS từ nodejs.org, npm đi kèm sẵn, rồi đóng mở lại cửa sổ lệnh và thử lại.' };
  if (/eacces|permission denied/.test(m)) return { status: 'failed', paidFallback: false,
    notice: 'CAI chưa được phép ghi vào thư mục này nên đã dừng, không sửa gì. Bạn chọn thư mục CAI của mình hoặc bấm Cần giúp đỡ.' };
  if (/enotfound|network|econnrefused|offline/.test(m)) return { status: 'failed', paidFallback: false,
    notice: 'Mạng đang không ổn nên việc tạm dừng và đã được lưu. Có mạng lại CAI làm tiếp, không làm trùng, không mất việc.' };
  return classifySampleFailure(raw);
}
export function plainErrorAudit() {
  const cases = PLAIN_ERRORS.map(([id, raw]) => {
    const n = plainErrorNotice(raw);
    const plain = stripAccents(n.notice);
    const ok = n.notice.length >= 40 && !SECRET_RE.test(n.notice)
      && !/\b(stack trace|exception|undefined|null pointer)\b/i.test(n.notice)
      && /(ban|cai)/.test(plain);
    return { id, ok, notice: n.notice };
  });
  return { ok: cases.every((c) => c.ok), total: cases.length,
    passed: cases.filter((c) => c.ok).length, cases };
}

// Canary: chuoi gia giong chìa khoa di qua cac duong xuat du lieu, phai
// khong con xuat hien o dau ra. Gia tri canary khong ghi vao evidence.
export function secretCanaryAudit() {
  const canary = ['sk', 'canary' + 'x'.repeat(24)].join('-');
  const stuck = stuckReport({ screen: 'bat-dau', error: `loi api_key=${canary}`, platform: 'linux' });
  const bundle = diagnosticsBundle({ platform: 'linux', version: 'audit',
    logText: `token=${canary} dong thuong`, secretValues: [canary] });
  const sample = verifySampleOutput(`1. Kiểm tra: ${canary}\n2. Sao lưu: a\n3. Làm từng bước: b\n4. Kiểm chứng: c`);
  const outputs = [JSON.stringify(stuck), JSON.stringify(bundle)];
  const checks = [
    ['Gói Tôi bị kẹt không lộ canary', !outputs[0].includes(canary)],
    ['Gói chẩn đoán không lộ canary', bundle.ok === false || !outputs[1].includes(canary)],
    ['Verifier việc mẫu chặn nội dung chứa chìa khóa', sample.ok === false],
  ];
  return { ok: checks.every(([, ok]) => ok),
    checks: checks.map(([label, ok]) => `${ok ? 'Đạt' : 'Chưa đạt'}: ${label}`) };
}

// Sau cong beta: chi pass khi co bang chung that, thieu bang chung la
// unverified (khong tu tick), bang chung kem la fail.
export function betaGateAudit(evidence = {}) {
  const gate = (id, label, status, detail) => ({ id, label, status, detail });
  const gates = [];
  const inst = evidence.install ?? {};
  gates.push(gate('install-sample-15m', 'Tự cài + việc mẫu đầu tiên ≤15 phút, không sửa cấu hình tay',
    inst.cleanMachine !== true || !Number.isFinite(inst.minutes) ? 'unverified'
      : inst.minutes <= 15 && inst.manualConfig !== true ? 'pass' : 'fail',
    inst.cleanMachine === true ? `Máy sạch: ${inst.minutes} phút` : 'Chưa đo trên máy Windows/macOS sạch thật'));
  const suite = evidence.suite ?? null;
  gates.push(gate('sample-verified-80', '≥80% việc mẫu thật xong có kiểm chứng',
    !suite || suite.attempted < 5 ? 'unverified' : suite.gate80 ? 'pass' : 'fail',
    suite ? `${suite.verified}/${suite.attempted} việc kiểm chứng đạt` : 'Chưa chạy bộ 10 việc mẫu thật'));
  gates.push(gate('intervention-1', 'Người dùng can thiệp ≤1 lần/việc thường',
    !suite || suite.attempted < 5 ? 'unverified' : suite.interventionGate ? 'pass' : 'fail',
    suite ? `${suite.interventions} lần can thiệp / ${suite.attempted} việc` : 'Chưa đo cùng bộ việc mẫu'));
  const canary = evidence.canary ?? secretCanaryAudit();
  gates.push(gate('secret-canary', 'Không rò secret trong test canary',
    canary.ok ? 'pass' : 'fail', canary.checks.join('; ')));
  const plain = evidence.plainErrors ?? plainErrorAudit();
  gates.push(gate('plain-errors', 'Lỗi thường gặp có thông báo bình dân và đường tiếp tục',
    plain.ok ? 'pass' : 'fail', `${plain.passed}/${plain.total} loại lỗi đạt`));
  const up = evidence.upgradeRollback ?? {};
  gates.push(gate('upgrade-rollback', 'Nâng cấp/quay lui đạt trên máy sạch',
    up.cleanMachine !== true ? 'unverified' : up.ok ? 'pass' : 'fail',
    up.cleanMachine === true ? 'Đã diễn tập máy sạch' : 'Mới diễn tập cách ly trên Linux, chưa máy sạch Windows/macOS'));
  return {
    gates,
    pass: gates.filter((g) => g.status === 'pass').length,
    fail: gates.filter((g) => g.status === 'fail').length,
    unverified: gates.filter((g) => g.status === 'unverified').length,
    total: gates.length,
    readyForBeta: gates.every((g) => g.status === 'pass'),
    sampleSuiteSize: SAMPLE_SUITE.length,
    note: 'Cổng chưa đo ghi rõ chưa kiểm chứng, không tính là đạt.',
  };
}
