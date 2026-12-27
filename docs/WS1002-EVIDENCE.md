# WS1002 — Mặc định quốc gia/múi giờ/ngôn ngữ theo IP (ip-api.com)

Ngày đo: 2026-12-27. Ethan xác nhận tích hợp ip-api.com vào CAI.

## Cách làm

- Module `m0.5/project-control/product-ip-locale.mjs`, không thư viện ngoài.
- Gọi `http://ip-api.com/json/` không tài khoản, không khóa, chỉ xin
  quốc gia/mã nước/múi giờ; ngôn ngữ suy từ mã nước theo bảng phổ biến,
  không rõ thì để trống. Trần dịch vụ 45 lượt/phút; CAI nhớ kết quả 24 giờ
  và cách nhau tối thiểu 60 giây giữa hai lần gọi thật.
- Chỉ là mặc định sửa được trong Cài đặt → Quốc gia, múi giờ, ngôn ngữ:
  ô bật/tắt đoán theo mạng, ô sửa tay quốc gia/mã nước/múi giờ/ngôn ngữ,
  nút Đo lại theo mạng, nút Bỏ sửa tay. Sửa tay không bị đo lại ghi đè.
- Bản miễn phí không có HTTPS nên kết quả không dùng cho bảo mật, quyền
  hay thanh toán; giao diện ghi rõ điều này. Không lưu địa chỉ IP.
- Lỗi mạng giữ nguyên mặc định cũ. Chưa bấm Đồng ý cấp quyền thì nút đo
  lại/sửa bị chặn như các đường ghi khác (WS966).

## Bằng chứng

- Test `ws1002-ip-locale` 4/4: đo giả ra Vietnam/Asia/Ho_Chi_Minh/vi,
  không lưu IP, cache 24 giờ không gọi lại, tắt không gọi mạng, sửa tay
  không bị ghi đè, lỗi mạng giữ mặc định cũ, múi giờ sai bị từ chối,
  giao diện/API có ô tắt/sửa tay/cảnh báo không bảo mật.
- Đo thật trên máy Ethan 2026-12-27: ip-api trả Vietnam · VN ·
  Asia/Ho_Chi_Minh · vi. Trang Bắt đầu cổng thử 200 có thẻ mới,
  `/api/ip-locale` trả đúng mặc định, POST đo lại khi chưa Đồng ý bị
  chặn VIEW_ONLY đúng cổng.
