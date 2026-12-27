# WS1022 — Beta sạch từ master mới + đo rảnh monitor + tự phục hồi (2026-12-28)

Phần việc gom 3 việc: đóng gói lại beta, đo tài nguyên khi rảnh của
monitor, thử tự phục hồi khi tiến trình bị giết. Không mời/gửi beta
cho ai, không release.

## 1) Gói beta sạch từ master riêng 74732ac8f (PR #246)
- Đóng gói bằng `scripts/cai-beta-freeze.mjs` (loại riêng tư
  fail-closed WS1020), thay gói ws1020 từ master cũ hơn:
  `~/cai-beta-ws1022/cai-beta-74732ac8f4ead5cfee65edf6aebdb04248d6eb58.tar.gz`,
  5.802.514 byte, SHA256
  f5422d3db0bb13b22c99d4998cd7aea58fbd88c70b046866434bef726ed92350,
  1095 file chia sẻ, loại 9 file riêng tư, SHA256SUMS kiểm OK.
- Quét độc lập toàn gói sau giải nén: 0 file ws971/shared-memory,
  0 email cá nhân, 0 key/env thật/keystore/secret thật (chỉ
  `.env.example` mẫu an toàn), `scanShareableFiles` 1095 file
  0 vi phạm.
- Kiểm khởi động cây giải nén cổng tạm 49399 (không đụng 49380):
  /bat-dau 200; HOME sạch thì /api/sentry hasDsn true, enabled
  false, dsnSource beta — DSN beta có mặt, tắt mặc định, chỉ bật
  khi người dùng tick đồng ý. Lưu ý đo: boot thử trên cùng máy mà
  không tách HOME sẽ thừa hưởng lựa chọn đã tick trên máy đó
  (enabled true), đó là config của máy, không phải mặc định gói.
- Test beta trong cây giải nén (ws888 + ws1020 + ws995): 13/13 pass.
- Gói ws1020 đánh dấu KHONG-GUI-GOI-CU.txt, giữ bằng chứng, chưa
  từng gửi; gói ws1001 cập nhật con trỏ sang ws1022.

## 2) Tài nguyên khi rảnh của cai-monitor.service (đo thật 70 giây)
- 7 mẫu cách 10 giây, không tải, 1 tiến trình node: CPU trung bình
  0,014% (1 tick/70 giây, các khoảng sau 0%) — đạt mục tiêu <0,5%.
- RAM: RSS 78,1 MB ổn định mọi mẫu — chưa đạt mục tiêu <50 MB nếu
  tính theo RSS. Phần chia sẻ sạch (thư viện node dùng chung)
  52,2 MB; PSS 46,0 MB và bộ nhớ cgroup hiện tại 26,5 MB (đỉnh
  35,0 MB) đều dưới 50 MB. Báo cả ba số, không tuyên bố đạt theo
  RSS. Phần việc này chỉ đo, chưa tối ưu; muốn RSS <50 MB cần việc
  riêng (giảm module nạp sẵn của monitor) kèm đo lại.
- Unit có sẵn MemoryMax=128M, CPUQuota=10%, Nice=10.

## 3) Tự phục hồi khi bị giết
- Unit đã có Restart=on-failure, RestartSec=10 (drop-in chỉ đổi
  WorkingDirectory/ExecStart sang cây hiện tại), không cần sửa unit.
- Giết cứng tiến trình monitor (SIGKILL, không systemctl stop):
  systemd tự khởi động lại, PID mới sau 10,5 giây, /bat-dau 200 trở
  lại sau 12,6 giây từ lúc giết, NRestarts 0→1, service active.
  Phần chờ chính là RestartSec=10; khởi động tới 200 khoảng 2 giây.

## Kiểm chứng phần việc
- Census: thêm evidence này 1104→1105 tracked (riêng),
  1094→1095 (public), neo ws732 cập nhật cùng commit.
- Actions hết hạn mức đỏ nhanh, kiểm thay thế trên máy Ethan,
  không tuyên bố CI xanh. Secret-scan diff sạch.
- Tồn: RSS monitor 78,1 MB chưa dưới 50 MB; loa/micro/EPUB thật
  chưa kiểm; beta chưa mời/gửi; ký lại catalog trước 2027-02-07.
