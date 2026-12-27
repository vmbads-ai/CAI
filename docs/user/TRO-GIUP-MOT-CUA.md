# Cửa 3 — Trợ giúp một cửa

Kẹt ở đâu cũng vào một cửa này: câu hỏi thường gặp, tìm trợ giúp dễ nhìn dễ bấm, sổ tay sự cố, và tình trạng sẵn sàng beta.

Tài liệu người dùng của CAI nay gom thành 5 cửa; mục lục chung ở [README.md](README.md).

## Trong cửa này

- [CAI — Trợ giúp và Knowledge Base](#tro-giup-kb)
- [CAI — Tìm trợ giúp dễ dàng và dễ nhìn, dễ bấm](#tim-tro-giup-de-tiep-can)
- [CAI — Sổ tay xử lý sự cố (runbook) cho beta kín Linux](#runbook-su-co)
- [CAI — Beta kín Linux: checklist sẵn sàng (chưa mời, chưa phát hành)](#beta-noi-bo)
- [CAI đã sẵn sàng cho người dùng thử chưa?](#audit-cong-beta)
- [Ethan quyết 4 việc để mở beta kín Linux (1 trang)](#quyet-dinh-beta-kin)

<a id="tro-giup-kb"></a>

## CAI — Trợ giúp và Knowledge Base

![Trang Bắt đầu của CAI trên Linux với nút việc mẫu và Cần giúp đỡ](images/bat-dau-linux.png)

### Tìm trợ giúp bằng từ thường, không dấu

Ở mục **Tìm trợ giúp** trên trang Bắt đầu, gõ vài từ thường, không dấu
cũng được (ví dụ: het quota, bi ket, doi ten, mat mang,
khoi phuc, go cai dat) rồi bấm **Tìm trợ giúp**. Ảnh từng mục, chú
thích và cách dùng bàn phím/chữ to 200%/tương phản cao/chế độ nhẹ:
[Tìm trợ giúp dễ dàng và dễ nhìn, dễ bấm](TRO-GIUP-MOT-CUA.md#tim-tro-giup-de-tiep-can).

### Cần giúp đỡ

Bấm nút **Cần giúp đỡ**. CAI chụp trạng thái đã che mật khẩu/chìa khóa,
tạo gói báo lỗi một bấm và chỉ cách sửa đúng màn hình bạn đang đứng.
Bạn cứ chờ, đừng tắt máy, trừ khi CAI nói khác.

![Ảnh thật Linux: mục Khi bị kẹt trên trang Bắt đầu của CAI sau khi bấm Cần giúp đỡ, báo đã chuẩn bị gói báo lỗi che mật khẩu và chìa khóa](images/10-toi-bi-ket-linux.png)

*Chú thích: sau khi bấm **Cần giúp đỡ**, CAI báo đã chuẩn bị gói báo lỗi
đã che mật khẩu và chìa khóa. Bạn cứ chờ, đừng tắt máy.*

### Lỗi thường gặp

#### Đã hết quota token

> Đã hết quota token. CAI tạm dừng và chờ lượt hồi phục.

Việc đã được lưu, quota hồi phục CAI tự làm tiếp nếu bạn cho phép chạy nền.
CAI không tự chuyển sang model trả tiền, không nạp tiền.

![Ảnh thật Linux: việc mẫu an toàn của CAI tạm dừng vì hết quota, báo chờ lượt hồi phục và không chuyển sang model trả tiền](images/09-het-quota-linux.png)

*Chú thích: hết quota thì việc dừng an toàn ở bước đang làm, CAI chờ
lượt hồi phục rồi làm tiếp, không tự trừ tiền.*

#### Mất mạng hoặc mất điện

Việc vào hàng đợi, có mạng/điện lại CAI tự tiếp tục, không làm trùng việc.
Trợ giúp và việc cũ vẫn xem được trên máy.

#### Máy treo hoặc crash khi CAI đang làm

CAI chuẩn bị sẵn điểm khôi phục trước việc rủi ro. Khởi động lại xong,
CAI tự kiểm tra, quay lui phần gây lỗi hoặc làm tiếp việc dở,
báo: “Máy vừa gặp lỗi. CAI đã tự khôi phục xong, bạn không cần làm gì thêm.”
Lỗi lặp thì CAI về trạng thái ổn định gần nhất, không crash vòng vòng.

#### Thiếu Git khi lấy CAI về

- Windows: cài Git từ git-scm.com, bấm Next theo minh họa, mở lại OpenCode.
- macOS: máy hỏi cài công cụ dòng lệnh thì bấm Install, xong mở lại OpenCode.
- Linux: cài gói git bằng trình quản lý phần mềm của hệ.
- Vẫn không được: dùng gói zip dự phòng theo hướng dẫn trong trang bắt đầu.

#### Micro không nghe

Kiểm tra quyền micro của trình duyệt/OpenCode, nói gần micro hơn.
Máy chưa hỗ trợ nhận dạng giọng nói thì gõ chữ, CAI vẫn làm như thường.
CAI chỉ nghe khi bạn bấm nút micro, không nghe lén thường trực.

#### CAI báo chưa làm được (lỗi thường gặp)

CAI dừng an toàn, nói rõ bằng lời thường và chỉ đúng chỗ cần sửa, ví dụ
chưa thấy thư mục thì kiểm tra lại đường dẫn. File của bạn giữ nguyên.
Sửa xong thử lại; vẫn không được thì bấm **Cần giúp đỡ**.

![Ảnh thật Linux: CAI báo chưa thấy thư mục khi sắp xếp file, hướng dẫn kiểm tra lại đường dẫn và file giữ nguyên](images/08-loi-thuong-gap-linux.png)

*Chú thích: lỗi thường gặp khi sắp xếp file — CAI chưa thấy thư mục,
bạn kiểm tra lại đường dẫn giúp CAI, chưa file nào bị di chuyển.*

#### Tìm trợ giúp không thấy mục khớp

Thử từ ngắn hơn, không dấu cũng được, ví dụ: quota, mang, micro,
hoan tac. CAI không đoán bừa mục không liên quan. Vẫn không thấy thì
bấm **Cần giúp đỡ**; đừng gửi mật khẩu, mã OTP hay chìa khóa cho ai.

![Ảnh thật Linux: mục Tìm trợ giúp của CAI báo chưa tìm thấy mục khớp và gợi ý thử từ ngắn hơn hoặc bấm Cần giúp đỡ](images/11-khong-tim-thay-linux.png)

*Chú thích: gõ việc ngoài phạm vi trợ giúp, CAI báo chưa tìm thấy mục
khớp và gợi ý từ ngắn hơn hoặc nút Cần giúp đỡ.*

#### Sợ làm hỏng máy

Trước thay đổi, CAI xem trước bằng lời bình dân, sao lưu tự động,
có nút **Dừng** và **Hoàn tác**. Việc xóa/gỡ luôn hỏi riêng.
Driver và phần mềm chỉ lấy từ nguồn chính thức; CAI không tắt bảo mật,
không dùng trình dọn/tăng tốc không rõ nguồn.

### Kiến thức theo mức

- **Người mới:** hướng dẫn bắt đầu, việc mẫu, giọng nói, nút Cần giúp đỡ.
- **Người dùng thường:** giao việc tốt, đọc kết quả/bằng chứng, quota,
  riêng tư, cập nhật bằng pull bản ổn định, sao lưu/hoàn tác.
- **Nâng cao:** kiểm soát bảo mật từng quyền, model/key tự thêm,
  nhật ký kiểm tra, cách ly, điều hành máy tính có đo trước/sau.

### Riêng tư, nói bình dân

Dữ liệu ở máy bạn là mặc định. Khi gửi cho bộ não AI, CAI nói rõ gửi gì,
cho model nào. File riêng tư không gửi nếu chưa đồng ý.
Gói báo lỗi tự che mật khẩu và chìa khóa.

### Việc mẫu model miễn phí không chạy

- Hết quota: CAI dừng an toàn, báo chờ hồi phục, không chuyển model trả tiền.
  Chờ ít phút rồi bấm lại, hoặc làm việc mẫu trên máy không tốn quota.
- Model miễn phí chưa sẵn sàng: kiểm tra OpenCode đã cài bản chính thức và
  có mạng; CAI không xin chìa khóa cho việc mẫu.
- Kết quả kiểm chứng chưa đạt: CAI không nhận kết quả đó; bấm thử lại.
- Máy yếu/chữ nhỏ: bật Chế độ nhẹ và Chữ to hơn ở mục Dễ nhìn, dễ bấm.

### Tiện ích trình duyệt có theo dõi tôi không?

Không. Bản thử xin **không quyền nào**: không đọc nội dung trang web,
không đọc cookie, không gửi dữ liệu ra mạng, không lưu gì. Bấm biểu
tượng chỉ mở trang Bắt đầu của CAI trên chính máy của bạn. Gỡ tiện ích
bất cứ lúc nào ở trang tiện ích của trình duyệt.

### Câu gọi giọng nói có nghe lén, có tốn token không?

Câu gọi mặc định tắt. Khi bạn bật, máy chỉ nghe tìm đúng câu gọi ngay
trên máy: lúc chờ tốn **0 token**, âm thanh trước câu gọi không gửi,
không lưu. Đúng câu gọi mới nghe lệnh; lệnh đơn giản xử lý trên máy,
việc cần bộ não AI mới tốn quota như giao việc bình thường. CAI đã
kiểm tra chống gọi nhầm trên bộ câu mẫu ba miền; giọng người thật và
môi trường ồn vẫn đang kiểm chứng thêm, CAI nói rõ mức đã đo.

---

<a id="tim-tro-giup-de-tiep-can"></a>

## CAI — Tìm trợ giúp dễ dàng và dễ nhìn, dễ bấm

Ảnh trong trang này chụp thật trên Linux từ trang **Bắt đầu** của CAI,
không chứa dữ liệu riêng tư hay chìa khóa. Mỗi ảnh có chú thích và mô tả
thay thế cho trình đọc màn hình. Giao diện đổi thì ảnh cập nhật cùng bản.

### Tìm trợ giúp bằng từ thường, gõ không dấu cũng được

Việc này để làm gì: bạn không cần nhớ đúng thuật ngữ. Bạn cần làm: ở mục
**Tìm trợ giúp** trên trang Bắt đầu, gõ vài từ như `het quota`, `bi ket`,
`doi ten`, `mat mang`, `khoi phuc`, `go cai dat` rồi bấm **Tìm trợ giúp**
(hoặc nhấn Enter). Xong bạn sẽ thấy: mục đúng nhất ở đầu, viết theo mẫu
việc này để làm gì → bạn cần làm → xong bạn sẽ thấy → nếu bị lỗi.
Nếu bị lỗi: gõ từ ngắn hơn, hoặc bấm **Cần giúp đỡ**.

![Mục Tìm trợ giúp trên trang Bắt đầu của CAI trên Linux, có ô gõ từ thường và nút Tìm trợ giúp](images/07-tro-giup-kb-linux.png)
*Chú thích: ô tìm trợ giúp — gõ không dấu, từ đời thường cũng ra đúng mục.*

### Từng mục chính trên trang Bắt đầu

#### 1. Bắt đầu và cấp quyền một lần

![Phần đầu trang Bắt đầu của CAI trên Linux: cấp quyền một lần, nút Đồng ý và mục Nói để giao việc với nút micro lớn](images/01-bat-dau-linux.png)
*Chú thích: bấm Đồng ý một lần, việc thường CAI không hỏi lại; thu hồi trong Cài đặt.*

#### 2. Giao việc tự do

![Mục Giao việc tự do trên trang Bắt đầu của CAI trên Linux với ô viết việc và nút Giao việc cho CAI](images/02-giao-viec-linux.png)
*Chú thích: viết việc bằng lời thường, chỉ dữ liệu công khai hoặc đã lọc, không dán mật khẩu/chìa khóa.*

#### 3. Lịch sử việc, tìm lại kết quả

![Mục Lịch sử việc, tìm lại kết quả trên trang Bắt đầu của CAI trên Linux, có ô tìm không dấu](images/03-lich-su-linux.png)
*Chú thích: tìm việc cũ bằng từ thường, gõ không dấu cũng được, bấm vào mục để mở lại kết quả.*

#### 4. Việc dở và quyền của bạn

![Mục Việc dở và quyền của bạn trên trang Bắt đầu của CAI trên Linux, có nút Xem việc dở và quyền](images/04-viec-do-quyen-linux.png)
*Chú thích: mất mạng/hết quota/mất điện thì việc đã lưu, mở lại CAI làm tiếp đúng chỗ.*

#### 5. Sắp xếp file thật và nghiên cứu web

![Mục Sắp xếp file thật và nghiên cứu web trên trang Bắt đầu của CAI trên Linux, có nút Xem trước kế hoạch và Hoàn tác](images/05-sap-xep-web-linux.png)
*Chú thích: xem trước kế hoạch rồi mới xác nhận; không xóa file, có sao lưu và Hoàn tác.*

#### 6. Khi bị kẹt

![Mục Khi bị kẹt trên trang Bắt đầu của CAI trên Linux, có nút Cần giúp đỡ và dòng báo hết quota](images/06-toi-bi-ket-linux.png)
*Chú thích: bấm Cần giúp đỡ (Alt+S) để CAI chuẩn bị gói báo lỗi đã che mật khẩu/chìa khóa.*

### Dễ nhìn, dễ bấm, dùng bàn phím

- **Chỉ bàn phím:** nhấn Tab để đi qua từng nút/ô, Shift+Tab để quay lại,
  Enter hoặc Space để bấm. Nút đang chọn có vòng sáng cam rõ. Phím tắt:
  Alt+M nói, Alt+S Cần giúp đỡ, Alt+V việc mẫu, Alt++ chữ to, Alt+- chữ nhỏ.
- **Chữ to:** bấm Chữ to hơn nhiều lần tới gấp đôi, hoặc phóng trang của
  trình duyệt tới 200% — chữ và nút không tràn ra ngoài màn hình.
- **Tương phản cao:** tick Tương phản cao ở mục Dễ nhìn, dễ bấm; trạng
  thái luôn kèm chữ (đang làm/chờ/lỗi/xong), không chỉ dựa vào màu đèn.
- **Trình đọc màn hình:** tiêu đề, nút, ô nhập đều có nhãn đọc được;
  tiến độ và kết quả có vùng thông báo riêng, đọc vừa phải không dồn dập.
- **Chế độ nhẹ:** tick Chế độ nhẹ cho máy yếu/pin yếu — tắt hiệu ứng,
  một việc chạy một lúc, trang vẫn bấm phản hồi nhanh trên máy yếu.
- **Micro:** CAI chỉ nghe khi bạn bấm nút micro; bấm Tắt micro nhanh và
  bỏ tick câu gọi Ê CAI/OK CAI là không còn nghe, đèn báo Đã tắt micro.

Nếu vẫn khó: bấm **Cần giúp đỡ**, CAI chỉ cách sửa đúng màn hình bạn đang
đứng. Bạn cứ chờ, đừng tắt máy, trừ khi CAI nói khác.

---

<a id="runbook-su-co"></a>

## CAI — Sổ tay xử lý sự cố (runbook) cho beta kín Linux

![Ảnh thật Linux: trang Bắt đầu của CAI khi beta kín, nơi bấm Cần giúp đỡ lấy gói chẩn đoán đã che](images/14-beta-noi-bo-linux.png)

*Ảnh thật trên Linux (dữ liệu mẫu): trang Bắt đầu của CAI, điểm bắt đầu khi xử lý sự cố beta kín.*

Dùng khi có sự cố trong lúc thử beta kín. Nguyên tắc: dừng an toàn
trước, giữ dữ liệu người thử nguyên vẹn, không gửi mật khẩu/OTP/key
qua tin nhắn hay báo lỗi.

### Cách ly người thử (làm trước khi mời)

- Mỗi người thử dùng **tài khoản riêng** trên máy của họ (hoặc thư
  mục nhà riêng), dữ liệu và chìa khóa của họ tách hẳn khỏi dữ liệu
  của Ethan; không dùng chung key, không mượn tài khoản của nhau.
- CAI chỉ gửi dữ liệu ra mạng khi người dùng đồng ý (opt-in): model
  miễn phí mặc định qua OpenCode, cổng ZERO-PAYMENT chặn mọi đường
  trả phí/tự nạp tiền; hết quota thì dừng an toàn, không tự trừ tiền.

### Đồng ý, số liệu và gói chẩn đoán

- Lần đầu dùng, CAI xin đồng ý một lần bằng lời bình dân (chế độ Đơn
  giản); tắt/thu hồi quyền bất cứ lúc nào, dữ liệu không bị xóa.
- Số liệu (telemetry) mặc định chỉ nằm trên máy người dùng. Chỉ khi
  người dùng bật opt-in mới gửi số liệu ẩn danh trong danh sách trường
  cho phép (loại sự kiện, thời gian, kết quả, mã lỗi) — không nội
  dung việc, không file, không mật khẩu/chìa khóa.
- Gói chẩn đoán ("Cần giúp đỡ") tự che mật khẩu/chìa khóa trước khi
  xuất; người thử xem trước rồi mới gửi. Thấy key thật trong gói thì
  không gửi, báo ngay theo mục chìa khóa bị lộ dưới đây.

### Khi CAI crash / treo / vòng khởi động lỗi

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

### Khi chìa khóa bị lộ

1. Thu hồi (revoke) key ngay trên trang nhà cung cấp, tạo key mới;
   key đã lộ coi như mất, không dùng lại.
2. Xóa key khỏi nơi đã lộ (tin nhắn, log, ảnh chụp) nếu xóa được;
   không dán key mới vào chat/log/báo lỗi — chỉ nhập qua hộp nhập key
   trên máy người dùng.
3. Kiểm tra nhật ký/gói chẩn đoán còn chứa key không; còn thì không
   gửi đi, tạo lại gói mới sau khi che.
4. Ghi lại thời điểm, nơi lộ, đã thu hồi chưa; báo Ethan cùng một lượt.

### Khi nghi bị trừ tiền (paid)

1. Dừng dùng nhà cung cấp đó ngay, tắt đường model liên quan; CAI
   không tự nạp tiền/top-up và cổng ZERO-PAYMENT phải chặn trước —
   bị trừ tiền nghĩa là có lỗi P0.
2. Chụp/ghi số tiền, thời điểm, nhà cung cấp (che số thẻ/tài khoản).
   Không tự thanh toán thêm để "gỡ" gì cả.
3. Báo Ethan ngay trong ngày kèm bằng chứng đã che; chờ quyết định
   của Ethan về khiếu nại/hoàn tiền (việc tiền là của chủ dự án).

### Dừng beta ngay khi có P0

Dừng mời thêm người thử và dừng vòng beta đang chạy nếu gặp một
trong các lỗi: mất/hỏng dữ liệu người thử, key/secret lộ ra log/gói
chẩn đoán, bị trừ tiền, CAI ghi/xóa ngoài phạm vi được phép, hoặc
crash lặp không tự phục hồi. Chỉ mở lại khi lỗi đã sửa, test hồi quy
đạt trên một head duy nhất và Ethan đồng ý mở lại. Mở 2 người trước,
lên 5 người chỉ khi không còn lỗi P0.

---

<a id="beta-noi-bo"></a>

## CAI — Beta kín Linux: checklist sẵn sàng (chưa mời, chưa phát hành)

Cập nhật WS869 (2026-12-25). Gói đầy đủ cho 2 người thử đầu: [Gói beta kín 2 người](BAT-DAU.md#beta-kin-2-nguoi) (định danh bản, hồ sơ tách, key 0600, đồng ý, giao thức dừng/lên 5 người). Chưa đủ cổng thì chưa mời người beta,
chưa release, chưa mở repo public. Quyết định còn chờ Ethan:
`docs/user/QUYET-DINH-BETA-KIN.md`.

![Ảnh thật Linux: mục Việc mẫu thật bằng model miễn phí mặc định trên trang Bắt đầu của CAI đã xong với kết quả mẫu giả, bằng chứng và checksum](images/14-beta-noi-bo-linux.png)

*Ảnh thật trên Linux (kết quả mẫu giả để minh họa): việc mẫu xong kèm bằng chứng kiểm chứng độc lập, không cần chìa khóa, không tự trừ tiền.*

### Cổng đã đạt (có bằng chứng)

- [x] Beta Linux 6/6 đo lại WS838: cài + việc mẫu 0,11 phút cách ly,
      10/10 việc hằng ngày có kiểm chứng, 0 can thiệp, canary secret
      đạt, lỗi bình dân 8/8, nâng cấp/quay lui cách ly đạt.
- [x] Máy ảo Debian sạch: cài, khởi động lại, crash cứng tự phục hồi,
      dữ liệu nguyên vẹn (WS826). Windows VM thật diễn tập (WS841).
- [x] Giao việc tự do + lịch sử, gián đoạn tự tiếp tục, sắp xếp file
      thật + nghiên cứu web nguồn thật (WS827–WS830).
- [x] Tài liệu/KB/trợ năng, tính cách/cà khịa/đổi tên, giọng nói trên
      máy + câu gọi mặc định tắt (WS832–WS844).
- [x] Rà soát repo WS846: không secret thật trong cây hiện tại lẫn
      lịch sử Git; `.gitignore` chặn `.env.*`/khóa/chứng chỉ;
      `package.json` đặt `private: true` chống đăng nhầm;
      `THIRD-PARTY-NOTICES.md` đầy đủ thành phần + giấy phép.

### Còn chờ Ethan quyết (không tự chốt)

- [x] Giấy phép gốc: Ethan đã chốt PolyForm Noncommercial 1.0.0
      (WS851) — mở, free, tự do phi thương mại; kinh doanh xin phép
      Ethan. Repo vẫn private.
- [ ] Repo public hay chỉ mời người tin cậy (invite) cho beta kín.
- [ ] Gắn tag `stable` cho bản beta hay chưa.
- [ ] Xác nhận WS831: cho chạy mã CAI trong container hay không.

### Chưa kiểm chứng trước khi mời người thật

- [ ] Người thử đầu tiên: 2–5 người tin cậy dùng Linux, có người hỗ trợ
      trực tiếp lần cài đầu; ghi thời gian cài + chỗ vướng. Kịch bản
      từng phút và mẫu phản hồi đã sẵn sàng (WS853):
      [Kịch bản người thử beta kín 15 phút](BAT-DAU.md#kich-ban-beta-kin-15-phut)
      — chưa tự mời, chờ Ethan quyết mời ai, khi nào.
- [ ] Giọng người thật ba miền + micro/phòng ồn thật.
- [ ] Clone qua mạng bằng tài khoản được mời (repo private).

### Giới hạn beta kín (nói rõ với người thử)

- Chỉ Linux trước; Windows diễn tập VM, macOS chưa.
- Model free mặc định qua OpenCode, không cần key; hết quota CAI dừng
  an toàn, không tự trừ tiền. Việc nhạy cảm/riêng tư không gửi model
  free (có thể bị ghi log phía nhà cung cấp).
- Plugin model-fallback là nội bộ, không kèm bản cho người ngoài.
- Chưa ký số; chỉ nhận bản từ nguồn Ethan đưa trực tiếp.

### Phản hồi và quay lui (rollback)

- Người thử điền mẫu phản hồi dưới đây; lỗi thì bấm **Cần giúp đỡ** lấy
  gói báo lỗi đã che mật khẩu/chìa khóa. Không gửi mật khẩu/OTP/key.
- Bản beta lỗi: quay lui bản trước theo `docs/user/CAP-NHAT-QUAY-LUI.md`
  (sao lưu trước nâng cấp, dữ liệu người dùng giữ nguyên); đội CAI thu
  hồi quyền mời nếu cần, người thử gỡ cài đặt vẫn giữ dữ liệu của họ.

### Sự cố

Crash, chìa khóa bị lộ, nghi bị trừ tiền, tiêu chí dừng beta ngay:
[Sổ tay xử lý sự cố](TRO-GIUP-MOT-CUA.md#runbook-su-co).

### Mẫu phản hồi beta

Dùng mẫu đầy đủ 14 mục trong
[Kịch bản người thử beta kín 15 phút](BAT-DAU.md#kich-ban-beta-kin-15-phut)
(phần cuối): máy/Linux, thời gian mở lần đầu, việc mẫu, hết quota,
giao việc tự do, tìm lại việc cũ, sắp xếp + Hoàn tác, Cần giúp đỡ,
chấm 1–5 và một điều muốn sửa trước tiên. Không gửi mật khẩu, mã OTP
hay chìa khóa kèm phản hồi.

---

<a id="audit-cong-beta"></a>

## CAI đã sẵn sàng cho người dùng thử chưa?

Cập nhật WS846 (2026-12-25) theo bằng chứng WS826–WS844. Cổng nào chưa
đo thật thì ghi rõ "chưa kiểm chứng", không tính là đạt.

![Ảnh thật Linux: mục Việc mẫu an toàn làm thử trọn vòng trên trang Bắt đầu của CAI đã xong, hiện kết quả, bằng chứng và checksum để đối chiếu](images/12-audit-cong-beta-linux.png)

*Ảnh thật trên Linux (dữ liệu mẫu giả): việc mẫu an toàn xong trọn vòng, có bằng chứng và checksum — cổng kiểm chứng nhìn thấy được, không chỉ nói miệng.*

### Cổng beta Linux (phạm vi bản này): đạt 6/6 khi đo lại WS838

| Cổng | Kết quả đo |
|---|---|
| Tự cài + việc mẫu đầu tiên trong 15 phút | Đạt: 0,11 phút cách ly, không sửa cấu hình tay; máy ảo Debian sạch + crash cứng tự phục hồi (WS826) |
| Ít nhất 8/10 việc mẫu xong có kiểm chứng | Đạt: 10/10 việc hằng ngày model free, kiểm chứng độc lập (WS828, đo lại WS838) |
| Bạn phải can thiệp tối đa 1 lần mỗi việc | Đạt: 0 lần trong 10 việc |
| Không lộ mật khẩu/chìa khóa | Đạt: canary 3/3 đường xuất; quét toàn repo + lịch sử Git WS846 không thấy secret thật |
| Lỗi thường gặp nói lời bình dân, có cách sửa | Đạt: 8/8 loại lỗi |
| Nâng cấp và quay lui bản cũ an toàn | Đạt cách ly: sao lưu → nâng cấp → quay lui → gỡ giữ dữ liệu → cài lại (WS825/WS826) |

### Chưa kiểm chứng (nói thật, không tính đạt)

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

---

<a id="quyet-dinh-beta-kin"></a>

## Ethan quyết 4 việc để mở beta kín Linux (1 trang)

Ngày 2026-12-25 (WS846, cập nhật WS851). CAI đã đạt cổng beta Linux
6/6 khi tự đo, quét repo không thấy secret thật. Việc 1 Ethan đã chốt:
**giấy phép mở, free, tự do phi thương mại — PolyForm Noncommercial 1.0.0; kinh doanh phải xin phép Ethan** (WS851). Ba việc còn lại
là quyền của Ethan, CAI không tự chốt.

![Ảnh thật Linux: mục cấp quyền Cho phép CAI làm việc giúp bạn trên trang Bắt đầu với ba nút Đồng ý, Chỉ xem không sửa và Thu hồi quyền](images/21-quyet-dinh-beta-linux.png)

*Ảnh thật trên Linux: người thử tự quyết bằng ba nút Đồng ý / Chỉ xem, không sửa / Thu hồi quyền — chưa bấm gì thì CAI chưa sửa gì.*

### 1. Giấy phép gốc (LICENSE) — ĐÃ CHỐT PolyForm Noncommercial 1.0.0 (WS851)

Ethan chốt ngày 2026-12-25: giấy phép mở, free, tự do phi thương
mại; kinh doanh phải xin phép Ethan và bản quyền thuộc về Ethan. CAI
dùng **PolyForm Noncommercial License 1.0.0** (`LICENSE` + `NOTICE` ở
gốc repo, `package.json` ghi `license: PolyForm-Noncommercial-1.0.0`,
plugin tự viết cấp phép cùng CAI). Ai cũng dùng/sửa/chia sẻ tự do cho
mục đích phi thương mại, giữ Required Notice; thương mại cần giấy
phép riêng của Ethan. Ba lựa chọn đã cân nhắc:

- **A. MIT (mở nhất):** ai cũng dùng/sửa/bán được, chỉ cần ghi công.
  Lan nhanh nhất, nhưng người khác có thể lấy CAI làm sản phẩm thu tiền
  mà không trả lại gì; không rút lại được với bản đã phát hành.
- **B. Apache-2.0 (mở + bảo vệ sáng chế):** như MIT, thêm điều khoản
  bằng sáng chế rõ ràng và ghi công thành phần bên thứ ba. Hợp dự án
  muốn mở lâu dài, vẫn không ngăn được dùng thương mại.
- **C. Giữ kín, chỉ cấp quyền beta (chưa mở mã):** Ethan giữ toàn quyền,
  người thử chỉ được dùng trong beta, không sửa/phân phối lại. Kiểm soát
  chặt nhất, đổi lại cộng đồng không đóng góp được; sau này mở vẫn được.

Khuyến nghị cũ là C cho beta kín trước; Ethan đã chọn mở tự do phi
thương mại ngay (PolyForm Noncommercial 1.0.0). Lưu ý: giấy phép đã
cấp cho bản đã phát hành không rút
lại được. Repo vẫn private cho tới khi Ethan quyết việc 2.

### 2. Repo public hay chỉ mời (invite)?

Repo đang private: người chưa được mời không clone được (đã đo WS846).
Lưu ý: repo chứa 1.166 file báo cáo lịch sử, đường dẫn máy Ethan trong
363 file và địa chỉ mạng nội bộ trong tài liệu cũ — mở public là lộ hết
lịch sử đó, không thu hồi được.

- **Invite (khuyến nghị cho beta kín):** mời từng tài khoản tin cậy,
  thu hồi được, lịch sử nội bộ không lộ.
- **Public:** ai cũng xem/clone được; chỉ nên làm sau khi chọn LICENSE
  và rà soát/cắt lịch sử báo cáo (việc riêng, cần Ethan duyệt).

### 3. Gắn tag `stable`?

Tag `stable` là mốc "bản ổn định chính thức" để người dùng clone đúng
bản và nâng cấp theo mốc. Chưa có tag nào. Khuyến nghị: **chưa gắn**
cho tới khi 2–5 người thử đầu cài/dùng thật không lỗi chặn; lúc đó gắn
`stable` lên đúng commit đã qua beta. Gắn sớm thì người dùng kẹt ở bản
chưa qua người thật kiểm chứng.

### 4. Xác nhận WS831 (chạy mã CAI trong container)?

WS831 là việc chạy mã CAI trong container (hộp cách ly) để kiểm thử an
toàn hơn; đang chờ Ethan xác nhận, đội CAI chưa đụng vào. Khuyến nghị:
**đồng ý** — cách ly tốt hơn cho kiểm thử, không ảnh hưởng máy thật,
không tốn tiền. Nếu chưa muốn, CAI tiếp tục kiểm thử cách ly hiện tại.

### Sau khi Ethan chọn

CAI đã thêm LICENSE PolyForm Noncommercial 1.0.0 (WS851). Phần còn lại: mời người
thử (nếu invite), gắn tag khi đủ điều kiện, chạy WS831 nếu đồng ý, và
báo lại bằng chứng từng bước. Chưa chọn thì beta kín chưa mở, CAI vẫn
tiếp tục việc khác không chờ.
