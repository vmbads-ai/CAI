# CAI — Sổ tay xử lý sự cố (runbook) cho beta kín Linux

![Ảnh thật Linux: trang Bắt đầu của CAI khi beta kín, nơi bấm Cần giúp đỡ lấy gói chẩn đoán đã che](images/14-beta-noi-bo-linux.png)

*Ảnh thật trên Linux (dữ liệu mẫu): trang Bắt đầu của CAI, điểm bắt đầu khi xử lý sự cố beta kín.*

Dùng khi có sự cố trong lúc thử beta kín. Nguyên tắc: dừng an toàn
trước, giữ dữ liệu người thử nguyên vẹn, không gửi mật khẩu/OTP/key
qua tin nhắn hay báo lỗi.

## Cách ly người thử (làm trước khi mời)

- Mỗi người thử dùng **tài khoản riêng** trên máy của họ (hoặc thư
  mục nhà riêng), dữ liệu và chìa khóa của họ tách hẳn khỏi dữ liệu
  của Ethan; không dùng chung key, không mượn tài khoản của nhau.
- CAI chỉ gửi dữ liệu ra mạng khi người dùng đồng ý (opt-in): model
  miễn phí mặc định qua OpenCode, cổng ZERO-PAYMENT chặn mọi đường
  trả phí/tự nạp tiền; hết quota thì dừng an toàn, không tự trừ tiền.

## Đồng ý, số liệu và gói chẩn đoán

- Lần đầu dùng, CAI xin đồng ý một lần bằng lời bình dân (chế độ Đơn
  giản); tắt/thu hồi quyền bất cứ lúc nào, dữ liệu không bị xóa.
- Số liệu (telemetry) mặc định chỉ nằm trên máy người dùng. Chỉ khi
  người dùng bật opt-in mới gửi số liệu ẩn danh trong danh sách trường
  cho phép (loại sự kiện, thời gian, kết quả, mã lỗi) — không nội
  dung việc, không file, không mật khẩu/chìa khóa.
- Gói chẩn đoán ("Cần giúp đỡ") tự che mật khẩu/chìa khóa trước khi
  xuất; người thử xem trước rồi mới gửi. Thấy key thật trong gói thì
  không gửi, báo ngay theo mục chìa khóa bị lộ dưới đây.

## Khi CAI crash / treo / vòng khởi động lỗi

1. Đừng tắt máy vội: CAI tự đọc sổ việc dở, quay lui thay đổi gây lỗi
   và tiếp tục việc dở đúng một lần; lỗi lặp lại thì vào đường an
   toàn, dừng vòng crash.
2. Mở lại trang Bắt đầu, kiểm tra việc dở đã tiếp tục hay báo rõ chỗ
   dừng. Dữ liệu việc của người thử phải còn nguyên.
3. Vẫn lỗi: bấm **Cần giúp đỡ** lấy gói chẩn đoán đã che, gửi kèm mô tả
   ngắn (đang làm gì, thấy gì). Quay lui bản trước theo
   `CAP-NHAT-QUAY-LUI.md` nếu bản mới gây lỗi; gỡ cài đặt vẫn giữ
   dữ liệu người dùng trừ khi họ xác nhận xóa riêng.
4. Sao lưu trước khi sửa sâu; khôi phục kiểm mã kiểm tra (checksum)
   từng file, sai checksum thì dừng, không ghi đè bản đang tốt.

## Khi chìa khóa bị lộ

1. Thu hồi (revoke) key ngay trên trang nhà cung cấp, tạo key mới;
   key đã lộ coi như mất, không dùng lại.
2. Xóa key khỏi nơi đã lộ (tin nhắn, log, ảnh chụp) nếu xóa được;
   không dán key mới vào chat/log/báo lỗi — chỉ nhập qua hộp nhập key
   trên máy người dùng.
3. Kiểm tra nhật ký/gói chẩn đoán còn chứa key không; còn thì không
   gửi đi, tạo lại gói mới sau khi che.
4. Ghi lại thời điểm, nơi lộ, đã thu hồi chưa; báo Ethan cùng một lượt.

## Khi nghi bị trừ tiền (paid)

1. Dừng dùng nhà cung cấp đó ngay, tắt đường model liên quan; CAI
   không tự nạp tiền/top-up và cổng ZERO-PAYMENT phải chặn trước —
   bị trừ tiền nghĩa là có lỗi P0.
2. Chụp/ghi số tiền, thời điểm, nhà cung cấp (che số thẻ/tài khoản).
   Không tự thanh toán thêm để "gỡ" gì cả.
3. Báo Ethan ngay trong ngày kèm bằng chứng đã che; chờ quyết định
   của Ethan về khiếu nại/hoàn tiền (việc tiền là của chủ dự án).

## Dừng beta ngay khi có P0

Dừng mời thêm người thử và dừng vòng beta đang chạy nếu gặp một
trong các lỗi: mất/hỏng dữ liệu người thử, key/secret lộ ra log/gói
chẩn đoán, bị trừ tiền, CAI ghi/xóa ngoài phạm vi được phép, hoặc
crash lặp không tự phục hồi. Chỉ mở lại khi lỗi đã sửa, test hồi quy
đạt trên một head duy nhất và Ethan đồng ý mở lại. Mở 2 người trước,
lên 5 người chỉ khi không còn lỗi P0.
