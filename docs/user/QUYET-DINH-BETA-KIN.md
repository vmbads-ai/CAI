# Ethan quyết 4 việc để mở beta kín Linux (1 trang)

Ngày 2026-12-25 (WS846, cập nhật WS851). CAI đã đạt cổng beta Linux
6/6 khi tự đo, quét repo không thấy secret thật. Việc 1 Ethan đã chốt:
**giấy phép mở, free, tự do phi thương mại — PolyForm Noncommercial 1.0.0; kinh doanh phải xin phép Ethan** (WS851). Ba việc còn lại
là quyền của Ethan, CAI không tự chốt.

![Ảnh thật Linux: mục cấp quyền Cho phép CAI làm việc giúp bạn trên trang Bắt đầu với ba nút Đồng ý, Chỉ xem không sửa và Thu hồi quyền](images/21-quyet-dinh-beta-linux.png)

*Ảnh thật trên Linux: người thử tự quyết bằng ba nút Đồng ý / Chỉ xem, không sửa / Thu hồi quyền — chưa bấm gì thì CAI chưa sửa gì.*

## 1. Giấy phép gốc (LICENSE) — ĐÃ CHỐT PolyForm Noncommercial 1.0.0 (WS851)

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

## 2. Repo public hay chỉ mời (invite)?

Repo đang private: người chưa được mời không clone được (đã đo WS846).
Lưu ý: repo chứa 1.166 file báo cáo lịch sử, đường dẫn máy Ethan trong
363 file và địa chỉ mạng nội bộ trong tài liệu cũ — mở public là lộ hết
lịch sử đó, không thu hồi được.

- **Invite (khuyến nghị cho beta kín):** mời từng tài khoản tin cậy,
  thu hồi được, lịch sử nội bộ không lộ.
- **Public:** ai cũng xem/clone được; chỉ nên làm sau khi chọn LICENSE
  và rà soát/cắt lịch sử báo cáo (việc riêng, cần Ethan duyệt).

## 3. Gắn tag `stable`?

Tag `stable` là mốc "bản ổn định chính thức" để người dùng clone đúng
bản và nâng cấp theo mốc. Chưa có tag nào. Khuyến nghị: **chưa gắn**
cho tới khi 2–5 người thử đầu cài/dùng thật không lỗi chặn; lúc đó gắn
`stable` lên đúng commit đã qua beta. Gắn sớm thì người dùng kẹt ở bản
chưa qua người thật kiểm chứng.

## 4. Xác nhận WS831 (chạy mã CAI trong container)?

WS831 là việc chạy mã CAI trong container (hộp cách ly) để kiểm thử an
toàn hơn; đang chờ Ethan xác nhận, đội CAI chưa đụng vào. Khuyến nghị:
**đồng ý** — cách ly tốt hơn cho kiểm thử, không ảnh hưởng máy thật,
không tốn tiền. Nếu chưa muốn, CAI tiếp tục kiểm thử cách ly hiện tại.

## Sau khi Ethan chọn

CAI đã thêm LICENSE PolyForm Noncommercial 1.0.0 (WS851). Phần còn lại: mời người
thử (nếu invite), gắn tag khi đủ điều kiện, chạy WS831 nếu đồng ý, và
báo lại bằng chứng từng bước. Chưa chọn thì beta kín chưa mở, CAI vẫn
tiếp tục việc khác không chờ.
