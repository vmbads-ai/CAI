# WS1048 — Nghe truyện: thu gọn thư viện, bỏ điều khiển trùng, kéo đoạn trong chương, cài đặt riêng từng truyện

Ngày đo: 2026-12-28. Monitor cách ly HOME giả, Chromium thật trên máy Ethan qua
`cai-light-test` (một lượt, CPU 160%, RAM trần 1536M), truyện giả A 30 chương /
1741 đoạn và truyện giả B 3 chương / 64 đoạn. Tiếng phát bằng PCM giả lập
(speak-stream trả audio im lặng), chưa kiểm loa/micro/EPUB thật.

Lưu ý kiểm thử: Chromium trong `cai-light-test` (TasksMax 96) không dựng được
renderer với cờ mặc định (`pthread_create: Resource temporarily unavailable`,
zygote không fork được renderer) nên mọi evaluate treo. Thêm cờ nhẹ
`--no-zygote --in-process-gpu --disable-software-rasterizer
--disable-background-networking --disable-sync --disable-default-apps
--disable-component-update --disable-breakpad --no-crashpad` thì evaluate
2–3 ms. Đây là lỗi môi trường kiểm thử, không phải lỗi trang.

## Lỗi phát hiện trước sửa (đo thật, master 8644163df)

1. Mở truyện thư viện không thu gọn: cao 546px, lưới sách + tìm/thêm + mục
   Nghe tiếp đều hiện, không có nút mở/thu thư viện.
2. Bộ điều khiển trùng đầu trang hiện khi đang nghe: đủ 4 nút
   Tạm dừng/Nghe tiếp/Dừng đọc/Tốc độ (`vieneuPause/Resume/Stop/Speed`).
3. Thanh trượt kéo cả truyện: max 1740, nhãn "Kéo để tới gần đoạn muốn nghe",
   aria "Thanh trượt toàn sách"; kéo ở chương 3 xem trước nhảy về chương 1.
4. Lần đầu mở truyện mặc định Đọc + nghe, không phải Chỉ nghe.
5. Đổi tốc độ ở truyện A ghi cả mặc định chung (1,25) nên truyện B mới cũng
   1,25x; đổi bộ đọc ở A (donglao) làm B cũng donglao; giọng đổi ở A không
   giữ riêng được.
6. Phân vai truyện A (Người dẫn = duc-tri) rò sang truyện B mới.
7. Vòng lặp observer làm trang nghẽn: lớp WS1036 kéo vùng Thêm truyện trở lại
   sau Thư viện, lớp WS1041 lại xóa nó, hai MutationObserver đánh nhau mỗi
   khung hình; thêm nhiều chỗ gán `textContent` không đổi giá trị vẫn tạo
   mutation childList kích hoạt observer qua rAF. Kèm bọc `onclick` chồng
   lên nhau mỗi lần fix chạy.

## Đã sửa

- Mở truyện: thư viện thu gọn còn hàng "📚 Thư viện / Mở thư viện ▸"
  (cao 72px), ẩn lưới/tìm/thêm/Nghe tiếp; bấm mở lại/thu gọn được, giữ nguyên
  chữ tìm và sắp xếp; đóng/dừng hẳn thì thư viện hiện lại; mở truyện khác
  thì tự thu gọn lại.
- Bỏ bộ điều khiển trùng đầu trang (`#vieneuReadBar` ẩn, giữ DOM nội bộ cho
  hẹn giờ ngủ/thanh nổi); bộ chính duy nhất ở trang đọc: đoạn trước /
  phát-tạm dừng / đoạn sau / dừng (nút ⏹ mới) / tốc độ. Đóng thanh nổi vẫn
  dừng hẳn như cũ.
- Thanh trượt theo đoạn trong chương hiện tại: nhãn "Kéo tới đoạn trong
  chương N", kéo chỉ xem trước "Chương N · đoạn a/b trong chương · …",
  thả mới nhảy/phát; chọn chương bằng mục lục riêng.
