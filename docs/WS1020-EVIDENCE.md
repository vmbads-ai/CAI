# WS1020 — Đóng gói beta chia sẻ sạch, loại nội dung riêng tư (2026-12-28)

## Gốc lỗi (WS1019)
`scripts/cai-beta-freeze.mjs` đóng gói `git archive` toàn cây riêng, chỉ chặn
env/pem/key, nên 9 file ws971/shared-memory (gồm email cá nhân trong
evidence riêng) lọt vào gói beta chia sẻ. Gói cũ ws1001 cũng chứa các file
này, chưa từng gửi ai.

## Sửa cơ chế tổng quát
- Sổ riêng tư dùng chung một nguồn: `PRIVATE_ONLY_TESTS` trong
  `scripts/cai-test-mvp.mjs` (WS1018); thêm `PRIVATE_ONLY_PATHS` +
  `isPrivateOnlyPath` suy ra từ sổ đó. Không tạo sổ thứ hai.
- `cai-beta-freeze.mjs` loại trừ test riêng tư + dấu hiệu tính năng riêng tư
  (docs/shared-memory/, tools/shared-memory/,
  cloudflare/shared-memory-gateway/, docs/WS971-EVIDENCE.md) khỏi gói.
- Quét fail-closed phần còn lại trước khi đóng gói: đường dẫn giống riêng tư
  chưa đăng ký, email cá nhân (email giả/canary/DSN Sentry beta phân loại
  riêng), secret thật (canary giả phân loại riêng), env/keystore/key. Có vi
  phạm thì hủy đóng gói, báo rõ file + loại, không lộ giá trị.
- Kiểm lại danh sách file trong gói sau khi nén: còn file riêng tư hoặc lệch
  số file chia sẻ thì xóa gói và báo lỗi.
- Manifest ghi `excluded_private_files` + kết quả quét.

## Kiểm chứng
- Test đích `ws1020-beta-freeze-private.test.mjs`: cây giả có file riêng tư
  → gói không chứa; dấu hiệu chưa đăng ký/email cá nhân/secret thật → hủy
  đóng gói rõ ràng; canary giả không chặn; cây thật quét sạch.
- Số liệu test/PR/gói: điền sau khi merge và đóng gói (xem bản cuối).
- Chưa mời/gửi beta cho ai, không release. Tồn: loa/micro/EPUB thật.
