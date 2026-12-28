# WS1064 — Hộp thư riêng nhận email đăng ký trên máy (2026-12-29)

Ethan duyệt: xây nhận email đăng ký trên máy vào CAI, nối adapter hộp thư
còn tồn của WS1061 tự đăng nhập. Gom cùng nhánh chờ WS1063 (docs bàn giao).

## Đã xây

- `m0.5/project-control/product-signup-mailbox.mjs` (mới): hộp thư riêng
  cho đăng ký qua IMAP tự cài (tls/net sẵn có, không thêm thư viện;
  EXAMINE chỉ đọc + BODY.PEEK không đánh dấu đã đọc).
  - Cấu hình host/user/port/mailbox ở `signup-mailbox.json` quyền 600;
    file có trường mật khẩu thì từ chối đọc. Mật khẩu chỉ ở kho khóa hệ
    điều hành (Secret Service qua secret-tool, qua stdin), fail-closed
    như khóa ví WS1061: không kho thì không lưu, không lui file thường.
  - Chưa cấu hình thì từ chối (`not-configured`), không đọc hộp thư chính.
  - TLS bắt buộc, chỉ tắt được với máy cục bộ (kiểm thử giả lập).
  - Chỉ nhận thư ≤15 phút, miền gửi khớp trang đang đăng ký (dùng lại
    `extractEmailCode` WS1061); trích mã xác minh hoặc link kích hoạt
    https cùng miền/miền con của trang, link miền lạ bị chặn
    (`foreign-link-blocked`). Mã/link chỉ ở bộ nhớ tiến trình.
  - Không lưu nội dung thư/body/subject/người gửi vào đĩa/log. Sổ
    `signup-mail-ledger.jsonl` (600) chỉ: thời gian, miền trang, loại
    code/link/none, kết quả, mã băm SHA-256 rút gọn.
  - `createEmailCodeProvider`/`emailCodeProvider`: adapter cho
    `runAutoLoginAbsent({ emailReader })` WS1061, trả `{code}`/`{link}`
    bóc sẵn; `product-auto-login.mjs` nhận thêm dạng này (link cần
    `adapter.activationLink`, thiếu thì dừng chờ chủ máy), dạng thư thô
    cũ giữ nguyên.
- CLI `tools/cai-auto-login`: thêm `mailbox-status`,
  `mailbox-configure <host> <user> [port]` (mật khẩu đọc stdin, chỉ vào
  kho khóa), `mailbox-ledger`, `mailbox-fetch <trang>` (mặc định chỉ báo
  có/không, `--for-adapter` mới trả mã/link cho tiến trình gọi nội bộ).
- Monitor `/api/auto-login`: thêm `signupMailbox` (trạng thái cấu hình,
  user che một phần, không mật khẩu) + `signupMailLedger` (chỉ mã băm).

## Kiểm chứng

- Test mới `ws1064-signup-mailbox.test.mjs` 7/7 bằng máy chủ IMAP giả
  cục bộ 127.0.0.1 (không mạng thật, không thư thật): cấu hình 600/TLS/
  chặn mật khẩu trong file; mật khẩu fail-closed không file thường;
  chưa cấu hình từ chối; link cùng miền/miền con nhận, miền lạ + http
  chặn; mã đúng miền mới, thư cũ + miền lạ loại, sổ không body/subject/
  mã/mật khẩu; link qua IMAP nhận/chặn; adapter nối runAutoLoginAbsent.
- Cùng WS1061: 18/18 Node 26; WS1064 riêng 7/7 Node 22.24.0.
- CLI thật HOME cách ly: `mailbox-status` chưa cấu hình đúng,
  `mailbox-fetch` từ chối `not-configured` exit 1.
- Đầy đủ + secret-scan: xem kết quả CI thay thế ghi ở delta guide.

## Tồn

- Cần Ethan tạo hộp thư riêng cho đăng ký (không dùng hộp chính) và nhập
  mật khẩu một lần vào kho khóa: chạy
  `node tools/cai-auto-login/cai-auto-login.mjs mailbox-configure <host-imap> <email-dang-ky> 993`
  rồi dán mật khẩu khi được hỏi qua stdin (một bước; CAI không lưu mật
  khẩu vào file). Chưa có hộp thư thật nên chưa kiểm IMAP thật/TLS thật.
- Adapter trình duyệt + màn Cài đặt cho tự đăng nhập vẫn tồn từ WS1061.
