# Giao việc tự do và tìm lại kết quả

Bạn tự viết việc muốn CAI làm, CAI làm bằng bộ não AI miễn phí mặc định
của OpenCode, không cần chìa khóa, không tự trừ tiền.

![Ảnh thật Linux: mục Giao việc tự do trên trang Bắt đầu của CAI với việc tóm tắt đoạn văn mẫu giả đã xong, có dòng Tóm tắt, Kiểm chứng và checksum](images/17-giao-viec-tu-do-linux.png)

*Ảnh thật trên Linux (việc và kết quả mẫu giả để minh họa): giao việc tự do xong hiện Tóm tắt ở đầu, Kiểm chứng ở cuối kèm checksum.*

## Giao việc (3 bước)

1. Mở trang **Bắt đầu** của CAI, tìm mục **Giao việc tự do**.
   - Việc này để làm gì: giao một việc thật do bạn tự nghĩ ra.
   - Bạn cần làm: gõ việc vào ô trống, ví dụ
     "Tóm tắt đoạn văn sau thành 5 gạch đầu dòng: ...".
   - Xong bạn sẽ thấy: nút **Giao việc cho CAI**.
2. Bấm **Giao việc cho CAI** và chờ ít giây.
   - Xong bạn sẽ thấy: kết quả có dòng **Tóm tắt** ở đầu, nội dung ở
     giữa, dòng **Kiểm chứng** ở cuối, kèm bằng chứng và checksum
     (dấu vân tay của kết quả để đối chiếu sau này).
   - Nếu bị lỗi: CAI nói rõ bằng lời thường và việc đã dừng an toàn.
3. Kết quả tự lưu vào **Lịch sử việc** để tìm lại sau này.

## Điều cần nhớ để an toàn

- Chỉ giao dữ liệu công khai hoặc đã lọc. **Không dán mật khẩu, chìa
  khóa (key) hay thông tin riêng tư.** Nếu CAI thấy dấu vết mật khẩu/
  chìa khóa, CAI dừng ngay, không gửi đi đâu và không lưu nguyên văn.
- Việc tối đa 2.000 ký tự. Dài hơn thì rút gọn hoặc chia việc nhỏ.
- Hết quota miễn phí: CAI báo "Đã hết quota token. CAI tạm dừng và chờ
  lượt hồi phục." CAI không chuyển sang model trả tiền.

## Tìm lại kết quả

1. Ở mục **Lịch sử việc, tìm lại kết quả**, gõ từ thường, không dấu
   cũng được, ví dụ: `tiet kiem dien`, `chi tieu`, `xong`, `het quota`.
2. Bấm **Tìm**. Bấm vào một mục để mở lại kết quả và bằng chứng, kể cả
   sau khi đóng/mở lại CAI.
3. Muốn xóa: bấm **Xóa toàn bộ lịch sử**, CAI hỏi xác nhận vì xóa rồi
   không lấy lại được.

Lịch sử nằm trong thư mục dữ liệu của bạn
(`Việc của tôi/Kết quả/lịch sử` trên Linux:
`~/.local/share/cai/Viec cua toi/Ket qua/lich-su`), tách khỏi thư mục
chương trình, nên cập nhật CAI không mất lịch sử.

## Ví dụ việc giao được ngay

- "Tóm tắt đoạn văn sau thành 5 gạch đầu dòng: ..."
- "Soạn thư mời họp từ các ý: ... (người, giờ, địa điểm)"
- "Tính tổng chi tiêu sau: gạo 180.000, rau 60.000, điện 350.000..."
- "Dịch đoạn ngắn sau sang tiếng Anh: ..."
- "Viết lại đoạn sau cho dễ hiểu hơn: ..."
- "Sắp xếp danh sách file này thành nhóm Ảnh, Tài liệu, Âm thanh: ..."
- "So sánh hai lựa chọn này bằng bảng, chỉ dùng số liệu tôi đưa: ..."
- "Sửa lỗi đoạn code mẫu này và nói kết quả kiểm tra: ..."
