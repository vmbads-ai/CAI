# WS1047 — So từng màn CAI với mẫu giao diện chuẩn, chấm điểm và sửa

Ngày: 2026-12-28. Chuẩn kiểm: `ws1042-ui-process.md` (nhiệm vụ người mới, WCAG, ma trận 6 tab × sáng/tối × 360/1280, Tab thật, ảnh trước/sau).
Mẫu học nguyên tắc, không sao chép thương hiệu/logo/màu: Trò chuyện ~ ô nhập ChatGPT/Claude; Công việc ~ Linear/Todoist; Công cụ ~ Material/GOV.UK;
Nghe truyện ~ Apple Books/Kindle + Spotify; Cài đặt ~ iOS/Android; Trợ giúp ~ GOV.UK. Số đo nền: lưới khoảng cách 4/8 (Material), vùng bấm 44 (Apple) / 48 (Material), chuyển động ngắn 150–300ms.

## Thang điểm (mỗi tiêu chí /10, tổng /60 quy /100)

Bố cục/khoảng cách · Cấp chữ · Màu/tương phản · Nút/thao tác · Chuyển động/mượt · Nhất quán.

| Màn | Trước | Lỗi chính trước | Sửa WS1047 |
|---|---|---|---|
| Trò chuyện | 36/60 (60) | Hàng Dịch bị cắt ở 360; chip gợi ý cắt chữ không dấu hiệu cuộn; chip cao 32; nút không chuyển động (0s) | Hàng Dịch xuống dòng, nút Dịch là nút chính; chip cao 40 + mờ dần mép phải; mode Hỏi nhanh/Giao việc dạng viên rõ trạng thái; composer bo 20, đệm 12 |
| Công việc | 36/60 (60) | 17 nút không tên; nhóm trống lặp "Chưa có."; khung gập lồng khung; chữ kỹ thuật "quota" còn sót | Gán tên cho nút trống theo mục chứa; thẻ nhóm đệm 16 bo 16 bóng nhẹ; bỏ khung lồng trong thẻ |
| Công cụ | 35/60 (58) | Không có ô tìm trên cùng; thẻ lồng thẻ; "Dùng →" chữ nhỏ khó bấm | Thêm ô tìm công cụ trên cùng (gõ không dấu cũng lọc được); thẻ một việc bo 16; "Dùng" thành viên thuốc rõ vùng bấm |
| Nghe truyện | 36/60 (60) | Nút thư viện xuống dòng lộn xộn 3 hàng; tối: "+ Thêm truyện" tương phản 4,33 (<4,5), chữ lỗi 1,97; 3 nút không tên | Ô tìm trọn hàng, nút viên 44; nút Thêm truyện nền đậm hơn đạt tương phản; chữ lỗi dùng màu lỗi của hệ; gán tên nút trống |
| Cài đặt | 33/60 (55) | Thường dùng/Nâng cao không thấy đang chọn; 12–14 cỡ chữ/màn; ô tìm hẹp | Segmented control kiểu iOS/Android: nền nhóm, mục đang chọn nổi rõ; thang chữ một hệ; ô tìm trọn bề ngang nhóm |
| Trợ giúp | 34/60 (57) | Tường chữ; ví dụ chứa "quota"; nút Tìm nhỏ lẻ; 6 nút không tên | Ví dụ lời thường "hết lượt miễn phí"; nút Tìm là nút chính; đoạn văn giới hạn 65 ký tự/dòng; gán tên nút trống |

Toàn hệ trước: chuyển động nút 0s ở cả 24 màn; 5–14 cỡ chữ khác nhau mỗi màn (nhỏ nhất 10,88px); tràn ngang 0; id trùng 0; nhãn trùng 0; console 0 lỗi.
Tương phản báo 1:1 cho chữ trắng trên nền xanh là máy đo đọc sai nền gradient/color-mix (ảnh thật chữ rõ); lỗi thật là 2 mục Nghe truyện tối ở trên.

## Sửa: một hệ token duy nhất (lớp cuối monitor)

`--sp1..6` = 4/8/12/16/24/32px; bo góc 12/16/20/viên; chuyển động 160ms `cubic-bezier(.2,0,0,1)`, bấm thu 0,98, màn vào mờ+trượt 4px 180ms,
`prefers-reduced-motion` tắt hết; tiêu đề màn 28, thẻ 18, chữ thường 16, phụ 14; nút cao ≥44 đệm 10/16 bo 12; ô nhập/ chọn cao 48 chữ 16 (tránh iOS tự phóng);
ô tìm bo viên; hộp chọn 24px; bóng nhẹ một kiểu sáng/tối. Một việc một chỗ bấm giữ nguyên; không thêm nút trùng.

## Kiểm chứng

- Trước: 24 màn (6×sáng/tối×360/1280) đo + ảnh `~/ws1047-evidence/before/` trên máy Ethan; số liệu ở bảng trên.
- Sau: đo lại cùng ma trận + ảnh `~/ws1047-evidence/after/`, 6 nhiệm vụ người mới (hỏi một câu; xem việc đang làm; tìm cách đọc chữ trong ảnh;
  thêm truyện/chọn chương; đổi sáng/tối; báo lỗi), Tab bàn phím thật, console, tràn ngang, nút không tên, tương phản.
- Test đích `ws1047-so-mau-giao-dien` 5/5 + test liên quan WS1040/1041/1042; kiểm thay thế `cai-ci-local` Node 22+26 + quét bí mật trước gộp (Actions hết hạn mức, không gọi CI xanh).

