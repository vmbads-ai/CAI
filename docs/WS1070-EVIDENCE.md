# WS1070 — Giảm RAM (PSS) của monitor sau khi dùng (29/12/2026)

## Vấn đề
PSS rảnh chưa ai gọi 49.906 kB (<50 MB, WS1066b) nhưng sau khi gọi
/bat-dau + status lên ~57.858 kB; monitor chính đo lại 29/12 ~59.880 kB
sau dùng. Chỉ nhẹ lại sau dọn cache 5 phút rảnh hoặc tự khởi động lại
sau 2 giờ rảnh (WS1066).

## Đo thật (monitor tạm cổng riêng, HOME cách ly, dữ liệu giả)
Cùng cờ như monitor chính (`--jitless --expose-gc
--max-old-space-size=64 --max-semi-space-size=2`, MALLOC_ARENA_MAX=1),
gọi điển hình: /bat-dau, /api/status, /api/auto-login, /api/history,
/api/work, /api/resources, /api/service-catalog, /api/noreg-providers,
/api/provider-attributes, /api/personality, /api/voice-native,
/api/machine, /api/launcher, /api/beta-audit, /api/linux-beta,
/api/organize.

| Cấu hình | PSS rảnh | Sau dùng | Sau dọn rảnh | /bat-dau lại |
|---|---|---|---|---|
| Cũ (old64) | 36.866 kB | 47.833 kB | 44.605 kB | 23 ms |
| + `--optimize-for-size` | 34.274 kB | 43.675 kB | 42.280 kB | 24 ms |
| old32 (không chọn) | 36.627 kB | 47.027 kB | 43.680 kB | 27 ms |
| opt+old32 (không chọn) | 34.418 kB | 43.462 kB | 42.803 kB | 24 ms |
| opt+semi1 / opt+pool1 | ~34.4 kB | ~44.4 kB | ~43.1–43.7 kB | 26–27 ms |

## Sửa (nhỏ nhất, không đổi tính năng/Protected Trio)
1. Thêm `--optimize-for-size` vào mọi đường mở monitor: `npm run
   cai:start`, Dockerfile, unified-app, desktop-summon (tự khởi động),
   Tauri. Giữ trần heap 64 MB (truyện/chat lớn an toàn; old32 chỉ hơn
   ~0,2 MB sau dùng nhưng rủi ro hết heap).
2. Dọn bộ nhớ khi rảnh: mặc định 5 phút → 1 phút, kiểm mỗi 15 giây
   (trước kiểm mỗi 60 giây). Trang tĩnh render lại đo thật ~23 ms nên
   không chậm rõ; nội dung trả lời không đổi.

## Tồn
Monitor chính với dữ liệu thật vẫn cao hơn bản cách ly (module đã nạp
+ dữ liệu thật); tự khởi động lại sau 2 giờ rảnh (WS1066) vẫn là lưới
cuối. Chưa đo PSS dài hạn nhiều ngày.
