# Rà soát giấy phép WS811 (HY-8) — 2026-12-24

## Kết quả đo thật

- Chưa có `LICENSE`/`NOTICE` ở gốc repo.
- Dependency: chỉ Playwright 1.66.1 (tùy chọn) + playwright-core,
  đều Apache-2.0 theo `package-lock.json`. Lõi không dependency bắt buộc.
- Plugin `vendor-model-fallback`: pin `internal-noncommercial-only`,
  Ethan xác nhận tự viết; chưa tuyên bố giấy phép phân phối ngoài.

## Chặn phát hành ngoài (blocker)

1. **Giấy phép gốc CAI**: Ethan chọn trước khi beta cho người ngoài/public.
   Lựa chọn thường gặp, nói bình dân:
   - MIT/Apache-2.0: ai cũng dùng/sửa/bán lại được, giữ ghi công.
   - GPL: dùng tự do nhưng bản sửa phải mở mã tương tự.
   - Chỉ dùng nội bộ/phi thương mại: không cấp quyền cho người ngoài.
   Muse không tự chọn thay vì đây là quyết định pháp lý của chủ dự án.
2. **Plugin**: giữ nội bộ, không đóng gói kèm bản cho người ngoài tới khi
   rà soát xong phần phụ thuộc và giấy phép của plugin.
3. Khi đóng gói: kèm `THIRD-PARTY-NOTICES.md` và bản giấy phép Apache-2.0
   của Playwright nếu bản gói có chứa Playwright.

## Không làm trong WS811

Không mở public repo, không release, không mời beta — chờ quyết định Ethan.
