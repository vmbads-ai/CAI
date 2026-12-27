# Worker máy nhỏ / TV box — chuẩn bị (WS753, 2026-12-24)

Trạng thái: **tài liệu chuẩn bị, chưa triển khai transport/D2.** Chỉ làm sau khi
nền tảng Core Runtime hoàn thiện (intake → governance → dispatch → execute/
verify/complete → telemetry → archive). Không tự mở kết nối mạng, không cấp
credential thật từ tài liệu này.

## Mục đích

Thiết bị nhỏ (TV box, điện thoại cũ, mini-PC) sau này có thể nhận task phù hợp
từ task board của CAI như worker phụ, tận dụng quota free hợp lệ theo thiết bị
(mỗi nhà cung cấp tối đa một tài khoản, đúng điều khoản; không né quota, không
danh tính giả, không spam). Core Runtime vẫn là nơi quyết định và kiểm chứng;
worker nhỏ không tự quyết authorization, routing hay completion.

## Hợp đồng worker (tái sử dụng cơ chế hiện hữu, không dựng hệ mới)

- **Claim + lease:** worker chỉ nhận task khi Core Runtime dispatch ALLOW ràng
  buộc request/task/trace (WS747). Lease có thời hạn, `lease_id` +
  `fencing_token`; hết lease hoặc fencing lệch → fail-closed, task quay lại
  board cho worker khác.
- **Heartbeat:** worker gửi heartbeat theo seq tăng dần (WS748): seq trùng =
  idempotent (không lỗi), seq lùi = fail-closed. Mất heartbeat quá hạn lease →
  Core coi attempt là UNKNOWN, không tự suy ra DONE.
- **Idempotent result:** mỗi execution có `execution_request_id` duy nhất;
  gửi lại cùng request sau `DONE_VERIFIED` trả final report cũ, không chạy lại
  (WS748). Result gửi trùng/không khớp lease bị từ chối.
- **Result hash + evidence:** worker nộp evidence kèm sha256 từng file trong
  workspace cách ly; Core Runtime tự hash lại và verify (kể cả verifier độc
  lập nếu có) trước khi `DONE_VERIFIED`. Hash lệch, file ngoài workspace,
  symlink → fail-closed.
- **Core verify là quyết định cuối:** worker chỉ báo kết quả + telemetry
  (provider/model/stage/cost_class/tokens/retry/owner_intervention, allowlist,
  không prompt/secret — WS749). `cost_class` PAID → verify fail ZERO-PAYMENT.
  Khuyến nghị routing theo telemetry (WS753) chỉ tư vấn, không tự đổi routing.
- **Audit:** mọi intent/result ghi hash-chain (intake/dispatch/execution);
  chain hỏng → fail-closed, không claim/execute/complete tiếp.

## Credential tối thiểu

- Worker chỉ giữ credential của chính nó, phạm vi hẹp nhất: nhận task được
  giao, gửi heartbeat/result cho đúng task/lease đó. Không quyền đọc board
  toàn cục, không quyền sửa ledger/governance, không secret của Core/Owner.
- Không nhúng key vào tài liệu/code; key nhập qua luồng an toàn, không ghi log,
  không gửi kèm telemetry/evidence.
- Thu hồi: hết lease hoặc Owner thu hồi → worker mất quyền ngay; kết quả nộp
  sau thu hồi bị fail-closed.

## Điều kiện trước khi triển khai (sau nền tảng)

1. Transport được Owner duyệt riêng (D2 hiện **NOT AUTHORIZED**; không browser
   relay, không tự mở cổng/egress).
2. Định danh worker + cấp/thu hồi credential có audit.
3. Kiểm chứng lease/heartbeat/idempotent/result-hash bằng fixture offline
   trước, rồi mới smoke test một thiết bị, một task không nhạy cảm.
4. Giới hạn tài nguyên trên thiết bị nhỏ (timeout, dung lượng evidence, pin/
   nhiệt) và chính sách task phù hợp (LIGHT trước).
## Kiểm chứng offline đã có (WS755)

`npm run mvp:worker-check -- --file <envelope.json>` kiểm tra envelope kết quả
worker sẽ nộp (schema `cai-small-device-worker-envelope-v1`) hoàn toàn offline:
lease còn hạn, fencing/heartbeat hợp lệ, task LIGHT, evidence tương đối trong
workspace kèm sha256/giới hạn dung lượng, telemetry FREE, không trường secret.
Đây là bước chuẩn bị fixture trước transport; không mở mạng/credential.

## Lat cat da chay that (WS793, 2026-12-24)

`runLightTask` trong `small-device-worker-contract.mjs` + CLI `--run` chay
standalone tren TV box that (1 file, khong mang/secret/shell): allowlist
sha256_text/manifest_digest/syntax_check_js, gioi han input/timeout, lease/
heartbeat/idempotent/result-hash fail-closed, envelope WS755 de Core verify
offline. Dien tap manifest_digest: 125ms, RAM available ~728MiB, chay lai
idempotent, worker-check tren MacBook ok. Van khong transport/D2; nop ket qua
tu dong qua mang chi khi Owner duyet D2 rieng. Evidence docs/WS793-EVIDENCE.md.
