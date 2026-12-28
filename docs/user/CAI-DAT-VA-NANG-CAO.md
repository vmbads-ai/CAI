# Cửa 4 — Cài đặt và nâng cao

Chỉnh CAI theo ý bạn: biểu tượng/khay/phím tắt/tự khởi động, cập nhật và quay lui, tính cách và đổi tên trợ lý.

Tài liệu người dùng của CAI nay gom thành 5 cửa; mục lục chung ở [README.md](README.md).

## Trong cửa này

- [Gọi CAI trên Linux: biểu tượng, tiện ích, khay, phím tắt, tự khởi động](#goi-cai-tren-linux)
- [Cập nhật, quay lui, gỡ và cài lại CAI](#cap-nhat-quay-lui)
- [Tính cách, cà khịa vui và đổi tên trợ lý](#tinh-cach-ca-khia-doi-ten)

<a id="goi-cai-tren-linux"></a>

## Gọi CAI trên Linux: biểu tượng, tiện ích, khay, phím tắt, tự khởi động

Việc này để làm gì: bạn gọi CAI nhanh như bấm một biểu tượng, không cần nhớ
địa chỉ. Mọi cách dưới đây đều chỉ mở trang CAI trên chính máy của bạn.
Tự khởi động và phím tắt **mặc định tắt**, chỉ bật khi bạn đồng ý, và tắt
lại được ngay. Việc và dữ liệu của bạn không bị đụng tới.

### Cách 1: Nút nổi Ê CAI (có sẵn)

Bạn cần làm: mở trang Bắt đầu của CAI, bấm nút tròn **Ê CAI** ở góc phải
dưới. Xong bạn sẽ thấy: ô nói để giao việc hiện ra, sẵn sàng nghe bạn.

### Cách 2: Tiện ích trình duyệt (không xin quyền nào)

Việc này để làm gì: bấm biểu tượng Ê CAI trên thanh công cụ trình duyệt là
mở CAI. Tiện ích không đọc nội dung trang web, không đọc cookie, không gửi
dữ liệu đi đâu, không chạy nền.

![Ảnh thật popup tiện ích CAI: nút Mở CAI và dòng chữ nói rõ không đọc cookie](images/cai-extension-popup.png)

Bạn cần làm, từng bước một:

```
[1] Mở trang tiện ích          [2] Bật Chế độ nhà phát triển
    chrome://extensions             (góc phải trên)
            |
            v
[3] Bấm "Tải tiện ích đã       [4] Chọn thư mục
    giải nén" (Load unpacked)       tools/cai-browser-extension
            |
            v
[5] Ghim biểu tượng Ê CAI lên thanh công cụ, bấm thử.
    Xong bạn sẽ thấy: popup như ảnh trên; bấm "Mở CAI" là trang
    Bắt đầu mở ra.
```

![Sơ đồ 5 bước cài tiện ích CAI](images/cai-extension.svg)

Nếu bị lỗi: kiểm tra CAI đang chạy chưa (mở thử địa chỉ
`http://127.0.0.1:49380/bat-dau`), rồi tải lại tiện ích ở trang tiện ích.
Gỡ tiện ích bất cứ lúc nào ở cùng trang đó.

### Cách 3: Biểu tượng ứng dụng

Bạn cần làm: mở danh sách ứng dụng của Linux, tìm **CAI — Trợ lý làm việc**,
bấm vào (ghim vào thanh dock nếu bạn thích). Xong bạn sẽ thấy: trình duyệt
mở trang Bắt đầu của CAI.

### Cách 4: Phím tắt Ctrl+Alt+C (bạn đồng ý mới cài)

Việc này để làm gì: đang ở ứng dụng nào cũng bấm **Ctrl+Alt+C** là gọi
được CAI. CAI không cướp phím tắt sẵn có của bạn: nếu phím này đang được
việc khác dùng, CAI dừng lại và báo bạn bằng lời thường. Gỡ phím tắt lúc
nào cũng được, phím tắt khác của bạn giữ nguyên.

### Cách 5: Biểu tượng khay hệ thống

Trên GNOME (môi trường của máy thử nghiệm), khay hệ thống không có sẵn:
biểu tượng khay chỉ hiện khi máy có tiện ích AppIndicator/KStatusNotifierItem.
Không có tiện ích đó thì bạn dùng biểu tượng ứng dụng, nút nổi Ê CAI hoặc
phím tắt Ctrl+Alt+C — vẫn gọi CAI nhanh như thường. Bấm biểu tượng khay
rồi chọn **Mở CAI** là trang Bắt đầu mở ra.

### Tự khởi động khi đăng nhập (mặc định tắt)

Việc này để làm gì: bật lên thì mỗi lần bạn đăng nhập máy, CAI tự mở sẵn.
Bạn cần làm: ở trang Bắt đầu, mục **Gọi CAI trên máy này**, bấm
**Bật tự khởi động**. Xong bạn sẽ thấy: dòng chữ báo tự khởi động đang bật.
Muốn tắt: bấm **Tắt tự khởi động** ở cùng mục. Tắt là CAI không tự mở nữa;
việc và dữ liệu của bạn giữ nguyên.

Nếu bị lỗi: bấm nút **Cần giúp đỡ** ở trang Bắt đầu, CAI hướng dẫn tiếp
từng bước. Đừng tự sửa file cấu hình bằng tay.

---

<a id="cap-nhat-quay-lui"></a>

## Cập nhật, quay lui, gỡ và cài lại CAI

Việc này để làm gì: lên bản mới mà không mất việc, kết quả và cài đặt của bạn.

![Ảnh thật Linux: mục Lịch sử việc trên trang Bắt đầu của CAI còn giữ việc đã giao, tìm lại bằng từ không dấu](images/15-cap-nhat-quay-lui-linux.png)

*Ảnh thật trên Linux (dữ liệu giả): sau khi cập nhật, mở mục Lịch sử việc kiểm tra việc cũ còn nguyên — còn thấy việc cũ là cập nhật đạt.*

> CAI tự kiểm tra bản mới mỗi lần mở ứng dụng (không làm bạn chờ).
> Cập nhật bằng một lệnh `npm run cai:app -- update` trong thư mục
> chương trình: chỉ kéo thẳng khi bản trên máy sạch, có file sửa dở
> hoặc bản đã lệch thì CAI dừng và báo lời thường, không ghi đè. Xem
> thêm [Ứng dụng CAI](BAT-DAU.md#ung-dung-cai). Việc, kết quả và cài đặt của
> bạn nằm ngoài thư mục chương trình nên cập nhật/quay lui/gỡ chương
> trình không tự xóa chúng.

### Trước khi cập nhật (1 phút, đừng bỏ qua)
1. Đóng trang CAI, chờ việc đang làm xong hẳn.
2. Ghi lại mã bản hiện tại để quay lui được: mở terminal trong thư mục
   chương trình CAI, gõ `git rev-parse --short HEAD` rồi ghi mã hiện ra
   (ví dụ `42112202`) vào giấy hoặc ghi chú điện thoại.
3. Sao lưu thư mục dữ liệu của bạn (thư mục **Dữ liệu của tôi** và
   **Việc của tôi**) bằng cách chép sang một chỗ khác, ví dụ USB.

### Cập nhật bản mới
1. Trong thư mục chương trình CAI, gõ `npm run cai:app -- update --check`
   để xem có bản mới không.
2. Gõ `npm run cai:app -- update`. CAI tự kiểm tra: bản sạch và kéo
   thẳng được thì cập nhật; có file bị sửa hoặc bản đã lệch thì CAI
   dừng và báo lời thường — đừng cập nhật đè, bấm **Cần giúp đỡ** hoặc
   nhờ người cài giúp.
3. Mở lại CAI, làm thử **việc mẫu** ở trang Bắt đầu. Thấy báo xong và
   lịch sử việc cũ vẫn còn là cập nhật đạt.

Ví dụ: bạn đang làm dở một báo cáo, cập nhật xong mở lại thấy báo cáo
và cài đặt giọng đọc vẫn nguyên như cũ.

### Quay lui bản trước (khi bản mới có lỗi)
1. Đóng CAI. Trong thư mục chương trình, gõ `git checkout <mã đã ghi>`
   (thay `<mã đã ghi>` bằng mã ở bước chuẩn bị, ví dụ `git checkout 42112202`).
2. Mở lại CAI, kiểm tra việc mẫu và lịch sử như trên. Dữ liệu không đổi.
3. Khi muốn lên bản mới nhất trở lại: gõ `git checkout master` rồi
   `git pull`.

### Gỡ CAI (giữ dữ liệu)
1. Ở trang Bắt đầu, mục **Gọi CAI trên máy này**, bấm **Tắt tự khởi động**
   nếu đang bật. Gỡ biểu tượng ứng dụng/tiện ích trình duyệt nếu đã cài
   (xem hướng dẫn Gọi CAI trên Linux).
2. Đóng CAI, rồi xóa **thư mục chương trình** CAI. Chỉ xóa đúng thư mục đó.
3. **Không** xóa thư mục **Dữ liệu của tôi** / **Việc của tôi** nếu bạn
   còn muốn giữ việc, kết quả và cài đặt. Muốn xóa cả dữ liệu thì xóa
   riêng hai thư mục đó sau khi đã chắc chắn, vì xóa rồi không khôi
   phục được (trừ bản sao lưu bạn tự chép).

### Cài lại
- Cài lại như lần đầu vào thư mục chương trình mới; CAI tự nhận việc,
  kết quả và cài đặt cũ còn trên máy.

### Lỗi thường gặp
- `git status` báo có file bị sửa: CAI dừng để không ghi đè. Đừng tự
  xóa/sửa file chương trình; nhờ người cài giúp hoặc bấm Cần giúp đỡ.
- "Thư mục CAI đang thuộc tài khoản khác": hãy cài vào thư mục của tài
  khoản bạn đang dùng trên máy.
- `git pull` báo lỗi mạng: kiểm tra mạng rồi thử lại; việc cũ vẫn nguyên,
  bản cũ vẫn dùng được.
- "Máy chưa có Git": cài Git một lần theo minh họa trong hướng dẫn cài
  đặt, xong mở lại CAI.

---

<a id="tinh-cach-ca-khia-doi-ten"></a>

## Tính cách, cà khịa vui và đổi tên trợ lý

### Việc này để làm gì
Bạn chọn cách CAI nói chuyện và tên gọi trợ lý theo ý mình. CAI nhớ lựa chọn sau khi mở lại, việc đang dở và lịch sử giữ nguyên.

![Ảnh thật Linux: phần đổi tên trợ lý, chọn cà khịa vui, cách nói chuyện và ô nói chuyện với trợ lý trên trang Bắt đầu của CAI, đã có câu trả lời mẫu](images/23-tinh-cach-doi-ten-linux.png)

*Ảnh thật trên Linux: đổi tên trợ lý, chọn mức cà khịa và cách nói chuyện, rồi gõ thử một câu ở ô Nói chuyện với trợ lý.*

### Bạn cần làm gì
1. Mở trang Bắt đầu, mục “Nói để giao việc”.
2. Chọn “Cách nói chuyện”: Thân thiện vui vẻ, Nhẹ nhàng tình cảm, Ngắn gọn nghiêm túc hoặc Hài hước.
3. Chọn “Cà khịa vui”: Tắt, Nhẹ hoặc Vừa, rồi bấm “Lưu cách nói chuyện”.
4. Gõ câu vào ô “Nói chuyện với trợ lý” rồi bấm “Gửi” để thử. Ví dụ: “Xong việc rồi, mừng quá!” hoặc gõ không dấu “lam xong bao tui nha”.
5. Đổi tên: gõ tên mới ở ô “Tên trợ lý” rồi bấm “Đổi tên, nói thử”. Câu gọi đổi theo, ví dụ đổi thành Mít thì gọi “Ê Mít” hoặc “OK Mít”.

### Xong sẽ thấy gì
- CAI trả lời đúng phong cách bạn chọn: mệt thì ấm áp và ít hỏi, vội thì ngắn gọn kết quả trước, lo mất file thì nói rõ sao lưu và hoàn tác.
- Cà khịa chỉ xuất hiện lúc việc thường vui vẻ. Khi bạn buồn, lo, bực, gặp lỗi nghiêm trọng, chuyện tiền, sức khỏe hay riêng tư, CAI không chọc.
- Nói “Đừng chọc nữa” là CAI dừng ngay và nhớ tắt cà khịa cho lần mở sau.
- Đổi tên xong, nút gọi và câu gọi theo tên mới. Tên kỹ thuật của chương trình vẫn là CAI, việc và cài đặt khác không mất.

### Nếu bị lỗi
- Tên quá dài, có ký tự lạ hoặc trùng lệnh hệ thống (ví dụ “sudo”): CAI báo bình dân và giữ tên cũ, không hỏng cài đặt. Bạn đặt tên ngắn chỉ có chữ, số và khoảng trắng.
- Chưa lưu được cài đặt: lựa chọn cũ vẫn giữ nguyên, bạn thử lại hoặc bấm “Cần giúp đỡ”.
- CAI là trợ lý AI, không phải người. Việc chưa xong hoặc chưa kiểm chứng đạt, CAI nói thật, không nịnh là đã xong.

---

## Tự đăng nhập khi bạn vắng mặt

CAI có thể tự đăng nhập/xác nhận giúp bạn khi bạn không ở máy, trong
phạm vi an toàn dưới đây. Mật khẩu và khóa ví chỉ ở trên máy của bạn,
không lên máy chủ, GitHub hay khung chat.

## CAI tự làm được

- Tự chọn cách vào theo thứ tự: **Google** (khi trình duyệt trên máy đã
  đăng nhập sẵn) → **email + mã xác minh** (CAI tự lấy mã trong hộp thư
  đã kết nối, chỉ nhận thư mới và đúng miền của trang) → **mật khẩu đã
  lưu** → **ví Web3** (chỉ trang bạn đã cho phép).
- Khi đăng ký trang mới, CAI tạo **mật khẩu mạnh riêng cho từng trang**
  (24 ký tự ngẫu nhiên) và lưu vào **kho khóa của hệ điều hành**. Nếu
  kho hệ thống chưa dùng được, mật khẩu tạm lưu trong file quyền riêng
  tư trên máy và CAI báo rõ điều đó.
- Ví Web3 chỉ **ký đăng nhập** theo chuẩn SIWE cho trang trong danh
  sách bạn cho phép, ký ngay trên máy. Khóa ví chỉ nằm trong kho khóa
  hệ điều hành, không bao giờ lưu file thường.

## CAI luôn dừng chờ bạn

- Trang đòi **giấy tờ tùy thân**, **thẻ/thanh toán**, **mã gửi về điện
  thoại**, **ký văn bản/hợp đồng**, hoặc xác minh người thật (CAPTCHA).
- Mọi yêu cầu ví không phải ký đăng nhập: **chuyển tiền, duyệt hợp
  đồng/token, giao dịch tốn phí gas, ký dữ liệu permit** — CAI chặn
  hết khi bạn vắng mặt, kể cả khi trang gọi đó là "đăng nhập".
- Trang đăng nhập lạ, CAI không nhận diện chắc chắn.

## Sổ đăng nhập

Mỗi lượt đăng nhập/ký đều ghi vào sổ trên máy
(`~/.config/cai/login-ledger.jsonl`): trang nào, cách nào, kết quả gì.
Sổ không chứa mật khẩu, mã xác minh, khóa ví hay chữ ký đầy đủ.

## Lệnh trên máy

```bash
node tools/cai-auto-login/cai-auto-login.mjs status
node tools/cai-auto-login/cai-auto-login.mjs ledger
node tools/cai-auto-login/cai-auto-login.mjs allow-wallet example.com
node tools/cai-auto-login/cai-auto-login.mjs deny-wallet example.com
node tools/cai-auto-login/cai-auto-login.mjs create-password example.com
```

Mặc định danh sách ký ví trống: chưa cho phép trang nào thì CAI không
ký ví ở đâu cả.
