# Tiện ích trình duyệt CAI (bản thử)

Bấm biểu tượng **Ê CAI** trên thanh công cụ là mở trang Bắt đầu của CAI
trên chính máy của bạn (`http://127.0.0.1:49380/bat-dau`).

## Quyền: tối thiểu bằng không

- Không xin quyền nào (`permissions: []`, `host_permissions: []`).
- Không đọc nội dung trang web, không đọc cookie, không theo dõi.
- Không gửi dữ liệu ra mạng, không lưu gì. Chỉ mở một trang trên máy bạn.
- CAI chưa chạy thì trang sẽ báo không kết nối được; hãy mở CAI trước.

## Cài thử (Chrome / Edge / Brave)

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
    Xong bạn sẽ thấy: trang Bắt đầu của CAI mở ra.
```

Firefox: mở `about:debugging` → "This Firefox" → "Load Temporary Add-on"
→ chọn `manifest.json` trong thư mục này (bản thử tạm thời, đóng trình
duyệt là gỡ). Bản phát hành qua cửa hàng tiện ích chờ quyết định phát hành.

Nếu bị lỗi: kiểm tra CAI đang chạy (mở thử địa chỉ trên), rồi tải lại
tiện ích ở trang tiện ích. Gỡ tiện ích bất cứ lúc nào ở cùng trang đó;
việc và dữ liệu của bạn không bị đụng tới.
