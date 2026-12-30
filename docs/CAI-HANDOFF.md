# CAI — Bản bàn giao cho AI làm tiếp (handoff snapshot)

> Mục đích: khi AI hiện tại hết token/quota hoặc đổi phiên chat, AI khác đọc file
> này là làm tiếp được ngay, không cần lịch sử chat. File này KHÔNG chứa key,
> secret, token, cookie, mật khẩu hay dữ liệu riêng tư. Key provider chỉ nằm
> local trên máy Owner, không bao giờ vào Git.
>
> Cập nhật định kỳ: mỗi mốc lớn, mỗi lượt tự vận hành theo giờ, và trước khi
> dự kiến hết quota — chạy `node scripts/cai-handoff-snapshot.mjs` để làm mới
> khối trạng thái động, sửa tay các mục còn lại nếu đổi, quét secret, commit và
> push nhánh `cai/wsNNN-...` lên GitHub; gom PR theo quy tắc gom PR ở dưới.
> Bản mới nhất luôn ở nhánh chờ gom mới nhất nếu chưa vào `master`.

<!-- CAI-HANDOFF-DYNAMIC:START -->
- Ảnh chụp lúc: 2026-12-30 11:58 +07 (Asia/Ho_Chi_Minh)
- Master: `2743d499c` (Merge pull request #304 from vmbads-ai/cai/ws1080-monitor-heap-guard)
- Nhánh `cai/*` trên origin (12 nhánh mới nhất):
  - `cai/ws1080-monitor-heap-guard edbcf97f5`
  - `cai/ws1076-expiry-check cd923a87f`
  - `cai/ws1075-handoff-refresh aae442b41`
  - `cai/ws1074-catalog-expiry 6cc2e7905`
  - `cai/ws1073-psl-expiry 196b3463a`
  - `cai/ws1072-beta-freeze-noreply c2cd275ef`
  - `cai/ws1071-public-suffix ce570362f`
  - `cai/ws1070-monitor-pss 1fd6f9869`
  - `cai/ws1069-handoff d63a51781`
  - `cai/ws1068-quota-login-drill d60ec3b04`
  - `cai/ws1067-handoff 24f550af2`
  - `cai/ws1066b-defer-prewarm a352069dc`
<!-- CAI-HANDOFF-DYNAMIC:END -->

## Trạng thái hiện tại (2026-12-30 11:56 +07; đo lại trước khi tin)

- Master riêng tư `2743d499c` (PR #304, WS1080); master công khai
  `8ba5766d8` (PR #69). Đo 11:56 ngày 30/12: 0 PR mở kho riêng tư,
  monitor chính cổng 49380 `/bat-dau` 200 chạy từ 11:17 ngày 30/12
  (sau khi áp WS1080), NRestarts=0 sau 39 phút dùng thật, cây đang
  chạy sạch đúng master riêng tư. Máy Owner khởi động lại 09:37
  ngày 30/12 sau treo driver Wi-Fi Broadcom; Tailscale/SSH tự chạy
  sau khởi động lại đã kiểm chứng thật. GitHub Actions hết hạn mức
  nên kiểm thay thế trên máy Owner đúng head, không tuyên bố CI
  GitHub xanh.
- WS1061–WS1074 đã gộp: tự đăng nhập khi Owner vắng mặt (WS1061):
  Google → email+mã (thư ≤15 phút, đúng miền) → mật khẩu đã lưu (24 ký tự
  riêng từng trang, kho khóa hệ điều hành) → ví SIWE chỉ trang Owner cho
  phép (mặc định trống), chặn chuyển tiền/duyệt/permit/gas/eth_sign, dừng
  chờ Owner khi giấy tờ/thẻ/mã điện thoại/ký văn bản/CAPTCHA/việc lạ;
  quy trình kiểm thử trên máy thật `docs/CAI-TEST-PROCESS.md` +
  `scripts/cai-real-test.mjs` và sửa mở sách rất lớn (WS1060/1062); bản
  bàn giao này (WS1063, gộp cùng WS1064); hộp thư riêng cho đăng ký
  (WS1064): IMAP chỉ đọc, mật khẩu chỉ nằm kho khóa hệ điều hành
  (fail-closed, không file/log), chỉ lấy mã/link kích hoạt thư ≤15 phút
  đúng miền gửi, hiện `configured=false` chờ Owner cấu hình; adapter
  trình duyệt đăng nhập (WS1065): CDP qua pipe không mở cổng TCP, hồ sơ
  trình duyệt riêng của CAI (không đọc hồ sơ/kho mật khẩu cá nhân), mật
  khẩu chỉ từ kho khóa hệ điều hành và kiểm miền ngay trước khi điền,
  Google chỉ chọn tài khoản đã đăng nhập sẵn trong hồ sơ CAI, email+mã
  qua WS1064, ví SIWE trang cho phép, màn Nâng cao có tab Tự đăng nhập
  (không ô mật khẩu trong monitor); monitor tự khởi động lại khi rảnh
  (WS1066/1066b): chỉ nơi có bộ giám sát (systemd/Docker) mới bật, rảnh
  2 giờ tự thoát mã 75 để bộ giám sát dựng lại, chặn khi đang có yêu
  cầu/job nhập truyện/việc đang chạy, hoãn nạp sẵn (prewarm) tới yêu
  cầu đầu tiên; bản bàn giao làm mới (WS1067); diễn tập cạn quota + lỗi
  tự đăng nhập/kho khóa bằng dữ liệu giả (WS1068, không đốt quota thật,
  không đọc key/kho thật): sửa 9 lỗi — hàng chi phí FREE>GIFTED>TRIAL
  là cổng cứng (học chỉ trong cùng hàng), hết quota hiện đúng mẫu câu
  chờ hồi phục, phản hồi hỏng chuyển nguồn free kế, kho file hỏng
  fail-closed giữ nguyên file cũ, sổ đăng nhập chỉ giữ trường trong
  danh sách trắng + mã băm, miền gửi khớp theo miền đăng ký (kể cả hậu
  tố nhiều phần như co.uk/com.vn), mã/link một lần dùng lại bị chặn
  kèm hướng xin mã mới, lỗi hộp thư giữ đúng lý do + đường phục hồi,
  sai mật khẩu không còn báo đã đăng nhập (chi tiết
  `docs/WS1068-EVIDENCE.md`); bản bàn giao + đóng lại beta sạch
  (WS1069); giảm RAM monitor sau dùng (WS1070): `--optimize-for-size`
  mọi đường mở monitor + dọn bộ nhớ khi rảnh 1 phút, cách ly sau dùng
  47.833→43.675 kB, monitor chính vẫn >50 MB với dữ liệu thật; hậu tố
  miền công cộng đầy đủ (WS1071): Mozilla Public Suffix List chính
  thức bản 2026-12-23 (10.637 luật gồm ICANN+PRIVATE, MPL-2.0) nén
  gọn ~64 KB nạp lười ngoại tuyến, áp cho miền đăng ký/mã email/link
  kích hoạt/miền con/validate đăng nhập, trang là hậu tố trần
  (github.io, co.uk) bị dừng fail-closed, cập nhật bằng
  `scripts/cai-update-public-suffix.mjs` (chi tiết
  `docs/WS1071-EVIDENCE.md`); sửa đóng gói beta (WS1072): email hệ
  thống noreply/no-reply/do-not-reply và miền mẫu example ở mọi vị
  trí không còn bị quét riêng tư chặn nhầm, email cá nhân thật vẫn
  bị chặn; canh hạn PSL (WS1073): mở rộng chính script cập nhật
  PSL với `--check` không mạng (lệnh `npm run cai:psl-check`), tuổi
  bản PSL tính từ ngày bản trong metadata, hạn 90 ngày (PSL đổi
  thường xuyên, quá cũ xếp sai miền đăng ký), còn ≤14 ngày cảnh báo
  sớm `PSL_WARN`, quá hạn `PSL_STALE` mã thoát 1 kèm lệnh cập nhật,
  metadata thiếu/hỏng `PSL_META_INVALID` mã thoát 2 fail-closed
  (chi tiết `docs/WS1073-EVIDENCE.md`); canh hạn catalog ký
  (WS1074): `npm run cai:catalog-check` chỉ đọc không ký lại, còn
  hạn `CATALOG_OK` mã 0, sắp hết ≤14 ngày mã 1, hỏng/không tải
  được `CATALOG_INVALID`/`FETCH_FAIL` mã 2, quá hạn
  `CATALOG_EXPIRED` mã 3 fail-closed, kiểm ngoại tuyến bằng
  `--file`/`--now` (chi tiết `docs/WS1074-EVIDENCE.md`); bản bàn
  giao làm mới (WS1075); một lệnh canh hạn gộp `npm run cai:expiry-check`
  (WS1076): gộp canh PSL + catalog, mã xấu nhất thắng fail-closed,
  không ghi file/ký lại (chi tiết `docs/WS1076-EVIDENCE.md`); bộ hẹn giờ
  hằng ngày trên máy Owner chuyển sang lệnh gộp, bỏ ngưỡng cũ 3 ngày
  (WS1077, vận hành máy, sao lưu unit `.bak-ws1077` để quay lui);
  kiểm sức khỏe không reset đồng hồ rảnh monitor (WS1078): GET/HEAD
  không phải trình duyệt hoặc header `x-cai-health-check: 1` không
  tính là người dùng đang dùng, POST và trình duyệt thật vẫn tính,
  để tự khởi động lại khi rảnh 2 giờ (WS1066) thật sự kích hoạt
  (chi tiết `docs/WS1078-EVIDENCE.md`); bản bàn giao làm mới + đóng
  lại beta sạch (WS1079, PR #303/#68); canh áp lực heap monitor
  (WS1080, PR #304/#69): monitor từng sập hết bộ nhớ heap 64 MB lúc
  10:28 ngày 30/12 vì trang tự gọi lại liên tục không bao giờ rảnh
  để dọn cache — nay heap ≥72% trần thì dọn cache+GC ngay cả khi
  đang dùng (tối đa 1 lần/phút), đã dọn vẫn ≥85% và không có yêu
  cầu/việc đang chạy thì thoát êm mã 75 cho bộ giám sát dựng lại,
  tắt bằng `CAI_MONITOR_HEAP_GUARD=0` (chi tiết
  `docs/WS1080-EVIDENCE.md`).
- Kiểm chứng gần nhất: WS1080 cụm WS1055/1058/1066/1078/1080 đạt
  14/14 riêng qua cai-light-test; full test:mvp qua cai-light-test
  2045 test/1925 đạt/119 bỏ qua/1 lỗi chập chờn thời gian WS716
  (chạy lại riêng 8 đạt/0 lỗi); census riêng 1188/công khai 1178.
  Monitor sau WS1080 chạy 39 phút dùng thật NRestarts=0, bộ nhớ
  hiện tại ~24,7 MB (đo 11:56 ngày 30/12). Catalog ký thật còn 42
  ngày `CATALOG_OK`, PSL tuổi 7/90 `PSL_OK`, `EXPIRY_OK`.
  Node tối thiểu 22; workflow file còn ghi [18,26] chờ Owner cấp quyền
  `workflow` cho `gh` (`gh auth refresh -s workflow`).
- Gói beta sạch mới nhất đóng từ master `2743d499c`
  (`~/cai-beta-20261230-2743d499c`, 6.058.922 byte, SHA256
  `830f6ca8bf355ccf30ae3129d762acf2cd1958cae13537fb102afebc8e353f19`,
  tracked 1179 loại 9 riêng tư, SHA256SUMS OK 6/6, tar 1259 mục 0
  file riêng tư/env thật/pem/key/keystore, kiểm giải nén HOME sạch
  ws888+ws1020+ws995 đạt 14/14 qua cai-light-test; gói cũ 05e167815
  đã đánh dấu KHÔNG-GỬI-GÓI-CŨ). Chưa mời/gửi ai, chưa release.
  Beta chỉ gồm Muse + CAI trên máy người dùng; đóng lại khi gom
  thêm thay đổi hoặc trước khi gửi theo quy trình WS1020.
- PSS monitor: 45.899 kB đo 03:01 ngày 30/12 (đạt mục tiêu
  <50 MB); rảnh đủ 2 giờ monitor tự khởi động lại về mức nhẹ
  (WS1066/1066b) và kiểm sức khỏe không reset đồng hồ rảnh
  (WS1078). Sau dùng vẫn có thể >50 MB, không tuyên bố đạt mọi lúc;
  canh heap WS1080 chặn sập hết bộ nhớ khi dùng liên tục.
- Catalog free-provider ký Ed25519, hết hạn 2027-02-10, ký lại trước
  2027-02-07; client tự cập nhật khi mở + mỗi 6 giờ. Chạy định kỳ
  `npm run cai:expiry-check` (WS1076 gộp cả hai, mã xấu nhất thắng);
  mã 1/3 hoặc PSL_WARN/PSL_STALE thì xử lý trước hạn.
- Owner chốt 2026-12-29: bỏ dùng CAI bằng điện thoại khỏi phạm vi bản
  này (không tối ưu/kiểm thử điện thoại/LAN/QR), tập trung máy tính
  Linux. Bản Rust viết lại toàn bộ chỉ là ứng viên song song khi còn
  token, chỉ thay Node khi đủ chức năng/an toàn/nhẹ hơn có số đo/quay
  lui được. TinyASR mới chỉ thử cô lập, giấy phép GPL-3, chưa gắn vào
  CAI — không gắn khi chưa xét giấy phép/đóng gói riêng.
- Còn tồn thật: Owner tạo hộp thư đăng ký riêng + nhập mật khẩu vào kho
  khóa 1 lần (WS1064), mở trình duyệt CAI đăng nhập Google 1 lần nếu
  dùng Google (WS1065), chưa có mật khẩu trang thật/hộp thư đăng ký
  thật trong kho Owner, phiên đồ họa thật chưa đo từ user hẹp, PSL
  bản 2026-12-23 đã có canh hạn 90 ngày (WS1073) — chạy
  `npm run cai:psl-check` định kỳ, thấy `PSL_STALE` thì chạy script
  cập nhật PSL rồi kiểm lại,
  loa/micro/EPUB thật của Owner, người dùng beta thật, ký lại catalog
  trước 2027-02-07, quyền `workflow` của `gh`.
  Mục 7 là lịch sử/hàng đợi cũ, đối chiếu với mục này trước khi tin.

## 1. CAI là gì, phạm vi bản hiện tại

- CAI là hệ điều phối AI local/offline phi thương mại của Owner (Ethan),
  Node.js, repo công khai `vmbads-ai/CAI` (bản sạch) + repo riêng tư
  `vmbads-ai/CAI-private-archive` (lịch sử đầy đủ), workspace trên máy Owner là
  `linux-setup`. Mục tiêu: hệ tự vận hành, dùng được thật, không trả phí.
- Bản hiện tại: **một máy, Linux trước**. Windows thật/macOS sạch, truyền dữ
  liệu giữa các máy (D2), phê duyệt WebAuthn, nhiều máy/nhiều người/hosted là
  bản sau — không tính vào bản này, không chặn Linux beta.
- Giấy phép: PolyForm Noncommercial License 1.0.0 (free phi thương mại;
  kinh doanh phải xin phép Owner bằng văn bản). Repo công khai đã mở
  (2026-12-27); chưa release/tag `stable` — cần Owner quyết riêng.
- Phần trăm (giữ tách riêng, không tự nâng khi chưa có người thử thật):
  lõi đã làm 91–92%, lõi đã kiểm chứng 90–92%, lớp sản phẩm ~88% (85–90%).
- Beta kín Linux: gói sạch đóng từ master mới nhất (xem mục Trạng
  thái hiện tại), chưa mời/gửi ai; đóng băng lại ở master mới nhất
  trước khi mời, không mở rộng cho người lạ khi Owner chưa quyết.

## 2. Cách AI mới bắt đầu (đọc theo thứ tự)

1. File này (`docs/CAI-HANDOFF.md`).
2. `AGENTS.md` trong repo (chỉ thông tin dự án CAI).
3. Evidence mới nhất trong `docs/WS*-EVIDENCE.md` (số WS lớn nhất).
4. Đo lại trạng thái động trước khi báo cáo/làm: `git status`, `git log -5`,
   nhánh chờ gom, PR mở, CI, monitor. Không tin số cũ trong file này.
5. Chọn phần việc actionable ưu tiên cao nhất còn mở (mục 7), làm đến
   evidence, xong tự lấy việc kế tiếp, không chờ lịch.

## 3. Ủy quyền và giới hạn cứng

- Owner cho AI tự quyết kỹ thuật/vận hành CAI và máy trong phạm vi an toàn:
  nghiên cứu, sửa code/test/docs, commit, push/pull, tự chấp nhận và merge
  mọi PR CAI khi cổng đạt (không hỏi Owner chấp nhận PR), tự cập nhật
  dependency khi test đạt, tự lập lịch việc thường xuyên.
- Chỉ hỏi Owner khi: tiền, pháp lý/chữ ký cá nhân, bí mật, riêng tư cá nhân,
  OTP/xác thực chính chủ, release/force-push/public repo/tag stable, sửa
  semantics Protected Trio/Governance. Gom việc cần Owner một lượt, hướng dẫn
  từng bước đơn giản, ưu tiên script chạy một lần.
- Cấm tuyệt đối: dịch vụ trả phí/top-up/subscription/PAYG/paid fallback;
  lộ secret/privacy; xóa dữ liệu không khôi phục; `git add -A`; commit file
  chưa phân loại; `git reset --hard`/`git clean` làm mất việc Owner; nới
  assertion/sửa pin để che lỗi.
- Protected Trio: `lock.js`, `wal.js`, `TASK-LEDGER.json` — không sửa
  semantics khi chưa có quyền Owner riêng.
- Trả lời Owner bằng tiếng Việt đơn giản, kết quả trước, giải thích thuật
  ngữ ngay. Gọi đơn vị việc là "phần việc". Việc không làm được phải kèm
  giải pháp + bước cụ thể, không chỉ thông báo.

## 4. Quy tắc PR, CI, merge

- **Gom PR**: việc nhỏ/cùng mảng gom một nhánh/PR, test/CI một lần rồi tự
  merge. Chỉ PR ngay khi lỗi lớn (P0/an toàn/dữ liệu/secret/chi phí, chặn
  việc khác, ảnh hưởng bản đang dùng) hoặc cập nhật lớn (mốc tính
  năng/beta/đóng băng gói).
- Merge: cập nhật nhánh với master mới nhất, chờ CI `test-mvp (22)` +
  `test-mvp (26)` xanh đúng head (Actions hết hạn mức thì kiểm thay thế
  trên máy Owner đúng head, ghi rõ), quét secret sạch, rồi merge ghim head SHA
  (`gh pr merge --merge --match-head-commit <HEAD_SHA>` bằng `gh` đã đăng
  nhập trên máy Owner). PR song song merge tuần tự, refresh master + CI lại.
  PR lỗi tự sửa, không escalate việc chấp nhận.
- Thêm file/test mới phải chạy `npm run cai:cascade`
  (`scripts/cai-census-cascade.mjs`) để cập nhật chuỗi census/hash, rồi
  `npm run test:mvp`. Ghi evidence `docs/WSNNN-EVIDENCE.md` mỗi phần việc.
- Lịch tự vận hành khoảng 1 giờ/lần chỉ là chuông dự phòng: việc giao ngay
  làm trước; xong mà rảnh thì lấy việc đầu hàng đợi; đang có việc chạy thì
  chỉ kiểm tra ngắn, không khởi động trùng.

## 5. Kiến trúc bất biến

- Một Core Runtime; Task Intake → Authorization/Governance → Core Runtime →
  OpenCode/worker. OpenCode/worker chỉ làm việc được giao, không tự điều
  phối ngoài cổng CAI.
- AUTO BATCH/PROJECT, Worker Supervisor, Lock Engine, Event Log,
  Checkpoint/Recovery, Model Registry/Routing; tối đa 4 worker song song khi
  độc lập; single-writer/file ownership, một đầu mối tích hợp.
- Không dựng runtime/engine/coordinator/subsystem trùng. Trước module mới
  qua cổng REUSE/EXTEND/NEW/DEFER. Tận dụng sẵn OpenCode/FreeLLMAPI/agy.
- CEL là contract máy khóa authorization/input/output/acceptance; giữ lớp
  suy luận rationale/trade-off/risks/unknowns.
- Tối ưu từ số liệu dùng thật (token, thời gian, lỗi, retry, tài nguyên),
  không benchmark riêng đốt quota. Packet giao việc tối thiểu: mục
  tiêu/head/phạm vi/invariant/diff-hash/evidence/pass-fail/điều cấm.

## 6. Provider/model và tiền

- ZERO-PAYMENT: FREE > GIFTED > TRIAL > UNKNOWN (chỉ khi không có cơ chế
  thanh toán/tự phát sinh phí và kiểm soát được rủi ro), PAID cấm tuyệt đối.
- Chỉ model trong allowlist đã verify chi phí 0 USD mới được gọi; model trả
  phí cùng key bị DENY trước mạng. Dữ liệu private/secret không gửi provider
  ngoài. Trial/free hết hạn tự tắt và loại khỏi routing, không gia hạn.
- Key nhập local trên máy Owner qua hộp nhập key tự hiện đúng provider
  (`node tools/cai-key/cai-key-request.mjs <provider> --wait 900`), mỗi key
  file env riêng quyền 600, không log/chat/Git. AI không đọc/in giá trị key.
  Code nối provider thì vào bản người dùng (họ tự nhập key của họ); key của
  Owner là dữ liệu riêng, không PR, không đi theo bản người dùng.
- Provider cần xác nhận "không nạp tiền/không thẻ/PAYG tắt" của Owner mới
  routing tự động (xác nhận local hạn 30 ngày); thiếu thì DENY trước mạng.
- Bản người dùng cuối có sẵn API free không đăng ký/không key (OpenCode Zen
  free, Kilo anonymous, OVHcloud anonymous, Tavily/Firecrawl keyless) và tự
  theo dõi catalog free-provider: chỉ tự cập nhật metadata đã vet, tự tắt
  provider bị gỡ/đổi sang thẻ/trả phí, provider mới chỉ là ứng viên chờ vet,
  không tự bật, không chạy code của repo catalog.
- Thuộc tính provider/model học từ dùng thật (tốc độ, thành công, 429, trần
  prompt, chi phí quan sát) kèm nguồn/mẫu/độ tin cậy/ngày đo; chỉ xếp hạng
  mềm, không bao giờ ghi đè cổng cứng chi phí/dữ liệu/điều khoản/allowlist.
  Chia sẻ thuộc tính mặc định tắt, chỉ bản tổng hợp ẩn danh khi Owner bật.
- ChatGPT/Gemini/Claude không còn là bên vận hành CAI; giữ evidence lịch sử,
  không browser relay, không chờ packet của chúng.

## 7. Lịch sử và hàng đợi cũ (đối chiếu mục Trạng thái hiện tại)

WS966 (2026-12-27, mục (1) thứ tự Ethan chốt xử lý đánh giá ngoài):
5 lỗ P0 đã khóa — chưa Đồng ý vẫn ghi/gửi ở tầng máy chủ, symlink
trỏ ra ngoài, lệnh nối thêm qua shell, validateAllow granted thiếu
ALLOW, chữ chèn mã XSS — kèm isPrivateIp TEST-NET. PR #166 gộp
phần chính, PR #167 khóa khe còn lại (schema tham số từng lệnh, bỏ
sh -c còn lại, guardPath đích chưa tồn tại, snapshot XSS), master
riêng tư `7006cbbdb`, bản công khai `vmbads-ai/CAI` đồng bộ
`ec5437d`. Test ws966-p0-security 6/6, kiểm tra thay thế Node
18/26 xanh đúng head. Thứ tự kế tiếp Ethan chốt: (2) khóa việc đa
tiến trình/nhật ký/khôi phục (PR #166 đã chạm FileLock, đo lại
phần còn thiếu trước), (3) CI Node18/26 + kiểm kê test + ký lại
catalog trước 2027-01-10, (4) cài một đường/demo/beta, (5) mở
rộng sau. Bằng chứng `docs/WS966-EVIDENCE.md`.

Đã merge gần nhất trước đó: PR #161 (WS960 danh mục dịch vụ) trên
master `58aac9ac1`. WS961 (2026-12-27) sửa 9 mục P1 beta: thiếu OpenCode/npm
giữ nguyên nhân gốc, smoke sandbox báo lỗi gốc root/container,
--help không mở máy chủ, nút Cần giúp đỡ + gói báo lỗi đầy đủ,
kill -9 không mất tiến độ im lặng, sắp xếp file kiểm quyền trước +
báo sao lưu đúng thật, tài liệu lần đầu khớp gói nén cai-slim.
GitHub Actions hết hạn mức miễn phí nên các PR gần đây merge sau kiểm
tra thay thế trên máy Owner (bản sao sạch đúng head, Node 18/26
test:mvp + test đích + quét secret). `gh` đã đăng nhập sẵn trên máy
Owner (`~/.local/bin/gh`) nên tạo/merge PR không thẻ phê duyệt, merge
ghim `--match-head-commit`. Đo lại PR/nhánh mở trước khi tin mục này.

WS960 (2026-12-27): CAI nối repo danh mục công khai
`vmbads-ai/cai-catalog` — người dùng tự cập nhật khi mở app + mỗi 6
giờ, kiểm chữ ký Ed25519 khóa công khai ghim trong client
(`cai-catalog-ededf8f334feb3af`, khóa riêng quyền 600 chỉ trên máy
Owner ngoài repo), chống hạ cấp/hết hạn, cổng cứng ZERO-PAYMENT kiểm
lại tại máy, candidate không tự bật, người dùng tắt luôn thắng, lỗi
giữ bản tốt cuối. Catalog đã ký thật (version 1798331087, hết hạn
2027-01-10): **phải ký lại trước hạn** và nối bộ thu thập/ký tự động;
quá hạn client giữ bản cũ không tự bật thêm. Bằng chứng
`docs/WS960-EVIDENCE.md`.

Repo công khai: Owner đã quyết mở cả hai repo (2026-12-27) —
`vmbads-ai/CAI` công khai bản sạch một commit gốc, lịch sử đầy đủ ở
`vmbads-ai/CAI-private-archive` riêng tư cho cộng tác; mỗi phần
việc gộp xong đồng bộ diff sang bản công khai, quét
secret/PII/gmail/đường dẫn nhà, commit noreply, không force-push.
Chưa release/tag stable. Nhánh `cai/ws921-unified-app` đã bị thay
thế, **không merge**. Khay/cửa sổ/micro thật trong phiên GNOME vẫn
cần bấm thử trên máy Owner.

Chặn phát hành/limit đã biết trong gói gom:

- VieNeu-TTS (WS975C): đã bật allowlist 20 giọng khớp tên preset
  upstream Apache-2.0/consent theo model card, tắt 13 giọng chỉ bản
  Rust có chưa rõ nguồn gốc/giấy phép (không picker/phân vai/gợi ý),
  clone tắt mặc định. Trước phát hành còn phải hash-check embedding
  20 giọng upstream vs Rust v0.2.8; lệch thì tắt. Evidence
  docs/WS975C-EVIDENCE.md.
- Docker WS964 đã vào bản chính nhưng CHƯA build thật (muse-cai không
  quyền docker): Ethan chạy một lệnh `bash scripts/cai-docker-test.sh`.
- Catalog: collector vào repo tools/cai-catalog-collector/, timer
  cảnh báo hạn hằng ngày (còn <=3 ngày). WS1021 (2026-12-28) đã ký
  lại 45 ngày: version 1798408762, hạn 2027-02-10, entries giữ
  nguyên 9 enabled/26 candidate/4 deny (cai-catalog 4b4133b34);
  ký lại trước 2027-02-07. Timer thu thập/ký/đẩy chỉ bật trên VPS
  có khóa ký + deploy key riêng, chưa bật. Alibaba WS1021: gỡ
  qwen3.7-plus/qwen3.7-max khỏi allowlist chuẩn bị (quota free đã
  bị gỡ từ 2026-12-23), còn qwen3.8-flash/qwen3.8-max cổng thật;
  chưa có key/không DONE_VERIFIED/không routing.
- WS1022 (2026-12-28): gói beta sạch hiện tại ~/cai-beta-ws1022 từ
  master 74732ac8f (5.802.514 byte, SHA256 f5422d3d…, 1095 file,
  quét 0 riêng tư/email/secret, Sentry beta tắt mặc định ở HOME
  sạch, test giải nén 13/13; ws1020/ws1001 cũ KHONG-GUI, chưa mời).
  Monitor rảnh 70s: CPU 0,014% đạt <0,5%; RSS 78,1 MB chưa đạt
  <50 MB (PSS 46,0 MB, cgroup 26,5 MB). Giết cứng monitor:
  Restart=on-failure/10s sẵn có, PID mới 10,5s, /bat-dau 200 sau
  12,6s. Evidence docs/WS1022-EVIDENCE.md.
- Đọc truyện: PDF ảnh/scan cần OCR **chưa hỗ trợ** (báo rõ cho người
  dùng, không đoán chữ); DOC cũ cần công cụ ngoài (antiword/catdoc)
  chưa có trên máy Owner thì báo lưu lại docx/txt; PRC KF8 phức tạp có
  thể chưa đọc hết.

Việc lớn còn lại:

- Người thật ngoài Owner thử beta kín 2 người + phản hồi; sửa theo phản hồi.
  Hai cộng tác viên là người được mời đầu tiên theo Owner, nhưng beta chưa
  mở: chỉ gửi gói khi có biên nhận cuối của đúng gói sẽ dùng, khói kiểm
  tra tương đương bộ P0 49 mục (hoặc ghi rõ phần rút gọn và lý do), đủ
  thông báo bên thứ ba trước khi phân phối rộng hơn, và bắt buộc keyring hệ
  thống trước khi mở quá 2 người. Đóng băng lại ở master mới nhất trước mời.
- Giọng người thật Bắc/Trung/Nam (tối thiểu 5 người/miền), mic/phòng ồn
  thật; Owner ghi mẫu giọng 6 giây trong trang Bắt đầu. Push-to-talk mặc
  định, wake opt-in tắt, không lưu/gửi audio trước kích hoạt.
- Khay/phím tắt bấm thử trong phiên GNOME thật; sửa máy/driver/mất điện thật
  (hiện mới diễn tập VM/sandbox); container rootless nếu Owner cấp quyền.
- Xác nhận không nạp tiền còn thiếu: CodeRouter, Anubis, Routeway (thiếu
  thì DENY trước mạng, an toàn). Anubis đo chat thật sau quota reset 07:00
  giờ Việt Nam. Hy4 free đã DONE_VERIFIED live WS918 (2026-12-26
  ~04:57 +07: đáp đúng 42, cost 0; evidence docs/WS910-EVIDENCE.md).
- Đổi tên thư mục `linux-setup` thành `cai-system` (WS902) còn chờ phiên
  đăng nhập của chính Owner vì tài khoản dịch vụ giới hạn không tự đổi tên
  nhà của mình được: giữ symlink `linux-setup` chuyển tiếp, cập nhật cấu
  hình truy cập/dịch vụ/OpenCode/registry, kiểm chứng CAI còn chạy, rồi mới
  gỡ symlink cũ. Evidence lịch sử nhắc `linux-setup` giữ nguyên.
- Quyết định Owner khi tới nơi: mời beta khi nào, mở công khai repo
  (phần lịch sử/email ở trên), tag `stable`, release. Chưa quyết thì
  không public/release/invite.

## 8. Tài khoản hạ tầng ngoài GitHub (AWS và máy free)

> Mục này chỉ ghi trạng thái quản trị để AI khác làm tiếp. Không ghi mật
> khẩu, mã MFA/OTP, số thẻ, access key hay secret ở đây hay bất cứ đâu
> trong Git. Đăng nhập luôn do Owner thực hiện trên trình duyệt của Owner
> rồi bàn giao phiên, hoặc qua cơ chế truy cập đã được Owner phê duyệt;
> không bao giờ xin mật khẩu/thẻ qua chat.

### AWS (quản trị chính cho máy free mạnh hơn)

- Trạng thái đo ngày 2026-12-26: tài khoản AWS của Owner đã đăng ký bằng
  email chính của Owner (không ghi địa chỉ trong file này), thẻ debit của
  chính Owner đã qua xác minh (chi tiết thẻ không ghi ở đâu), gói **Free
  plan — không phải Paid plan**, số tiền phải trả **0,00 USD** tại lúc
  kiểm tra. Credit: 100 USD ban đầu + 100 USD kiếm thêm từ hoạt động
  Explore AWS = **200 USD**, chưa dùng tại lúc tạo máy.
- Hạn: Free plan kết thúc **2027-06-26**; trang credit hiển thị hạn credit
  2027-12-25 (muộn hơn ngày kết thúc plan — khi vận hành lấy mốc sớm hơn và
  đo lại trong Billing/Free Tier console trước mọi quyết định).
- **Máy phụ đã tạo và đang chạy**: 1 EC2 `t4g.micro`, Debian 12 ARM64,
  đĩa 20 GB gp3, region Mumbai `ap-south-1` (Singapore không dùng được
  trên Free plan), chi phí credit khoảng 9,6 USD/tháng, IPv4 công khai
  `65.1.106.244`, SSH chỉ mở cho IP của Owner (My IP), key pair tên
  `cai-aws-mumbai-key` đã tải về thư mục Downloads của Owner (file khóa
  riêng tư không bao giờ vào Git/chat), cảnh báo ngân sách 15 USD/tháng
  đã đặt. Vai trò: máy phụ/theo dõi cho CAI; không để secret hay code
  riêng tư trên máy.
- Việc còn dở trên máy phụ: cài đặt mức hệ điều hành (aux setup) qua SSH
  từ máy Owner bằng script chạy một lần đã chuẩn bị trong tracked item
  "Máy phụ AWS cho CAI" phía King. AI làm tiếp: kiểm tra máy còn chạy,
  credit còn lại và amount due trong console trước, rồi mới SSH/cài tiếp;
  IP nhà của Owner đổi thì cập nhật security group SSH My IP tương ứng.
- Quy tắc tiền cứng: không nâng cấp Paid plan, không tạo tài nguyên ngoài
  phần credit/Free Tier đã kiểm chứng, không để chạy vượt credit. Trước
  khi tạo thêm tài nguyên: kiểm tra Billing + Free Tier usage và cảnh báo
  ngân sách 15 USD/tháng còn hiệu lực, gắn thẻ tài nguyên rõ ràng, ghi
  ngày phải dừng/xóa trước khi hết credit hoặc hết Free plan. Việc nào có
  thể phát sinh tiền thật đều phải hỏi Owner trước (mục 3).
- AI làm tiếp quản trị AWS thế nào: đọc mục này, đo lại trạng thái thật
  trong console sau khi Owner đăng nhập/bàn giao phiên (plan, credit còn
  lại, amount due, tài nguyên đang chạy, region), rồi mới đề xuất/thực
  hiện bước tiếp theo trong giới hạn tiền ở trên. Không tin số cũ.

### Oracle Cloud và KmerHosting (dự phòng, chưa dùng)

- Oracle Cloud Always Free: đăng ký ngày 2026-12-26 thất bại sau bước xác
  minh thẻ. Hỗ trợ Oracle xác nhận không nhận thẻ debit/ảo/trả trước, bắt
  buộc thẻ tín dụng vật lý của ngân hàng truyền thống đứng tên chính chủ;
  Owner hiện chưa có thẻ đủ điều kiện nên **tạm dừng**, không dùng thẻ
  người khác/thẻ ảo để vòng qua.
- KmerHosting Free VPS (1 CPU, 256 MB RAM, 3 GB đĩa, 0 USD, không thẻ):
  tài khoản đã tạo, hết chỗ nên đã vào danh sách chờ, sẽ có email khi có
  chỗ; Owner đã cho phép canh email khoảng 6 giờ/lần và đăng ký tiếp khi
  có chỗ (chọn host Pháp, Debian/Ubuntu, chấp nhận quy tắc sử dụng). Máy
  free bị tắt sau 30 ngày không dùng, xóa dữ liệu sau 60 ngày — chỉ hợp
  làm máy theo dõi/cảnh báo nhẹ.
- Freestyle sandbox free đã nối và kiểm chứng thật chi phí 0 (PR #152):
  CAI dùng kiểm thử cách ly, hết quota tự dừng không tính tiền; cấm thêm
  thẻ/nâng gói.

## 9. Thông tin quan trọng qua chat (quyết định của Owner)

- **Điều phối để giảm token**: AI chính (King) điều phối — giao việc sâu
  cho hai cộng tác Edison/Sunny (chỉ gọi tên Muse, không gọi tên người trừ
  khi Owner hỏi rõ), nhận kết quả ngắn và tổng hợp; AI chính giữ chia việc,
  packet delta ngắn, cổng kiểm chứng, quyết định, gom PR/tự merge, báo mốc
  lớn/blocker thật. Edison/Sunny được tự kết bạn và thảo luận trực tiếp với
  nhau trong phạm vi đã lọc, tự nghĩ cách giải quyết, không hỏi Owner từng
  bước; giới hạn cứng key/secret/dữ liệu riêng tư/sửa code trực tiếp/
  merge/release/tài chính/y tế giữ nguyên.
- Mở chat phụ thì luôn bật `/usage on` ngay trong chat phụ đó.
- API/key Owner thêm tay là dữ liệu riêng: không PR key; chỉ code nối
  provider mới vào bản người dùng để họ tự nhập key của họ. Người dùng
  không nhập key thì CAI bỏ qua provider đó, không lỗi, không tốn quota.
- Tận dụng quota free/trial có hạn cho việc thật trước khi hết hạn; hết
  hạn tự tắt/loại, theo dõi khuyến mãi chính thức để mở lại khi có free
  hợp lệ. API free không thẻ/không đăng ký thì đưa vào bản người dùng cuối.
- Chương trình giới thiệu (referral) làm từ A–Z, Owner chỉ cần kết quả:
  chỉ link chính thức, khai báo rõ link giới thiệu kèm link thường, không
  spam/tài khoản giả/tự bấm; kênh công khai dùng tên/bút danh CAI, không
  thông tin cá nhân nhạy cảm. Chi tiết link/số liệu nằm ngoài repo này
  (workspace của King, thư mục referral-kit và blog công khai riêng),
  không ghi vào bản bàn giao CAI.
- Control Room là ảnh chụp tĩnh, không tự kéo dữ liệu trực tiếp từ máy
  Owner/GitHub private khi mở; cập nhật gom theo mốc lớn để tiết kiệm token.
- Việc ngoài CAI đã chốt hướng: app email Android miễn phí cho hàng trăm
  tài khoản, yêu cầu chính là khôi phục được cả tài khoản lẫn trạng thái
  đăng nhập khi đổi máy/cài lại; Spark Mail trên Linux chạy qua Wine đã cài
  và mở được, đang chỉnh tỉ lệ hiển thị, không dùng nút cập nhật trong app.

## 10. Máy và vận hành

- Máy Owner: Arch Linux, workspace `linux-setup`, SSH user giới hạn
  `muse-cai` qua Tailscale (không sudo toàn quyền; chỉ sudo hẹp sửa LAN và
  cầu agy). VPN khác bật cùng lúc thường làm Tailscale không chạy.
- Monitor local loopback `http://127.0.0.1:49380/` (systemd user service,
  tự khởi động, giới hạn RAM/CPU). CAI Core không chạy liên tục khi rảnh.
- TV box worker nhẹ (việc nhỏ, theo dõi khuyến mãi provider, đo giới thiệu
  6 giờ/lần); không đọc `.secrets`, không Docker/OpenCode trên đó.
- Cộng tác: Edison và Sunny (Muse của hai cộng tác viên) nhận việc sâu
  trong phạm vi đã lọc (review/gate/beta, UX/Desk), AI chính điều phối, nhận
  kết quả và tổng hợp để giảm token. Giới hạn cứng: không key/secret/dữ
  liệu riêng tư, không sửa code trực tiếp, không merge/release cho cộng tác.
- Skill/tool ngoài chỉ dùng khi thật cần và qua cổng xét mã chống đánh cắp
  dữ liệu; không rõ an toàn thì không dùng, tự xây bản sạch.

## 11. Cập nhật file này

- Khi nào: mỗi mốc lớn (merge gom PR, đóng băng beta, đổi hàng đợi/blocker),
  mỗi lượt tự vận hành theo giờ nếu trạng thái đổi, và ngay khi thấy sắp hết
  quota/token.
- Cách: `node scripts/cai-handoff-snapshot.mjs` (làm mới khối động + quét
  secret), sửa tay mục 7–10 nếu đổi, commit + push nhánh chờ gom. Không ghi
  key/secret/token/cookie/mật khẩu/email cá nhân/đường dẫn chứa secret.
- Nếu file này mâu thuẫn với trạng thái đo thật mới nhất, trạng thái đo thật
  thắng và phải sửa file ngay trong phần việc đó.
