# Việc bị gián đoạn và quyền của bạn

## Việc đang làm mà bị ngắt thì sao?

![Ảnh thật Linux: mục Việc dở và quyền của bạn trên trang Bắt đầu của CAI khi đang ở chế độ chỉ xem, không sửa](images/16-gian-doan-quyen-linux.png)

*Ảnh thật trên Linux: mục Việc dở và quyền của bạn. Khi bấm Chỉ xem, không sửa, các việc sửa bị chặn thật và CAI báo rõ bằng lời bình dân.*

CAI ghi sổ việc dở ngay trên máy bạn, xong bước nào ghi bước đó.
Giống như đánh dấu trang sách: mở lại là đọc tiếp đúng trang, không
đọc lại từ đầu.

```
Bạn giao việc 5 bước
  Bước 1 xong ✓ ── Bước 2 xong ✓ ── ✂ ngắt ở đây
                                      │
        mở lại CAI ──► làm tiếp Bước 3 ──► 4 ──► 5 ──► xong, kiểm chứng
        (Bước 1-2 không làm lại)
```

Bốn kiểu ngắt thường gặp:

- **Hết quota token:** "Đã hết quota token. CAI tạm dừng và chờ lượt
  hồi phục." CAI không tự chuyển sang đường tốn tiền. Việc đã lưu,
  quota hồi phục là làm tiếp.
- **Mất mạng:** CAI đã lưu việc và sẽ tự làm tiếp khi có mạng lại.
  Bạn không cần làm gì thêm.
- **Mất điện / máy lỗi:** "CAI vừa gặp lỗi và đang tự phục hồi. Bạn
  cứ chờ, đừng tắt máy." Mở lại CAI sẽ làm tiếp đúng chỗ.
- **Bạn đóng CAI giữa việc:** việc đã được lưu, mở lại CAI làm tiếp
  đúng chỗ, không làm lại bước đã xong.

Bấm "làm tiếp" nhiều lần cũng chỉ chạy một lượt, không sợ làm trùng.
Nếu một bước lỗi lặp lại 3 lần, CAI về trạng thái an toàn và báo rõ,
không thử lại vô hạn làm máy lỗi vòng vòng.

Ví dụ: bạn nhờ tóm tắt tài liệu 5 bước, đang bước 3 thì mất mạng.
CAI báo đã lưu việc. Có mạng lại, CAI làm tiếp bước 3, 4, 5 rồi báo
kết quả kèm kiểm chứng. Bạn không phải giao lại việc.

## Quyền mức Đơn giản (mặc định)

- Cấp một lần lúc bắt đầu: CAI làm việc trong thư mục CAI và Việc của
  tôi, dùng bộ não AI miễn phí mặc định, không tự trừ tiền, không đọc
  thư mục cá nhân ngoài phạm vi, không đụng mật khẩu/chìa khóa.
- CAI nhớ lựa chọn, việc thường không hỏi lại. Chỉ hỏi riêng khi việc
  vượt phạm vi, có thể mất dữ liệu, tốn tiền hoặc lộ riêng tư.
- Thu hồi bất cứ lúc nào bằng nút **Thu hồi quyền** ở đầu trang Bắt
  đầu: hiệu lực ngay, việc và dữ liệu của bạn vẫn còn nguyên, không
  bị xóa.
- Bấm **Chỉ xem, không sửa** (hoặc thu hồi) là CAI chặn thật các việc
  sửa: giao việc, việc mẫu, nghiên cứu web, sắp xếp/hoàn tác file,
  xóa lịch sử, đổi tên/lưu cách nói chuyện, bật tự khởi động, ghi mẫu
  giọng, bật gọi bằng giọng nói. Bạn vẫn xem được trang, lịch sử, trợ
  giúp, xem trước sắp xếp và nghe giọng đọc thử. Tắt tự khởi động và
  xóa mẫu giọng vẫn làm được ngay cả khi chỉ xem, vì đó là tắt cho an
  toàn. Muốn CAI làm việc giúp trở lại, bấm **Đồng ý**.

## Quyền mức Nâng cao (tự chọn)

Nói thật trước: bản beta kín hiện tại **chưa có nút bật mức Nâng cao
trong trang Bắt đầu** — đừng tìm nút đó. Sổ quyền Nâng cao (bật tắt
từng quyền: thư mục, mạng, bộ não AI, chạy nền, cập nhật, micro, gọi
bằng giọng nói, tự phục hồi khi mở máy) đã có ở tầng kiểm chứng và sẽ
mở nút bấm khi sẵn sàng cho người dùng. Hiện tại bạn dùng mức Đơn
giản, **Chỉ xem, không sửa** và **Thu hồi quyền** như trên.

Chuyển qua lại Đơn giản ↔ Nâng cao không mất việc hay dữ liệu. Nếu
file quyền bị hỏng, CAI tự về mức Đơn giản an toàn và chưa cấp quyền;
dữ liệu giữ nguyên, bạn cấp lại một lần là xong.

## CAI không đọc ngoài phạm vi

Đường dẫn lén ra ngoài thư mục đã cho phép (kể cả đường tắt symlink
trỏ ra ngoài) đều bị chặn. File chứa mật khẩu/chìa khóa như `.env`
CAI không đọc, không hiện nội dung, không ghi vào nhật ký.

Xem nhanh việc dở và quyền hiện tại: mở trang Bắt đầu, bấm "Xem việc
dở và quyền".
