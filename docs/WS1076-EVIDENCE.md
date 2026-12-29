# WS1076 — Một lệnh canh hạn gộp (2026-12-29, lượt lịch)

## Vấn đề

WS1073 thêm `npm run cai:psl-check`, WS1074 thêm
`npm run cai:catalog-check`. Lịch tự vận hành theo giờ phải nhớ chạy
cả hai lệnh riêng, dễ sót một trong hai; sót catalog thì tới hạn
2027-02-10 mới biết, sót PSL thì ranh giới miền đăng ký cũ dần.

## Cách sửa (EXTEND, không module/dependency mới)

- `scripts/cai-expiry-check.mjs` chỉ gọi lại hai script con, không tự
  xét hạn, không ghi file, không ký lại gì.
- Lệnh gọn: `npm run cai:expiry-check`.
- Mã thoát gộp fail-closed, xấu nhất thắng: 3 catalog quá hạn,
  2 bất kỳ phần nào hỏng/không đọc được/tham số sai, 1 sắp hết hạn
  (catalog còn ≤14 ngày hoặc PSL quá 90 ngày), 0 cả hai còn hạn
  (`EXPIRY_OK psl=0 catalog=0`).
- Tham số kiểm thử ngoại tuyến: `--now=YYYY-MM-DD` ghim ngày cho cả
  hai, `--catalog-file=`, `--psl-data=`. Tham số lạ/ngày hỏng bị từ
  chối mã 2 trước khi chạy script con.
- Lỗi khởi động/timeout script con tính là hỏng (2), không coi là
  còn hạn.

## Kiểm chứng (cai-light-test, máy Ethan)

- Test đích WS1076 7/7: cả hai còn hạn, catalog sắp hết, PSL quá hạn,
  catalog quá hạn thắng PSL quá hạn (mã 3), catalog hỏng fail-closed,
  tham số lạ/ngày hỏng, lệnh npm tồn tại.
- Cùng WS1073+WS1074: 17/17 đạt, 0 lỗi.
- Lệnh thật: `PSL_OK ageDays=6/90`, `CATALOG_OK con 43 ngay`
  (hạn 2027-02-10), `EXPIRY_OK psl=0 catalog=0`, mã thoát 0.
- Gom cùng WS1075 làm mới bản bàn giao trong một PR theo quy tắc gom.

## Còn tồn

- Lịch theo giờ chạy `npm run cai:expiry-check`; mã 1/3 thì ký lại
  catalog trước 2027-02-07 hoặc cập nhật PSL rồi kiểm lại.
- Chưa chạy test:mvp toàn bộ dưới cai-light-test (trần 300s/TasksMax
  các lượt trước), CI GitHub hết hạn mức Actions nên không tuyên bố
  CI xanh.
