# WS1023 — Monitor rảnh nhẹ hơn (2026-12-28)

Ethan xác nhận tiếp tục cây WS1023 sau khi cổng an toàn chặn.

## Đo trước
- Monitor rảnh: RSS ~78–79,9 MB, PSS ~47,4 MB, CPU 0%.
- Nền Node 26 trống RSS ~50 MB, node:http ~68,4 MB: RSS <50 MB không đạt
  được bằng nạp lười trên nền Node+http hiện tại. Không tuyên bố đạt <50.

## Sửa
- Mọi đường mở monitor dùng `node --jitless`: npm cai:start, Docker CMD,
  app hợp nhất, vỏ Tauri, mục tự khởi động Linux. Đo thử trước: RSS giảm
  ~12,1 MB; phân vai truyện 600k ký tự chậm ~1,7x (83→149ms CPU), chấp nhận.
  Không tự khởi động lại trong boot (tiến trình cha ở lại sẽ nặng hơn).
- Việc nền nặng (chẩn đoán máy, quét vòng đời file, cập nhật danh mục
  noreg/catalog) chỉ bắt đầu khi có yêu cầu thật đầu tiên qua cổng
  loopback/Host/Origin, một lần duy nhất. Status prewarm giữ như cũ.
  Mở CAI là việc nền chạy như cũ (danh mục khi mở + mỗi 6 giờ).

## Đo sau (cổng thử cách ly 49423, máy Ethan)
- RSS 69.352 kB (~67,7 MiB), PSS 35.287 kB (~34,5 MiB).
- /bat-dau 200 (~0,03s), /api/status 200 (~0,007s).
- Kiểm tra đích WS1023+WS836+WS920+WS964+WS849: 25/25 đạt.

## Còn tồn
- RSS vẫn trên 50 MB (nền Node+http); PSS/cgroup đã dưới 50 MB.
  Muốn RSS <50 cần đổi nền chạy/kiến trúc, để phần việc sau.
- systemd unit trên máy Ethan cần thêm --jitless khi cập nhật monitor.
