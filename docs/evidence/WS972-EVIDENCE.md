# WS972 — Logo và màu CAI hiện đại tối giản (2026-12-27)

Ethan yêu cầu cải tiến logo/màu theo hướng hiện đại, tối giản, ý nghĩa trừu
tượng. Nghiên cứu nhanh nguyên tắc app icon: một ý, một hình mạnh, tương phản
cao, kiểm tra ở cỡ nhỏ nhất, ít màu, có bản đơn sắc/đảo nền.

Ba hướng đã xét: (1) vòng mở C + lõi A + điểm kiểm chứng; (2) ba cung xoay
quanh điểm; (3) lục giác lõi phát sáng. Chọn (1): giữ vốn chữ C/A, bỏ tia
sáng vàng và chấm I rời của bản cũ (rối ở 16px), sửa luôn lỗi khung bản cũ
(rect 512 trong viewBox 1024).

Đồng bộ: cai-logo.svg (chính), cai-mark.svg (nền sáng), cai-logo-mono.svg
(đơn sắc), favicon.svg, cai-mascot.svg, PNG 512/192, icon Tauri 512, icon
tiện ích 16/32/48/128, favicon + chấm vàng linh vật trong monitor,
docs/THUONG-HIEU-CAI.md. Kiểm tra thật: dựng SVG bằng rsvg-convert, xem
512/64/32/16px trên nền sáng và tối — đọc rõ ở 16px.
