# WS1046 — Thêm truyện HTML lớn qua điện thoại: tự thử lại, không mất phần đã tải (2026-12-28)

## Nguyên nhân gốc (đo trên máy Ethan, lời thường)

- File truyện khoảng 17,6 MB tải lên đủ, nhưng lúc tách chương CAI nạp
  cả file thành một chuỗi chữ rồi thay thế nhiều lần: đo file giả cùng
  cỡ ngốn khoảng 378 MB bộ nhớ, trong khi monitor chỉ được dùng
  128 MB nên hệ thống giết monitor giữa chừng (nhật ký OOM 11:12 và
  11:15 ngày 2026-12-28, đúng lúc hai lượt nhập chạy). Điện thoại chỉ
  thấy mất kết nối; bấm Thử lại thì gửi lại toàn bộ từ đầu rồi lại bị
  giết ở cùng chỗ.
- Chữ truyện còn bị cắt cụt ở 4 triệu ký tự mà không báo.
- Gửi lại một phần đã nhận có thể nhân đôi dữ liệu (server nối tiếp
  mù), lượt nhập chỉ nhớ trong RAM nên monitor khởi động lại là mất
  dấu, mở chương đầu của sách lớn cũng nạp cả cuốn và bị giết tiếp.

## Đã sửa

- Tách HTML/TXT theo lát nhỏ từ file trên đĩa (giữ trạng thái thẻ,
  script/style/menu, thực thể, dòng qua các lát), không cắt 4 triệu
  ký tự, nhường nhịp để monitor vẫn trả lời điện thoại.
- Gửi theo phần 1 MB kèm vị trí: gửi lại phần đã nhận không nhân
  đôi, thiếu phần trước thì máy báo đã nhận bao nhiêu để điện thoại
  gửi tiếp đúng chỗ thiếu; hỏi được phần đã nhận trước khi gửi.
- Điện thoại tự thử lại tối đa khoảng 5 phút khi mất mạng/monitor
  khởi động lại, hiện rõ phần trăm và câu "phần đã gửi vẫn giữ
  nguyên, bạn không cần bấm gì"; Thử lại thủ công cũng gửi tiếp.
- Lượt nhập ghi ra đĩa: monitor bị giết/khởi động lại giữa chừng thì
  hỏi tiến trình là tự nhập tiếp từ file đã tải; gửi lệnh nhập lại
  không chạy hai lượt cùng file.
- Mở truyện lớn theo cửa sổ chương đọc từng file phần, chỉ giữ đoạn
  đang đọc + mục lục + nhân vật; tìm trong sách lớn cũng theo lát.
- Cổng LAN có hạn chờ rõ ràng, trả lỗi lời thường để điện thoại tự
  thử lại; trần nội dung một lần gửi hạ từ 120 MB xuống 16 MB.

## Kiểm chứng

- Tái hiện trước sửa: file giả 17,6 MB, RSS khoảng 378 MB, bị giết
  (mã 137) dưới giới hạn 128 MB + CPU 10% + jitless như monitor thật;
  chữ bị cắt ở 4.000.069 ký tự.
- Sau sửa, cùng giới hạn: tách xong 34 phần, 12.997.937 ký tự.
- Thử thật đầu-cuối qua cổng LAN HTTPS (dữ liệu giả, monitor cô lập
  128 MB/CPU 10%/jitless): gửi 17 phần, gửi lại một phần không nhân
  đôi, giết monitor giữa lúc nhập rồi mở lại thì tự nhập tiếp và
  xong, mở cửa sổ chương đầu được (202 đoạn, mục lục 273 chương,
  tổng 54.874 đoạn), đỉnh bộ nhớ khoảng 113–119 MB dưới trần 128 MB.
- Test đích WS1046 9/9; test liên quan WS1009/WS1036/WS1037/WS1041/
  WS953 đạt.

## Còn tồn

- Đỉnh bộ nhớ khi nhập + mở sách rất lớn vẫn gần trần 128 MB của
  monitor; nếu bị giết thì cơ chế tự nhập tiếp đỡ, nhưng chưa có
  tiến trình nhập riêng ngoài monitor.
- Chưa kiểm trên điện thoại thật của Ethan sau bản sửa (cần quét QR
  mới); Wi-Fi đổi địa chỉ máy tính thì cổng LAN cũ vẫn không vào
  được, phải cấp QR mới.
- EPUB/DOCX/PDF rất lớn vẫn đọc cả file vào bộ nhớ ở khâu tách;
  HTML/TXT (ca lỗi này) đã theo lát.
