<p align="center"><img src="docs/user/images/cai-logo.svg" alt="Logo CAI" width="160"></p>

# CAI

**CAI là trợ lý AI chạy trên một máy Linux của bạn.** Bạn nói hoặc gõ bằng lời
thường, CAI giúp làm việc trên máy, luôn cho bạn biết nó đang làm gì, sắp sửa
file nào, và dừng lại hỏi trước việc quan trọng.

Ví dụ việc bạn có thể giao cho CAI:

- Hỏi đáp, giải thích, viết lại một đoạn văn cho dễ hiểu.
- Sắp xếp một thư mục lộn xộn: CAI xem trước, bạn đồng ý rồi mới dọn, và có
  thể quay lại như cũ.
- Đọc một file, tóm tắt nội dung, tìm thông tin trên web rồi báo lại kèm nguồn.
- Làm một việc nhiều bước trên máy và báo tiến trình từng bước, xong có kiểm
  chứng lại kết quả chứ không chỉ nói "đã xong".
- Nghe truyện/sách bằng giọng nói trong tab Nghe truyện, kể cả đọc phân vai
  nhiều nhân vật. Đây là tính năng luôn có trong CAI.

## CAI làm việc thế nào?

CAI có hai cách dùng tách riêng:

- **Trò chuyện** — hỏi đáp bình thường. Phần này không sửa file, không đụng
  vào máy của bạn.
- **Nhiệm vụ** — giao việc thật. CAI hiện tiến trình thật theo từng bước, xin
  quyền trước khi sửa file hoặc gửi dữ liệu ra ngoài, sao lưu trước khi làm
  việc có tác động, và có điểm khôi phục để quay lại nếu kết quả không như ý.
  Bạn dừng việc bất cứ lúc nào.

## CAI khác các agent AI thường ở đâu?

Các agent AI thường mạnh ở **một model, một phiên làm việc**: bạn giao việc,
agent tự làm và báo kết quả. CAI không cạnh tranh ở chỗ đó. CAI là **lớp điều
phối chạy trên máy của bạn**, đứng giữa bạn và các model/dịch vụ AI:

- **Tiếp nhận việc** bằng lời thường, phân loại việc nhẹ hay việc cần kiểm kỹ.
- **Kiểm quyền trước khi làm**: việc sửa file, gửi dữ liệu ra ngoài hay đụng
  phần nhạy cảm phải được bạn đồng ý; từ chối thì CAI chưa làm gì.
- **Chọn model/dịch vụ miễn phí hợp lệ** phù hợp từng việc, tự chuyển tuyến dự
  phòng khi một tuyến hết lượt hoặc lỗi.
- **Giao việc và kiểm chứng độc lập**: kết quả phải qua kiểm tra riêng mới
  tính là xong, không chỉ nghe model tự báo "đã xong".
- **Ghi dấu vết**: CAI đã làm gì, gửi đi đâu, ở bước nào — bạn xem lại được.
- **Hết lượt thì dừng an toàn**, chờ lượt miễn phí hồi phục, không tự trả phí.
- **Khôi phục được**: sao lưu trước việc có tác động, quay lại điểm trước khi
  làm khi kết quả không như ý.

Nói ngắn gọn: agent thường là "người làm việc giỏi trong một phiên"; CAI là
"người quản lý việc trên máy bạn" — lo quyền hạn, chọn người làm, kiểm chứng,
ghi sổ và quay lui.

## CAI chưa làm được gì?

Nói thật để bạn không kỳ vọng quá:

- **Chưa phải bản chính thức**: đang beta kín, chưa có bản stable.
- **Chỉ một máy Linux** ở bản này; Windows/macOS và nhiều máy để bản sau.
- **Chưa đủ bằng chứng máy thật** cho giao diện đồ họa, micro/giọng nói, model
  miễn phí có mạng và dùng hằng ngày dài hạn — đang bổ sung dần.
