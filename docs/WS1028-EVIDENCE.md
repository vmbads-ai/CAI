# WS1028 — Dịch vụ miễn phí/catalog addon

Gói 1 theo packet 2026-12-28 (Edison/Sunny phản biện, King chốt):
- Màn "Dịch vụ miễn phí": lọc Tất cả/Không cần đăng ký/Trên máy/Cần tài khoản của bạn/Chỉ xem, nhóm theo danh mục lời thường, mỗi mục hiện việc làm được, nhãn đăng ký, dữ liệu rời máy, giới hạn, trạng thái, nút Bật/Tắt; cuối màn cập nhật lần cuối + tự kiểm mở app/6 giờ + lỗi giữ bản tốt.
- Addon gói 1: Frankfurter v2 (tỷ giá tham khảo), Wikimedia, Open Library, Nager ngày lễ, npm/PyPI metadata công khai (không tự cài); USGS chỉ xem, MET Norway dự phòng chỉ xem; trên máy OCR/QR/đổi đơn vị/giờ-ngày bật sẵn.
- Mục gửi dữ liệu ra ngoài tắt mặc định, người dùng bật mới dùng; tắt của người dùng thắng catalog, nhớ bền; candidate chỉ xem không tự bật; deny ẩn khỏi danh sách chính.
- Xếp lại mục cũ: AI Horde/Kilo/OVH/Edge TTS/gTTS/Apertium hạ candidate (prompt có thể bị xem/ghi, endpoint chưa chính thức); Jina/MyMemory/Open-Meteo/Pollinations giữ enabled có điều kiện, ghi rõ dữ liệu rời máy/giới hạn.
- Gọi dịch vụ công khai: allowlist host cố định, HTTPS, timeout, trần dung lượng, 429 = "Hết lượt hôm nay", lỗi = "Tạm không dùng được", không fallback trả phí.
- Collector: thêm gói 1 vào danh sách vetted, mục xếp lại thành candidate; `proposalDiff` chỉ tạo đề xuất diff chờ xét duyệt — cấm tự candidate→enabled, tự bật mặc định, nới dữ liệu/chi phí/thẻ, đổi endpoint, ký/phát hành. Catalog ký hiện tại chưa đổi; lần ký lại kế tiếp (trước 2027-02-07) sẽ khớp danh sách mới.
- Trường catalog tương thích ngược phía client: danh mục, khả năng, đăng ký, thẻ, lớp chi phí, dữ liệu rời máy, giới hạn, nguồn chính thức, ngày kiểm chứng/kiểm lại, sức khỏe, bật mặc định, nhóm/thứ tự dự phòng.

Chưa làm: health-check thật định kỳ cho từng addon (trạng thái unknown), GitHub Actions collector trong repo catalog (cần workflow scope), ký lại catalog ngay.

Bổ sung dữ liệu hư/hết hạn (cuối packet, Ethan hỏi 2026-12-28):
- Mục catalog hư/sai định dạng/trùng id: bỏ riêng mục đó sau khi chữ ký đúng, giữ các mục tốt, báo lời thường số mục đã bỏ; chữ ký/sha256 sai vẫn loại cả bản, giữ bản tốt cuối.
- Mục ngoài máy hết hạn kiểm chứng (review_at/reviewAt qua): tự hạ chỉ xem, không tự bật lại dù người dùng từng bật; mục trên máy không bị hạ. Collector ghi verified_at/review_at (+30 ngày), proposalDiff hạ mục hết hạn và bỏ mục hư trong đề xuất.
- Catalog quá hạn: giữ bản tốt cuối để xem, không nhận mục mới, mục ngoài máy từ catalog hạ chỉ xem, mục trên máy vẫn dùng, cài đặt/dữ liệu người dùng không bị xóa; sắp hết hạn (<=3 ngày) báo trước.
- File cache/cài đặt bật-tắt hư: cách ly bản hư (.corrupt-*, giữ cứu tay), khôi phục bản sao tốt gần nhất (.bak ghi trước mỗi lần thay nguyên tử), báo rõ trong thông báo; không ghi đè im lặng.
- Test: ws1028 + ws960 + collector 24/24 (thêm 5 test hư/hết hạn/phục hồi). Chưa chạy kiểm tra đầy đủ Node 18/26, chưa PR/gộp — chờ Ethan xác nhận tiếp tục cây WS1028.
