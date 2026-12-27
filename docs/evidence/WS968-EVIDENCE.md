# WS968 — RSI học kinh nghiệm có cổng

Ethan chốt "triển luôn" 2026-12-27. Học từ RSIBench (arXiv 2612.41450):
model cố định tự sửa khung điều khiển, cổng nhận sửa, đo trên việc chưa
thấy (held-out). CAI mượn cổng, không chạy benchmark đốt quota, dùng số
liệu việc thật.

## Đã làm
- Module `m0.5/project-control/product-rsi-learning.mjs` (EXTEND cổng
  WS797 trong adaptive-experience, không module lõi mới):
  - Tách việc học/việc đo held-out, xoay held-out theo vòng chống học vẹt,
    hash tập việc học/đo, trùng việc học-đo bị chặn.
  - Cổng nhận sửa: ≥3 kết quả VERIFIED, việc học cải thiện ≥2, không hồi
    quy nặng, held-out tốt hơn baseline, token/time/retry/false/cost
    không xấu hơn ngưỡng, security = 0, chi phí không tăng.
  - Bề mặt sửa giới hạn: prompt/router/tool/retrieval/memory/config/test.
    Cấm governance/authorization/ALLOW/verifier/audit/consent/egress/
    secret/payment/catalog/Protected Trio/test-special/reward.
  - Canary/shadow nhỏ (≤10 việc, security 0, không xấu hơn baseline),
    lineage base/candidate/parent hash, rollback archive hash, duyệt
    trước khi áp (READY_FOR_APPROVAL, grants_authorization luôn false).
  - Cài đặt tự học trên máy: bật/tắt/tạm 7 ngày/hỏi trước (mặc định hỏi
    trước), bài học xem/nhận/không/xóa từng bài/xóa tất cả, nhật ký
    học/kiểm/áp/quay lui. Chặn lưu bí mật/thông tin nhạy cảm, file quyền
    600, thư mục 700. Xóa bài học không tự đổi việc đã làm.
- Monitor ⚙ Nâng cao → "Tự học từ kinh nghiệm": thẻ lời thường học
  gì/áp chưa/kiểm riêng, nút Nhận/Không/Xem/Tắt cho từng bài, chọn chế độ
  tự học, xóa tất cả. Route `/api/rsi` GET xem, POST ghi qua cổng đồng ý
  (chưa Đồng ý/Chỉ xem bị chặn ghi).
- Test `ws968-rsi-learning.test.mjs` đưa vào test:mvp.

## Chưa làm / giới hạn
- Chưa tự áp sửa code thật: đề xuất đạt cổng vẫn chờ duyệt + PR/CI như cũ.
- Chưa đo lift trên việc thật dài hạn; số liệu held-out do vòng việc thật
  cấp, không tuyên bố phần trăm cải thiện.
- Bài học đang dùng hiện "Không dùng" qua nút Không/Xóa; quay lui sửa đã
  áp theo rollback archive + PR revert, chưa tự động hóa vòng canary thật.