- **Không mạnh hơn model nền**: CAI điều phối và kiểm chứng, chất lượng câu
  trả lời vẫn phụ thuộc model miễn phí đang dùng; hết lượt miễn phí thì phải
  chờ lượt hồi phục. Bạn có thể tự gắn API trả phí của chính bạn (xem mục
  dưới), nhưng đó không phải đường mặc định.
- **Không thay bạn quyết việc quan trọng**: tiền bạc, pháp lý, bí mật, danh
  tính — CAI dừng lại hỏi bạn, không tự quyết.

## Ý nghĩa của CAI

CAI hướng tới việc người không chuyên cũng dùng được AI làm việc thật trên máy
của mình: **không cần key/thẻ lúc bắt đầu, không sợ tự trừ tiền, biết rõ việc
đã làm tới đâu, và quay lui được khi sai**. AI làm việc, nhưng quyền quyết
định và dữ liệu vẫn ở máy của bạn.

## Ai dùng được?

CAI dành cho người dùng **Linux** muốn nhờ AI làm việc trên máy của mình mà
vẫn nắm quyền kiểm soát: biết CAI được xem/sửa file nào, dữ liệu nào gửi ra
ngoài, việc đang ở bước nào, và cách dừng/khôi phục. Bạn không cần biết lập
trình để bắt đầu với việc mẫu.

Bản hiện tại chỉ tập trung vào **một máy Linux**. Windows và macOS chưa phải
bản dùng chính thức.

## Không cần key, không tự trả phí

- Bắt đầu **không cần nhập key, không cần thẻ**. CAI ưu tiên các dịch vụ AI
  miễn phí hợp lệ.
- Khi hết lượt miễn phí, CAI **dừng an toàn và báo bạn**, không tự chuyển sang
  trả phí, không tự nạp tiền.
