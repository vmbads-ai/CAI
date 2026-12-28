# WS1055 — Monitor chính nhẹ hơn khi rảnh (2026-12-28)

## Đo thật trước khi sửa (máy Ethan, Node 26.15.1)
- Monitor chính sau ~2 giờ chạy: RSS 81.084 kB, PSS 72.038 kB.
- Node trần không làm gì: RSS 49.688 kB, PSS 29.063 kB — RSS dưới
  50 MB là không thể với Node hiện tại, mục tiêu RAM rảnh phải tính
  theo PSS (phần RAM thật của riêng tiến trình).
- Monitor mới mở, cổng cách ly, sau /bat-dau + /api/status +
  /api/resources: mặc định RSS 76.752/PSS 48.943 kB; --jitless
  70.088/43.859; --jitless + trần heap 32/2 MB 69.772/43.447;
  thêm --expose-gc sau khi nạp trang PSS 47.048 kB.
- Lỗi cấu hình trên máy Ethan: drop-in systemd ws952 ghi đè mất
  --jitless của ws1023 nên monitor chính chạy không nhẹ.

## Sửa
- Mọi đường mở monitor (npm cai:start, Docker, app hợp nhất, Tauri,
  tự khởi động Linux) dùng chung: --jitless --expose-gc
  --max-old-space-size=32 --max-semi-space-size=2.
- Monitor rảnh 5 phút không ai gọi thì bỏ cache trang tĩnh/phân vai
  truyện/mẫu giọng (dựng lại được) và gọi GC nếu có; ghi đè bằng
  CAI_MONITOR_IDLE_TRIM_MS (>=1000, 0/hỏng = tắt). Không đụng job
  nhập sách đang chạy, không đổi nội dung trả lời.
- Đo cách ly sau sửa: trước dọn RSS 74.084/PSS 48.057 kB, sau dọn
  74.300/48.281 kB, /bat-dau vẫn 200 — dọn cache không giảm thêm ở
  trạng thái mới mở (cache còn nhỏ), giá trị là chặn tăng dần dài
  hạn; phần giảm chính đến từ cờ nhẹ + sửa cấu hình dịch vụ.

## Kiểm
- ws1055 3/3, ws1023 + ws836 + ws1054 cùng lượt 16/16.
