# WS960 — Nối CAI với danh mục dịch vụ công khai cai-catalog (2026-12-27)

Ethan: kết nối repo danh mục công khai `vmbads-ai/cai-catalog` với CAI
người dùng, người dùng tự động cập nhật. Phần việc này không đổi
visibility của repo CAI (vẫn private, chờ Ethan quyết phần lịch sử/
email tác giả trước khi mở công khai).

## Nghiên cứu phương hướng ký danh mục (quy tắc 2026-12-27)

Ba phương hướng thật sự khác nhau, có phản biện:

1. **Chỉ sha256 trong catalog** (bản cũ `unsigned-dev`): rẻ nhất,
   nhưng ai sửa được catalog cũng sửa được sha256 đi kèm — chỉ chống
   hỏng dữ liệu trên đường truyền, không chống giả mạo nguồn. Loại.
2. **Công cụ ký ngoài (minisign/signify)**: Ed25519, khóa công khai
   ghim, định dạng chín muồi (trang chính thức jedisct1.github.io/
   minisign). Phản biện: thêm binary/phụ thuộc cho cả máy ký lẫn
   client người dùng; client Node đã có Ed25519 sẵn (tài liệu
   nodejs.org, Web Crypto Ed25519 từ Node 18.4) nên không cần.
3. **Ed25519 tự ký bằng Node crypto, khóa công khai ghim trong
   client** (chọn): không thêm phụ thuộc, ký/kiểm cùng một quy ước
   payload chuẩn hóa, `key_id` để đổi khóa bằng bản client mới.
   Học từ TUF (theupdateframework.io): version tăng đơn điệu chống
   hạ cấp (rollback), hạn dùng chống đóng băng bản cũ (freeze),
   không tin danh mục tự thu hồi khóa của chính nó.

Lỗ hổng đã xét: khóa riêng lộ thì kẻ gian ký được danh mục giả —
giảm thiểu bằng cổng cứng ZERO-PAYMENT kiểm lại tại máy (PAID/cần
thẻ/UNKNOWN không bao giờ tự bật dù chữ ký đúng), candidate không
tự bật, người dùng tắt luôn thắng, và đổi khóa bằng bản client mới.
Hạn danh mục 14 ngày: hết hạn client giữ bản tốt cuối nhưng không
tự bật thêm; cần ký lại định kỳ (bộ thu thập tự động chưa nối —
việc còn mở, ghi ở bản bàn giao).

## Đã làm

- Khóa Ed25519 tạo trên máy Ethan, khóa riêng quyền 600 ngoài repo
  (`~/.config/cai-catalog/`, không in giá trị, không vào chat/Git/
  catalog). Khóa công khai `cai-catalog-ededf8f334feb3af` ghim trong
  client và đăng ở `cai-catalog/public-key.json`.
- Ký lại `catalog.json` hiện tại (39 mục: 9 enabled, 26 candidate,
  4 deny), bỏ `unsigned-dev`: version 1798331087, hết hạn
  2027-01-10, đẩy lên cai-catalog (commit a7caf7282 + 006dc6741).
  Kiểm chứng từ địa chỉ công khai: sha256 khớp, chữ ký khớp khóa
  công khai, public-key.json khớp.
- Client mới `m0.5/project-control/product-service-catalog.mjs`
  (REUSE quyền Đơn giản/Nâng cao WS829, mẫu theo dõi 6 giờ WS890;
  không module trùng): tải khi mở app + mỗi 6 giờ từ đúng 1 địa chỉ
  HTTPS ghim sẵn, không chuyển hướng, ETag, timeout 10 giây, trần
  512 KB/500 mục; kiểm schema/hạn/chống hạ cấp/sha256/chữ ký/policy
  trước khi áp dụng; chỉ enabled qua cổng cứng mới tự bật;
  candidate chỉ liệt kê; deny tắt; người dùng tắt thắng; cache bản
  tốt cuối trong thư mục dữ liệu người dùng, ghi nguyên tử; lỗi
  mạng/kiểm chứng giữ bản cũ, không chặn app. Tôn trọng quyền
  mạng/cập nhật + chế độ chỉ xem như WS890 (chưa cấp quyền thì chưa
  tải — đo thật thấy `CATALOG_NOT_GRANTED`).
- Màn hình Nâng cao thêm mục "Dịch vụ AI miễn phí": dòng trạng thái
  chữ phổ thông "Danh mục dịch vụ: đã cập nhật lúc …", danh sách
  dịch vụ với trạng thái Đang bật/Đã tắt bởi bạn/Chỉ để xem/Đã
  chặn, nút Tắt dịch vụ này/Bật lại. Route `GET/POST
  /api/service-catalog` (refresh/toggle).

## Kiểm chứng

- Test đích `ws960-service-catalog.test.mjs` 8/8: cập nhật đúng áp
  dụng; sửa nội dung/chữ ký sai/không ký bị loại giữ bản cũ; hết
  hạn loại; hạ cấp loại; candidate không tự bật; PAID/cần thẻ/
  UNKNOWN dù enabled vẫn bị chặn; mất mạng giữ bản cũ; người dùng
  đã tắt không bị bật lại; ETag 304 + nhịp 6 giờ; quá cỡ/schema
  sai/trùng id bị loại.
- Đo thật trên máy Ethan với danh mục công khai đã ký: áp dụng
  version 1798331087, 9 dịch vụ bật (ai-horde-anonymous, edge-tts,
  gtts, jina-reader, kilo-anonymous, mymemory, open-meteo,
  ovh-anonymous, pollinations-image), 26 chỉ xem, 4 bị chặn; lần
  hai ETag trả 304 không tải lại. Hai lỗi thật lộ ra và đã sửa:
  mục candidate để `limits: null` và `card: null` (chưa rõ) — cho
  ghi trống, cổng cứng vẫn chỉ tự bật khi chắc chắn không cần thẻ.
- Monitor chạy thử từ worktree cổng riêng: `/bat-dau` có mục Dịch
  vụ AI miễn phí, `GET /api/service-catalog` trả trạng thái chữ phổ
  thông, POST refresh trước cấp quyền bị chặn đúng.
- Kiểm tra thay thế GitHub (Actions hết hạn mức): xem bản ghi PR —
  bản sao sạch đúng head, quét secret, Node 18 + 26 test:mvp, test
  đích.

## Còn mở

- Ký lại danh mục trước 2027-01-10 và nối bộ thu thập/ký tự động;
  quá hạn client giữ bản cũ, không tự bật thêm (an toàn, không hỏng).
- Mở công khai repo CAI: chờ Ethan quyết phần lịch sử/email.
- VieNeu: chặn phát hành provenance 33 giọng (giữ nguyên).
