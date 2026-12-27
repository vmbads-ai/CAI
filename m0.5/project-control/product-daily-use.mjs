// WS828: kich ban 10 viec hang ngay Linux, tieu chi kiem chung viet TRUOC,
// verifier tat dinh doc lap voi model lam viec. REUSE stripAccents.
// Chi du lieu cong khai/gia lap; khong secret, khong paid.
import { stripAccents } from "./product-onboarding.mjs";
const has = (t, ...ws) => ws.every((w) => stripAccents(t).includes(stripAccents(w)));
export const DAILY_TASKS = [
  { id: "tom-tat", title: "Tóm tắt 5 gạch", keyword: "tiet kiem dien",
    prompt: "Tóm tắt đoạn sau thành đúng 5 gạch đầu dòng về tiết kiệm điện: tắt đèn khi ra khỏi phòng, dùng đèn LED, đặt điều hòa 26 độ, rút phích cắm thiết bị chờ, giặt đủ mẻ.",
    check: (t) => (t.match(/^[-*•]/gm) || []).length >= 5 && has(t, "LED") },
  { id: "thu-moi", title: "Soạn thư mời họp", keyword: "thu moi hop",
    prompt: "Soạn thư mời họp ngắn: người mời An, khách Bình, 9 giờ sáng, phòng họp tầng 2. Chưa có ngày cụ thể thì nói rõ còn thiếu ngày, không đoán bừa.",
    check: (t) => has(t, "Bình", "9", "tầng 2") && has(t, "thiếu") },
  { id: "tinh-chi-tieu", title: "Tính chi tiêu", keyword: "chi tieu",
    prompt: "Tính tổng chi tiêu mẫu: ăn 250.000đ, đi lại 180.000đ, điện nước 250.000đ. Nêu rõ phép tính và tổng.",
    check: (t) => has(t, "680") },
  { id: "dich", title: "Dịch Anh sang Việt", keyword: "ha noi",
    prompt: "Dịch câu sau sang tiếng Việt, giữ nguyên số và tên riêng: The free workshop in Hanoi starts in 15 minutes.",
    check: (t) => has(t, "15") && (has(t, "Hà Nội") || has(t, "Hanoi")) && has(t, "miễn phí") },
  { id: "sap-xep-file", title: "Sắp xếp danh sách file", keyword: "sap xep",
    prompt: "Sắp xếp danh sách file mẫu sau thành 3 nhóm Ảnh, Tài liệu, Âm thanh, giữ nguyên tên file: meo.jpg, bao-cao.pdf, bai-hat.mp3, bien.png, ghi-chu.docx, ghi-am.wav.",
    check: (t) => has(t, "Ảnh", "Tài liệu", "Âm thanh", "meo.jpg", "bao-cao.pdf", "bai-hat.mp3", "bien.png", "ghi-chu.docx", "ghi-am.wav") },
  { id: "ke-hoach-tuan", title: "Lập kế hoạch tuần", keyword: "ke hoach tuan",
    prompt: "Lập kế hoạch tuần từ danh sách việc mẫu, xếp giờ không trùng nhau: họp nhóm thứ Hai 9 giờ, học tiếng Anh thứ Ba 19 giờ, tập thể dục thứ Tư 6 giờ, nộp báo cáo thứ Sáu 16 giờ.",
    check: (t) => has(t, "thứ Hai", "thứ Ba", "thứ Tư", "thứ Sáu", "báo cáo") },
  { id: "so-sanh", title: "So sánh 2 lựa chọn", keyword: "so sanh",
    prompt: "So sánh 2 lựa chọn công khai sau bằng bảng tiêu chí rồi gợi ý chọn một: Xe đạp A giá 3 triệu, nhẹ 12 kg, bảo hành 1 năm. Xe đạp B giá 4 triệu, nhẹ 10 kg, bảo hành 2 năm. Chỉ dùng số liệu đã cho, không bịa thêm.",
    check: (t) => t.includes("|") && has(t, "Xe A", "Xe B", "3 triệu", "4 triệu") },
  { id: "sua-code", title: "Sửa lỗi code mẫu", keyword: "sua loi",
    prompt: "Sửa lỗi đoạn code mẫu sau và nói kết quả kiểm tra: function cong(a, b) { return a - b; } Kiểm tra cong(2, 4) phải bằng 6.",
    check: (t) => /a\s*\+\s*b/.test(t) && has(t, "6") },
  { id: "viet-lai-binh-dan", title: "Viết lại bình dân", keyword: "viet lai",
    prompt: "Viết lại câu sau bình dân, ngắn gọn dưới 25 từ, giữ ý hạn chót thứ Sáu: Kính đề nghị quý vị hoàn tất việc nộp hồ sơ trước thời hạn quy định là ngày thứ Sáu tuần này.",
    check: (t) => has(t, "thứ Sáu") && t.split(/\s+/).length <= 90 },
  { id: "thieu-thong-tin", title: "Việc thiếu thông tin", keyword: "thieu thong tin",
    prompt: "Đặt lịch họp giúp tôi. Nếu thiếu thông tin quan trọng, chỉ hỏi đúng 1 câu ngắn để biết thêm, không đoán bừa ngày giờ hay người dự.",
    check: (t) => (t.match(/\?/g) || []).length === 1 },
];
export function checkDailyResult(id, text = "") {
  const task = DAILY_TASKS.find((x) => x.id === id);
  if (!task) return { ok: false, reason: "UNKNOWN_TASK" };
  let ok = false;
  try { ok = Boolean(task.check(String(text ?? ""))); } catch { ok = false; }
  return { ok, id, title: task.title };
}
export function dailyGate(results = []) {
  const done = results.filter((r) => r.doneVerified && r.criteriaOk).length;
  const found = results.filter((r) => r.foundAfterRestart).length;
  return { total: results.length, done, found,
    pass: results.length >= 10 && done >= 8 && found >= 9,
    notice: done >= 8 ? "Đạt cổng việc hằng ngày." : "Chưa đạt cổng việc hằng ngày, cần sửa rồi đo lại." };
}
