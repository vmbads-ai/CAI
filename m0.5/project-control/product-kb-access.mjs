// WS832 (HY-7/HY-12): tim tro giup KB khong dau/tu doi thuong + kiem tra
// de tiep can tinh (tuong phan WCAG, nhan aria). REUSE stripAccents cua
// product-onboarding, khong trung intake/governance, 0 paid, 0 token model.
// KB la du lieu tinh tren may: tim kiem khong gui gi ra mang.
import { stripAccents } from './product-onboarding.mjs';

// Moi muc: cau tra loi binh dan theo mau viec nay de lam gi -> ban can lam
// -> xong se thay -> neu bi loi, kem anh that Linux + mo ta thay the.
export const KB_ENTRIES = [
  { id: 'het-quota', title: 'Đã hết quota token thì làm gì',
    keywords: 'het quota luot dung het luot cho hoi phuc token dung an toan khong tru tien',
    answer: 'Việc này để làm gì: CAI dừng an toàn khi hết lượt dùng bộ não AI. Bạn cần làm: cứ chờ, đừng tắt máy; việc đã lưu tới bước xong gần nhất. Xong bạn sẽ thấy: quota hồi phục CAI tự làm tiếp nếu bạn cho phép chạy nền. Nếu bị lỗi: bấm Cần giúp đỡ; CAI không tự chuyển sang model trả tiền, không nạp tiền.',
    doc: 'docs/user/TRO-GIUP-MOT-CUA.md', image: 'images/09-het-quota-linux.png',
    alt: 'Ảnh thật Linux: việc mẫu an toàn của CAI tạm dừng vì hết quota, báo chờ lượt hồi phục và không chuyển sang model trả tiền' },
  { id: 'toi-bi-ket', title: 'Cần giúp đỡ, gửi báo lỗi đã che riêng tư',
    keywords: 'bi ket loi khong biet lam sao bao loi gui loi che mat khau chia khoa',
    answer: 'Việc này để làm gì: CAI chuẩn bị gói báo lỗi một bấm. Bạn cần làm: bấm nút Cần giúp đỡ ở trang Bắt đầu (hoặc Alt+S). Xong bạn sẽ thấy: trạng thái đã che mật khẩu/chìa khóa và cách sửa đúng màn hình bạn đang đứng. Nếu bị lỗi: cứ chờ, đừng tắt máy, trừ khi CAI nói khác.',
    doc: 'docs/user/TRO-GIUP-MOT-CUA.md', image: 'images/10-toi-bi-ket-linux.png',
    alt: 'Ảnh thật Linux: mục Khi bị kẹt trên trang Bắt đầu của CAI sau khi bấm Cần giúp đỡ, báo đã chuẩn bị gói báo lỗi che mật khẩu và chìa khóa' },
  { id: 'doi-ten', title: 'Đổi tên trợ lý và đổi câu gọi',
    keywords: 'doi ten tro ly cau goi e cai ok cai ten moi goi ten khac',
    answer: 'Việc này để làm gì: gọi trợ lý bằng tên bạn thích. Bạn cần làm: ở mục Nói để giao việc, gõ tên mới vào ô Tên trợ lý rồi bấm Đổi tên, nói thử. Xong bạn sẽ thấy: tên hiển thị và câu gọi đổi theo, không mất dữ liệu. Nếu bị lỗi: tên kỹ thuật/repo không đổi; thử tên ngắn dễ gọi như Mít, Bắp, Sóc.',
    doc: 'docs/user/BAT-DAU.md', image: 'images/01-bat-dau-linux.png',
    alt: 'Phần đầu trang Bắt đầu của CAI trên Linux với cấp quyền một lần và mục nói để giao việc' },
  { id: 'mat-mang', title: 'Mất mạng hoặc mất điện giữa việc',
    keywords: 'mat mang mat dien rot mang wifi ngat ket noi lam tiep viec do khoi phuc',
    answer: 'Việc này để làm gì: việc dở không mất khi mất mạng/điện. Bạn cần làm: có mạng/điện lại, mở CAI như thường. Xong bạn sẽ thấy: CAI làm tiếp đúng chỗ, không làm lại bước đã xong, không làm trùng việc. Nếu bị lỗi: trợ giúp và việc cũ vẫn xem được trên máy; bấm Cần giúp đỡ.',
    doc: 'docs/user/TRO-CHUYEN-VA-NHIEM-VU.md', image: 'images/04-viec-do-quyen-linux.png',
    alt: 'Mục Việc dở và quyền của bạn trên trang Bắt đầu của CAI trên Linux' },
  { id: 'hoan-tac', title: 'Hoàn tác việc vừa làm',
    keywords: 'hoan tac undo lam lai quay lai nhu cu huy viec vua lam khoi phuc nguyen trang',
    answer: 'Việc này để làm gì: đưa mọi thứ về nguyên trạng khi đổi ý. Bạn cần làm: bấm Hoàn tác ở mục việc đang làm (sắp xếp file, việc mẫu an toàn). Xong bạn sẽ thấy: file/việc trở lại như trước, có kiểm tra dấu vân tay nội dung. Nếu bị lỗi: bản sao lưu vẫn còn, bấm Cần giúp đỡ, đừng xóa thư mục sao lưu.',
    doc: 'docs/user/TRO-CHUYEN-VA-NHIEM-VU.md', image: 'images/05-sap-xep-web-linux.png',
    alt: 'Mục Sắp xếp file thật và nghiên cứu web trên trang Bắt đầu của CAI trên Linux, có nút Hoàn tác' },
  { id: 'tim-ket-qua-cu', title: 'Tìm lại kết quả việc hôm qua',
    keywords: 'tim lai ket qua viec cu hom qua lich su mo lai viec da xong',
    answer: 'Việc này để làm gì: mở lại kết quả và bằng chứng việc đã làm. Bạn cần làm: ở mục Lịch sử việc, gõ từ thường, không dấu cũng được, rồi bấm Tìm; bấm vào mục để mở. Xong bạn sẽ thấy: kết quả, bằng chứng và dấu vân tay. Nếu bị lỗi: bấm Xem tất cả; chưa có việc khớp thì giao việc tự do ở trên rồi quay lại.',
    doc: 'docs/user/TRO-CHUYEN-VA-NHIEM-VU.md', image: 'images/03-lich-su-linux.png',
    alt: 'Mục Lịch sử việc, tìm lại kết quả trên trang Bắt đầu của CAI trên Linux' },
  { id: 'cap-nhat-quay-lui', title: 'Cập nhật CAI và quay lui bản cũ',
    keywords: 'cap nhat update ban moi quay lui ban cu rollback nang cap loi sau cap nhat',
    answer: 'Việc này để làm gì: lên bản mới mà vẫn quay về được. Bạn cần làm: bản beta kín chưa có nút Cập nhật trong trang; ghi lại mã bản hiện tại, sao lưu thư mục dữ liệu, rồi làm từng bước trong hướng dẫn Cập nhật và quay lui (git pull khi thư mục chương trình sạch). Xong bạn sẽ thấy: việc mẫu chạy, lịch sử và dữ liệu giữ nguyên. Nếu bị lỗi: quay lui bằng mã bản đã ghi theo cùng hướng dẫn, dữ liệu không bị xóa.',
    doc: 'docs/user/CAI-DAT-VA-NANG-CAO.md', image: 'images/01-bat-dau-linux.png',
    alt: 'Phần đầu trang Bắt đầu của CAI trên Linux với cấp quyền một lần' },
  { id: 'go-cai-dat', title: 'Gỡ CAI mà giữ dữ liệu',
    keywords: 'go cai dat xoa cai uninstall bo cai giu du lieu cai lai',
    answer: 'Việc này để làm gì: gỡ chương trình nhưng không mất việc của bạn. Bạn cần làm: tắt tự khởi động, đóng CAI, chỉ xóa thư mục chương trình theo hướng dẫn Cập nhật và quay lui; thư mục Dữ liệu của tôi không tự bị xóa. Xong bạn sẽ thấy: cài lại CAI nhận lại dữ liệu cũ. Nếu bị lỗi: đừng xóa tay thư mục Dữ liệu của tôi, bấm Cần giúp đỡ trước.',
    doc: 'docs/user/CAI-DAT-VA-NANG-CAO.md', image: 'images/01-bat-dau-linux.png',
    alt: 'Phần đầu trang Bắt đầu của CAI trên Linux' },
  { id: 'chu-to-tuong-phan-nhe', title: 'Bật chữ to, tương phản cao và chế độ nhẹ',
    keywords: 'chu to chu nho tuong phan cao de nhin de bam che do nhe may yeu pin yeu phong to',
    answer: 'Việc này để làm gì: dễ nhìn, dễ bấm, nhẹ máy. Bạn cần làm: ở mục Dễ nhìn, dễ bấm, bấm Chữ to hơn (Alt++), tick Tương phản cao và Chế độ nhẹ cho máy yếu/pin yếu. Xong bạn sẽ thấy: chữ to rõ, CAI nhớ lựa chọn, một việc chạy một lúc. Nếu bị lỗi: bấm Chữ nhỏ lại (Alt+-) để về như cũ.',
    doc: 'docs/user/BAT-DAU.md', image: 'images/07-tro-giup-kb-linux.png',
    alt: 'Mục Tìm trợ giúp trên trang Bắt đầu của CAI trên Linux' },
  { id: 'tat-micro', title: 'Tắt micro và câu gọi, kiểm tra không còn nghe',
    keywords: 'tat micro cau goi nghe len dung nghe rieng tu wake e cai',
    answer: 'Việc này để làm gì: chắc chắn CAI không nghe khi bạn không muốn. Bạn cần làm: bấm Tắt micro nhanh ở mục Nói để giao việc và bỏ tick Bật gọi Ê CAI / OK CAI. Xong bạn sẽ thấy: đèn báo Đã tắt micro; câu gọi mặc định tắt, âm thanh trước câu gọi không gửi, không lưu. Nếu bị lỗi: thu hồi quyền micro trong Cài đặt, hiệu lực ngay.',
    doc: 'docs/user/BAT-DAU.md', image: 'images/01-bat-dau-linux.png',
    alt: 'Mục Nói để giao việc trên trang Bắt đầu của CAI trên Linux với nút micro lớn' },
  { id: 'giao-viec', title: 'Giao việc tự do cho CAI',
    keywords: 'giao viec viet viec nho lam tom tat soan thu tinh toan dich',
    answer: 'Việc này để làm gì: nhờ CAI làm việc bằng lời thường. Bạn cần làm: gõ việc vào ô Giao việc tự do rồi bấm Giao việc cho CAI; chỉ dữ liệu công khai hoặc đã lọc, không dán mật khẩu/chìa khóa. Xong bạn sẽ thấy: kết quả kèm bằng chứng kiểm chứng độc lập, lưu vào lịch sử. Nếu bị lỗi: hết quota CAI dừng an toàn và báo chờ hồi phục.',
    doc: 'docs/user/TRO-CHUYEN-VA-NHIEM-VU.md', image: 'images/02-giao-viec-linux.png',
    alt: 'Mục Giao việc tự do trên trang Bắt đầu của CAI trên Linux với ô viết việc và nút Giao việc cho CAI' },
  { id: 'sap-xep-file-web', title: 'Sắp xếp file và nghiên cứu web có nguồn',
    keywords: 'sap xep file thu muc downloads nghien cuu web nguon trich dan tai lieu lon xon',
    answer: 'Việc này để làm gì: dọn thư mục lộn xộn và tra cứu có nguồn kiểm lại được. Bạn cần làm: chọn thư mục của bạn, bấm Xem trước kế hoạch, ưng ý mới bấm Xác nhận sắp xếp; nghiên cứu thì viết câu hỏi và dán đường dẫn nguồn https công khai. Xong bạn sẽ thấy: file vào ngăn theo loại/tháng, có sao lưu và Hoàn tác; bản tóm tắt kèm trích dẫn, thời điểm tải, dấu vân tay. Nếu bị lỗi: file mật khẩu và lối tắt trỏ ra ngoài bị chặn để nguyên; mất mạng CAI báo rõ.',
    doc: 'docs/user/TRO-CHUYEN-VA-NHIEM-VU.md', image: 'images/05-sap-xep-web-linux.png',
    alt: 'Mục Sắp xếp file thật và nghiên cứu web trên trang Bắt đầu của CAI trên Linux' },
  { id: 'may-cham-day-dia', title: 'Máy chậm, ổ đĩa đầy, driver lỗi thì làm gì',
    keywords: 'may cham o dia day het cho driver loi tinh chinh don rac cap nhat cho dich vu loi',
    answer: 'Việc này để làm gì: CAI chẩn đoán máy chỉ đọc rồi đề xuất bằng lời thường. Bạn cần làm: ở mục Máy của tôi trên trang Bắt đầu, bấm Kiểm tra máy giúp tôi; muốn thử an toàn thì bấm Diễn tập tinh chỉnh an toàn trong thư mục giả. Xong bạn sẽ thấy: bộ nhớ, ổ đĩa, dịch vụ lỗi, cập nhật chờ và driver đang dùng, kèm đề xuất từng việc. Nếu bị lỗi: CAI không tự sửa máy thật, không tự cài driver; thay đổi thật chỉ làm khi bạn đồng ý từng việc, có sao lưu và Hoàn tác, driver chỉ lấy từ trang chính thức của hãng.',
    doc: 'docs/user/TRO-CHUYEN-VA-NHIEM-VU.md', image: 'images/01-bat-dau-linux.png',
    alt: 'Trang Bắt đầu của CAI trên Linux với mục Máy của tôi để kiểm tra máy an toàn' },
  { id: 'cai-windows', title: 'Cài CAI trên Windows',
    keywords: 'cai windows win11 opencode git node winget appdata npm cmd',
    answer: 'Việc này để làm gì: chạy CAI trên máy Windows như trên Linux. Bạn cần làm: cài OpenCode Desktop chính thức, Git từ git-scm.com và Node.js LTS từ nodejs.org, đóng mở lại PowerShell rồi làm theo hướng dẫn CAI trên Windows. Xong bạn sẽ thấy: trang Bắt đầu, giao việc mẫu và việc tự do bằng model miễn phí không chìa khóa; dữ liệu ở thư mục CAI trong AppData Local, cài đặt trong AppData Roaming. Nếu bị lỗi: gõ npm bị chặn thì dùng npm.cmd; kho CAI còn riêng tư nên người ngoài chưa tải được, bấm Cần giúp đỡ để xem cách sửa.',
    doc: 'docs/user/BAT-DAU.md', image: 'images/bat-dau-windows.png',
    alt: 'Trang Bắt đầu của CAI trên Windows 11 trong trình duyệt Edge, có màn hình cấp quyền một lần' },
  { id: 'loi-thuong-gap', title: 'Lỗi thường gặp, CAI chưa làm được thì làm gì',
    keywords: 'loi thuong gap chua lam duoc dung an toan thu lai chua thay thu muc',
    answer: 'Việc này để làm gì: gặp lỗi CAI dừng an toàn và nói rõ bằng lời thường, máy và file của bạn giữ nguyên. Bạn cần làm: đọc dòng báo lỗi, sửa đúng chỗ CAI chỉ (ví dụ kiểm tra lại đường dẫn thư mục) rồi thử lại; vẫn không được thì bấm Cần giúp đỡ. Xong bạn sẽ thấy: việc chạy tiếp hoặc gói báo lỗi đã che mật khẩu/chìa khóa để gửi hỗ trợ. Nếu bị lỗi: đừng tắt máy giữa chừng, đừng xóa thư mục sao lưu.',
    doc: 'docs/user/TRO-GIUP-MOT-CUA.md', image: 'images/08-loi-thuong-gap-linux.png',
    alt: 'Ảnh thật Linux: CAI báo chưa thấy thư mục khi sắp xếp file, hướng dẫn kiểm tra lại đường dẫn và file giữ nguyên' },
  { id: 'cai-linux', title: 'Cài đặt CAI trên Linux lần đầu',
    keywords: 'cai dat cai linux lan dau cai moi install setup bat dau su dung opencode',
    answer: 'Việc này để làm gì: cài CAI trên máy Linux và mở trang Bắt đầu lần đầu. Bạn cần làm: giải nén gói CAI đóng sẵn (file .tar.gz) vào thư mục của bạn, không cần Git (cách còn lại là tải kho công khai bằng Git); gói kèm OpenCode thì giải nén luôn phần OpenCode, gói không kèm thì cài OpenCode chính thức riêng; cần Node.js bản LTS (npm đi kèm). Mở CAI theo hướng dẫn trong gói, việc mẫu chạy bằng model miễn phí, không cần chìa khóa. Xong bạn sẽ thấy: màn hình cấp quyền một lần, nút việc mẫu và mục Tìm trợ giúp. Nếu bị lỗi: kiểm tra Node.js/npm và OpenCode đã có chưa, mở lại trang Bắt đầu, vẫn không được thì bấm Cần giúp đỡ.',
    doc: 'docs/user/BAT-DAU.md', image: 'images/01-bat-dau-linux.png',
    alt: 'Phần đầu trang Bắt đầu của CAI trên Linux: cấp quyền một lần, nút Đồng ý và mục Nói để giao việc với nút micro lớn' },
  { id: 'nhap-key', title: 'Nhập key chìa khóa nhà cung cấp',
    keywords: 'nhap key chia khoa api key nhieu key mot lan dan key hop nhap key provider',
    answer: 'Việc này để làm gì: thêm chìa khóa của nhà cung cấp bạn tự chọn, CAI mặc định không cần key. Bạn cần làm: chỉ nhập khi CAI hiện hộp nhập ẩn trên chính máy của bạn hoặc ô nhập key ở trang Bắt đầu; nhiều key nhập một lần trong một form, ô trống thì bỏ qua. Xong bạn sẽ thấy: CAI báo đã lưu từng nhà cung cấp, key lưu riêng trên máy, không hiện lại. Nếu bị lỗi: đừng dán key vào chat hay link lạ; key sai thì nhập lại qua hộp nhập, nghi lộ key thì thu hồi ở trang nhà cung cấp rồi tạo key mới.',
    doc: 'docs/user/BAT-DAU.md', image: 'images/07-tro-giup-kb-linux.png',
    alt: 'Mục Tìm trợ giúp trên trang Bắt đầu của CAI trên Linux, có ô gõ từ thường và nút Tìm trợ giúp' },
  { id: 'sao-luu', title: 'Sao lưu và khôi phục dữ liệu',
    keywords: 'sao luu backup khoi phuc du lieu ban sao chep phuc hoi restore',
    answer: 'Việc này để làm gì: giữ bản sao dữ liệu của bạn để khôi phục khi máy lỗi hoặc cập nhật hỏng. Bạn cần làm: sao lưu thư mục Dữ liệu của tôi trước khi cập nhật/quay lui, giữ bản sao ở nơi khác; khôi phục thì chép bản sao về đúng thư mục dữ liệu rồi mở lại CAI. Xong bạn sẽ thấy: lịch sử việc và dữ liệu trở lại, CAI kiểm tra dấu vân tay nội dung trước khi nhận bản khôi phục. Nếu bị lỗi: bản sao sai dấu vân tay sẽ bị từ chối toàn bộ, bản tốt hiện tại không bị ghi đè; bấm Cần giúp đỡ.',
    doc: 'docs/user/CAI-DAT-VA-NANG-CAO.md', image: 'images/15-cap-nhat-quay-lui-linux.png',
    alt: 'Mục Cập nhật và quay lui trên trang Bắt đầu của CAI trên Linux, kèm bước sao lưu dữ liệu trước khi cập nhật' },
  { id: 'khong-tim-thay', title: 'Không tìm thấy mục trợ giúp thì làm gì',
    keywords: 'khong tim thay muc tro giup chua tim thay tu khoa khac trang khong co',
    answer: 'Việc này để làm gì: tìm trợ giúp bằng từ thường, không dấu cũng được. Bạn cần làm: thử từ ngắn hơn như quota, mang, micro, hoan tac; hoặc mở trang Bắt đầu và bấm Cần giúp đỡ. Xong bạn sẽ thấy: mục trợ giúp khớp nhất kèm ảnh thật và cách làm từng bước. Nếu bị lỗi: CAI không đoán bừa mục không liên quan; cứ bấm Cần giúp đỡ, đừng gửi mật khẩu, mã OTP hay chìa khóa cho ai.',
    doc: 'docs/user/TRO-GIUP-MOT-CUA.md', image: 'images/11-khong-tim-thay-linux.png',
    alt: 'Ảnh thật Linux: mục Tìm trợ giúp của CAI báo chưa tìm thấy mục khớp và gợi ý thử từ ngắn hơn hoặc bấm Cần giúp đỡ' },
];

