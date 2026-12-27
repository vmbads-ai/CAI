# CAI — Trợ giúp và Knowledge Base

![Trang Bắt đầu của CAI trên Linux với nút việc mẫu và Cần giúp đỡ](images/bat-dau-linux.png)

## Tìm trợ giúp bằng từ thường, không dấu

Ở mục **Tìm trợ giúp** trên trang Bắt đầu, gõ vài từ thường, không dấu
cũng được (ví dụ: het quota, bi ket, doi ten, mat mang,
khoi phuc, go cai dat) rồi bấm **Tìm trợ giúp**. Ảnh từng mục, chú
thích và cách dùng bàn phím/chữ to 200%/tương phản cao/chế độ nhẹ:
[Tìm trợ giúp dễ dàng và dễ nhìn, dễ bấm](TIM-TRO-GIUP-DE-TIEP-CAN.md).

## Cần giúp đỡ

Bấm nút **Cần giúp đỡ**. CAI chụp trạng thái đã che mật khẩu/chìa khóa,
tạo gói báo lỗi một bấm và chỉ cách sửa đúng màn hình bạn đang đứng.
Bạn cứ chờ, đừng tắt máy, trừ khi CAI nói khác.

![Ảnh thật Linux: mục Khi bị kẹt trên trang Bắt đầu của CAI sau khi bấm Cần giúp đỡ, báo đã chuẩn bị gói báo lỗi che mật khẩu và chìa khóa](images/10-toi-bi-ket-linux.png)

*Chú thích: sau khi bấm **Cần giúp đỡ**, CAI báo đã chuẩn bị gói báo lỗi
đã che mật khẩu và chìa khóa. Bạn cứ chờ, đừng tắt máy.*

## Lỗi thường gặp

### Đã hết quota token

> Đã hết quota token. CAI tạm dừng và chờ lượt hồi phục.

Việc đã được lưu, quota hồi phục CAI tự làm tiếp nếu bạn cho phép chạy nền.
CAI không tự chuyển sang model trả tiền, không nạp tiền.

![Ảnh thật Linux: việc mẫu an toàn của CAI tạm dừng vì hết quota, báo chờ lượt hồi phục và không chuyển sang model trả tiền](images/09-het-quota-linux.png)

*Chú thích: hết quota thì việc dừng an toàn ở bước đang làm, CAI chờ
lượt hồi phục rồi làm tiếp, không tự trừ tiền.*

### Mất mạng hoặc mất điện

Việc vào hàng đợi, có mạng/điện lại CAI tự tiếp tục, không làm trùng việc.
Trợ giúp và việc cũ vẫn xem được trên máy.

### Máy treo hoặc crash khi CAI đang làm

CAI chuẩn bị sẵn điểm khôi phục trước việc rủi ro. Khởi động lại xong,
CAI tự kiểm tra, quay lui phần gây lỗi hoặc làm tiếp việc dở,
báo: “Máy vừa gặp lỗi. CAI đã tự khôi phục xong, bạn không cần làm gì thêm.”
Lỗi lặp thì CAI về trạng thái ổn định gần nhất, không crash vòng vòng.

### Thiếu Git khi lấy CAI về

- Windows: cài Git từ git-scm.com, bấm Next theo minh họa, mở lại OpenCode.
- macOS: máy hỏi cài công cụ dòng lệnh thì bấm Install, xong mở lại OpenCode.
- Linux: cài gói git bằng trình quản lý phần mềm của hệ.
- Vẫn không được: dùng gói zip dự phòng theo hướng dẫn trong trang bắt đầu.

### Micro không nghe

Kiểm tra quyền micro của trình duyệt/OpenCode, nói gần micro hơn.
Máy chưa hỗ trợ nhận dạng giọng nói thì gõ chữ, CAI vẫn làm như thường.
CAI chỉ nghe khi bạn bấm nút micro, không nghe lén thường trực.

### CAI báo chưa làm được (lỗi thường gặp)

CAI dừng an toàn, nói rõ bằng lời thường và chỉ đúng chỗ cần sửa, ví dụ
chưa thấy thư mục thì kiểm tra lại đường dẫn. File của bạn giữ nguyên.
Sửa xong thử lại; vẫn không được thì bấm **Cần giúp đỡ**.