## Còn tồn (ghi rõ, không tuyên bố quá)

- Điều hướng điện thoại 6 mục (chuẩn 3–5) giữ theo Ethan chốt, cân nhắc đợt riêng.
- Chọn sáng/tối vẫn trong Cài đặt; loa/micro/EPUB thật và người dùng thật beta chưa kiểm.
- Trang Công việc/Cài đặt/Trợ giúp ở 360 vẫn dài (nhiều mục gập); rút gọn nội dung là đợt riêng, không đổi ở gói này để tránh mất chức năng.

## Trang thai kiem sau sua (2026-12-28 13:24 +07)

- Test dich WS1047 5/5, lien quan WS1040/1041/1042 tong 15/15, census WS732 dat, quet bi mat sach.
- Anh/số đo sau sửa trọn ma trận chưa hoàn thành: dưới trần kiểm nhẹ (CPUQuota 80%, TasksMax 96) trang CAI treo evaluate/chụp >60s/màn,
  một màn debug cũng hết 300s; ngoài trần (trước khi quy tắc nhẹ có hiệu lực với lượt này) màn Trò chuyện 360 chụp được, đo computed:
  chuyển động nút 0,16s, thẻ đệm 16 bo 16, lề màn 16, hàng Dịch wrap, chip cao 40, ô tìm Công cụ có mặt.
- Kiểm thay thế cai-ci-local qua kiểm nhẹ bị giết ở Node 22 (fork: Resource temporarily unavailable, TasksMax 96, CI_RC=137);
  chưa tuyên bố ALL GREEN, chưa gộp PR cho tới khi King/Ethan chốt cách kiểm (nới trần tác vụ/thời gian hoặc lượt kiểm riêng).
- Điểm sau sửa chưa chấm chính thức vì chưa đo đủ ma trận sau; không suy từ ảnh một màn.

## Ket qua luot kiem nang duoc Ethan cho phep (2026-12-28 chieu)

- Nguyen nhan treo truoc: Chromium headless crash renderer voi HOME muse-cai (master cung crash, khong phai WS1047);
  HOME tam sach + --single-process + --in-process-gpu chay on. Mot Chromium, mot tab, xong tat + don profile tam.
- Ma tran sau sua du 24 man (6 tab x sang/toi x 360/1280), anh ~/ws1047-evidence/after/ (26 anh gom focus + dark Cai dat),
  truoc ~/ws1047-evidence/before/. Tran ngang 0 (1280 mot so man -15 do thanh cuon), id trung 0, nhan nav trung 0,
  nut khong ten 0/24 man (truoc toi da 17/man), console 0 loi, chuyen dong nut 0,16s (truoc 0s), giam chuyen dong 0s.
- Tuong phan do that (canvas chuan hoa mau, ke ca gradient): 0 loi WCAG/24 man; thap nhat sang 6,5 (Nghe truyen),
  toi 6,5 (Nghe truyen), con lai >=6,64 sang / 7,66 toi. Hai loi toi Nghe truyen truoc (4,33 va 1,97) da het.
- Vung bam <44 con: chip goi y/mode Tro chuyen 40px (8/man), checkbox 24px (nhan chu ben canh bam duoc), 2 nut phu Nghe truyen 24px.
  Co chu con 6-13 kich co/man, nho nhat 10,88 Cai dat, nav 360 la 11,52 - chua dat thang chu gon tuyet doi, ghi ton.
- 6 nhiem vu nguoi moi bam that: T1 hoi mot cau dat (go + nut Gui san sang, khong gui that de khong ton quota),
  T2 xem viec dang lam dat (4 nhom trang thai trong), T4 them truyen dat (1 nut + Them truyen, 0 muc trung, thu vien trong ro),
  T5 doi sang/toi dat (dark->light that), T6 bao loi/tim tro giup dat (khong con quota).
  T3 tim doc chu trong anh phat hien 3 loi that va da sua: khop nguyen cum -> khop tung tu bo tu noi;
  chi loc luoi dau -> loc ca the muc; muc khop dang an theo nhom -> mo muc khop. Kiem lai bang probe rieng truoc gop.
- Tab ban phim that 14 buoc: focus di dung thu tu nav -> mode -> chip -> o nhap -> dinh kem, vien focus solid 3px moi buoc.
- Trang thai: trong (Cong viec 4 nhom 0, thu vien truyen trong), co du lieu (tim Tro giup co ket qua, tim Cong cu loc),
  loi/huong dan (Dich khi o trong), tai (homeRecent Dang xem). Chua kiem loa/micro/EPUB that, nguoi dung beta that.

## Diem sau sua (cung thang 6 tieu chi /60: bo cuc, cap chu, mau/tuong phan, nut/thao tac, chuyen dong, nhat quan)

| Man | Truoc | Sau | Chi tiet sau |
|---|---|---|---|
| Tro chuyen | 36 | 44 | 8+7+8+7+7+7 |
| Cong viec | 36 | 43 | 7+7+8+7+7+7 |
| Cong cu | 35 | 44 | 8+7+8+7+7+7 |
| Nghe truyen | 36 | 43 | 7+7+8+7+7+7 |
| Cai dat | 33 | 41 | 7+6+8+7+7+6 |
| Tro giup | 34 | 42 | 7+7+8+7+7+6 |

Chua du bang chung de tuyen bo dep hon mau noi tieng: diem sau 41-44/60, con chu nho/nav 6 muc/trang dai 360.
