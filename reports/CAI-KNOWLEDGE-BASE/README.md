# CAI Knowledge Base — Entry Index (WS831)

**Mục đích:** khôi phục toàn bộ ngữ cảnh dự án CAI trong một buổi đọc ngắn, không cần lịch sử chat. Markdown là Source of Truth cùng với repo code và chuỗi bằng chứng `reports/CAI-WORK-*.md`; KB chỉ tóm tắt và trỏ nguồn, không thay thế bằng chứng gốc.

## Đọc theo thứ tự này (đường khôi phục nhanh)

0. **Cần dán vào ChatGPT ngay?** Dùng `CAI-CHATGPT-HANDOFF-SHORT.md` — bản COMPACT cô đọng đủ mọi quyết định/giới hạn (bản đầy đủ: `CAI-CHATGPT-HANDOFF.md`). Bản hiện hành nằm sẵn trong clipboard (refresh cuối mỗi WORK, verify SHA readback).
1. **08-CONTEXT-HANDOFF.md** — cách khôi phục + snapshot bàn giao mới nhất + mẫu Context Acknowledgement. Đọc trước tiên.
2. **03-CURRENT-STATE.md** — trạng thái repo tại mốc đo ghi trong file (HEAD, census, thay đổi chưa commit). Kiểm tra date của file; nếu cũ, đo lại bằng Git trước khi tin.
3. **00-CAI-OVERVIEW.md** — CAI là gì, các mode, authorization tổng quan.
4. **01-ARCHITECTURE-MASTER.md** — bản đồ kiến trúc as-built (bản gốc chuẩn là `m0.5/docs/ARCHITECTURE-MASTER.md`; file này là bản dẫn chiếu).
5. **04-DECISIONS-AND-AUTHORITY.md** — quyết định của Owner, ranh giới quyền, những gì không được tự làm.
6. **06-VERIFICATION-LEDGER.md** — khẳng định nào đã VERIFIED (bằng chứng ở đâu), khẳng định nào chỉ REPORTED/NOT TESTED.
6b. **15-EXECUTION-LESSONS.md** — 14 bài học thực thi đã kiểm chứng (L-01..L-14; pattern · phân loại lỗi · nguyên nhân gốc · quy tắc phòng ngừa · nhật ký tái diễn); đọc các mục liên quan **trước khi lập kế hoạch WORK mới**. Đo trạng thái nhanh bằng `scripts/cai-work-snapshot.mjs` (WS838).
7. **07-BACKLOG-AND-DEFERRED.md** + **14-CURRENT-READINESS.md** — còn thiếu gì, chờ quyết định gì.
8. Khi cần chiều sâu: **05-WORK-HISTORY-INDEX.md** (điều hướng tới từng báo cáo WORK), **02-REPOSITORY-MAP.md**, **09-TEST-AND-RUNTIME-STATUS.md**.

## Quy tắc đọc

- Mọi số đo trong KB là **snapshot có mốc thời gian**. HEAD/census/test luôn phải đo lại bằng Git trước khi dùng cho quyết định.
- Báo cáo WORK là lịch sử kiểm chứng tại thời điểm của nó; khi báo cáo cũ và KB mới mâu thuẫn, tin KB mới hơn + kiểm chứng lại bằng code/tests hiện hành.
- Không chứa secret/token trong KB. Protected hashes được ghi công khai vì chúng là giá trị kiểm chứng, không phải bí mật.
- Sau mỗi WORK, OpenCode cập nhật file 03, 06, 07 và phần snapshot trong 08 (xem quy trình trong 08), đồng thời ghi tái diễn/bài học mới vào nhật ký của 15. Không ghi đè lịch sử; thêm mốc mới.
