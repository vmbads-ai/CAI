# WS969 — Dashboard tài nguyên, việc và lịch + sửa CROSS_SITE (2026-12-27)

Ethan xác nhận nguyên văn "Cứ làm tiếp dashboard", sau đó bổ sung:
"phải xem được các việc đang làm, danh sách việc, lịch đang làm đang lập lịch".

## Lỗi CROSS_SITE

- Nguyên nhân: trình duyệt coi `localhost` và `127.0.0.1` là hai trang
  khác nhau; trang CAI mở bằng tên này gọi API bằng tên kia bị gắn nhãn
  cross-site và cổng cũ chặn oan.
- Sửa (`monitorRequestGate`): chỉ cho qua khi Origin là loopback
  (localhost/127.0.0.1/[::1]) **đúng cổng của chính monitor**; cổng
  khác/trang ngoài/không Origin + cross-site vẫn chặn. Không nới CSRF.
- Thông báo lỗi lời thường kèm địa chỉ mở đúng
  `http://127.0.0.1:49380/` (cổng thật của monitor).

## Dashboard tài nguyên (`GET /api/resources`, chỉ đọc)

- CPU/RAM/đĩa/mạng hiện tại, biểu đồ ngắn 60 mẫu, mẫu thưa 10 giây,
  chỉ lấy mẫu khi có người xem, giữ trong bộ nhớ.
- Tiến trình CAI/OpenCode/FreeLLMAPI: CPU% và bộ nhớ đo thật từ /proc,
  chỉ nhãn cố định, không dòng lệnh.
- Token theo model/bước, lượt xong/chưa xong/thử lại, thời gian trung
  bình, cầu agy, hạn danh mục dịch vụ đã ký, cảnh báo máy nặng.
- Mọi số ghi nguồn: đo thật / ước tính / không đo được. Token chỉ hiện
  khi nhà cung cấp có khai; không khai thì không bịa.
- Không key/secret/log thô/nội dung riêng.

## Việc và lịch (`GET /api/work`, chỉ đọc)

- Việc đang chạy trực tiếp: tên, bước, model, người làm, bắt đầu, đã
  chạy bao lâu, tiến độ, token, lỗi vướng, nhịp tim. Thiếu giờ bắt đầu
  thì ghi không đo được.
- Danh sách việc Đang làm / Đang chờ / Đã xong / Chưa xong-bị vướng từ
  lịch sử việc miễn phí (không hiện nội dung yêu cầu/kết quả) và bảng
  việc TASK-LEDGER qua view chỉ đọc khi có workspace
  (`CAI_BOARD_WORKSPACE`/`CAI_TELEMETRY_WORKSPACE`).
- Lịch: lịch trong CAI (danh mục 6 giờ, dịch vụ không đăng ký 6 giờ,
  quét vòng đời tệp 24 giờ) với lần chạy trước/kế; systemd user timer
  `cai-*` với lần kế/trước/kết quả. Lịch của King/Muse không nằm trên
  máy này: ghi không đo được.
- Tìm kiếm + lọc lời thường ở trang Bắt đầu; trang Monitor chỉ xem.
- Bật/tắt lịch (`POST /api/schedules/toggle`): chỉ timer `cai-*`, chỉ
  khi đã bấm Đồng ý + xác nhận; chưa đồng ý/chỉ xem bị chặn như mọi
  route ghi/gửi. Lịch nội bộ không tắt riêng ở đây.
- `writeMonitorStatus` nhận thêm `started_at/step/worker/tokens_in/
  tokens_out` (tương thích ngược, đã che secret).

## Bằng chứng

- Test đích `ws969-dashboard-resources` 9/9: gate đổi tên loopback/cổng
  khác/trang ngoài, phân tích /proc, tổng hợp token, mẫu thưa/biểu đồ/
  cảnh báo, server chưa Đồng ý xem được nhưng ghi/gửi chặn, việc/lịch,
  bật/tắt lịch cần Đồng ý + xác nhận + đúng timer.
- Nhóm liên quan (ws855/ws853/ws966/ws783/monitor-snapshot + ws969):
  58/58 đạt trên máy Ethan, Node 26.
- Smoke thật trên máy Ethan, cổng riêng 49399, không đụng bản 49380:
  `/api/resources` RAM 53,8% đo thật, mẫu hai CPU 18,8%, mạng nhận
  29.703 byte/giây, lịch sử biểu đồ 2 mẫu; `/api/work` hiện 3 lịch nội
  bộ; đổi tên localhost cross-site trả 200; Origin trang ngoài trả 403
  kèm địa chỉ mở đúng; trang Bắt đầu có thẻ Việc và lịch.
- Chưa kiểm chứng: GUI trình duyệt thật bấm tìm/lọc/bật-tắt lịch,
  systemd timer `cai-*` thật (máy chưa có timer nào), bảng việc thật
  qua workspace, token việc đang chạy khi executor chưa ghi số.