// 10 tinh huong do nguoi moi tim tro giup (kich ban 2026-12-24): cau go
// khong dau/tu doi thuong -> muc dung phai o vi tri dau (cong >=8/10).
export const KB_SCENARIOS = [
  { query: 'het quota thi lam gi cho bao lau', expect: 'het-quota' },
  { query: 'bi ket gui bao loi', expect: 'toi-bi-ket' },
  { query: 'doi ten tro ly', expect: 'doi-ten' },
  { query: 'mat mang giua viec lam tiep the nao', expect: 'mat-mang' },
  { query: 'hoan tac viec vua lam', expect: 'hoan-tac' },
  { query: 'tim lai ket qua hom qua', expect: 'tim-ket-qua-cu' },
  { query: 'cap nhat va quay lui ban cu', expect: 'cap-nhat-quay-lui' },
  { query: 'go cai dat giu du lieu', expect: 'go-cai-dat' },
  { query: 'bat chu to tuong phan cao che do nhe', expect: 'chu-to-tuong-phan-nhe' },
  { query: 'tat micro cau goi khong nghe nua', expect: 'tat-micro' },
  { query: 'may cham o dia day driver loi', expect: 'may-cham-day-dia' },
  { query: 'cai cai tren windows the nao', expect: 'cai-windows' },
  { query: 'loi thuong gap chua lam duoc thi sao', expect: 'loi-thuong-gap' },
  { query: 'khong tim thay muc tro giup', expect: 'khong-tim-thay' },
];