![Ảnh thật Linux: CAI báo chưa thấy thư mục khi sắp xếp file, hướng dẫn kiểm tra lại đường dẫn và file giữ nguyên](images/08-loi-thuong-gap-linux.png)

*Chú thích: lỗi thường gặp khi sắp xếp file — CAI chưa thấy thư mục,
bạn kiểm tra lại đường dẫn giúp CAI, chưa file nào bị di chuyển.*

### Tìm trợ giúp không thấy mục khớp

Thử từ ngắn hơn, không dấu cũng được, ví dụ: quota, mang, micro,
hoan tac. CAI không đoán bừa mục không liên quan. Vẫn không thấy thì
bấm **Cần giúp đỡ**; đừng gửi mật khẩu, mã OTP hay chìa khóa cho ai.

![Ảnh thật Linux: mục Tìm trợ giúp của CAI báo chưa tìm thấy mục khớp và gợi ý thử từ ngắn hơn hoặc bấm Cần giúp đỡ](images/11-khong-tim-thay-linux.png)

*Chú thích: gõ việc ngoài phạm vi trợ giúp, CAI báo chưa tìm thấy mục
khớp và gợi ý từ ngắn hơn hoặc nút Cần giúp đỡ.*

### Sợ làm hỏng máy

Trước thay đổi, CAI xem trước bằng lời bình dân, sao lưu tự động,
có nút **Dừng** và **Hoàn tác**. Việc xóa/gỡ luôn hỏi riêng.
Driver và phần mềm chỉ lấy từ nguồn chính thức; CAI không tắt bảo mật,
không dùng trình dọn/tăng tốc không rõ nguồn.

## Kiến thức theo mức

- **Người mới:** hướng dẫn bắt đầu, việc mẫu, giọng nói, nút Cần giúp đỡ.
- **Người dùng thường:** giao việc tốt, đọc kết quả/bằng chứng, quota,
  riêng tư, cập nhật bằng pull bản ổn định, sao lưu/hoàn tác.
- **Nâng cao:** kiểm soát bảo mật từng quyền, model/key tự thêm,
  nhật ký kiểm tra, cách ly, điều hành máy tính có đo trước/sau.

## Riêng tư, nói bình dân

Dữ liệu ở máy bạn là mặc định. Khi gửi cho bộ não AI, CAI nói rõ gửi gì,
cho model nào. File riêng tư không gửi nếu chưa đồng ý.
Gói báo lỗi tự che mật khẩu và chìa khóa.

## Việc mẫu model miễn phí không chạy

- Hết quota: CAI dừng an toàn, báo chờ hồi phục, không chuyển model trả tiền.
  Chờ ít phút rồi bấm lại, hoặc làm việc mẫu trên máy không tốn quota.
- Model miễn phí chưa sẵn sàng: kiểm tra OpenCode đã cài bản chính thức và
  có mạng; CAI không xin chìa khóa cho việc mẫu.
- Kết quả kiểm chứng chưa đạt: CAI không nhận kết quả đó; bấm thử lại.
- Máy yếu/chữ nhỏ: bật Chế độ nhẹ và Chữ to hơn ở mục Dễ nhìn, dễ bấm.

## Tiện ích trình duyệt có theo dõi tôi không?

Không. Bản thử xin **không quyền nào**: không đọc nội dung trang web,
không đọc cookie, không gửi dữ liệu ra mạng, không lưu gì. Bấm biểu
tượng chỉ mở trang Bắt đầu của CAI trên chính máy của bạn. Gỡ tiện ích
bất cứ lúc nào ở trang tiện ích của trình duyệt.

## Câu gọi giọng nói có nghe lén, có tốn token không?

Câu gọi mặc định tắt. Khi bạn bật, máy chỉ nghe tìm đúng câu gọi ngay
trên máy: lúc chờ tốn **0 token**, âm thanh trước câu gọi không gửi,
không lưu. Đúng câu gọi mới nghe lệnh; lệnh đơn giản xử lý trên máy,
việc cần bộ não AI mới tốn quota như giao việc bình thường. CAI đã
kiểm tra chống gọi nhầm trên bộ câu mẫu ba miền; giọng người thật và
môi trường ồn vẫn đang kiểm chứng thêm, CAI nói rõ mức đã đo.