- Lần đầu mở truyện: Chỉ nghe + chương 1. Bản cũ tự lưu "read" dù chưa chọn
  nên đổi mặc định một lần; sau đó lựa chọn của người dùng được giữ.
  Đánh đổi: ai từng cố ý chọn Đọc + nghe trước WS1048 sẽ bị đổi sang Chỉ
  nghe một lần.
- Cài đặt: mặc định chung `cai-story-defaults` (tốc độ/giọng miền/giới
  tính/bộ đọc/chế độ) áp cho truyện mới; đổi trong một truyện ghi riêng
  `cai-story-overrides` theo truyện, không đổi mặc định chung; đổi ở Cài đặt
  thì cập nhật mặc định chung. Vị trí và phân vai lưu riêng từng truyện ở
  máy chủ; truyện mới không kế thừa phân vai truyện trước.
- Phá vòng lặp observer: WS1036 không kéo vùng Thêm truyện lại khi đã có
  "Cách thêm khác" của WS1041; không gán `textContent`/class lặp lại khi
  giá trị không đổi; không bọc `onclick` chồng nhau.

## Kiểm thành công sau sửa (đo thật)

Màn kiểm thật: Nghe truyện desktop 1280 sáng + tối, 360 chỉ kiểm không vỡ
(Ethan bỏ tối ưu điện thoại), thư viện mở/thu, kéo đoạn trong chương,
điều khiển phát/tạm dừng/dừng/tốc độ, cài đặt 2 truyện A/B.

- Mở A lần đầu: Chỉ nghe, chương 1, đoạn 0/1741; thư viện cao 72px,
  lưới/tìm/Nghe tiếp ẩn, nút "Mở thư viện ▸" hiện; điều khiển trùng 0;
  thanh trượt max 58, nhãn "Kéo tới đoạn trong chương 1"; tràn ngang
  1280: -15, 360: 0; console lỗi 0. Thêm truyện A xong trong ~2,0 giây.
- Thư viện: mở lại hiện lưới, thu gọn ẩn lưới, mở lại giữ chữ tìm "giả A".
- Chọn chương 3 bằng mục lục (đoạn 117), kéo thanh tới đoạn 10/58 trong
  chương: xem trước đúng đoạn, chưa phát khi đang kéo; thả mới phát từ
  đoạn 126.
- Phát: trạng thái playing, điều khiển trùng khi đang nghe 0; tạm dừng
  paused; tốc độ 1x → 1,25x chỉ ghi riêng truyện A, mặc định chung vẫn 1.
- Đổi riêng A: Đọc + nghe, giọng bac, bộ đọc donglao, phân vai Người dẫn
  duc-tri. Mở B mới: Chỉ nghe, chương 1, tốc độ 1x, giọng nam (mặc định
  chung), bộ đọc vivut, phân vai trống — không rò cài đặt/phân vai của A.
- Mở lại A: giữ vị trí chương 3 đoạn 117, Đọc + nghe, 1,25x, giọng bac,
  bộ đọc donglao, phân vai duc-tri; thư viện tự thu gọn lại.
- Dừng bằng nút ⏹: idle, đóng truyện, thư viện hiện lại (lưới cao ~355px).
- Tối 1280: thư viện thu gọn và trang đọc đọc rõ, không vỡ bố cục.
  Ảnh trước/sau: `ws1048-evidence/before|after` trong workspace điều phối
  (before/after 1280 mở truyện A, 360, tối, sau dừng).

## Tồn

- Chưa kiểm loa/micro thật, EPUB thật của Ethan, điện thoại thật (Ethan đã
  bỏ tối ưu điện thoại; 360 chỉ kiểm không vỡ, hàng điều khiển ở 360 còn
  sát mép hai bên).
- Tiếng trong kiểm thử là PCM giả lập; chất lượng giọng thật chưa đo.
- Các lớp fix giao diện cũ vẫn còn nhiều MutationObserver; WS1048 chỉ phá
  vòng lặp đã đo được, chưa gộp/bỏ các lớp cũ.
