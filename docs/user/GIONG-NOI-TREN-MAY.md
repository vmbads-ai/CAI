# Giọng nói trên máy (Linux)

CAI có thể đọc và nghe tiếng Việt ngay trên máy của bạn. Âm thanh không gửi ra ngoài, không tốn tiền, chờ câu gọi tốn 0 token (token là lượt dùng bộ não AI).

![Ảnh thật Linux: mục Nói để giao việc trên trang Bắt đầu của CAI với nút micro lớn, chọn giọng đọc Bắc Trung Nam, nam nữ, tốc độ và ô bật gọi Ê CAI đang tắt](images/18-giong-noi-linux.png)

*Ảnh thật trên Linux: chọn giọng đọc miền/giới/tốc độ rồi bấm Nghe thử; ô gọi Ê CAI mặc định tắt, chỉ bật khi bạn tự tick.*

## Bạn làm gì

1. Mở trang **Bắt đầu** của CAI, tới mục **Nói để giao việc**.
   - Để làm gì: chọn giọng đọc và nghe thử.
   - Bạn sẽ thấy: dòng cho biết máy đã có giọng đọc trên máy hay chưa.
2. Chọn miền giọng **Bắc / Trung / Nam**, giọng **nam / nữ**, kéo **tốc độ**, rồi bấm **Nghe thử**.
   - Nếu sai: máy chưa có giọng trên máy thì CAI nói thật và dùng giọng qua trình duyệt, không có nữa thì hiện chữ rõ ràng. Bạn vẫn gõ chữ được như thường.
3. Chọn kiểu giọng:
   - **Tự nhiên gần nhất**: một giọng tự nhiên trên máy (Piper). Giọng này chưa đúng miền/giới bạn chọn, CAI nói rõ như vậy, không giả danh miền.
   - **Đúng miền/giới (giọng máy)**: giọng máy espeak-ng đúng Bắc/Trung/Nam và nam/nữ, nghe hơi robot.
4. Bấm **Lưu cách nói chuyện** để CAI nhớ lựa chọn giọng. Đóng rồi mở lại vẫn nhớ.
5. Muốn CAI đọc lại câu trả lời: tích **CAI đọc lại câu trả lời**.

## Câu gọi “Ê CAI” / “OK CAI”

- Mặc định **tắt**. Chỉ khi bạn tự bật mới nghe câu gọi, và bạn tắt lại được ngay. Khi tắt, CAI không xử lý âm thanh nào và không tốn pin/token chờ.
- Khi bật, CAI nhận diện câu gọi ngay trên máy của bạn (so mẫu âm thanh “Ê CAI”/“OK CAI”, hoặc “Ê”/“OK” kèm tên bạn tự đặt). CAI không lưu và không gửi âm thanh trước câu gọi đi đâu.
- Cách gọi dễ nghe nhất: nói **“Ê CAI”**, chờ đèn **Đang nghe…**, rồi nói lệnh. Nói liền câu gọi với lệnh trong một hơi (“Ê CAI dừng lại”) hiện còn nghe chưa chắc; CAI sẽ nhờ bạn nói lại lệnh.
- Câu gần giống như “Ê cái máy này chậm quá” không mở nghe lệnh. Nếu CAI chưa chắc, CAI nghe kiểm tra lại ngay trên máy trước khi mở.
- Đèn **Đang nghe…** hiện rõ khi micro đang nghe. Nút **Tắt micro nhanh** tắt ngay.
- Việc rủi ro như xóa file, gỡ phần mềm, trả tiền: CAI luôn đọc lại để bạn xác nhận, không làm chỉ vì nghe một câu nói.

## Lệnh cơ bản nói được khi mất mạng/hết quota

“Dừng lại”, “Hoàn tác”, “Đang làm tới đâu rồi”, “Mở kết quả”, “Cần giúp đỡ”, “Trợ giúp”, “Đọc lại giúp tôi”, “Làm tiếp đi”, “Tắt tiếng”, “Mở hướng dẫn”.

- “Dừng lại” là lệnh an toàn: CAI tạm dừng ngay, bạn nói “Làm tiếp đi” khi muốn chạy tiếp.
- “Hoàn tác” nghe chưa chắc thì CAI hỏi bạn xác nhận trước, không tự làm.
- Câu giao việc dài không bị ép thành lệnh cơ bản; chưa nghe rõ thì CAI hỏi lại hoặc bạn gõ chữ.

## Riêng tư

- Đọc/nghe chạy trên máy của bạn; file âm thanh tạm bị xóa ngay sau khi đọc/nghe xong.
- CAI không lưu âm thanh trước câu gọi và không gửi âm thanh đi đâu.
- Chưa đo giọng người thật ba miền: số đo hiện tại là giọng máy đọc câu mẫu để kiểm tra máy nghe có đúng ý lệnh không. Khi có người thật nói thử, CAI sẽ ghi kết quả riêng, không lấy số giọng máy thay người thật.

## Nếu chưa nghe được

- Kiểm tra micro còn dùng được không, nói gần máy hơn, phòng bớt ồn.
- Nói câu ngắn, rõ từng chữ; chưa rõ thì CAI hỏi lại hoặc bạn gõ chữ.
- Bấm **Cần giúp đỡ** để CAI chuẩn bị gói báo lỗi đã che mật khẩu và chìa khóa.

## Lọc tiếng ồn và nhận diện giọng của bạn khi đông người

- CAI tự lọc tiếng ồn nền (quạt, ồn phòng) ngay trên máy trước khi nghe lệnh. Chỗ quá ồn, CAI nghe chưa chắc sẽ hỏi bạn xác nhận lại, không tự làm việc rủi ro.
- Muốn CAI biết tiếng của bạn giữa nhiều người: bấm **Ghi mẫu giọng của tôi**, đọc to một câu dài trong 6 giây, gần micro. CAI chỉ lưu dấu đặc trưng giọng trên máy của bạn, không lưu đoạn ghi âm, không gửi đi đâu.
- Sau khi ghi mẫu, khi đông người CAI chỉ nghe đoạn giống tiếng của bạn; tiếng người khác chen vào bị bỏ qua, người khác nói một mình CAI không làm theo.
- Chưa ghi mẫu thì CAI vẫn lọc ồn nhưng chưa phân biệt được tiếng của bạn với người xung quanh, và CAI nói rõ như vậy.
- Đổi ý: bấm **Xóa mẫu giọng** là mẫu bị xóa khỏi máy ngay. Mẫu giọng không phải mật khẩu; việc rủi ro như xóa file hay trả tiền CAI vẫn hỏi bạn xác nhận.
- Giới hạn thật: người có giọng rất giống bạn, hoặc nhiều người nói chồng lên nhau cùng lúc, CAI còn có thể nghe nhầm; khi chưa chắc CAI hỏi lại thay vì tự làm.
