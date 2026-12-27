# Sắp xếp file thật và nghiên cứu web

Hai việc này nằm trong mục "Sắp xếp file thật và nghiên cứu web" ở
trang Bắt đầu của CAI.

![Ảnh thật Linux: mục Sắp xếp file thật và nghiên cứu web trên trang Bắt đầu của CAI với kế hoạch xem trước cho thư mục giả, file chưa di chuyển](images/22-sap-xep-file-web-linux.png)

*Ảnh thật trên Linux (thư mục và file giả): bấm Xem trước kế hoạch mới chỉ xem, file chưa di chuyển; ưng ý mới bấm Xác nhận sắp xếp.*

## Sắp xếp file trong thư mục của bạn

Việc này để làm gì: thư mục Tải về hay thư mục việc của bạn lẫn lộn
tài liệu, ảnh, nhạc. CAI gom chúng vào từng ngăn theo loại và tháng,
giống xếp giấy vào từng cặp hồ sơ có ghi tháng.

Bạn cần làm:

1. Dán đường dẫn thư mục của riêng bạn, ví dụ thư mục Tải về.
2. Bấm **Xem trước kế hoạch**. CAI chỉ xem, chưa di chuyển gì. Bạn đọc
   từng dòng, ví dụ: `bao-cao.txt → Tai lieu/2026-12/bao-cao.txt`.
3. Ưng ý thì bấm **Xác nhận sắp xếp** và xác nhận thêm một lần nữa.
4. Xong bạn sẽ thấy file nằm trong thư mục `CAI-sap-xep`, chia ngăn
   Tai lieu / Hinh anh / Am nhac / Video / File nen / Khac, trong mỗi
   ngăn chia theo tháng.
5. Không ưng ý, bấm **Hoàn tác**: mọi file về chỗ cũ nguyên trạng.

CAI hứa những gì:

- Không xóa file nào, chỉ di chuyển trong đúng thư mục bạn chọn.
- Sao lưu trước khi di chuyển, kèm dấu vân tay kiểm tra từng file;
  bản sao lưu nằm trong thư mục ẩn `.cai-sap-xep` cùng nhật ký việc.
- Trùng tên thì thêm hậu tố như `bao-cao-2.txt`, không bao giờ ghi đè
  file cũ của bạn.
- File chứa mật khẩu/chìa khóa (như `.env`), file có dấu vết bí mật
  và lối tắt trỏ ra ngoài thư mục đều bị chặn, để nguyên, CAI không
  đọc và không hiện nội dung.
- Thư mục hệ thống và thư mục chương trình CAI bị từ chối.

Nếu bị lỗi giữa chừng: CAI dừng ngay, báo rõ đã di chuyển bao nhiêu
file, bản sao lưu vẫn còn. Bạn bấm Hoàn tác để đưa về như cũ, hoặc
bấm **Cần giúp đỡ** để CAI chỉ cách sửa.

Ví dụ trọn vòng: thư mục có `anh-gia-dinh.jpg`, `bai-hat.mp3`,
`bao-cao.txt` và một file `.env`. Xem trước cho thấy 3 file sẽ vào
Hinh anh / Am nhac / Tai lieu theo tháng, `.env` để nguyên vì an
toàn. Xác nhận xong 3 file vào đúng ngăn, `.env` không bị đụng vào.
Hoàn tác đưa 3 file về chỗ cũ, dấu vân tay khớp từng file.

## Nghiên cứu web từ nguồn thật

Việc này để làm gì: bạn muốn biết một chuyện và muốn thấy rõ CAI lấy
thông tin từ đâu, không nói bừa.

Bạn cần làm:

1. Viết câu hỏi ngắn, ví dụ: "Node.js dùng để làm gì?"
2. Dán từ 1 đến 5 đường dẫn nguồn công khai bắt đầu bằng `https://`,
   mỗi dòng một nguồn, ví dụ `https://nodejs.org/en`.
3. Bấm **Nghiên cứu giúp tôi**. CAI tải thật từng nguồn rồi tóm tắt.

Xong bạn sẽ thấy: từng ý tóm tắt kèm đường dẫn nguồn và thời điểm
tải, cùng phần bằng chứng kiểm tra trích dẫn khớp nguyên văn nguồn
đã tải và dấu vân tay nội dung. Ý nào không có trong nguồn, CAI
không bịa thêm.

CAI hứa những gì:

- Chỉ đọc nguồn https công khai. Địa chỉ nội bộ trong máy hoặc mạng
  nhà bị chặn, kể cả khi nguồn chuyển hướng vào trong.
- Không dán mật khẩu/chìa khóa vào câu hỏi; CAI thấy dấu vết bí mật
  là chặn ngay, không gửi đi đâu.
- Trang quá lớn hoặc tải quá lâu thì CAI dừng để nhẹ máy và báo rõ.
- Mất mạng hoặc nguồn lỗi: CAI báo bình dân và dừng an toàn, không
  tự chuyển sang dịch vụ trả phí. Bạn kiểm tra mạng rồi thử lại.

Lưu ý thật: bản tóm tắt hiện tại trích những câu quan trọng nhất
nguyên văn từ nguồn, chưa phải bài viết lại bằng lời của CAI. Nhờ
vậy bạn kiểm lại được từng ý với nguồn gốc.
