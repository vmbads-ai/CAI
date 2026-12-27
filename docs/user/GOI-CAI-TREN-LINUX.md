# Gọi CAI trên Linux: biểu tượng, tiện ích, khay, phím tắt, tự khởi động

Việc này để làm gì: bạn gọi CAI nhanh như bấm một biểu tượng, không cần nhớ
địa chỉ. Mọi cách dưới đây đều chỉ mở trang CAI trên chính máy của bạn.
Tự khởi động và phím tắt **mặc định tắt**, chỉ bật khi bạn đồng ý, và tắt
lại được ngay. Việc và dữ liệu của bạn không bị đụng tới.

## Cách 1: Nút nổi Ê CAI (có sẵn)

Bạn cần làm: mở trang Bắt đầu của CAI, bấm nút tròn **Ê CAI** ở góc phải
dưới. Xong bạn sẽ thấy: ô nói để giao việc hiện ra, sẵn sàng nghe bạn.

## Cách 2: Tiện ích trình duyệt (không xin quyền nào)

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

## Cách 3: Biểu tượng ứng dụng

Bạn cần làm: mở danh sách ứng dụng của Linux, tìm **CAI — Trợ lý làm việc**,
bấm vào (ghim vào thanh dock nếu bạn thích). Xong bạn sẽ thấy: trình duyệt
mở trang Bắt đầu của CAI.

## Cách 4: Phím tắt Ctrl+Alt+C (bạn đồng ý mới cài)

Việc này để làm gì: đang ở ứng dụng nào cũng bấm **Ctrl+Alt+C** là gọi
được CAI. CAI không cướp phím tắt sẵn có của bạn: nếu phím này đang được
việc khác dùng, CAI dừng lại và báo bạn bằng lời thường. Gỡ phím tắt lúc
nào cũng được, phím tắt khác của bạn giữ nguyên.

## Cách 5: Biểu tượng khay hệ thống

Trên GNOME (môi trường của máy thử nghiệm), khay hệ thống không có sẵn:
biểu tượng khay chỉ hiện khi máy có tiện ích AppIndicator/KStatusNotifierItem.
Không có tiện ích đó thì bạn dùng biểu tượng ứng dụng, nút nổi Ê CAI hoặc
phím tắt Ctrl+Alt+C — vẫn gọi CAI nhanh như thường. Bấm biểu tượng khay
rồi chọn **Mở CAI** là trang Bắt đầu mở ra.

## Tự khởi động khi đăng nhập (mặc định tắt)

Việc này để làm gì: bật lên thì mỗi lần bạn đăng nhập máy, CAI tự mở sẵn.
Bạn cần làm: ở trang Bắt đầu, mục **Gọi CAI trên máy này**, bấm
**Bật tự khởi động**. Xong bạn sẽ thấy: dòng chữ báo tự khởi động đang bật.
Muốn tắt: bấm **Tắt tự khởi động** ở cùng mục. Tắt là CAI không tự mở nữa;
việc và dữ liệu của bạn giữ nguyên.

Nếu bị lỗi: bấm nút **Cần giúp đỡ** ở trang Bắt đầu, CAI hướng dẫn tiếp
từng bước. Đừng tự sửa file cấu hình bằng tay.
