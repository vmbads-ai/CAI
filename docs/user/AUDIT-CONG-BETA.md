# CAI đã sẵn sàng cho người dùng thử chưa?

Cập nhật WS846 (2026-12-25) theo bằng chứng WS826–WS844. Cổng nào chưa
đo thật thì ghi rõ "chưa kiểm chứng", không tính là đạt.

![Ảnh thật Linux: mục Việc mẫu an toàn làm thử trọn vòng trên trang Bắt đầu của CAI đã xong, hiện kết quả, bằng chứng và checksum để đối chiếu](images/12-audit-cong-beta-linux.png)

*Ảnh thật trên Linux (dữ liệu mẫu giả): việc mẫu an toàn xong trọn vòng, có bằng chứng và checksum — cổng kiểm chứng nhìn thấy được, không chỉ nói miệng.*

## Cổng beta Linux (phạm vi bản này): đạt 6/6 khi đo lại WS838

| Cổng | Kết quả đo |
|---|---|
| Tự cài + việc mẫu đầu tiên trong 15 phút | Đạt: 0,11 phút cách ly, không sửa cấu hình tay; máy ảo Debian sạch + crash cứng tự phục hồi (WS826) |
| Ít nhất 8/10 việc mẫu xong có kiểm chứng | Đạt: 10/10 việc hằng ngày model free, kiểm chứng độc lập (WS828, đo lại WS838) |
| Bạn phải can thiệp tối đa 1 lần mỗi việc | Đạt: 0 lần trong 10 việc |
| Không lộ mật khẩu/chìa khóa | Đạt: canary 3/3 đường xuất; quét toàn repo + lịch sử Git WS846 không thấy secret thật |
| Lỗi thường gặp nói lời bình dân, có cách sửa | Đạt: 8/8 loại lỗi |
| Nâng cấp và quay lui bản cũ an toàn | Đạt cách ly: sao lưu → nâng cấp → quay lui → gỡ giữ dữ liệu → cài lại (WS825/WS826) |

## Chưa kiểm chứng (nói thật, không tính đạt)

- Người dùng thật (ngoài đội CAI) tự cài và bấm dùng trên máy của họ.
- Giọng người thật ba miền Bắc/Trung/Nam, micro và phòng ồn thật
  (mới đo giọng máy: câu gọi 72/72, Dừng/Hoàn tác 10/10 — WS844).
- Clone qua mạng của người ngoài: repo đang private, người chưa được
  mời không lấy được CAI (WS846 đo: clone ẩn danh bị chặn).
- Windows: đã diễn tập máy ảo Win11 thật (WS841), chưa người dùng thật
  trên máy Windows thật. macOS: để sau, chưa kiểm chứng.

Nếu bị lỗi: bấm **Cần giúp đỡ**, CAI chuẩn bị gói báo lỗi đã che mật khẩu
và chìa khóa. Hết quota, CAI báo "Đã hết quota token. CAI tạm dừng và
chờ lượt hồi phục." và tự làm tiếp khi quota hồi, không tự trừ tiền.
