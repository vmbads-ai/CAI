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

(Điền sau khi chạy test đầy đủ hai cây Node 18/26.)
