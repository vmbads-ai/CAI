<p align="center"><img src="docs/user/images/cai-logo.svg" alt="Logo CAI" width="160"></p>

# CAI — linux-setup (Local MVP, offline)

Tài liệu bàn giao đầy đủ: [`docs/LOCAL-MVP-HANDOFF.md`](docs/LOCAL-MVP-HANDOFF.md). MVP này chạy hoàn toàn offline bằng Node.js built-ins và module local của repo; không cần API key/provider thật.

## Bắt đầu cho người mới (Windows/macOS/Linux)

Cài OpenCode Desktop chính thức, mở OpenCode và để OpenCode clone repo CAI
chính thức (bản ổn định đã ghim), chạy model free mặc định, không cần key.
Hướng dẫn 11 bước bình dân có minh họa và ví dụ:
[`docs/user/HUONG-DAN-BAT-DAU.md`](docs/user/HUONG-DAN-BAT-DAU.md);
trợ giúp/KB: [`docs/user/TRO-GIUP-KB.md`](docs/user/TRO-GIUP-KB.md).
Trang bắt đầu trên máy (nút micro bấm-mới-nghe, việc thường, Tôi bị kẹt):
`npm run cai:start` rồi mở `http://127.0.0.1:49380/bat-dau`.

## Yêu cầu

- Node.js >= 18 (đã kiểm chứng cục bộ với Node v26.14.0 và trên GitHub Actions với cả Node 18 lẫn Node 26) và npm.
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

## CAI CLI — lựa chọn chế độ thực thi (AUTO / BATCH / PROJECT)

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

## Coding loop (offline, cách ly)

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

## Cognitive shadow planning (WS637, chỉ đề xuất)

```bash
# Quan sát isolated ledger + lập kế hoạch bằng self-planner hiện có -> proposal JSON
# (không submit, không execute; ledger thiếu/hỏng -> BLOCKED có mã lý do)
node m0.5/project-control/local-cognitive-core.mjs --goal goal.json --ledger /tmp/my-coding-ws/TASK-LEDGER.json --json
```

Proposal có thể nuôi trực tiếp bước coding loop ở trên: `codingRequest` trong proposal đúng schema của `request.json`.

Với `--submit --workspace <isolated-dir>` (WS638), proposal hợp lệ (kèm before-hashes còn đúng) được submit vào TaskBoard cách ly qua `local-task-submit` rồi chạy **một** chu kỳ coordinator với authorizer mặc định **DENY**: task được claim, bị từ chối tại cổng ủy quyền và release về `READY` — executor không bao giờ được gọi, không có intent audit, `testCommand`/diff không được lưu lên board (chỉ `files` + `expected_hashes` theo handler-params hiện có).

Chu trình autonomous coding hoàn chỉnh trên fixture (WS639, chỉ trong test): cùng task `READY` đó có thể được coding executor hiện có xử lý sau cổng ủy quyền — patch sai bị test sandbox phát hiện và release, **một** lần sửa trong biên (cùng files/testCommand) được retest và chỉ `DONE_VERIFIED` khi DF-3 evidence khớp hash. Production vẫn mặc định DENY; ALLOW chỉ tồn tại dưới dạng test stub scoped rõ ràng.

## Model Registry (WS640, offline)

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

## Giấy phép

CAI được cấp phép theo **PolyForm Noncommercial License 1.0.0** —
mở, miễn phí, tự do dùng, sửa và chia sẻ cho mục đích **phi thương
mại**. **Kinh doanh phải xin phép Ethan trước bằng văn bản**; bản
quyền thuộc về Ethan. Xem
[`LICENSE`](LICENSE) và [`NOTICE`](NOTICE). Thành phần bên thứ ba giữ
giấy phép riêng, liệt kê trong
[`THIRD-PARTY-NOTICES.md`](THIRD-PARTY-NOTICES.md).
