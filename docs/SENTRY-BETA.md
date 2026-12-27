# Sentry cho bản beta CAI — một mã cho tất cả người dùng

## Nhập vào đâu để cho tất cả user?
Không nhập trên máy từng người dùng. DSN của project `cai-beta` được gắn
**một lần** vào cấu hình mặc định của bản beta:
`m0.5/project-control/sentry-default.json`. Mọi bản beta đóng gói sau đó
đều mang sẵn mã này; người dùng chỉ tick đồng ý trong
**Nâng cao → Tự báo lỗi (Sentry)** là lỗi đã lọc tự gửi về project của Ethan.

DSN là khóa *gửi lỗi* công khai của Sentry, không phải khóa bí mật: nó chỉ
cho phép gửi lỗi vào project, không đọc được dữ liệu, không sửa được gì.
Vì vậy để trong bản beta là đúng cách Sentry thiết kế. Nếu bị spam, vào
Sentry tạo lại Client Key (rotate DSN) rồi gắn mã mới, mã cũ hết tác dụng.

## Ethan làm một lần
1. Tab Sentry đang mở ở Client Keys (DSN) của project `cai-beta`: bấm sao chép DSN.
2. Trên máy, trong thư mục CAI, chạy:
   `node scripts/cai-sentry-set-beta-dsn.mjs`
   rồi dán DSN, Enter. (Không dán DSN vào chat.)
3. King commit, đồng bộ public, đóng gói beta. Xong: người dùng beta không
   phải dán mã nữa.

## Cổng an toàn (đã có trong code)
- Mặc định **tắt**: có sẵn DSN vẫn không gửi gì cho tới khi người dùng tick
  đồng ý và Lưu. Tắt lại là ngừng gửi ngay.
- Chỉ gửi danh sách trắng đã lọc: loại lỗi, câu lỗi đã che key/email/đường
  dẫn nhà/URL, tên file + dòng, phiên bản, hệ điều hành, màn hình/tab.
  Không chat/prompt, không nội dung file, không key/token/mật khẩu, không IP.
- Chống spam/đốt quota phía máy: cùng một lỗi tối đa 1 lần/60 giây, tổng
  tối đa 30 lỗi/giờ/máy. Phía Sentry đã bật Data Scrubber, chặn lưu IP,
  Spike Protection; gói Developer miễn phí 5.000 lỗi/tháng, không thẻ,
  hết hạn mức thì dừng nhận chứ không tính phí.
- DSN dán riêng trên một máy (nếu có) ghi đè DSN mặc định của beta, dùng
  khi muốn thử project khác. Trạng thái `/api/sentry` không bao giờ lộ DSN.