- Danh sách dịch vụ miễn phí được cập nhật tự động từ
  [cai-catalog](https://github.com/vmbads-ai/cai-catalog): CAI chỉ nhận bản
  danh sách có chữ ký đúng và còn hạn, và chỉ tự bật dịch vụ đã kiểm chứng là
  miễn phí, không cần thẻ. Dịch vụ chưa kiểm chứng chỉ hiện để xem, không tự
  bật.
- Nếu bạn tự nhập key riêng (không bắt buộc), key cất riêng trên máy bạn,
  không nằm trong nhật ký hay báo lỗi. Đừng đưa key vào báo lỗi hay biểu mẫu
  góp ý.
- **Bạn có thể gắn API trả phí của chính bạn** trong ⚙ Nâng cao → "API trả
  phí của bạn" (không bắt buộc, tắt mặc định). Dịch vụ đó tính tiền vào tài
  khoản của bạn; bạn tự đặt trần chi phí mỗi tháng, CAI ước tính từng lượt
  và dừng khi chạm trần. Mặc định CAI vẫn dùng dịch vụ miễn phí trước, chỉ
  dùng API trả phí khi bạn đã bật, và không bao giờ tự chuyển sang trả phí
  khi bạn chưa bật. Xóa key trong cùng mục là tắt hẳn.

## Trạng thái hiện tại: beta kín

CAI đang ở giai đoạn **beta kín**, chưa phát hành chính thức (chưa có bản
stable). Phần lõi đã qua nhiều kiểm tra tự động và thử nghiệm mô phỏng, nhưng
vẫn đang bổ sung bằng chứng trên máy thật: giao diện đồ họa, micro/giọng nói
thật, model miễn phí có mạng và dùng hằng ngày dài hơn. Vì vậy chưa nên giao
cho CAI việc quan trọng duy nhất mà không có bản sao lưu riêng.

Giọng nói và Đọc sách phân vai là phần đang thử trong beta, chỉ bật khi bạn
chọn; micro không nghe lén — chỉ nghe khi bạn bấm nút hoặc bật rõ ràng.

Kho code công khai này mở từ 27/12/2026 (bản sạch, không lịch sử cũ); bài
giới thiệu: <https://vmbads-ai.github.io/cai-chinh-thuc-mo-public.html>.
Bản Docker để triển khai gọn đã vào bản chính (cách khác ở mục Bắt đầu);
chưa build thử thật trên máy có quyền Docker để đo kích thước image.

## Bắt đầu trong 3 bước

Máy cần **Linux** và **Node.js bản LTS** (npm đi kèm sẵn khi cài Node.js
từ nodejs.org; máy chưa có npm thì xem cách mở bằng `node` trực tiếp ở dưới).
CAI chưa có bản "ổn định" (stable) để ghim; hai cách nhận bản beta hiện nay:

1. **Tải CAI về máy** — chọn một trong hai cách:
   - Tải kho công khai bằng Git:

     ```bash
     git clone https://github.com/vmbads-ai/CAI.git
     cd CAI
     ```

   - Hoặc dùng **gói đóng sẵn dạng file nén** `cai-slim-<mã bản>.tar.gz`
     (kèm `MANIFEST.json`/`SHA256SUMS`): giải nén vào thư mục của bạn,
     không cần Git. Gói kèm OpenCode thì giải nén luôn phần OpenCode trong
     gói; gói không kèm và cách tải bằng Git thì cài OpenCode chính thức
     riêng. Chi tiết: [Gói CAI gọn](docs/user/BAT-DAU.md#goi-cai-gon).

2. **Mở CAI** trong thư mục vừa tải/giải nén:

   ```bash
   npm run cai:app
   ```

   Máy chưa có npm thì chạy thẳng `node tools/cai-app/cai-app.mjs`.
   Thêm `--help` sau lệnh để xem hướng dẫn; lệnh đó không mở máy chủ.

3. **Mở trang bắt đầu** trên trình duyệt của chính máy đó:
   <http://127.0.0.1:49380/bat-dau> — làm việc mẫu trước, rồi giao một việc


   nhỏ trong tab **Nhiệm vụ** và đọc màn hình xin quyền trước khi đồng ý.

**Cách khác — Docker** (không cần cài Node.js, chỉ phần lõi + giao diện web,
không có khay hệ thống/micro): `docker compose up -d --build` rồi mở
http://127.0.0.1:49380/bat-dau. Chi tiết: [docs/user/DOCKER.md](docs/user/DOCKER.md).

Hướng dẫn từng bước bằng lời thường:
[Cửa 1 — Bắt đầu](docs/user/BAT-DAU.md#huong-dan-bat-dau);
trợ giúp thường gặp: [Cửa 3 — Trợ giúp một cửa](docs/user/TRO-GIUP-MOT-CUA.md#tro-giup-kb). Tài liệu người dùng gom 5 cửa, mục lục: [docs/user/README.md](docs/user/README.md).
Blog giới thiệu: <https://vmbads-ai.github.io/cai-chinh-thuc-mo-public.html>.

## Khi gặp trục trặc

Bấm **Cần giúp đỡ** trong CAI để xem nguyên nhân và bước sửa đầu tiên. Khi báo
lỗi, chỉ gửi bản báo lỗi đã xem trước và đã che thông tin riêng — không gửi
key, mật khẩu hay dữ liệu cá nhân. Cách báo lỗi bảo mật xem
[`SECURITY.md`](SECURITY.md).

## Giấy phép

CAI dùng giấy phép **PolyForm Noncommercial License 1.0.0**: được dùng cho
mục đích phi thương mại theo điều khoản giấy phép. Kinh doanh phải xin phép Ethan
bằng văn bản trước. Chi tiết trong [`LICENSE`](LICENSE),
[`NOTICE`](NOTICE) và [`THIRD-PARTY-NOTICES.md`](THIRD-PARTY-NOTICES.md).
Muốn đóng góp code xem [`CONTRIBUTING.md`](CONTRIBUTING.md).

---

## Phần kỹ thuật

Tài liệu bàn giao đầy đủ: [`docs/LOCAL-MVP-HANDOFF.md`](docs/LOCAL-MVP-HANDOFF.md).
Phần lõi chạy bằng Node.js built-ins và module local của repo; không cần API
key/provider thật cho đường kiểm tra offline.


## Yêu cầu

- Node.js >= 22 LTS và npm (CI kiểm tra Node 22 và 26; mốc an toàn tháng 12/2026: Node 22.24.0, 24.24.0 hoặc 26.15.1 trở lên theo từng dòng. Node 20 trở xuống đã hết hỗ trợ bảo mật, không dùng).
- `bwrap` trong `PATH` chỉ cho `mvp:smoke`/regression sandbox.
- Không cần `npm install` cho riêng MVP path (`playwright` trong `package.json` phục vụ các phần khác của repo tại `node_modules`; không xoá khi chưa có quyết định riêng).

## Chạy nhanh

```bash
npm run mvp:workflow -- --sample-task
npm run mvp:workflow -- --workspace /tmp/my-isolated-workspace
npm run mvp:smoke
npm run test:mvp
```

Workflow ngắn nhất (intake gate WS746: preview → gate ghi audit hash-chain + trace + manifest, governance `NOT_GRANTED` fail-closed, task `CREATED` chờ Core Runtime): `mvp:intake` → `mvp:submit` → `mvp:board` → `mvp:check` → `mvp:export` → `mvp:import`, mọi workspace đều là thư mục cô lập do người dùng chỉ định **ngoài** repository (task mẫu: `docs/examples/local-task.sample.json`). `mvp:workflow` chỉ hướng dẫn và kiểm tra read-only — không tự tạo workspace, ghi ledger hay thực thi bước nào.

Xem `docs/LOCAL-MVP-HANDOFF.md` để biết schema, output, exit codes và giới hạn hiện tại.

## Dòng lệnh CAI — chọn cách chạy việc (tự động / theo lô / theo dự án)

Entrypoint `node m0.5/bin/cai.mjs modes` liệt kê 3 chế độ đã khóa và mặc định AUTO; `cai run --mode auto|batch|project` phân giải chế độ rồi ủy thác cho Core Runtime duy nhất (batch-engine WS701 / project-mode WS707 — không có engine thứ hai):

```bash
node m0.5/bin/cai.mjs modes
node m0.5/bin/cai.mjs run --mode auto --instruction "Chạy tự động" --goal-file workorder.md \
  --executor shell --allow-command-prefix mkdir --allow-command-prefix printf
node m0.5/bin/cai.mjs run --mode project --project-id DEMO-1 --resume
```

- **AUTO** là mặc định: bộ phân loại đọc goal (checklist/cmd/milestone+dependency) và instruction ngôn ngữ tự nhiên (kể cả tiếng Việt, đã strip dấu) để chọn BATCH hoặc PROJECT; `--mode` tường minh thắng classifier lẫn instruction.
- Lựa chọn chế độ **không bao giờ** ghi đè authorization/safety policy: mode không hợp lệ fail-closed (`MODE_INVALID`), không tạo selection thực thi được.
- Executor shell **tắt mặc định** (`--executor none` = fail-closed cho mọi task); bật shell bắt buộc kèm allowlist `--allow-command-prefix` lặp lại.
- **Giới hạn 4 workers song song:** `concurrency` được clamp vào [1,4] trong `runBatch` bất kể giá trị truyền vào (ghi trong sự kiện `BATCH_RUN_START`).
- BATCH tôn trọng scope (`--max-items` hoãn phần thừa ở READY) và acceptance trung thực (`DONE_VERIFIED` chỉ khi mọi requirement verified); PROJECT chạy milestone tuần tự với dependency gate và backlog bền vững, resume idempotent.
- Chi tiết: `node m0.5/bin/cai.mjs run --help`; kiểm chứng tại `m0.5/project-control/tests/ws754-mode-selection.test.mjs` và `ws754-mode-e2e.test.mjs`.

## Vòng sửa code thử trong khu cách ly (không cần mạng)

```bash
# 1) Chạy vòng coding trên workspace cô lập (mặc định dry-run; --apply chỉ ghi vào <ws>/applied)
npm run mvp:coding -- --request request.json --workspace /tmp/my-coding-ws --diff proposal.diff --apply --run-tests
# 1b) Cùng vòng lặp qua coordinator hiện có (submit isolated TaskBoard -> claim -> authorizeDispatch mặc định DENY):
npm run mvp:coding -- --request request.json --workspace /tmp/my-coding-ws --diff proposal.diff --coordinator --run-tests
# 2) Đóng băng review package từ report của vòng lặp
node m0.5/project-control/local-coding-promotion.mjs package --workspace /tmp/my-coding-ws
# 3) Owner tạo approval.json riêng (gắn task_id + package_hash + source_commit + expires_at)
# 4) Promotion vào worktree/branch cách ly, chạy lại test, commit tại branch đó (không chạm master, không push)
node m0.5/project-control/local-coding-promotion.mjs promote --workspace /tmp/my-coding-ws --approval approval.json
```

Approval ở đây là tài liệu cục bộ kiểm tra tính nhất quán (hash-bound, hết hạn, dùng một lần) — **chưa phải xác thực danh tính Owner ở cấp production** (xem báo cáo WS625 §2). Đưa thay đổi vào `master` vẫn là bước Owner duyệt riêng qua PR như thường lệ.

## Lập kế hoạch thử — chỉ đề xuất, chưa làm thật (WS637)

Đây là phần kỹ thuật nội bộ, người dùng thường chưa cần tới: CAI đọc sổ
việc trong khu cách ly, tự lập kế hoạch và xuất ra một bản đề xuất để kiểm
tra trước. Nó không gửi việc đi và không chạy việc thật; chỉ khi kế hoạch
được duyệt qua cổng quyền riêng thì việc mới được làm.

```bash
# Quan sát isolated ledger + lập kế hoạch bằng self-planner hiện có -> proposal JSON
# (không submit, không execute; ledger thiếu/hỏng -> BLOCKED có mã lý do)
node m0.5/project-control/local-cognitive-core.mjs --goal goal.json --ledger /tmp/my-coding-ws/TASK-LEDGER.json --json
```

Proposal có thể nuôi trực tiếp bước coding loop ở trên: `codingRequest` trong proposal đúng schema của `request.json`.

Với `--submit --workspace <isolated-dir>` (WS638), proposal hợp lệ (kèm before-hashes còn đúng) được submit vào TaskBoard cách ly qua `local-task-submit` rồi chạy **một** chu kỳ coordinator với authorizer mặc định **DENY**: task được claim, bị từ chối tại cổng ủy quyền và release về `READY` — executor không bao giờ được gọi, không có intent audit, `testCommand`/diff không được lưu lên board (chỉ `files` + `expected_hashes` theo handler-params hiện có).

Chu trình autonomous coding hoàn chỉnh trên fixture (WS639, chỉ trong test): cùng task `READY` đó có thể được coding executor hiện có xử lý sau cổng ủy quyền — patch sai bị test sandbox phát hiện và release, **một** lần sửa trong biên (cùng files/testCommand) được retest và chỉ `DONE_VERIFIED` khi DF-3 evidence khớp hash. Production vẫn mặc định DENY; ALLOW chỉ tồn tại dưới dạng test stub scoped rõ ràng.

## Sổ danh sách model (WS640, không gọi mạng)

`model-registry.mjs` là catalog model thuần cục bộ (không gọi provider/API nào): mỗi entry gồm provider, model_id, **model_version bắt buộc**, status (`AVAILABLE`/`UNAVAILABLE`/`UNKNOWN`), cost (`FREE`/`PAID`/`UNKNOWN` — không bao giờ mặc định là miễn phí), context_limit và capabilities. Capability chỉ tính là *verified* khi có evidence `{path, sha256}` (và khớp hash trên đĩa khi truyền `--evidence-root`); kiểm tra mức dùng lại `validateCapabilityProfile` hiện có trên tập verified, chỉ model `FREE` + `AVAILABLE` + đúng version mới qua — và đó vẫn không phải authorization.

`task-intelligence-router.mjs` (WS641) phân loại task bằng rule xác định (RESEARCH/REPOSITORY_ANALYSIS/PLANNING/CODING/DEBUGGING/TESTING/CODE_REVIEW/DOCUMENTATION) kèm required capabilities, context ước lượng, tools, priority và constraints, rồi chọn model từ registry trên **evidence đã verified** với danh sách fallback có giới hạn cứng (≤3). Hàm thuần: không ghi board (single-writer giữ nguyên), checkpoint/task_state được giữ nguyên kèm fingerprint, và routing không bao giờ là authorization — coordinator vẫn giữ cổng quyền duy nhất.

`shared-model-core.mjs` (WS642B) là lõi dùng chung giữa CAI và plugin OpenCode `model-fallback`: chuyển đổi hai chiều OpenCode ref ↔ model identity (kể cả model ID nhiều dấu `/`), ghim version bằng fingerprint (không bao giờ suy diễn version từ ref; chưa pin = không định tuyến), map 8 task types → heavy/light, và dựng candidate refs bị chặn bởi FREE/AVAILABLE/verified/context + evidence profile runtime đã học. Bản sao vendored byte-identical nằm trong thư mục plugin và được test đồng bộ hash; phía plugin, tích hợp chỉ bật khi `sharedCore.enabled === true` tường minh — hiện đang **tắt**, hành vi plugin không đổi.

`model-snapshot-pipeline.mjs` (WS643) biến registry thành **verified snapshot** phía CAI: validate identity/version + capability evidence trên đĩa + pins tường minh (kèm `cost_source` cho FREE) → dựng shared snapshot → đóng gói envelope có schema version, thời điểm tạo, registry fingerprint, pins fingerprint và content hash tất định. Snapshot bị sửa/stale/thiếu pin/evidence hỏng đều bị từ chối có mã; việc consume tính lại candidate refs và cho phép runtime profile yếu loại primary (fallback tiến lên). Pipeline không sửa plugin live và không cấp quyền nào.

`model-inventory.mjs` (WS644) kiểm kê model từ nguồn cục bộ (cấu hình OpenCode + chain/profile của plugin) mà không gọi inference nào: tên chứa `:free` không được coi là bằng chứng giá; FREE chỉ được xác minh cho local-runtime provider (`llama-local`) với nguồn nêu rõ, mọi version chưa có nguồn đều `UNVERIFIED` nên chưa vào được registry/shared route. Inventory hiện tại nằm ở `m0.5/project-control/model-inventory.json`.

`local-model-identity.mjs` (WS645) đưa 8 model `llama-local` vào registry bằng **artifact digest đã tính lại** làm revision token bất biến (`sha256-<16>` — là revision của artifact, không phải upstream version và không dùng runtime version thay thế): mỗi model có identity evidence record riêng, capability verified duy nhất là `read` (input text đã khai báo + artifact đã ghim), pins tường minh với `cost_source` local-runtime đã xác minh ở WS644. Registry/pins vận hành nằm ở `m0.5/project-control/local-models/`; routes vận hành hiện trống đúng thiết kế (thiếu write/test verified và context 64k đại diện) cho tới khi có evidence tương ứng.

`gguf-metadata.mjs` (WS646) đọc metadata trong header GGUF của chính 8 artifact đó (chỉ-đọc, không load tensor/runtime): architecture, tên upstream khai báo, context length khai báo, tokenizer, file_type. Lưu ý context khai báo trong GGUF (32.768–131.072) là trần của artifact, khác context đang cấu hình phục vụ (4.096–8.192) — routing phải dùng giới hạn đang phục vụ, không dùng trần metadata. Audit WS646 cũng kết luận mốc 64.000 là profile đại diện (kế thừa mặc định 64k của plugin), không phải yêu cầu đã chứng minh của workload CAI, và thiết kế benchmark offline tối thiểu trong báo cáo để xác minh capability bằng inference sau này. Audit WS654 (chỉ-đọc, có test khóa ma trận) phân loại từng model từ chính evidence đó: 4 model có clean-pass nhưng đều `CONTEXT_MISMATCH` trước mốc 64.000 hiện tại, 4 model `INSUFFICIENT_EVIDENCE`, hosted `UNSUPPORTED` — ở context phục vụ thật (≤8192) chỉ k2 (TESTING) và k2/gemma-it/pollard (RESEARCH) đủ điều kiện theo capability đã chứng minh, nhưng không ngưỡng nào được tự hạ để tạo route. `local-resource-policy.mjs` (WS655A) mã hóa chính sách local fallback cuối cùng: timeout mặc định 5 phút (ngoại lệ 10 phút chỉ cho CODING/REPAIR có clean-pass cùng loại), không tự tăng context, task lớn phải chia nhỏ trước khi giao, tối đa một lần dispatch lại, và hosted FREE chỉ qua cổng đủ sáu tiêu chí (giá 0 công bố một mình không bao giờ đủ). WS656 truy vết đường dispatch thật và kiểm chứng bằng fixture rằng các mốc của chính sách cắm đúng vào cơ chế sẵn có — runner đã mặc định 300s, coordinator `execTimeoutMs` là backstop phải bật tường minh, timeout qua coordinator ra UNKNOWN fail-closed giữ checkpoint, còn user-cancel phải dừng không failover — chi tiết điểm tích hợp trong báo cáo WS656. WS657 (Owner đã duyệt Resource Policy v1) nối chính sách này vào đường dispatch thật: `runCodingCoordinatorCycle` nhận tùy chọn `policyDispatch` — gate cộng scaffold 3700 + reserve 1024 vào ước lượng trước khi submit, deadline của policy thắng với executor và coordinator backstop đặt +30s phía trên; lỗi mang mã `USER_CANCEL` trong coordinator được release về READY giữ nguyên checkpoint thay vì ghi UNKNOWN. Không có engine timeout/retry thứ hai nào được tạo. WS658 kiểm chứng end-to-end (fixture subprocess thật + coordinator thật) rằng backstop của coordinator giết đúng tiến trình con qua signal khi executor tôn trọng nó, user-cancel dừng không failover, lease hết hạn reconcile giữ checkpoint — và caller CLI hiện chưa truyền `policyDispatch` nên enforcement vận hành vẫn chờ quyết định kích hoạt riêng. WS659 đóng gói toàn bộ thành một chu trình autonomous coding tái sử dụng (`autonomous-coding.mjs`: classify → decompose theo ngân sách → snapshot select → model runner trong bản copy cách ly → coordinator verify/DF-3 → tối đa một repair → checkpoint/report), đã chạy thật với k2 trên fixture repo (DONE_VERIFIED qua coordinator) — lượt tự phát triển trên bản copy module thật chưa tạo được diff với cả k2 lẫn gemma-it trong ngân sách đã cho, được ghi trung thực trong báo cáo WS659. WS660 bổ sung decision consultation vào cùng chu trình (phát hiện điểm quyết định → tham vấn model bằng văn bản → chấm theo tiêu chí minh bạch → lưu decision record có hash): lượt consultation thật bằng gemma-it đã cho proposal có nội dung và được chọn, k2 thực thi tới DONE_VERIFIED; self-development với model thật vẫn chưa tạo được diff. WS655 tổng hợp quyết định còn lại cho Owner: tiers A/B/C/L theo context phục vụ kèm giới hạn kích thước task và điều kiện fail-closed, phân tích khoảng trống của 4 model chưa có clean-pass, và danh sách hosted FREE có nguồn độc lập (catalog OpenRouter pricing=0 và free tier Gemini chính thức) — xem báo cáo WS655; không ngưỡng nào được áp dụng trong batch nghiên cứu này.

Benchmark thực tế WS647+WS648 (46 lượt tổng; WS648 nối thêm 20 lượt vào cùng evidence `m0.5/project-control/benchmark-results.json` mà không ghi đè lượt cũ) qua phiên OpenCode cách ly với chain bị giới hạn đúng allowlist FREE đã xác minh: hosted `freellmapi/auto` trượt toàn bộ do lỗi upstream/DNS; local đạt 7 clean-pass gồm k2-horizon READ/PLAN/CODING/REPAIR (REPAIR ở WS647; PLAN+CODING clean ở lượt retry WS648), gemma-heretic READ và gemma-it PLAN (sau khi sửa mapping profile trong bản copy cách ly — bản live vẫn lỗi mapping đó), pollard PLAN. 7 timeout vẫn bị tính FAIL. Chi tiết và đề xuất trong báo cáo WS647/WS648; không có lần chuyển model nào ngoài allowlist và plugin live không bị sửa.

`freellm-optimization.mjs` (WS649) mã hóa các bài học từ evidence đó cho `freellmapi/auto`: prompt theo ngân sách từng task (READ 4k/PLAN 8k/CODING·REPAIR 16k chars, excerpt bị cắt cứng theo ngân sách), bảng lỗi theo đúng ngữ nghĩa `freeLLMPolicy` của plugin (routes-exhausted chờ reset thay vì retry vòng lặp, DNS/transient tối đa một lần, auth không bao giờ retry), và quy tắc ghi `actual_model=UNKNOWN` cho `auto` khi log cục bộ không nêu được model thượng nguồn thành công cụ thể. Đây là lớp chuẩn bị offline — không gọi API nào. WS650 đã kiểm chứng thực nghiệm các prompt này trên model local (7 lượt, evidence nối vào cùng `benchmark-results.json`): **0 clean-pass** — prompt tối ưu dài hơn prompt cũ ở READ/PLAN, một số lượt nhanh hơn nhưng nội dung trượt rubric, k2 timeout cả ba lượt đầu; kết luận trung thực là chưa có cải thiện được chứng minh và không đổi chất lượng lấy tốc độ (chi tiết trong báo cáo WS650).

Audit sâu plugin `model-fallback` (WS651, chỉ-đọc + prototype cách ly trên bản copy) xác nhận plugin đã sở hữu gần như toàn bộ tầng chọn model: phân loại lỗi chi tiết, chain/heavy-light/overflow/big-context, học quota/context/health từ chạy thật, cooldown theo tầng, giới hạn switch + dirty-tool/turn-lock chống vòng lặp, nén ngữ cảnh L1 + embedding L4, loop guard, llama lifecycle và secret masking — CAI không cần xây lại bất kỳ phần nào trong số đó. Thiếu sót thật sự nằm ở vài điểm hẹp (mapping Jan chưa đủ 8 model — đã vá trong bản cách ly của WS648, `freeLLMPolicy` không tự khớp cụm "All models exhausted", chưa có version identity) và hợp đồng tích hợp tối thiểu đã được thiết kế trong báo cáo WS651; plugin live vẫn không đổi và `sharedCore` vẫn tắt. WS652 chứng minh tích hợp cách ly này trên bản copy (mapping đủ 8 model, snapshot do pipeline CAI sinh được plugin tôn trọng đúng primary/fallback) trong khi live giữ nguyên.

Ví dụ tối thiểu của hai file đầu vào:

```json
// request.json — files[] là các file được phép sửa; testCommand chỉ nhận
// "npm run test:mvp" hoặc "node --test <các .test.mjs trong repo>"
{"id":"CALC-FIX-1","title":"Fix add()","description":"add(a,b) phai tra a+b",
 "files":["src/calc.mjs"],"testCommand":"node --test tests/calc.test.mjs"}
```

```json
// approval.json — tạo SAU khi package xong; hai giá trị hash lấy nguyên văn
// từ review-package.json (package_hash = evidenceHash), hết hạn dạng ISO
{"schema":"cai-coding-approval-v1","task_id":"CALC-FIX-1",
 "package_hash":"<evidenceHash>","source_commit":"<HEAD 40 hex>",
 "approved_by":"owner","expires_at":"2099-01-01T00:00:00.000Z"}
```

`proposal.diff` là unified diff thông thường (`diff --git a/... b/...`) chỉ sửa các file đã khai báo trong `files[]`.

**CAI là trợ lý làm việc thật, không chỉ nói chuyện:** nhận việc → lập kế hoạch → thực thi → kiểm chứng → báo kết quả/bằng chứng, trong phạm vi bạn cấp quyền. Email/lịch/tài liệu/dịch vụ ngoài chỉ kết nối khi bạn tự chọn.

