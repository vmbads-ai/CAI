// WS813: dien tap giao viec that tron vong tren giao dien /bat-dau.
// Viec mau an toan chay tren may (khong model/provider, khong sua he thong,
// khong secret): nhan viec -> tien do tung buoc -> ket qua + bang chung
// (checksum) -> hoan tac / dung / toi bi ket / het quota gia lap -> lam tiep.
// REUSE quotaNotice + stuckReport cua WS810. Ham thuan, trang thai truyen vao.
import { createHash } from 'node:crypto';
import { quotaNotice, stuckReport } from './product-onboarding.mjs';

export const DRILL_STEPS = [
  'Nhận việc và hiểu yêu cầu',
  'Lập kế hoạch ngắn',
  'Làm việc mẫu an toàn trên máy',
  'Kiểm chứng kết quả',
];

export function createDrill() {
  return { status: 'idle', step: 0, total: DRILL_STEPS.length, task: '', result: null, evidence: null, notice: '' };
}

function sampleResult(task) {
  const lines = [
    `Kế hoạch mẫu cho việc: ${task}`,
    '1. Kiểm tra tình trạng hiện tại (chỉ xem, chưa sửa).',
    '2. Đề xuất việc đáng làm bằng lời bình dân.',
    '3. Sao lưu trước khi thay đổi, có nút Hoàn tác.',
    '4. Làm từng bước, kiểm chứng, báo kết quả.',
  ];
  const text = lines.join('\n');
  return { text, sha256: createHash('sha256').update(text).digest('hex') };
}

export function drillAction(state = createDrill(), action = {}) {
  const s = { ...state };
  switch (action.type) {
    case 'start': {
      const task = String(action.task ?? '').trim().slice(0, 200) || 'Giúp tôi lập kế hoạch việc này';
      return { status: 'running', step: 1, total: DRILL_STEPS.length, task, result: null, evidence: null,
        notice: `Đây là việc mẫu (làm thử trên máy, không sửa máy thật, không tốn lượt miễn phí) cho việc: ${task}. Đang ở bước 1/${DRILL_STEPS.length}: ${DRILL_STEPS[0]}. Bấm Làm bước tiếp.` };
    }
    case 'advance': {
      if (s.status === 'quota-paused') return { ...s, notice: quotaNotice({ stoppedAt: `bước ${s.step}/${s.total}` }).title };
      if (s.status !== 'running') return { ...s, notice: 'Chưa có việc đang chạy. Bấm một nút việc mẫu để bắt đầu.' };
      if (s.step < s.total) {
        const step = s.step + 1;
        return { ...s, step, notice: `Đang làm bước ${step}/${s.total}: ${DRILL_STEPS[step - 1]}.` };
      }
      const r = sampleResult(s.task);
      return { ...s, status: 'done', result: r.text,
        evidence: { sha256: r.sha256, checks: ['Kết quả có đủ 4 mục', 'Dấu kiểm tra khớp nội dung', 'Không sửa hệ thống thật', 'Không gửi dữ liệu ra ngoài'] },
        notice: 'Đã xong. Kết quả và bằng chứng ở ngay dưới, bấm Hoàn tác nếu muốn bỏ kết quả mẫu này.' };
    }
    case 'stop':
      if (s.status !== 'running' && s.status !== 'quota-paused') return { ...s, notice: 'Không có việc đang chạy để dừng.' };
      return { ...s, status: 'stopped', notice: `Đã dừng an toàn ở bước ${s.step}/${s.total}. Việc đã được lưu, không mất gì.` };
    case 'undo':
      if (s.status !== 'done') return { ...s, notice: 'Chưa có kết quả để hoàn tác.' };
      return { ...createDrill(), status: 'undone', task: s.task,
        notice: 'Đã hoàn tác kết quả mẫu. Máy và dữ liệu của bạn không thay đổi gì.' };
    case 'stuck': {
      const report = stuckReport({ screen: action.screen ?? 'bat-dau', error: action.error ?? '', platform: action.platform ?? '' });
      return { ...s, notice: `Đã soạn xong gói Cần giúp đỡ, đã che mật khẩu và chìa khóa. Bạn thử trước: ${report.tryFirst[0]} Vẫn lỗi thì gửi nguyên gói này cho người hỗ trợ.`, report };
    }
    case 'quota-sim': {
      if (s.status !== 'running') return { ...s, notice: 'Bắt đầu việc mẫu trước rồi mới diễn tập hết quota được.' };
      const n = quotaNotice({ stoppedAt: `bước ${s.step}/${s.total}: ${DRILL_STEPS[s.step - 1]}` });
      return { ...s, status: 'quota-paused', notice: `${n.title} ${n.detail} ${n.stoppedAt}`, paidFallback: false };
    }
    case 'resume':
      if (s.status !== 'quota-paused' && s.status !== 'stopped') return { ...s, notice: 'Việc không đang tạm dừng.' };
      return { ...s, status: 'running', notice: `Quota đã hồi phục (diễn tập). CAI làm tiếp bước ${s.step}/${s.total}, không làm trùng.` };
    default:
      return { ...s, notice: 'CAI chưa hiểu nút này.' };
  }
}

// HY-9: cong beta noi bo do duoc. Phan tu lam duoc danh gia bang bang chung;
// phan can Ethan/may that ghi ro blocker, khong tu tick.
export const BETA_GATES = [
  ['drill', 'Diễn tập giao việc trọn vòng trên Linux đạt', 'self'],
  ['screenshot', 'Ảnh chụp màn hình thật Linux đã che riêng tư trong hướng dẫn/KB', 'self'],
  ['docs', 'Hướng dẫn + trợ giúp/KB minh họa, ví dụ, lỗi thường gặp', 'self'],
  ['feedback', 'Mẫu phản hồi beta + gói báo lỗi che secret sẵn sàng', 'self'],
  ['license', 'Ethan chọn giấy phép gốc (LICENSE)', 'owner'],
  ['repoAccess', 'Ethan quyết repo public hay invite-only', 'owner'],
  ['ciMatrix', 'Bật CI matrix Windows/macOS (workflow scope)', 'owner'],
  ['cleanMachines', 'Máy Windows/macOS sạch thật: cài đặt + việc mẫu ≤15 phút', 'machine'],
  ['signing', 'Ethan quyết ký số/notarization hoặc beta chưa ký', 'owner'],
];
export function betaReadiness(checks = {}) {
  const gates = BETA_GATES.map(([id, label, kind]) => ({ id, label, kind, ok: checks[id] === true }));
  const self = gates.filter((g) => g.kind === 'self');
  return {
    gates,
    selfDone: self.filter((g) => g.ok).length, selfTotal: self.length,
    readyForBeta: gates.every((g) => g.ok),
    blockers: gates.filter((g) => !g.ok).map((g) => g.label),
    note: 'Chưa đủ cổng thì chưa mời beta, chưa release, chưa mở public.',
  };
}
