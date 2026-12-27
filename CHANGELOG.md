# Changelog

## Unreleased

- WS1021: ký lại catalog dịch vụ 45 ngày (hạn 2027-02-10, 39 mục
  giữ nguyên 9 enabled/26 candidate/4 deny, không tự bật mục mới);
  gỡ qwen3.7-plus/qwen3.7-max khỏi allowlist chuẩn bị Alibaba (quota
  free đã bị gỡ từ 2026-12-23), còn qwen3.8-flash/qwen3.8-max thành
  cổng model thật trước spawn. Alibaba vẫn chưa có key/không routing.

- Dashboard WS969: xem tài nguyên máy/CAI (CPU/RAM/đĩa/mạng, biểu đồ
  ngắn, token theo model/bước), việc đang làm, danh sách việc chờ/xong/
  chưa xong, lịch trong CAI và lịch hệ thống, tìm/lọc lời thường; sửa
  lỗi CROSS_SITE khi mở CAI bằng localhost thay vì 127.0.0.1.
- Vá toàn vẹn WS966: khóa file theo owner token (không cướp lock khi chủ
  còn sống), cổng ủy quyền fail-closed (ALLOW rõ + granted nhất quán),
  executor allowlist không shell, đếm lỗi nhật ký sự kiện vào báo cáo.
- Metadata: tên gói `cai`, version `0.1.0-beta.1`, Node >= 20 LTS.
- CURRENT.md một trang, kiểm kê test, checklist beta, workflow CI.

## 2026-12-27 — mở public bản sạch

- Repo công khai `vmbads-ai/CAI` bản sạch một commit, lịch sử cũ giữ
  riêng tư cho cộng tác. Danh mục API ký tự cập nhật
  (`vmbads-ai/cai-catalog`, hạn ký 2027-01-10).
- README người mới, 9 sửa lỗi P1 beta, API trả phí của người dùng trong
  Nâng cao (tắt mặc định, trần chi phí).
- Chưa tag, chưa release, chưa stable.
