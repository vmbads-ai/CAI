# Cửa 2 — Trò chuyện và Nhiệm vụ

Nói chuyện với CAI và giao việc: giao việc tự do, sắp xếp file, nghiên cứu web, chăm máy của bạn, và quyền của bạn khi việc bị gián đoạn.

Tài liệu người dùng của CAI nay gom thành 5 cửa; mục lục chung ở [README.md](README.md).

## Trong cửa này

- [Giao việc tự do và tìm lại kết quả](#giao-viec-tu-do)
- [Sắp xếp file thật và nghiên cứu web](#sap-xep-file-web)
- [Máy của tôi: CAI chẩn đoán và tinh chỉnh an toàn](#may-cua-toi)
- [Việc bị gián đoạn và quyền của bạn](#gian-doan-quyen)

<a id="giao-viec-tu-do"></a>

## Giao việc tự do và tìm lại kết quả

Bạn tự viết việc muốn CAI làm, CAI làm bằng bộ não AI miễn phí mặc định
của OpenCode, không cần chìa khóa, không tự trừ tiền.

![Ảnh thật Linux: mục Giao việc tự do trên trang Bắt đầu của CAI với việc tóm tắt đoạn văn mẫu giả đã xong, có dòng Tóm tắt, Kiểm chứng và checksum](images/17-giao-viec-tu-do-linux.png)

*Ảnh thật trên Linux (việc và kết quả mẫu giả để minh họa): giao việc tự do xong hiện Tóm tắt ở đầu, Kiểm chứng ở cuối kèm checksum.*

### Giao việc (3 bước)

1. Mở trang **Bắt đầu** của CAI, tìm mục **Giao việc tự do**.
   - Việc này để làm gì: giao một việc thật do bạn tự nghĩ ra.
   - Bạn cần làm: gõ việc vào ô trống, ví dụ
     "Tóm tắt đoạn văn sau thành 5 gạch đầu dòng: ...".
   - Xong bạn sẽ thấy: nút **Giao việc cho CAI**.
2. Bấm **Giao việc cho CAI** và chờ ít giây.
   - Xong bạn sẽ thấy: kết quả có dòng **Tóm tắt** ở đầu, nội dung ở
     giữa, dòng **Kiểm chứng** ở cuối, kèm bằng chứng và checksum
     (dấu vân tay của kết quả để đối chiếu sau này).
   - Nếu bị lỗi: CAI nói rõ bằng lời thường và việc đã dừng an toàn.
3. Kết quả tự lưu vào **Lịch sử việc** để tìm lại sau này.

### Điều cần nhớ để an toàn

- Chỉ giao dữ liệu công khai hoặc đã lọc. **Không dán mật khẩu, chìa
  khóa (key) hay thông tin riêng tư.** Nếu CAI thấy dấu vết mật khẩu/
  chìa khóa, CAI dừng ngay, không gửi đi đâu và không lưu nguyên văn.
- Việc tối đa 2.000 ký tự. Dài hơn thì rút gọn hoặc chia việc nhỏ.
- Hết quota miễn phí: CAI báo "Đã hết quota token. CAI tạm dừng và chờ
  lượt hồi phục." CAI không chuyển sang model trả tiền.

### Tìm lại kết quả

1. Ở mục **Lịch sử việc, tìm lại kết quả**, gõ từ thường, không dấu
   cũng được, ví dụ: `tiet kiem dien`, `chi tieu`, `xong`, `het quota`.
2. Bấm **Tìm**. Bấm vào một mục để mở lại kết quả và bằng chứng, kể cả
   sau khi đóng/mở lại CAI.
3. Muốn xóa: bấm **Xóa toàn bộ lịch sử**, CAI hỏi xác nhận vì xóa rồi
   không lấy lại được.

Lịch sử nằm trong thư mục dữ liệu của bạn
(`Việc của tôi/Kết quả/lịch sử` trên Linux:
`~/.local/share/cai/Viec cua toi/Ket qua/lich-su`), tách khỏi thư mục
chương trình, nên cập nhật CAI không mất lịch sử.

### Ví dụ việc giao được ngay

- "Tóm tắt đoạn văn sau thành 5 gạch đầu dòng: ..."
- "Soạn thư mời họp từ các ý: ... (người, giờ, địa điểm)"
- "Tính tổng chi tiêu sau: gạo 180.000, rau 60.000, điện 350.000..."
- "Dịch đoạn ngắn sau sang tiếng Anh: ..."
- "Viết lại đoạn sau cho dễ hiểu hơn: ..."
- "Sắp xếp danh sách file này thành nhóm Ảnh, Tài liệu, Âm thanh: ..."
- "So sánh hai lựa chọn này bằng bảng, chỉ dùng số liệu tôi đưa: ..."
- "Sửa lỗi đoạn code mẫu này và nói kết quả kiểm tra: ..."

---

<a id="sap-xep-file-web"></a>

## Sắp xếp file thật và nghiên cứu web

Hai việc này nằm trong mục "Sắp xếp file thật và nghiên cứu web" ở
trang Bắt đầu của CAI.

![Ảnh thật Linux: mục Sắp xếp file thật và nghiên cứu web trên trang Bắt đầu của CAI với kế hoạch xem trước cho thư mục giả, file chưa di chuyển](images/22-sap-xep-file-web-linux.png)

*Ảnh thật trên Linux (thư mục và file giả): bấm Xem trước kế hoạch mới chỉ xem, file chưa di chuyển; ưng ý mới bấm Xác nhận sắp xếp.*

### Sắp xếp file trong thư mục của bạn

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

### Nghiên cứu web từ nguồn thật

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

---

<a id="may-cua-toi"></a>

## Máy của tôi: CAI chẩn đoán và tinh chỉnh an toàn

Máy chậm, ổ đĩa gần đầy, có dịch vụ báo lỗi hay driver (phần mềm giúp máy
nói chuyện với phần cứng) trục trặc — CAI giúp xem và đề xuất, nhưng
**không tự sửa máy thật của bạn**. Mọi thay đổi thật chỉ làm khi bạn đồng
ý từng việc, có sao lưu trước và nút Hoàn tác để về nguyên trạng.

![Ảnh thật Linux: mục Máy của tôi chẩn đoán an toàn trên trang Bắt đầu của CAI sau diễn tập tinh chỉnh trong thư mục giả, máy thật không bị đụng](images/20-may-cua-toi-linux.png)

*Ảnh thật trên Linux: diễn tập tinh chỉnh chạy trong thư mục giả cách ly và báo kết quả; máy thật của bạn không bị đụng gì cả.*

### Kiểm tra máy (chỉ đọc)

1. Việc này để làm gì: xem bộ nhớ, ổ đĩa còn trống, dịch vụ người dùng
   báo lỗi, bản cập nhật đang chờ, phần mềm tự mở khi đăng nhập và
   driver đồ họa đang dùng.
2. Bạn cần làm: mở trang **Bắt đầu**, tới mục **Máy của tôi**, bấm
   **Kiểm tra máy giúp tôi**.
3. Xong bạn sẽ thấy: từng mục ghi "Tốt" hoặc "Cần xem" kèm cách xử lý
   bằng lời thường.
4. Nếu bị lỗi: bấm **Cần giúp đỡ**; lần kiểm tra này chỉ đọc số đo,
   không đổi gì trên máy nên không làm hỏng máy được.

### Diễn tập tinh chỉnh an toàn (thư mục giả)

Muốn xem CAI dọn rác, tắt tự khởi động và giới hạn tài nguyên ra sao mà
không đụng máy thật:

1. Bấm **Diễn tập tinh chỉnh an toàn (thư mục giả)** trong mục Máy của tôi.
2. CAI tạo thư mục giả cách ly, sao lưu có dấu vân tay nội dung, dọn
   file rác giả, tắt mục tự khởi động giả (đổi tên, không xóa), đặt
   giới hạn tài nguyên, đo trước/sau, rồi hoàn tác về nguyên trạng và
   kiểm tra dấu vân tay khớp.
3. File cần giữ và file của bạn không bị đụng; lối tắt trỏ ra ngoài bị
   chặn, CAI không dọn theo lối tắt để tránh xóa nhầm.

### Cài/gỡ phần mềm và driver

- Cài phần mềm: chỉ gói chính thức, kiểm tra dấu vân tay và chữ ký của
  hãng/phân phối trước khi cài; sai khớp là CAI dừng, không cài. Gỡ là
  xóa đúng các file đã cài theo sổ ghi, file lạ của bạn giữ nguyên.
- Driver: CAI chỉ chẩn đoán và chỉ đường tới trang chính thức của hãng
  (Intel, AMD, NVIDIA). CAI **không tự cài driver thật**. Khi cần sửa,
  CAI sao lưu và tạo điểm khôi phục trước, bạn đồng ý từng bước, sai
  thì quay lui.
- Không tắt phần mềm bảo mật, không sửa dịch vụ/registry bừa, không dùng
  trình "tăng tốc/dọn máy" không rõ nguồn.

### Khi CAI gặp lỗi giữa việc

Bạn sẽ thấy câu: "CAI vừa gặp lỗi và đang tự phục hồi. Bạn cứ chờ, đừng
tắt máy." CAI tự phát hiện phần treo/hỏng, khởi động lại phần đó và làm
tiếp đúng chỗ, bước đã xong không làm lại. Lỗi lặp lại nhiều lần, CAI về
trạng thái ổn định gần nhất thay vì lặp vòng lỗi. Mất mạng hay ổ đĩa
đầy, CAI dừng an toàn, lưu việc và báo rõ bằng lời thường; CAI không xóa
file của bạn để lấy chỗ trống.

---

<a id="gian-doan-quyen"></a>

## Việc bị gián đoạn và quyền của bạn

### Việc đang làm mà bị ngắt thì sao?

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

### Quyền mức Đơn giản (mặc định)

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

### Quyền mức Nâng cao (tự chọn)

Nói thật trước: bản beta kín hiện tại **chưa có nút bật mức Nâng cao
trong trang Bắt đầu** — đừng tìm nút đó. Sổ quyền Nâng cao (bật tắt
từng quyền: thư mục, mạng, bộ não AI, chạy nền, cập nhật, micro, gọi
bằng giọng nói, tự phục hồi khi mở máy) đã có ở tầng kiểm chứng và sẽ
mở nút bấm khi sẵn sàng cho người dùng. Hiện tại bạn dùng mức Đơn
giản, **Chỉ xem, không sửa** và **Thu hồi quyền** như trên.

Chuyển qua lại Đơn giản ↔ Nâng cao không mất việc hay dữ liệu. Nếu
file quyền bị hỏng, CAI tự về mức Đơn giản an toàn và chưa cấp quyền;
dữ liệu giữ nguyên, bạn cấp lại một lần là xong.

### CAI không đọc ngoài phạm vi

Đường dẫn lén ra ngoài thư mục đã cho phép (kể cả đường tắt symlink
trỏ ra ngoài) đều bị chặn. File chứa mật khẩu/chìa khóa như `.env`
CAI không đọc, không hiện nội dung, không ghi vào nhật ký.

Xem nhanh việc dở và quyền hiện tại: mở trang Bắt đầu, bấm "Xem việc
dở và quyền".