const SYNONYMS = {
  quota: ['luot', 'token'], luot: ['quota'], ket: ['loi'], loi: ['ket'],
  mang: ['wifi', 'internet'], wifi: ['mang'], xoa: ['go'], go: ['xoa'],
  undo: ['hoan', 'tac'], update: ['cap', 'nhat'], rollback: ['quay', 'lui'],
  micro: ['mic'], mic: ['micro'], khoi: ['phuc'], phuc: ['khoi'],
  key: ['chia', 'khoa'], backup: ['sao', 'luu'], restore: ['khoi', 'phuc'],
  install: ['cai', 'dat'],
};

const tokens = (t) => stripAccents(String(t ?? '')).toLowerCase()
  .replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(Boolean);

export function searchKb(query, limit = 3) {
  const q = tokens(query);
  if (!q.length) return { ok: false, reason: 'EMPTY_QUERY',
    notice: 'Bạn gõ vài từ thường, không dấu cũng được, ví dụ: het quota, bi ket, doi ten.', results: [] };
  const expanded = new Set(q);
  for (const t of q) for (const s of SYNONYMS[t] ?? []) expanded.add(s);
  const scored = KB_ENTRIES.map((e) => {
    const title = tokens(e.title); const kw = tokens(e.keywords); const body = tokens(e.answer);
    let score = 0;
    for (const t of expanded) {
      const w = q.includes(t) ? 1 : 0.5; // tu dong nghia nhe hon tu nguoi dung go
      if (title.includes(t)) score += 3 * w;
      if (kw.includes(t)) score += 2 * w;
      if (body.includes(t)) score += 1 * w;
      // go thieu/go sai cuoi tu: khop tien to dai >=4 ky tu, diem thap
      if (t.length >= 4 && ![...title, ...kw].includes(t)
        && [...title, ...kw].some((x) => x.startsWith(t) || t.startsWith(x))) score += 0.5 * w;
    }
    return { ...e, score: Math.round(score * 10) / 10 };
  // WS853 P1: khop mot tu trong than bai (diem <=1) la ngau nhien,
  // truoc day "nau com ngon" tra muc cai Windows. Chi giu diem >=2
  // (khop tieu de/tu khoa), con lai bao chua tim thay that long.
  }).filter((e) => e.score >= 2).sort((a, b) => b.score - a.score);
  const results = scored.slice(0, Math.max(1, limit));
  return { ok: results.length > 0, reason: results.length ? null : 'NO_MATCH',
    notice: results.length
      ? `Tìm thấy ${results.length} mục trợ giúp. Bấm vào mục đầu tiên nếu đúng việc bạn cần.`
      : 'Chưa tìm thấy mục khớp. Bạn thử từ ngắn hơn, ví dụ: quota, mang, micro; hoặc bấm Cần giúp đỡ.',
    results };
}

