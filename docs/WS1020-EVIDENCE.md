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
- Test đích + neo (ws888/ws1018/ws994/ws995/ws999-redteam/ws732/ws971):
  46 test, 44 pass, 0 fail, 2 skipped, Node 26 máy Ethan (Actions hết hạn
  mức, kiểm thay thế, không tuyên bố CI xanh). Vá tiếp: .env.example mẫu an
  toàn được vào gói, manifest ghi kiểm thay thế trung thực, test chạy được
  trong cây giải nén không .git.
- PR riêng #240-#243, master riêng caef1b974; đồng bộ public PR #11-#14,
  master public 19f3e800. Kiểm kê 1104 riêng / 1094 public.
- Gói sạch ~/cai-beta-ws1020/cai-beta-caef1b97460b654bd8aa13f0da556ca087070818.tar.gz
  5.800.945 byte, SHA256 883c9946068e15964c292afc1a8f65796a272f5ce426374a6891d7e84801d5db,
  1095 file chia sẻ, loại 9 file riêng tư. Quét toàn gói: 0 file
  ws971/shared-memory, 0 email cá nhân, 0 key/env/keystore/secret thật
  (canary giả đã phân loại), DSN Sentry beta có mặt tắt mặc định.
- Kiểm khói cây giải nén: monitor cổng tạm /bat-dau 200, /api/sentry
  hasDsn true enabled false, test beta trong cây giải nén 13/13 pass.
  Gói cũ ws1001 đã đánh dấu KHONG-GUI, giữ bằng chứng.
- Chưa mời/gửi beta cho ai, không release. Tồn: loa/micro/EPUB thật.
