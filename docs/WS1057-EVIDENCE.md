# WS1057 — Monitor nhẹ hơn khi rảnh (2026-12-28)

Đo thật trên máy Ethan: monitor chính /bat-dau 200, RSS 76.436 kB, PSS 60.109 kB
sau ~2,7 giờ; trang /bat-dau 418.043 byte. Cách ly cùng cờ cũ (heap 32/2):
sau khi gọi /bat-dau + /api/status + /api/machine rồi rảnh dọn, PSS 46.076 kB
(số cách ly thấp hơn vì chia sẻ trang thư viện với monitor chính).

Thử các phương án cách ly, cùng cách gọi:
- heap 16/1: PSS 43.164 kB — bỏ, rủi ro hết bộ nhớ khi phân vai truyện lớn
  (cache tối đa 2 cuốn), tiết kiệm không đáng nguy cơ sập monitor.
- heap 24/1: PSS 43.103 kB; heap 24/1 + MALLOC_ARENA_MAX=1 +
  MALLOC_TRIM_THRESHOLD_=65536: 42.152 kB — chưa đổi trần heap cùng lý do trên.
- Chỉ MALLOC_ARENA_MAX=1 + MALLOC_TRIM_THRESHOLD_=65536, giữ heap 32/2:
  PSS 44.199 kB, giảm ~1,9 MB, không đổi trần heap nên không thêm rủi ro sập.

Sửa WS1057: giới hạn vùng nhớ thừa ở Docker/app hợp nhất/Tauri (biến môi
trường người dùng ghi đè được; npm cai:start giữ nguyên để không hỏng
Windows); khi rảnh dọn thêm cache đo máy + cache trạng thái/beta trong
server. Mục tiêu PSS rảnh <50 MB trên máy thật chưa đạt (~60 MB); phần giữ
lại chủ yếu là module đã nạp + heap Node, cần tách tiến trình khi rảnh mới
xuống hẳn — việc lớn riêng, không tuyên bố đã đạt.

Bản đã sửa chạy cách ly thật: /bat-dau + /api/status + /api/machine 200, rảnh dọn xong RSS 73.132 kB PSS 39.329 kB, gọi lại 200 trong 0,023 giây; monitor chính vẫn 200. Kiểm đích WS1057+WS1055+WS1023+WS836: 15/15.
