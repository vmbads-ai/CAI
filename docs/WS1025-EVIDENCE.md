# WS1025 — Đóng gói lại beta sạch từ master mới nhất (2026-12-28)

Gói beta cũ ws1022 đóng từ master 74732ac8f, thiếu WS1023 (monitor
nhẹ --jitless) và WS1024 (dịch đoạn ngắn). Phần việc này đóng gói
lại từ master riêng mới nhất. Không mời/gửi beta cho ai, không
release.

## Gói mới ~/cai-beta-ws1025 (từ master riêng 8eb85487b, PR #249)
- Đóng gói bằng scripts/cai-beta-freeze.mjs (loại riêng tư
  fail-closed WS1020, sổ PRIVATE_ONLY dùng chung): loại đúng 9 file
  riêng tư ws971/shared-memory.
- cai-beta-8eb85487bcc8521755154f06afb4d875f2a7563f.tar.gz,
  5.809.327 byte, SHA256
  513ddbf654d5957e638051c3a3496bce7bc815bd8f19058ac1731b5b2bad25a1,
  1100 file chia sẻ, SHA256SUMS kiểm OK cả 6 mục.
- Quét độc lập toàn gói sau giải nén: 0 file ws971/shared-memory,
  0 email cá nhân, 0 key/env thật/keystore/secret thật (chỉ
  .env.example mẫu an toàn), scanShareableFiles 1100 file
  0 vi phạm. (Chữ ws971 còn xuất hiện trong tài liệu evidence cũ
  kể lại việc loại trừ, không phải file/nội dung riêng tư.)
- Kiểm khởi động cây giải nén cổng tạm 49399, HOME sạch tách riêng
  (không đụng monitor thật 49380): /bat-dau 200; /api/sentry
  hasDsn true, enabled false, dsnSource beta — DSN beta có mặt,
  tắt mặc định, chỉ bật khi người dùng tick đồng ý.
- Test beta trong cây giải nén (ws888 + ws1020 + ws995): 13/13 pass.
- Gói ws1022 đánh dấu KHONG-GUI-GOI-CU.txt (giữ bằng chứng, chưa
  từng gửi); con trỏ ở gói ws1020/ws1001 cập nhật sang ws1025.

## Kiểm chứng phần việc
- Census: thêm evidence này 1109→1110 tracked (riêng),
  1099→1100 (public), neo ws732 cập nhật cùng commit.
- Handoff snapshot làm mới bằng scripts/cai-handoff-snapshot.mjs,
  quét secret fail-closed sạch.
- Actions hết hạn mức đỏ nhanh, kiểm thay thế trên máy Ethan
  (test đích + secret-scan), không tuyên bố CI xanh.
- Tồn: RSS monitor chưa dưới 50 MB; loa/micro/EPUB thật chưa kiểm;
  beta ws1025 chưa mời/gửi; ký lại catalog trước 2027-02-07.
