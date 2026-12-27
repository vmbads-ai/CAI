# Hộp nhập key CAI (WS861/WS865)

Khi CAI cần key, ô nhập tự hiện lên trên máy để dán — không copy script,
không gõ lệnh, không dán key vào chat. Cần nhiều key thì một form hiện
đủ các ô cùng lúc, dán xong bấm **Lưu** một lần.

**Đường chính cho người thử beta kín là form trên trang Bắt đầu**
(`http://127.0.0.1:49380/bat-dau`, chạy trên máy người thử): ô ẩn chữ,
dán mỗi key vào đúng ô, bấm Lưu một lần. Hộp thoại desktop GNOME
(yad/zenity) bên dưới là **thử nghiệm/chưa kiểm chứng** trọn vòng trên
máy người thử; hộp thoại không hiện hoặc lỗi thì dùng form trang Bắt
đầu — đó là đường dự phòng chính thức của beta. Key lưu plain trong
file riêng quyền 0600, chưa mã hóa keyring (giới hạn và điều kiện beta
ghi trong `docs/user/BETA-KIN-2-NGUOI.md`).

## Cài một lần duy nhất

Chạy một lần trong Terminal của chính bạn:

```sh
sh /home/user/linux-setup/tools/cai-key/install-cai-key-agent.sh
```

Script cài mục tự khởi động `~/.config/autostart/cai-key-agent.desktop`
và chạy agent ngay. Từ đó mỗi lần đăng nhập agent tự chạy nền, rất nhẹ
(kiểm tra file yêu cầu mỗi giây, không mạng, không log key).

Muốn tắt: xóa file autostart trên rồi đăng nhập lại.

## Cách hoạt động

1. Muse/CAI chạy một trong hai dạng (qua SSH, user giới hạn):
   - Một key: `node tools/cai-key/cai-key-request.mjs <provider> --wait 600`
   - Nhiều key một form:
     `node tools/cai-key/cai-key-request.mjs langsearch duang serper firecrawl --wait 600`
     hoặc `--providers langsearch,duang,serper,firecrawl`. Tối đa 20
     provider, không trùng nhau.
   Lệnh chỉ ghi file yêu cầu `.cai-agy-bridge/key-request.json` (một key)
   hoặc `key-request-multi.json` (nhiều key) — không chứa key, hạn 15 phút.
2. Agent trong phiên đăng nhập của bạn thấy yêu cầu, bật một form ẩn chữ
   (yad, dự phòng zenity) có đủ ô cho từng provider: dán mỗi key vào đúng
   ô của nó, ô chưa có key thì để trống, bấm **Lưu** một lần
   (hoặc **Bỏ qua** để không lưu gì).
3. Mỗi key ghi thẳng vào `.cai-agy-bridge/<provider>.env` riêng, quyền
   600, cấp ACL đọc cho `muse-cai` để CAI dùng. Ô trống được ghi
   `skipped` trong file kết quả; file kết quả chỉ ghi trạng thái
   `saved/skipped/cancelled` từng provider, không bao giờ chứa key.
   Key không vào log, chat hay mạng.
4. Nếu agent chưa cài/chưa chạy, hoặc agent đang chạy bản cũ chưa hiểu
   form nhiều key: trang Bắt đầu (`http://127.0.0.1:49380/bat-dau`) tự
   hiện form dự phòng đủ các ô khi có yêu cầu đang chờ, gửi thẳng vào
   máy qua loopback, lưu cùng cách. Agent tự dùng bản mới từ lần đăng
   nhập kế tiếp.

Provider đã biết: voyage, alibaba, nvidia, plugsky, inferaft, xapikey,
claudemi, freellmapi, sambanova, tavily, cohere, exa, jina, langsearch,
serper, firecrawl. Provider tương lai chưa khai báo vẫn tự suy ra tên
hiển thị/biến môi trường/file env từ slug; chỉ cần thêm một dòng trong
`KEY_PROVIDERS` của `m0.5/project-control/product-key-entry.mjs` khi
muốn tên đẹp hoặc biến đặc biệt.
