# WS1030 — Nghe truyện: mục lục, tạm dừng, tắt điều khiển nổi, điều hướng

Ethan báo (2026-12-28): không chọn được mục lục; nhấn play chạy nhưng tạm dừng
thì dừng tiếng mà vẫn chạy; tắt điều khiển nổi vẫn còn tiếng; trong Đọc
truyện lại lạc vào mục Công cụ.

## Gốc lỗi đo được

1. Tạm dừng chỉ `ctx.suspend()` tắt tiếng, nhưng vòng đọc chờ bằng
   `setTimeout` theo thời gian thật nên vẫn nhảy đoạn, tải đoạn sau và xếp
   tiếng lên ctx đang treo. Giọng dự phòng (HTMLAudio rời DOM) không bị
   tạm dừng/dừng chút nào.
2. Tắt thanh nổi: `caiStoryCloseSession` chỉ dừng `st.sources` (không bao
   giờ được nạp) và đóng ctx; audio dự phòng rời DOM không bị dừng, vòng
   đọc vẫn chạy tiếp các đoạn sau.
3. Mục lục: chọn chương trong ô chọn không làm gì (phải bấm thêm nút),
   vùng chương/trang đọc vẫn ẩn sau khi phân vai, nút Mục lục không đưa
   về đúng màn Nghe truyện và không focus ô chọn.
4. Điều hướng: nút nav dựa vào listener cũ; gắn thẳng từng nút vào đúng
   màn để không lạc Công cụ.

## Sửa

- Một trạng thái player dùng chung `caiStoryPlayer` (idle/playing/paused +
  session) cho trang đọc, thanh nổi, phím Space/K, hẹn giờ ngủ, duck.
- Vòng đọc chờ theo đồng hồ ctx (tạm dừng = currentTime đứng yên = không
  nhảy đoạn), chờ khi paused giữa các đoạn, session cũ/abort thì dừng hẳn
  kể cả sau giọng dự phòng.
- `caiVieneuStop` dừng mọi nguồn: sources đã track, HTMLAudio dự phòng,
  speechSynthesis, ctx, abort fetch.
- Mục lục: chọn chương là nhảy tới chương (đang nghe/tạm dừng thì đọc từ
  chương đó), nút Mục lục về màn Nghe truyện, mở vùng chương, focus ô
  chọn; phân vai xong mở vùng chương/trang đọc và đồng bộ ô chọn.
- Nav: gắn thẳng Trò chuyện/Công việc/Nghe truyện/Cài đặt/Trợ giúp vào
  đúng màn.

## Kiểm chứng thật (Chromium headless, monitor cách ly HOME giả, truyện giả)

- Giọng chính giả lập PCM: play → idx chạy, biểu tượng trang/nổi cùng ⏸;
  tạm dừng ở trang 3,5 giây idx đứng yên, cùng ▶; nghe tiếp ở thanh nổi
  chạy tiếp; mục lục mở đúng, focus ô chọn, chọn chương 3 nhảy idx 32;
  tạm dừng ở thanh nổi 2,5 giây đứng yên; nghe tiếp ở trang chạy; tắt
  thanh nổi → idle, thanh ẩn, 3,5 giây idx đứng yên, ctx null. Màn luôn
  `screen-doc-truyen`, hash `#doc-truyen`.
- Giọng dự phòng WAV: play → htmlAudio chạy; tạm dừng → htmlAudio paused,
  idx đứng yên 3 giây; nghe tiếp chạy; tắt nổi → htmlAudio null, idx
  đứng yên 3,5 giây.
- Test đích ws1030 5/5; ws1015+ws1016+ws1007 28/28.

Chưa kiểm: loa thật/EPUB thật của Ethan (headless tắt tiếng, truyện giả).
