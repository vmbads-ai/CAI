# WS1068 — Diễn tập cạn quota + lỗi tự đăng nhập/kho khóa (2026-12-29)

Nguồn: review MixRoute 2026-12-29 mục 1b/1c. Diễn tập mock/fixture,
dữ liệu giả, không đốt quota thật, không paid fallback, không đọc
key/kho thật. Nền: master riêng `fb6cc6732`, công khai `c03d7bc8b`.

## Đã diễn tập

- Quota: mọi nguồn 429; một nguồn 429 nguồn kia khỏe; quota hồi
  (giả lập) chạy tiếp cùng sổ; caller đưa TRIAL trước FREE; điểm
  học TRIAL cao hơn FREE; hết quota lẫn lỗi mạng hai chiều; phản
  hồi hỏng một nguồn; không nguồn nào qua cổng cứng (chưa key);
  provider lạ/PAID không vào routing.
- Đăng nhập/kho khóa: sai mật khẩu trang giả chuyển
  `/login-failed` (Chromium thật, trang cục bộ); kho file 600 hỏng
  JSON; sổ đăng nhập nhận trường lạ lồng nhau; miền gửi
  `co.uk`/`com.vn`; mã hết hạn 16 phút; mã một lần lấy hai lượt
  qua IMAP giả; sai mật khẩu hộp thư; hộp thư chưa cấu hình;
  kho khóa hệ thống khóa (runner giả): mật khẩu lui file 600 báo
  rõ backend, khóa ví/mật khẩu hộp thư fail-closed; redirect miền
  lạ và CAPTCHA đã có WS1065, link miền con đối chiếu adapter.

## Lỗi phát hiện 9, đã sửa 9

1. TRIAL đứng trước FREE theo thứ tự caller và điểm học vượt hạng
   chi phí. Sửa: hạng FREE > GIFTED > TRIAL là cổng cứng trong
   `orderProvidersByLearned`/`rankProviders`, học chỉ đổi thứ tự
   trong cùng hạng; mặc định chat/embed cũng đúng hạng.
2. Hết quota lẫn lỗi mạng không có `user_message`. Sửa: báo đúng
   mẫu hết quota khi mọi lỗi là quota/mạng/5xx và có lỗi quota;
   không nguồn qua cổng cứng thì lời thường "việc đã lưu nguyên".
3. Phản hồi hỏng (`RESPONSE_INVALID`) một nguồn dừng cả việc.
   Sửa: chuyển nguồn free kế như lỗi riêng nguồn.
4. Kho mật khẩu file 600 hỏng JSON bị đọc như rỗng rồi ghi đè,
   mất mọi mật khẩu cũ. Sửa: `vault-corrupt` fail-closed, giữ
   nguyên file; ghi file kho qua file tạm + đổi tên.
5. Sổ đăng nhập lọt trường lạ (`note`, object lồng nhau, `reason`
   chứa mật khẩu). Sửa: danh sách trắng trường + dạng giá trị;
   `signatureHash` chỉ nhận mã băm hex.
6. Miền gửi mã `evil.co.uk`/`evil.com.vn` khớp trang
   `example.co.uk`/`example.com.vn` (lấy 2 nhãn cuối). Sửa: miền
   đăng ký theo hậu tố công cộng nhiều phần.
7. Mã/link một lần trả lại lần hai. Sửa: đối chiếu mã băm trong
   sổ, mã mới nhất đã dùng thì không gửi mã cũ hơn, báo
   `code-already-used`/`link-already-used` xin mã mới.
8. Lý do hộp thư (chưa cấu hình/sai mật khẩu...) bị đổi thành
   `sender-mismatch`. Sửa: giữ nguyên lý do + lời thường có
   đường phục hồi (`EMAIL_NOTICE`), trạng thái chờ chủ máy.
9. Sai mật khẩu chuyển `/login-failed` bị báo "đã đăng nhập"
   (địa chỉ đổi + có chữ). Sửa: trang báo sai mật khẩu/mã xét
   trước dấu hiệu đã vào; link kích hoạt miền con cùng trang
   được nhận như hộp thư đã cho phép, điền mật khẩu vẫn chỉ
   đúng miền chính xác.

## Kiểm chứng

- Test đích mới `ws1068-quota-login-drill` (8 test, gồm Chromium
  thật sai mật khẩu) + liên quan WS896/975/1061/1064/1065.
- CI thay thế `cai-ci-local` Node 22+26 (Actions hết hạn mức,
  không tuyên bố CI GitHub xanh), secret scan sạch, Protected
  Trio không đụng. Số đếm ghi ở PR/delta guide sau khi chạy.

## Tồn thật

- Chưa có mật khẩu trang thật/hộp thư đăng ký thật trong kho của
  Ethan; phiên đồ họa thật chưa đo từ user hẹp (như WS1065).
- Danh sách hậu tố công cộng là tập phổ biến, chưa phải Public
  Suffix List đầy đủ; miền lạ vẫn fail-closed theo miền đăng ký.
