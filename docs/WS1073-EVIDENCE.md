# WS1073 — Canh hạn Public Suffix List + làm mới bản bàn giao (29/12/2026)

## Vấn đề
PSL đóng băng trong mã từ WS1071 (bản Mozilla 2026-12-23, 10.637
luật) cần cập nhật định kỳ nhưng chưa có cơ chế canh hạn/cảnh báo:
bản quá cũ xếp sai miền đăng ký (ranh giới an toàn của tự đăng
nhập/hộp thư đăng ký) mà không ai biết. Bản bàn giao
`docs/CAI-HANDOFF.md` còn dừng ở WS1071, thiếu WS1072.

## Cách làm (REUSE/EXTEND/NEW/DEFER)
- EXTEND (chọn): mở rộng chính `scripts/cai-update-public-suffix.mjs`
  thêm chế độ `--check`, không module mới, không dependency mới,
  không tự tải mạng lúc chạy sản phẩm.
- NEW module canh hạn riêng: loại, trùng script cập nhật đã có.
- DEFER tự cập nhật qua mạng lúc chạy: giữ nguyên như WS1071
  (rủi ro thay đổi im lặng), chỉ cảnh báo để người/AI chạy script
  cập nhật có kiểm chứng.
- `--check` không mạng, không ghi file: đọc metadata đã ghi trong
  `product-public-suffix-data.mjs`, tuổi tính từ ngày bản PSL trong
  `version` (không phải ngày tải, tránh tải lại bản cũ rồi tưởng
  mới). Ngưỡng 90 ngày: PSL Mozilla đổi thường xuyên (hậu tố
  mới/private đổi chủ) nên cần làm mới theo quý; 90 ngày đủ thưa
  để không cảnh báo liên tục mà vẫn bắt kịp thay đổi. Còn ≤14 ngày
  in `PSL_WARN` cảnh báo sớm (mã thoát 0), quá hạn `PSL_STALE`
  mã thoát 1 kèm lệnh cập nhật, metadata thiếu/hỏng (nguồn lạ,
  giấy phép lạ, ngày bản hỏng/tương lai, commit/SHA hỏng, số luật
  bất thường, fetchedAt hỏng/trước ngày bản, file thiếu, tham số
  sai) `PSL_META_INVALID` mã thoát 2 — fail-closed, không bao giờ
  coi metadata hỏng là còn hạn. Tham số kiểm thử `--now=`,
  `--max-age-days=`, `--data=`. Lệnh gọn: `npm run cai:psl-check`.
- Đường cập nhật cũ giữ nguyên hành vi (không tham số = tải từ
  nguồn chính thức duy nhất, fail-closed); tham số lạ bị từ chối
  thay vì lặng lẽ cập nhật qua mạng.
- Bản bàn giao: chạy `scripts/cai-handoff-snapshot.mjs` (quét secret
  sạch) + sửa tay trạng thái WS1072/WS1073, beta sạch `7e8b96822`
  (6.044.472 byte, kiểm HOME sạch 14/14) và tồn thật, cả hai kho.
- Không đụng Protected Trio/Governance, không key/secret, không
  mời/gửi beta, không release.

## Kiểm chứng (máy Owner, cai-light-test; Actions hết hạn mức nên
## không tuyên bố CI GitHub xanh — kiểm thay thế đúng head ghi dưới)
- Kiểm đích WS1073 5/5: bản hiện tại còn hạn (tuổi 6 ngày tại
  2026-12-29, `PSL_OK`, `--check` không ghi file), biên 90 ngày đạt
  + `PSL_WARN`, 91 ngày `PSL_STALE` mã 1 kèm lệnh cập nhật, 11 ca
  metadata hỏng + file thiếu đều `PSL_META_INVALID` mã 2, tham số
  sai fail-closed, `package.json` có `cai:psl-check`.
- Cụm liên quan WS1071/WS1072: ws1073 + ws1071 + ws1020 + ws888 +
  ws995 đạt 26/26 trước commit; ws732 chỉ đạt sau commit (cây đang
  sửa thì đỏ đúng thiết kế), kiểm lại sau commit ở cả hai kho.
- Census cascade: riêng 1177, công khai 1167. Quét secret sạch,
  `git diff --check` sạch (số cuối ghi trong báo cáo phần việc).
- Chưa chạy: toàn bộ `test:mvp` dưới cai-light-test (trần 300s/
  TasksMax đã dừng ở các lượt trước, không mở lại vòng nặng), CI
  GitHub (Actions hết hạn mức), cập nhật PSL qua mạng thật (bản
  hiện tại còn hạn 84 ngày, không cần tải lại).

## Tồn thật
- Chạy `npm run cai:psl-check` định kỳ (lượt tự vận hành theo giờ
  hoặc trước khi đóng beta); thấy `PSL_STALE` thì chạy
  `node scripts/cai-update-public-suffix.mjs`, kiểm đích WS1071/
  WS1073, gom PR như thường.
- Beta sạch `7e8b96822` thiếu WS1073: đánh dấu KHÔNG-GỬI-GÓI-CŨ,
  đóng lại từ master mới trước khi gửi; chưa mời/gửi ai.
- Owner: hộp thư đăng ký riêng + mật khẩu kho khóa, Google trong
  trình duyệt CAI, loa/micro/EPUB thật, người dùng beta thật, ký
  lại catalog trước 2027-02-07, quyền `workflow` của `gh`, PSS
  monitor sau dùng >50 MB với dữ liệu thật.
