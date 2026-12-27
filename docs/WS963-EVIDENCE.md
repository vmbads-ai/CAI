# WS963 — Người dùng tự gắn API trả phí của họ

Ethan chốt 2026-12-27: cho phép user gắn API trả phí vào sử dụng;
xác nhận xử lý repo CAI để thêm trong Nâng cao.

- Mặc định miễn phí, không key/thẻ; tiền Ethan/dự án không trả
  phí, cổng ZERO-PAYMENT tuyến miễn phí giữ nguyên.
- Module `product-user-paid-api.mjs`: cấu hình tắt mặc định, bật
  cần key của người dùng + tick xác nhận chi phí của mình + trần
  tháng + giá token để ước tính; tuyến miễn phí trước, ưu tiên
  trả phí chỉ khi người dùng tự chọn; chạm trần DENY trước mạng;
  owner khác `user` (Ethan/dự án) DENY trước mạng; key file env
  600 tái dùng hộp key, xóa key tự tắt; log chi phí không key/
  không nội dung; địa chỉ https công khai, chặn nội bộ/http;
  nội dung chứa secret bị chặn.
- Monitor: mục ⚙ Nâng cao → "API trả phí của bạn", `/api/user-paid`
  GET trạng thái không key, POST lưu/xóa key, chặn ghi khi chỉ xem.
- Test mock `ws963-user-paid-api.test.mjs` 7/7: mặc định tắt,
  có key chưa bật không gọi, bật dưới trần route được, ưu tiên,
  chạm trần, xóa key, Ethan/dự án DENY, địa chỉ/secret bị chặn.
  Không gọi trả phí thật, không key thật.
