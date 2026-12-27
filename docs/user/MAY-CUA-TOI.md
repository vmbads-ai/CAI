# Máy của tôi: CAI chẩn đoán và tinh chỉnh an toàn

Máy chậm, ổ đĩa gần đầy, có dịch vụ báo lỗi hay driver (phần mềm giúp máy
nói chuyện với phần cứng) trục trặc — CAI giúp xem và đề xuất, nhưng
**không tự sửa máy thật của bạn**. Mọi thay đổi thật chỉ làm khi bạn đồng
ý từng việc, có sao lưu trước và nút Hoàn tác để về nguyên trạng.

![Ảnh thật Linux: mục Máy của tôi chẩn đoán an toàn trên trang Bắt đầu của CAI sau diễn tập tinh chỉnh trong thư mục giả, máy thật không bị đụng](images/20-may-cua-toi-linux.png)

*Ảnh thật trên Linux: diễn tập tinh chỉnh chạy trong thư mục giả cách ly và báo kết quả; máy thật của bạn không bị đụng gì cả.*

## Kiểm tra máy (chỉ đọc)

1. Việc này để làm gì: xem bộ nhớ, ổ đĩa còn trống, dịch vụ người dùng
   báo lỗi, bản cập nhật đang chờ, phần mềm tự mở khi đăng nhập và
   driver đồ họa đang dùng.
2. Bạn cần làm: mở trang **Bắt đầu**, tới mục **Máy của tôi**, bấm
   **Kiểm tra máy giúp tôi**.
3. Xong bạn sẽ thấy: từng mục ghi "Tốt" hoặc "Cần xem" kèm cách xử lý
   bằng lời thường.
4. Nếu bị lỗi: bấm **Cần giúp đỡ**; lần kiểm tra này chỉ đọc số đo,
   không đổi gì trên máy nên không làm hỏng máy được.

## Diễn tập tinh chỉnh an toàn (thư mục giả)

Muốn xem CAI dọn rác, tắt tự khởi động và giới hạn tài nguyên ra sao mà
không đụng máy thật:

1. Bấm **Diễn tập tinh chỉnh an toàn (thư mục giả)** trong mục Máy của tôi.
2. CAI tạo thư mục giả cách ly, sao lưu có dấu vân tay nội dung, dọn
   file rác giả, tắt mục tự khởi động giả (đổi tên, không xóa), đặt
   giới hạn tài nguyên, đo trước/sau, rồi hoàn tác về nguyên trạng và
   kiểm tra dấu vân tay khớp.
3. File cần giữ và file của bạn không bị đụng; lối tắt trỏ ra ngoài bị
   chặn, CAI không dọn theo lối tắt để tránh xóa nhầm.

## Cài/gỡ phần mềm và driver

- Cài phần mềm: chỉ gói chính thức, kiểm tra dấu vân tay và chữ ký của
  hãng/phân phối trước khi cài; sai khớp là CAI dừng, không cài. Gỡ là
  xóa đúng các file đã cài theo sổ ghi, file lạ của bạn giữ nguyên.
- Driver: CAI chỉ chẩn đoán và chỉ đường tới trang chính thức của hãng
  (Intel, AMD, NVIDIA). CAI **không tự cài driver thật**. Khi cần sửa,
  CAI sao lưu và tạo điểm khôi phục trước, bạn đồng ý từng bước, sai
  thì quay lui.
- Không tắt phần mềm bảo mật, không sửa dịch vụ/registry bừa, không dùng
  trình "tăng tốc/dọn máy" không rõ nguồn.

## Khi CAI gặp lỗi giữa việc

Bạn sẽ thấy câu: "CAI vừa gặp lỗi và đang tự phục hồi. Bạn cứ chờ, đừng
tắt máy." CAI tự phát hiện phần treo/hỏng, khởi động lại phần đó và làm
tiếp đúng chỗ, bước đã xong không làm lại. Lỗi lặp lại nhiều lần, CAI về
trạng thái ổn định gần nhất thay vì lặp vòng lỗi. Mất mạng hay ổ đĩa
đầy, CAI dừng an toàn, lưu việc và báo rõ bằng lời thường; CAI không xóa
file của bạn để lấy chỗ trống.