// Tuong phan WCAG 2.x: ti le mau chu/nen, AA chu thuong >= 4.5.
function luminance(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex).trim());
  if (!m) return null;
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export function contrastRatio(fg, bg) {
  const a = luminance(fg); const b = luminance(bg);
  if (a == null || b == null) return null;
  const [hi, lo] = a >= b ? [a, b] : [b, a];
  return Math.round(((hi + 0.05) / (lo + 0.05)) * 100) / 100;
}

// Kiem tra tinh HTML trang bat dau: nhan trinh doc man hinh, tieu de,
// vung thong bao, vong sang khi Tab, anh co mo ta thay the.
export function auditAccessibilityHtml(html) {
  const s = String(html ?? '');
  const issues = [];
  if (!/<html lang="vi">/.test(s)) issues.push('thieu lang=vi');
  if ((s.match(/<h1[\s>]/g) ?? []).length !== 1) issues.push('h1 khong dung mot');
  if (!/:focus-visible\{[^}]*outline/.test(s)) issues.push('thieu vong sang focus-visible');
  if (!/name="viewport"/.test(s)) issues.push('thieu viewport');
  const buttons = [...s.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)];
  for (const [, attrs, inner] of buttons) {
    const name = (attrs.match(/aria-label="([^"]+)"/)?.[1] ?? inner.replace(/<[^>]+>/g, '')).trim();
    if (!name) issues.push('nut khong ten doc duoc');
  }
  const labelFors = new Set([...s.matchAll(/<label for="([^"]+)"/g)].map((m) => m[1]));
  for (const [, attrs] of s.matchAll(/<(?:input|select|textarea)\b([^>]*)>/g)) {
    const id = attrs.match(/\bid="?([A-Za-z0-9_-]+)"?/)?.[1];
    const labelled = /aria-label="[^"]+"/.test(attrs) || (id && labelFors.has(id))
      || /type="?checkbox"?/.test(attrs); // checkbox boc trong <label> co chu
    if (!labelled) issues.push(`o nhap ${id ?? '?'} thieu nhan`);
  }
  for (const [, attrs] of s.matchAll(/<img\b([^>]*)>/g)) {
    if (!/alt="[^"]{8,}"/.test(attrs)) issues.push('anh thieu mo ta thay the');
  }
  const live = (s.match(/aria-live="polite"|role="status"/g) ?? []).length;
  if (live < 3) issues.push('thieu vung thong bao aria-live/role=status');
  return { ok: issues.length === 0, issues, buttons: buttons.length, liveRegions: live };
}
