# CAI trên Linux — beta nội bộ

CAI làm cho Linux trước. Windows/macOS sẽ làm sau khi cần, không chặn
bạn dùng Linux ngay bây giờ.

![Ảnh thật Linux: phần đầu trang Bắt đầu của CAI sau khi bấm Đồng ý, hiện mục cấp quyền một lần và mục Nói để giao việc với nút micro lớn](images/13-beta-linux.png)

*Ảnh thật trên Linux: trang Bắt đầu sau khi cấp quyền một lần — việc thường không hỏi lại, thu hồi bằng nút Thu hồi quyền ngay tại mục cấp quyền.*

## Bạn sẽ thấy gì
- Cài CAI và giao việc mẫu đầu tiên chỉ mất ít phút, không sửa cấu hình
  tay, không cần chìa khóa (key): CAI chạy qua OpenCode với bộ não AI
  miễn phí mặc định.
- Nâng cấp bản mới có sao lưu trước; lỗi thì quay lui bản trước, việc và
  dữ liệu của bạn giữ nguyên. Gỡ cài đặt mặc định vẫn giữ dữ liệu.
- Hết quota token: CAI dừng an toàn và báo “Đã hết quota token. CAI tạm
  dừng và chờ lượt hồi phục.”, không tự trừ tiền.

## Ví dụ trọn vòng
1. Mở CAI, bấm việc mẫu “Máy tính chậm”.
2. CAI lập kế hoạch kiểm tra an toàn, bạn xem tiến độ từng bước.
3. Xong, CAI báo kết quả kèm bằng chứng; không ưng thì bấm Hoàn tác.
4. Bị kẹt ở đâu, bấm “Cần giúp đỡ”: CAI chỉ cách sửa bằng lời bình dân
   và gói báo lỗi đã che thông tin nhạy cảm.

## Giọng nói trên Linux
- Bấm micro mới nghe; gọi “Ê CAI” mặc định tắt, bạn tự bật nếu muốn.
  Lúc chờ câu gọi tốn 0 token, âm thanh trước câu gọi không gửi đi.
- Chọn giọng đọc Bắc/Trung/Nam, nam/nữ, tốc độ, nghe thử trước.
- Máy chưa có bộ đọc/nghe giọng trên máy thì CAI dùng giọng qua trình
  duyệt, không có thì hiện chữ rõ ràng. CAI nói thật chỗ này, không
  giả vờ nghe được khi chưa nghe được.

## Lỗi thường gặp
- “Thư mục CAI thuộc tài khoản khác”: cài vào thư mục của tài khoản bạn
  đang dùng; CAI không tự đổi quyền máy của bạn.
- “Chưa có Git/OpenCode”: cài một lần theo minh họa trong CAI rồi thử lại.
- Máy treo/crash: mở lại, CAI tự kiểm tra, quay lui thay đổi gây lỗi
  hoặc tiếp tục việc dở, rồi báo bình dân. Bạn không phải tự sửa.

## Đã kiểm chứng trên máy ảo Linux sạch
Cài + việc mẫu, nâng cấp/quay lui, khởi động lại và crash cứng đều đã
diễn tập trên máy ảo Debian sạch: dịch vụ tự lên lại, dữ liệu nguyên vẹn.
