# WS1018 — Cổng test riêng tư cho test:mvp dùng chung hai cây (2026-12-28)

## Vấn đề

Danh sách `test:mvp` trong `package.json` dùng chung cho cây riêng tư và
bản công khai, và vẫn liệt kê
`m0.5/project-control/tests/ws971-shared-memory.test.mjs`. Tính năng
shared-memory WS971 là riêng tư, không công khai: bản công khai không có
file test đó (cùng `tools/shared-memory/`, `docs/shared-memory/`,
`cloudflare/shared-memory-gateway/`, `docs/WS971-EVIDENCE.md`), nên
`npm run test:mvp` trên bản công khai dừng ngay vì thiếu file. WS997 từng
gỡ mục này khỏi `test:mvp` public, nhưng lần đồng bộ sau lại đưa trở lại
vì hai cây dùng chung một danh sách — sửa theo từng cây không bền.

## Cách sửa (cơ chế tổng quát)

- Thêm `scripts/cai-test-mvp.mjs`: `test:mvp` chạy qua bộ chạy này với
  nguyên danh sách cũ. Bộ chạy giữ sổ đăng ký test riêng tư
  (`PRIVATE_ONLY_TESTS`: đường dẫn test + dấu hiệu tính năng + lý do).
- Test có mặt: bắt buộc chạy, không có đường bỏ qua.
- Test vắng mặt, đã đăng ký riêng tư, và không còn dấu hiệu nào của tính
  năng trong cây: bỏ qua, in rõ dòng `WS1018 SKIP private-only test absent
  on this tree: ... (lý do)` và dòng tổng kết cuối lượt.
- Test vắng mặt nhưng tính năng còn dấu hiệu: lỗi
  `PRIVATE_ONLY_TEST_MISSING_BUT_FEATURE_PRESENT`, dừng ngay, không xanh giả.
- Test vắng mặt không đăng ký riêng tư: lỗi `REGISTERED_TEST_MISSING`.
- Thêm `m0.5/project-control/tests/ws1018-private-test-gate.test.mjs` kiểm
  cả bốn trường hợp trên cây giả + cây thật + wiring `package.json`.
- Neo ws732/ws734 (WS998) đã có điều kiện riêng tư sẵn, giữ nguyên; chỉ cập
  nhật neo kiểm kê theo số file mới qua `scripts/cai-census-cascade.mjs`.
- Không đưa nội dung ws971 lên public, không viết test public tương đương.

## Kiểm chứng

- Test đích ws1018: 8/8 đạt cả hai cây, Node 18 và Node 26.
- Kiểm âm tính trên bộ chạy thật: test thường thiếu file → mã thoát 2
  `REGISTERED_TEST_MISSING`; có dấu hiệu tính năng mà thiếu test riêng tư →
  mã thoát 2 `PRIVATE_ONLY_TEST_MISSING_BUT_FEATURE_PRESENT` (thử tạm trên
  cây public, đã xóa dấu hiệu tạm sau khi thử).
- `test:mvp` đầy đủ cây riêng tư: Node 18 1830/1711 đạt/0 lỗi/119 bỏ qua;
  Node 26 1830/1711/0/119. ws971 có mặt nên bắt buộc chạy, không dòng bỏ qua.
- `test:mvp` đầy đủ bản công khai: Node 18 1829/1690 đạt/0 lỗi/139 bỏ qua;
  Node 26 1829/1690/0/139. In rõ dòng `WS1018 SKIP` kèm lý do và dòng
  `WS1018 SUMMARY` (1 test riêng tư bỏ qua, 316 file test đã chạy). Không lộ
  lỗi public-only nào khác trong gói này.
- Neo kiểm kê: 1102 riêng tư / 1092 công khai (thêm 3 file: bộ chạy, test
  ws1018, evidence này) qua `cai-census-cascade`, neo hash ws743/743a/744/745
  cập nhật theo chuỗi neo.
- Secret-scan diff sạch cả hai cây; handoff snapshot làm mới bằng script
  (secret-scan fail-closed) từng cây.
- Kiểm tra thay thế trên máy Ethan (`npm ci` + `test:mvp` Node 18/26) vì
  GitHub Actions hết hạn mức; không tuyên bố CI xanh.
- Không đụng Protected Trio/Governance semantics, secret, paid, release,
  force-push, mời beta.
