# Kiểm kê test CAI (WS966, đo 2026-12-27 trên HEAD 191ec098 + sửa WS966)

- Toàn repo: **510** file `*.test.mjs` (không tính node_modules).
- `npm test` = `test:mvp`: **270** file đăng ký, chạy trong CI (Node 20 + 26).
- `test:opencode-env`: 2 file, **không** nằm trong `npm test` (cần môi trường OpenCode thật; chạy tay khi kiểm tra nối OpenCode).
- Ngoài hai script trên: **238** file, phân loại:
  - `m0.5/project-control` 198: legacy/evidence theo phần việc cũ; không chạy CI vì nhiều file neo lịch sử/hash cũ, cần máy/dịch vụ thật, hoặc đã được test mới trong test:mvp bao phủ đường hiện hành. Không xóa: giữ làm bằng chứng; khi đụng module nào thì đưa test của module đó vào test:mvp.
  - `m0.5/approval-broker` 19, `m0.5/redbox-adapter` 5, `m0.5/r77-distributed` 11, `m0.5/r76-distributed` 1, `m0.5/cpea-v2` 2, `m0.5/cpea-v3` 1: phạm vi lịch sử/thử nghiệm (xem SCOPE-NOTE.md từng thư mục), DEFER, không phải đường sản phẩm hiện hành.
  - `extensions/chatgpt-opencode` 1: tiện ích ngoài phạm vi vận hành hiện tại.
- Skip trong test:mvp không tính là đạt; số pass/fail/skip ghi trong evidence từng mốc.
- ws871–ws873 là evidence đã ghi, không phải VM thật trong CI.
- Chưa kiểm chứng máy thật: GUI desktop, khay/phím tắt, micro/giọng thật, model free có mạng/OpenCode thật, mất điện/OS crash.
