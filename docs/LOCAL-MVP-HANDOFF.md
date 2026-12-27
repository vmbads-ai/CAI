# Local MVP Handoff (WS572)

Phạm vi: MVP local offline đã được xác minh ở WS571, dùng fake OpenCode executable. Tài liệu này không mô tả provider thật hay production readiness. Điểm vào ngắn nhất cho người mới: `reports/CAI-WORK-598-OFFLINE-MVP-FINAL-HANDOFF.md`.

## Yêu cầu

- Node.js >= 18 (môi trường đã kiểm chứng cục bộ: Node v26.14.0, npm 12.2.3; GitHub Actions đã PASS thực tế trên cả Node 18 và Node 26 — WS615). Node 18 chưa được kiểm chứng thực tế trên máy canonical này — máy không có binary Node 18 và không tải thêm; khai báo `engines` cùng guard >=18 trong từng CLI là mức cam kết cục bộ (WS587), bằng chứng Node 18 đến từ CI.
- `bwrap` có trong `PATH` cho smoke/E2E vì sandbox là bắt buộc. Đặt checkout ngoài `/tmp` (ví dụ dưới home): sandbox smoke mount tmpfs lên `/tmp` nên source nằm dưới `/tmp` sẽ bị che và smoke lỗi ENOENT (đã ghi nhận ở WS581; các lệnh intake/submit/board/check/export/import/workflow không bị ảnh hưởng này).
- Smoke và `test:mvp` chỉ dùng Node built-ins và module local của repo; không cần API key/provider thật và không cần `npm install` cho riêng MVP path. Dependency `playwright` ở root `package.json` thuộc các phần khác của repo, không được MVP path import.

## Chạy MVP

Từ repo root:

```bash
npm run mvp:smoke
```

Hoặc trực tiếp (chạy được từ thư mục khác nếu dùng đường dẫn tuyệt đối tới script):

```bash
node m0.5/project-control/local-mvp-smoke.mjs
node m0.5/project-control/local-mvp-smoke.mjs --help
```

Output PASS:

```text
PASS deny-blocks-spawn
PASS happy-path-done-verified
PASS restart-no-rerun
LOCAL_MVP_SMOKE: PASS
```

Exit code: `0` khi PASS; `1` khi FAIL kèm dòng `LOCAL_MVP_SMOKE: FAIL <nguyên nhân ngắn>`.

## Chạy test

```bash
npm run test:mvp
```

Lệnh này chạy WS571 E2E, WS572 handoff/reproducibility, WS573 intake, WS574 isolated-submission, WS575 board-view, WS576 readiness, WS577 export, WS578 import, WS579 round-trip E2E, WS580 workflow, WS581 release-readiness, WS582 portability, WS583 handoff-package, WS584 new-user acceptance, WS585 packager, WS586 portability, WS587 compatibility closure, WS588 final acceptance, WS589 orchestration, WS590 guarded-runtime rehearsal, WS591 approvalbroker contract, WS592 broker-wired rehearsal, WS593 owner-decision, WS594 recovery/compat, WS595 Node-18 test-compat, WS596 gateway-cwd-prefix, WS597 owner-decision package, WS598 final handoff, WS599 git-readiness, WS600–WS603 baseline tests và WS610 gitignore guard tests. Fixture được tạo trong thư mục tạm và dọn cả khi PASS lẫn FAIL; smoke/intake/board-view/check/export/workflow không ghi vào operational stateDir (submit/import chỉ ghi isolated workspace được chỉ định). Toàn bộ integrated project-control tests suy ra thư mục repo từ vị trí file test (WS582) nên chạy được ở bất kỳ đường dẫn checkout nào ngoài `/tmp` cho smoke (đã kiểm chứng trên bản sao tươi WS581/WS582); `package.json` khai báo `engines.node >=18`.

## Local task intake (preview-only)

Tạo một file JSON task, rồi xem trước kế hoạch xử lý mà không dispatch:

```bash
npm run mvp:intake -- /duong/dan/task.json
node m0.5/project-control/local-task-intake.mjs /duong/dan/task.json --json
node m0.5/project-control/local-task-intake.mjs --help
```

Ví dụ tối thiểu (alias `id/title/kind/acceptance` hoặc field chuẩn TaskBoard `task_id/description/task_class/acceptance_criteria` đều được):

```json
{
  "id": "LOCAL-1",
  "title": "Summarize the local MVP handoff",
  "kind": "documentation",
  "acceptance": "Preview lists task, type, acceptance and planned steps"
}
```

Preview gồm task ID, mô tả, loại task, acceptance criteria, priority/assignment, authorization cần thiết (`NOT_GRANTED` — intake không tự cấp ALLOW), trạng thái `NOT_SUBMITTED` và các bước dự kiến. Exit code: `0` preview hợp lệ, `1` input/file không hợp lệ, `2` lỗi usage.

Ranh giới an toàn: CLI chỉ đọc đúng file `.json` người dùng chỉ định, từ chối đường dẫn operational (`TASK-LEDGER.json`/`supervisor-state`), từ chối field authoritative/executable (`authorization`, `decision`, `state`, `evidence`, `lease_id`, `command`, …) và unknown field, validate handler params bằng module hiện có, redact secret-like text trong preview, và không ghi file/ledger/stateDir, không spawn OpenCode/provider.

## Isolated task submission (store only)

Sau khi preview hợp lệ ở WS573, task có thể được lưu vào một workspace cô lập do người dùng chỉ định:

```bash
npm run mvp:submit -- --task /duong/dan/task.json --workspace /tmp/duong/dan/isolated-workspace
node m0.5/project-control/local-task-submit.mjs --task /duong/dan/task.json --workspace /tmp/duong/dan/isolated-workspace --json
node m0.5/project-control/local-task-submit.mjs --help
```

Luồng intake gate (WS746): validate bằng WS573 (thêm `request_id`/`idempotency_key`/`approval_ref`/`file_ownership`) -> dưới cùng TaskBoard lock: ghi intent audit hash-chain tại `<workspace>/intake-audit/` (tái sử dụng `dispatch-intent-audit`, fsync + verify; replay request identity -> `DUPLICATE_REQUEST_ID` trước khi ghi board) kèm quyết định governance `NOT_GRANTED` fail-closed (`approval_ref` chỉ là provenance) -> kiểm tra trùng `task_id`/dependencies -> append qua TaskBoard hiện có (`load/validateBoard/save`, atomic + fsync) vào `<workspace>/TASK-LEDGER.json` với board state `CREATED`, `owner/lease` rỗng, `attempt_count` 0, kèm `trace_id` -> reload xác nhận -> result audit -> trả manifest evidence `cai-intake-manifest-v1` (task/ledger sha256, audit record ids/last_hash/verified, `dispatchable:false` + `governance_reasons`). Lần thử bị chặn (duplicate/missing-dep) được ghi INTENT+RESULT `BLOCKED` trong audit, ledger không bị mutate; ledger corrupt/schema lạ fail-closed không ghi audit. Không claim, không authorize, không dispatch, không execute — dispatch vẫn cần `authorizeDispatch` ALLOW ngay trước side effect. Workspace phải resolve ra ngoài repo, không chứa segment operational `supervisor-state`, thư mục audit không được là symlink; exit `0` khi SUBMITTED, `1` khi input/workspace/ledger/audit không hợp lệ, `2` khi lỗi usage.

## Isolated board view (read-only)

Xem board trong isolated workspace mà không ghi/migrate/claim:

```bash
npm run mvp:board -- --workspace /tmp/duong/dan/isolated-workspace
npm run mvp:board -- --workspace /tmp/duong/dan/isolated-workspace --task TASK-001
npm run mvp:board -- --workspace /tmp/duong/dan/isolated-workspace --json
node m0.5/project-control/local-task-board-view.mjs --help
```

CLI chỉ đọc đúng `<workspace>/TASK-LEDGER.json` qua `TaskBoard.load()`/`validateBoard()` hiện có sau khi workspace được canonicalize ra ngoài repo và ngoài operational `supervisor-state`. List gồm ID/mô tả/priority/state; detail gồm cả acceptance, class/kind và từng dependency với trạng thái present/missing (kèm state/done_verified). Authorization luôn hiển thị `NOT_GRANTED` và eligibility `NOT_EVALUATED` — trạng thái như `CREATED` không bao giờ được suy diễn là có thể dispatch. Workspace/ledger chưa tồn tại, ledger corrupt/legacy schema/board invalid đều lỗi rõ ràng và không tạo/sửa file; exit `0` khi xem OK, `1` khi workspace/ledger/task lỗi, `2` khi lỗi usage.

## Isolated readiness check (offline data only)

Kiểm tra độ sẵn sàng dữ liệu của task trong isolated workspace:

```bash
npm run mvp:check -- --workspace /tmp/duong/dan/isolated-workspace
npm run mvp:check -- --workspace /tmp/duong/dan/isolated-workspace --task TASK-001
npm run mvp:check -- --workspace /tmp/duong/dan/isolated-workspace --json
node m0.5/project-control/local-task-readiness.mjs --help
```

Kết quả từng task là `READY_FOR_REVIEW` (schema/handler hợp lệ, mọi dependency `DONE_VERIFIED`, không có yêu cầu cần inventory), `BLOCKED` (dependency thiếu/chưa DONE, field/handler/capability/resource không hợp lệ), hoặc `NOT_EVALUATED` (còn field chưa đánh giá được như capability/tool/model/resource khi chưa có trusted worker inventory; `BLOCKED` được ưu tiên hơn `NOT_EVALUATED`). Output kèm từng check, lý do và `indeterminate_fields`; authorization luôn `NOT_GRANTED`. Đây chỉ là kiểm tra dữ liệu offline — không đổi state/history, không claim/authorize/dispatch/execute, không tự chọn worker hay bịa inventory. Exit `0` khi kiểm tra hoàn tất (kể cả kết quả BLOCKED/NOT_EVALUATED), `1` khi workspace/ledger/task lỗi, `2` khi lỗi usage.

## Isolated task export (read-only)

Xuất một task từ isolated workspace theo JSON schema có version:

```bash
npm run mvp:export -- --workspace /tmp/duong/dan/isolated-workspace --task TASK-001
npm run mvp:export -- --workspace /tmp/duong/dan/isolated-workspace --task TASK-001 --json
npm run mvp:export -- --workspace /tmp/duong/dan/isolated-workspace --task TASK-001 --include-dependencies
node m0.5/project-control/local-task-export.mjs --help
```

Export dùng loader WS575 và đánh giá readiness WS576 trực tiếp: JSON có `schema: cai-isolated-task-export-v1`, `export_schema_version: 1`, task đã redact (không gồm lease/checkpoint/history/evidence vận hành), readiness đầy đủ của task gốc và `dependency_closure`. Không có `--include-dependencies`, chỉ xuất task gốc (`closure.count=1`, kể cả khi readiness BLOCKED). Khi có cờ này, closure được xuất theo thứ tự DFS đã khai báo, mỗi dependency đúng một lần, giữ nguyên ID/state thật; cycle (kể cả tự phụ thuộc) hoặc dependency thiếu làm toàn bộ export fail-closed không xuất một phần. Workspace/ledger/task lỗi exit `1`, usage exit `2`; không ghi ledger, không spawn process, authorization luôn `NOT_GRANTED`.

## Isolated task import (all-or-nothing)

Nhập gói JSON do WS577 export vào một isolated workspace (có thể khác workspace nguồn):

```bash
npm run mvp:import -- --workspace /tmp/duong/dan/isolated-workspace --file /path/to/export.json
npm run mvp:import -- --workspace /tmp/duong/dan/isolated-workspace --file /path/to/export.json --json
node m0.5/project-control/local-task-import.mjs --help
```

Import chỉ chấp nhận `cai-isolated-task-export-v1` version 1, validate toàn bộ gói (schema/task fields/handler params/closure) trước khi ghi, từ chối trùng task ID trong gói và trên board đích (không overwrite), và kiểm tra dependency thỏa mãn từ gói ∪ board đích (closure package phải tự chứa toàn bộ, không cycle). Ghi nằm dưới `TaskBoard.withLock` hiện có với atomic save + reload xác nhận, nên lỗi bất kỳ đều không ghi một phần. Hàng nhập được lưu reset về `CREATED` (owner/lease/evidence rỗng, history `IMPORTED`) bất kể state nguồn hay claim trong gói; authorization luôn `NOT_GRANTED`, không claim/dispatch/execute. Exit `0` khi IMPORTED, `1` khi gói/workspace/ledger lỗi (không ghi gì), `2` khi lỗi usage.

## Vòng đời MVP cô lập (WS579)

Toàn bộ vòng INTAKE → SUBMIT → BOARD → CHECK → EXPORT → IMPORT được kiểm chứng đầu-cuối bằng một test duy nhất (`ws579-isolated-mvp-roundtrip.test.mjs`, nằm trong `npm run test:mvp`): ba task nhiều tầng được intake/submit qua CLI vào workspace nguồn tạm, export kèm closure, import vào workspace đích mới, với các kiểm tra âm tính (duplicate, thiếu dependency, gói bị chỉnh sửa, workspace sai) — không cần script mới. Task nhập luôn reset về CREATED và readiness được đánh giá lại trên board đích.

## Workflow ngắn nhất (WS580)

Một lệnh read-only hướng dẫn từng bước và in đúng lệnh kế tiếp — không tự chạy bước nào:

```bash
npm run mvp:workflow -- --sample-task
npm run mvp:workflow -- --workspace /tmp/duong/dan/isolated-workspace
npm run mvp:workflow -- --workspace /tmp/duong/dan/isolated-workspace --task SAMPLE-001
npm run mvp:workflow -- --workspace /tmp/duong/dan/isolated-workspace --json
node m0.5/project-control/local-mvp-workflow.mjs --help
```

Workflow ngắn nhất từ đầu: lấy task mẫu (`mvp:workflow -- --sample-task > task.json`, hoặc dùng trực tiếp `docs/examples/local-task.sample.json`) → `mvp:intake` → `mvp:submit --workspace <ws-tạm>` → `mvp:board`/`mvp:check` → `mvp:export --include-dependencies` → `mvp:import` vào workspace đích khác. Guide phân biệt stage `NOT_CREATED`/`WORKSPACE_EMPTY`/`EMPTY_BOARD`/`HAS_TASKS`, liệt kê task + readiness hiện có và đánh dấu từng bước done/current/pending; lỗi kèm `fix` ngắn gọn (không stack trace, không secret). Guide không tạo workspace/ledger, không ghi và không thực thi lệnh nào trong các bước nó hiển thị.

## Đóng gói bàn giao offline (WS583)

Kiểm tra cấu trúc gói trước khi copy bằng checker read-only (không tạo/sửa gì):

```bash
node m0.5/project-control/local-handoff-check.mjs                # tier mvp
node m0.5/project-control/local-handoff-check.mjs --tier integrated --json
node m0.5/project-control/local-handoff-check.mjs --root /duong/dan/ban-sao
```

- **Tier `mvp` (tối thiểu để chạy MVP offline):** `package.json`, `README.md`, `AGENTS.md`, `docs/` (gồm handoff và task mẫu), các CLI local-*.mjs cùng transitive imports trong `m0.5/project-control` (task-board, cai-runner/supervisor, coordinator/controlled-executor, sandbox-profile, handler/capability/result/dispatch/mutation/ownership/replay), `m0.5/lib/canonical-hmac.mjs`, toàn bộ package `m0.5/cpea-v2/privileged-gateway/*.mjs`, `m0.5/r77-distributed/src/recovery-decision.js` (kèm `package.json` type=module của r77 và lib — thiếu chúng file `.js` bị hiểu là CommonJS), `continuous-autonomy.mjs`, `evidence-retention.mjs` và test helper ws44. Không cần `npm install` cho tier này.
- **Tier `integrated` (thêm cho full regression):** toàn bộ `m0.5/project-control/tests` (gồm helpers), `m0.5/approval-broker/{src,tests,package.json,config/allowlist.json}`, `m0.5/project-control/dispatch-authorizer.mjs` (adapter broker duy nhất được phép import ApprovalBroker), `m0.5/cpea-v3/...`, `m0.5/r72-distributed/{src}`, `m0.5/r76-distributed/tests`, `m0.5/r77-distributed/{src,tests,p0-006...}`, `m0.5/redbox-adapter`, `m0.5/redbox-connector`, `m0.5/bin`, các artifact gốc `m0.5/CAI-VALIDATED-CANDIDATES.json`, `m0.5/CAI-TEST-MANIFEST.json`, `m0.5/CAI-E05-APPROVAL-AUDIT.md`, `m0.5/CAI-BLOCKER-REGISTER.md`, matrix/graph trong project-control và `package-lock.json`.
- Chỉ copy `package.json` + README + `m0.5/project-control` là **không đủ** cho integrated suite (thiếu các thư mục nền tảng và artifact ở trên) — checker sẽ báo đúng từng đường dẫn thiếu, exit 1, không tự tạo. Đặt bản sao ngoài `/tmp` cho smoke như lưu ý ở đầu tài liệu.

## Đóng gói MVP độc lập (WS585)

```bash
npm run mvp:pack -- --out /duong/dan/thu-muc-moi
npm run mvp:pack -- --out /duong/dan/thu-muc-moi --json
node m0.5/project-control/local-mvp-pack.mjs --help
```

Packer sao đúng các file thuộc tier `mvp` trong `HANDOFF_TIERS` (nguồn sự thật duy nhất của checker), giữ cấu trúc thư mục tương đối, rồi chạy checker trên gói vừa tạo. Đích phải chưa tồn tại và nằm ngoài source repo; nguồn thiếu file, đích đã tồn tại, đích trong repo hoặc `/` đều bị từ chối trước khi ghi, và gói tạo lỗi giữa chừng bị dọn sạch. Source không bị thay đổi. Thư mục đích sau đó chạy độc lập toàn bộ luồng workflow/intake/submit/board/check/export/import và smoke (đặt ngoài `/tmp` cho smoke).

## Nối với điều phối hiện có (WS589)

Task đã submit vào isolated workspace nằm trên đúng một file ledger TaskBoard — đó là trạng thái duy nhất mà submit, board-view, readiness và coordinator cùng đọc/ghi qua API hiện có, không có writer thứ hai:

```text
intake (validateLocalTaskInput)
  -> submitLocalTaskFile (TaskBoard.withLock + atomic save, state CREATED)
  -> runCoordinatorCycle (coordinator.mjs): listReady/evaluateEligibility
     (dependency DONE_VERIFIED, capability/tool/model, resource, lease)
  -> authorizeDispatch (controlled-executor.mjs; mặc định DENY AUTHORIZATION_NOT_CONFIGURED)
  -> executor (guarded runtime khi dispatch thật được cấp riêng)
  -> DONE_VERIFIED chỉ qua validateTaskResult + DF-3 validateLocalEvidenceArtifacts
     (evidence object thật, recompute SHA-256 + containment)
  -> checkpoint <ledger>.checkpoint.json + history trên cùng board
```

Đã kiểm chứng bằng fixture độc lập (`ws589-orchestration-integration.test.mjs`): với authorizer mặc định, coordinator claim rồi DENY và executor không bao giờ được gọi (task về READY, history SUBMITTED→CLAIMED→DISPATCH_DENIED_AUTH→RELEASED); với authorizer stub tường minh trong test, cùng board đi tới DONE_VERIFIED chỉ khi evidence object khớp DF-3 (string evidence/thiếu evidence không bao giờ thành DONE), dependency gate theo thứ tự, và board-view đọc lại đúng ledger đó. Đường này chưa mở dispatch thật: executor thật qua sandbox/OpenCode adapter và bất kỳ ALLOW nào cần grant Owner riêng.

## Coding loop qua coordinator (WS632)

`local-coding-loop.mjs --coordinator` nối đường coding vào đúng pipeline điều phối trên: request được submit (qua `submitLocalTaskFile` hiện có) vào ledger TaskBoard cô lập, coordinator claim theo eligibility, cổng `authorizeDispatch` duy nhất chạy ngay trước side-effect (mặc định DENY `AUTHORIZATION_NOT_CONFIGURED` — executor không bao giờ được gọi), coding executor (apply diff vào copy cách ly + test allowlist của WS623) chỉ chạy sau cổng, và `DONE_VERIFIED` chỉ qua validateTaskResult + DF-3 như mọi task khác. Cùng executor đó cũng chạy được qua `runMacboxAutonomousCycle` (worker-autonomy) với cùng cổng ủy quyền và DF-3; supervisor `recover --dry-run` trên ledger cô lập giữ `owner_session_restore: DISABLED`. Không có coordinator/scheduler/queue/runner mới; approval của promotion (WS624) vẫn là tài liệu cục bộ hash-bound, không phải production ALLOW.

## Cognitive shadow planning (WS637)

`local-cognitive-core.mjs` là lớp propose-only: observe isolated ledger (fail-closed — ledger thiếu/hỏng là BLOCKED, không bao giờ thành board rỗng), plan qua `self-planner.planFromState`/`validatePlan` trên `continuous-autonomy.discoverWork` hiện có (với tùy chọn `repoRoot` tường minh cho fixture cô lập), phân loại blocker, rồi map goal thành coding request đúng schema WS623 (kèm before-hashes) để coding loop/coordinator tiêu thụ ở bước sau. Nó không submit, không dispatch, không execute; mọi text của người dùng được redact bằng `redactSecrets` hiện có trước khi vào proposal.

WS638 thêm bước submit tường minh (`submitCognitiveProposal` / CLI `--submit --workspace <dir>`): tái kiểm proposal (schema/blocker/before-hashes còn đúng với file hiện tại), chuyển thành board task đúng shape WS632 (chỉ `files` + `expected_hashes`; **không** `testCommand`/diff trên board), submit qua `local-task-submit` vào isolated TaskBoard, đọc lại xác minh, rồi chạy một chu kỳ `runCoordinatorCycle` với `defaultAuthorizeDispatch` (DENY). Task bị `DISPATCH_DENIED_AUTH` và release về `READY`; executor (đếm lần gọi) luôn 0 và không tạo intent-audit. Không có đường ALLOW trong module này.

WS639 chứng minh phần còn lại của chu trình bằng fixture harness trên cùng task/board đó: sau DENY mặc định, coordinator với authorizer stub **chỉ dùng trong test** (ALLOW scoped đúng một task_id fixture) cho coding executor hiện có apply patch vào copy cách ly và chạy test trong sandbox; patch sai → `CODING_TESTS_FAILED` + release `READY` (failure được phát hiện, không DONE giả); một lần sửa trong biên (diff chỉ chạm files đã khai báo, testCommand giữ nguyên, tối đa 1 repair) → retest xanh → DF-3 → `DONE_VERIFIED` + completion report. Nếu repair vẫn đỏ, chu trình dừng ở `READY` và không thử quá biên. Nội dung patch do fixture đóng vai proposer; mọi gating/thực thi/evidence là machinery thật. Production authorization vẫn NOT_GRANTED.

WS640 thêm `model-registry.mjs`: registry ngoại tuyến với danh tính `provider/model_id@model_version` chính xác (thiếu/sai version, trùng identity, field lạ, capability lạ đều bị từ chối bằng mã lỗi), fingerprint SHA-256 trên entry đã chuẩn hóa để ghim danh tính, và Capability Profile dựa trên bằng chứng — khai `verified` mà không có evidence `{path, sha256}` hợp lệ bị từ chối, evidence được tính lại trên đĩa khi có evidence root. `checkModelUsable` chỉ đạt khi model `AVAILABLE` + `FREE` (PAID/UNKNOWN bị chặn theo chính sách offline-first) và mọi capability task yêu cầu đều nằm trong tập verified (tái sử dụng `validateCapabilityProfile`); kết quả luôn kèm `authorization: NOT_GRANTED`. Module không import mạng/child_process và không tạo coordinator/runner/adapter mới.

WS641 thêm `task-intelligence-router.mjs`: `classifyTask` (rule xác định trên title/description/acceptance/kind; task_type tường minh hợp lệ thắng rule, không có tín hiệu thì `TASK_TYPE_UNCLASSIFIED` fail-closed thay vì đoán; trường vận hành như owner/lease/authorization bị từ chối) suy ra required_capabilities theo vocab hiện có, context_required (tường minh hoặc ước lượng tất định), tool_requirements, priority, constraints và task_state; `routeTask` dùng `checkModelUsable` của WS640 trên tập capability verified + kiểm context đủ, xếp hạng right-sized (ít surplus nhất, context nhỏ nhất vừa đủ), fallback tối đa 3 (vượt hard-cap → BLOCKED), không model nào đạt → `NO_ROUTE` giữ nguyên classification. Checkpoint/task_state được deep-clone + fingerprint SHA-256 và mang xuyên suốt; module không ghi file/board nào nên writer duy nhất vẫn là TaskBoard hiện có, và mọi kết quả routing đều `authorization: NOT_GRANTED`.

WS642B thêm `shared-model-core.mjs` — canonical source của Shared Model Intelligence & Fallback Core, dùng chung với plugin `model-fallback` qua một bản vendored byte-identical trong thư mục plugin (test WS642B ghim hash hai bản; thiếu bản vendored trên máy/clone khác thì test đó skip tường minh). Core cung cấp: parse/ref round-trip cho model ID nhiều `/` (chỉ tách tại `/` đầu tiên), pins theo đúng ref→(provider,model_id,model_version,fingerprint) với fail-closed cho ref chưa pin/trùng pin/fingerprint lệch, map 8 task types→heavy/light, `assessRuntimeProfile` biến profile đã học của plugin thành evidence verdict (chưa học = trung lập, đã học mà yếu = loại), và `buildCandidateRefs`/`buildSharedSnapshot` dựng danh sách ref bị chặn FREE/AVAILABLE/verified/context. Phía plugin chỉ có thêm nhánh opt-in trong `applyRouting`/`pickNext` (refs dùng chung vẫn phải qua eligibleCandidates/cooldown/quota sẵn có) và cấu hình `sharedCore.enabled` — **mặc định và hiện tại đang tắt**, nên plugin live giữ nguyên hành vi; rollback là khôi phục hai file backup `*.bak-ws642b-20261211T235545` và gỡ hai file mới trong thư mục plugin.

WS643 thêm `model-snapshot-pipeline.mjs` phía CAI (không đụng plugin live): `buildVerifiedSnapshot` bắt buộc evidence root để tính lại evidence của WS640, validate pins của shared core kèm `cost_source` tường minh cho FREE, resolve từng pin đúng version (không suy diễn), rồi đóng gói envelope `cai-verified-snapshot-v1` với `registry_fingerprint`, `pins_fingerprint` và `content_hash` tất định trên canonical JSON. `verifyVerifiedSnapshot`/`consumeVerifiedSnapshot` từ chối snapshot sai schema/hash, pins fingerprint lệch, registry stale, evidence hỏng trên đĩa, hoặc route chứa model không FREE/thiếu `cost_source`; consume tính lại refs và để runtime profile đã học (WS642B) loại primary yếu để fallback tiến lên, luôn kèm `authorization: NOT_GRANTED`.

WS644 thêm `model-inventory.mjs`: dựng inventory từ ba nguồn cục bộ (cấu trúc provider/model trong `opencode.jsonc` — không đọc giá trị credentials/settings, `fallback-chain.json`, và `model-profiles.json` đã học) với dấu vết nguồn + SHA-256 từng file và thời điểm kiểm tra. Kỷ luật bằng chứng: hậu tố `:free` không bao giờ tự thành FREE (chỉ local-runtime `llama-local` được xác minh FREE kèm `cost_source`), version thiếu nguồn giữ `UNVERIFIED` nên không vào được WS640 registry hay shared route, context/quota lấy từ config/profile kèm nhãn nguồn (gồm phân biệt giá trị mặc định 64000 chưa học). Inventory vận hành hiện có 1.295 rows, trong đó 8 FREE local đã xác minh (4 nằm trong plugin chain) và không row nào có version — đây là trạng thái "sẵn sàng tiếp nhận", chưa phải routes vận hành.

WS645 thêm `local-model-identity.mjs`: audit chỉ-đọc tính lại SHA-256 của từng artifact local (blob được map bởi `start_llama_server.sh` — 3 blob khớp đúng digest trong tên file — và 5 file Jan), phân tách rõ alias/tag mutable, artifact digest bất biến, runtime version (không bao giờ dùng thay model version) và upstream version (vẫn chưa xác minh được từ metadata đã đọc). Version token đưa vào registry là revision theo digest `sha256-<16>` với `version_basis` ghi rõ; mỗi entry kèm identity evidence record riêng (kiểm chứng trên đĩa ở WS643 load) và chỉ claim capability `read` đã verified. Artifacts vận hành: `m0.5/project-control/local-models/{local-model-identities.json, operational-registry.json, operational-pins.json, evidence/*.identity.json}`. Snapshot từ registry này verify/consume đạt nhưng routes trống đúng lý do (chưa có write/test verified, context cấu hình 4–8k so với mốc đại diện 64k) — không tự suy diễn để lấp.

WS654 (audit chỉ-đọc, test khóa ma trận từ chính các artifacts) phân loại 9 ref theo evidence hiện có: `CONTEXT_MISMATCH` cho k2/gemma-heretic/gemma-it/pollard (có clean-pass nhưng context phục vụ 4–8k < mốc đại diện 64k, dù trần GGUF khai báo tới 131k), `INSUFFICIENT_EVIDENCE` cho llama3.2/qwen2.5-instruct/qwen3-0.6b/qwen3-1.7b (0 clean-pass), `UNSUPPORTED` cho `freellmapi/auto` (không identity/FREE độc lập, upstream lỗi). Đánh giá ở tier theo context phục vụ cho thấy k2 đủ điều kiện TESTING và k2/gemma-it/pollard đủ RESEARCH nếu Owner sau này chốt tiers — batch này không hạ ngưỡng, không tạo route vận hành, và không thay đổi pipeline.

WS655A thêm `local-resource-policy.mjs`: chính sách local-model thuần (không router mới) — local là fallback cuối sau hosted FREE đã xác minh, chỉ nhận task nhỏ độc lập trong context phục vụ hiện có (không tự tăng), timeout mặc định 300s với ngoại lệ 600s cho CODING/REPAIR trên model đã có clean-pass cùng loại, tối đa một lần dispatch lại, task ước lượng vượt tier phải chia nhỏ trước khi giao (estimator của WS641 làm thước), checkpoint được giữ nguyên byte-for-byte qua đánh giá policy. Audit timeout trong plugin cho thấy plugin có retry-once cho transient, chặn retry từ attempt≥2 cho lỗi nghiêm trọng, cooldown/slow-threshold, trần switch mỗi prompt và abort của chính nó cho các lệnh phụ trợ — nhưng không có deadline tổng 5 phút cho một lượt agent, đó là phần chính sách phía CAI phải tự giữ. Cổng hosted FREE (`evaluateHostedFreeEligibility`) đòi đủ sáu tiêu chí: giá 0 công bố, hạn mức đã biết, tool-calling đã xác minh, identity thượng nguồn đã biết, privacy đã duyệt và tương thích OpenCode — thiếu một là fail-closed.

WS656 truy vết đường dispatch thật để chuẩn bị tích hợp policy và kiểm chứng bằng fixture trên coordinator thật: `makeOpenCodeExecutor` đã mặc định `taskTimeoutMs=300000` với classification `TIMEOUT` retryable (mức retry nội bộ của runner vẫn giữ nguyên, khác với dispatch lại sang model khác của policy), còn `runCoordinatorCycle` có `execTimeoutMs` mặc định **tắt** — điểm tích hợp chính xác là đặt backstop này lớn hơn deadline của runner một biên nhỏ, kèm policy gate ở `preDispatchHook`/trước dispatch và executor tôn trọng `AbortSignal` trong ctx; timeout qua coordinator kết thúc UNKNOWN fail-closed và checkpoint trên board được giữ nguyên (đã kiểm chứng trực tiếp). User-cancel (lỗi mang mã riêng) phải dừng không failover; process timeout của runner khác với user cancel ở chỗ được phân loại riêng. Fixture READ 8245 tokens vượt Tier A khi tính cả output reserve (còn 7168 usable) nên phải chia theo file (mỗi file ~6155 vừa) thay vì cắt thầm. Chi tiết call graph, danh sách module cần sửa ở batch triển khai và test plan nằm trong báo cáo WS656 — batch này không sửa đường dispatch nào.

WS657 triển khai nối đó theo quyết định Owner (Resource Policy v1, tiers A/B/C/L): `local-resource-policy` có thêm `checkPolicyDispatch` (cộng scaffold 3700 + output reserve 1024 vào mọi ước lượng trước khi đối chiếu tier — không bên gọi nào được tự trừ hai khoản này), `runCodingCoordinatorCycle` nhận `policyDispatch: {servingContext, hasCleanPassForTask, checkpoint?}` tùy chọn — gate chạy trước submit, fail thì không tạo ledger; pass thì executor nhận deadline của policy (bị chặn bởi `timeoutMs` của caller) và coordinator nhận backstop +30s. Trong `coordinator.mjs`, lỗi `USER_CANCEL` được release về READY giữ checkpoint và không ghi UNKNOWN (đã kiểm chứng trên board fixture); mọi đường cũ không truyền `policyDispatch` giữ nguyên hành vi. Không có timeout/retry engine mới, cổng `authorizeDispatch` và DF-3 không đổi.

WS658 kiểm chứng end-to-end các điểm nối đó trên coordinator thật với tiến trình con thật (sleep bị giết qua AbortSignal, không orphan; lưu ý executor OpenCode thật dùng `spawnSync` với timeout riêng của runner nên backstop của coordinator là lưới an toàn chứ không tự giết được tiến trình khi executor phớt lờ signal): timeout ra UNKNOWN giữ checkpoint, user-cancel release READY không failover, lease hết hạn reconcile về UNKNOWN giữ checkpoint, và tổng attempts bị chặn bởi runner transient-once cộng đúng một lần dispatch lại của policy (không cộng dồn vô hạn). Caller CLI hiện chưa truyền `policyDispatch` — kiểm tra tĩnh trong test khóa trạng thái đó; bật cho caller vận hành vẫn là quyết định riêng.

WS660 bổ sung decision consultation vào chu trình autonomous (module `autonomous-coding.mjs`): khi task tự nêu lựa chọn/phương án/trade-off, chu trình tham vấn các model được chỉ định bằng văn bản thuần (agent plan, không sửa file), chấm proposal theo tiêu chí minh bạch suy từ task (nêu file đã khai báo, nêu lệnh kiểm chứng, khung một-lần-sửa; trừ điểm nếu đề xuất chạm origin trực tiếp), và lưu decision record append-only kèm hash từng dòng trong workspace. Lượt thật: gemma-it được tham vấn cho proposal có nội dung thật (775 ký tự, score 2) và được chọn; k2 thực thi tới DONE_VERIFIED. Tự phát triển trên bản copy module thật (thêm hàm nhỏ) vẫn chưa tạo được diff với k2 lẫn gemma-it trong ngân sách — chu trình ghi FAILED trung thực, không DONE giả.
WS655 tổng hợp thành tài liệu quyết định cho Owner (test khóa ma trận workload×tier từ chính các artifacts): tiers A/B/C/L neo theo context *đang phục vụ* kèm giới hạn kích thước task (estimator WS641 + trần diff 64KiB của coding loop) và điều kiện fail-closed; phân tích khoảng trống cho llama3.2 (timeout do tốc độ/loop), qwen2.5-instruct (nhanh nhưng sai nội dung), qwen3-0.6b (nhỏ nhất, sai hết) và qwen3-1.7b (context phục vụ 4096 < một lượt agent ~5,2k tokens); và hosted FREE có nguồn độc lập — catalog công khai của OpenRouter liệt kê nhiều model `pricing.prompt=completion=0` có tools (meta/muse-ember-1.1:free 1.048.576 ctx, recursive/flint, nvidia nemotron :free, google gemma :free, liquid lfm :free) trong khi trang pricing Gemini chính thức xác nhận một số model ở free tier (cảnh báo: dữ liệu free tier được dùng để cải thiện sản phẩm). Không mục nào trong số này được đưa vào route/registry trong batch nghiên cứu.

WS646 thêm `gguf-metadata.mjs`: parser header GGUF chỉ-đọc (v2/v3, giới hạn đọc 16MiB) trích architecture/general.name/file_type/context_length khai báo/tokenizer/chat-template cho 8 artifact local — audit artifact nằm ở `local-models/gguf-metadata.json`. Phát hiện chính: context khai báo trong GGUF (gemma/qwen2 32.768; qwen3 40.960; k2/llama3.2 131.072) cao hơn nhiều context đang cấu hình phục vụ trong launcher (4.096–8.192), nên routing phải neo theo giới hạn đang phục vụ. Audit cũng xác định mốc đại diện 64.000 của snapshot là profile kế thừa từ mặc định 64k của plugin chứ không phải yêu cầu đã chứng minh của workload CAI (ước lượng theo task của WS641 cho task nhỏ chỉ từ ~4.096), và thiết kế benchmark offline tối thiểu trong báo cáo WS646 (chưa chạy inference).

WS647 đã chạy benchmark thật trong một profile OpenCode cách ly (chain của bản copy plugin bị giới hạn đúng một ref allowlist mỗi lượt; plugin/config live không bị sửa, `sharedCore` vẫn tắt): 26 lượt — hosted `freellmapi/auto` FAIL 4/4 (upstream route exhaustion/DNS, actual model luôn là ref đã xin, không switch ngoài allowlist), local READ+PLAN cho 8 model và CODING/REPAIR cho k2/llama3.2/qwen3-1.7b. Clean pass (không timeout, exit 0): k2 READ (127,9s), pollard PLAN (62,7s), k2 REPAIR (182,6s) — bằng chứng L3 cho repair của k2 ở fixture; 6 timeout bị tính FAIL, gemma×2 + qwen3-0.6b FAIL do ECONNREFUSED khi start runtime, qwen3-1.7b FAIL do request ~5,2k tokens vượt context phục vụ 4096. Evidence đầy đủ (model × task × latency × version token × actual model) tại `m0.5/project-control/benchmark-results.json`; capability trong operational registry **không** được tự nâng từ kết quả này.

WS648 nối thêm 20 lượt (evidence cũ giữ nguyên, gắn nhãn batch): nguyên nhân ECONNREFUSED được xác định là `localProfileFor` trong plugin chỉ map 5/8 local model — gemma×2 và qwen3-0.6b trả `unknown-local-model`; vá mapping chỉ trong bản copy cách ly đã làm cả ba chạy thật (gemma-heretic READ clean-pass 34s, gemma-it PLAN clean-pass 50s; qwen3-0.6b vẫn FAIL với output sai/exit 1). CODING/REPAIR cho 5 model chưa có ở WS647 đều FAIL sạch (exit 0, đáp án/file không đạt); k2 retry PLAN (183s) và CODING (163s) đều clean-pass với prompt gọn; llama3.2 READ retry vẫn timeout 300s; hosted probe một lần duy nhất vẫn FAIL upstream. Tổng 46 lượt, 7 clean-pass, 0 switch ngoài allowlist. Plugin live giữ nguyên mapping lỗi và flag OFF.

WS649 thêm `freellm-optimization.mjs` (nghiên cứu offline, không gọi API): bản đồ cơ chế `freellmapi/auto` từ bằng chứng cục bộ — provider openai-compatible một model `auto`, upstream tự định tuyến (evidence WS647/648: 115 routes checked, 52 rate-limited/cooldown, 63 lacks tool-calling, 328 skipped vì thiếu key theo platform, soonest reset ~81–87s; plugin học từ header 429 thành rest 1800s và quota caps calls=3/tokens=96/window=3600) — cùng bảng lỗi ánh xạ đúng `freeLLMPolicy` (`routes-exhausted` cắt retry và chờ reset có trích từ text, `capability-mismatch` rest ngắn + preferBigTool, transient 502/503/EAI_AGAIN cho đúng một lần retry), quy tắc `actual_model=UNKNOWN` cho `auto` khi không có dòng routed/switch thành công nêu model cụ thể, và prompt dựng theo ngân sách từng task với excerpt cắt cứng. Chính sách FREE của plugin là khai báo cục bộ, không phải bằng chứng giá độc lập từ nhà cung cấp — điểm này được giữ nguyên trong mọi kết luận.

WS650 đã kiểm chứng thực nghiệm prompt tối ưu WS649 trên các model đối chứng local trong profile cách ly (7 lượt, cùng scorer WS647/648, append vào evidence với `batch: ws650`): **0 clean-pass** — k2 timeout ở READ/PLAN/CODING rồi lỗi "server is shutting down" ở REPAIR sau khi client bị kill; gemma-it PLAN và pollard PLAN nhanh hơn lượt cũ nhưng output không đạt rubric (thiếu tên file trong đáp án); heretic READ trả rác dạng tool-call giả. Đo lường cho thấy prompt tối ưu thực ra dài hơn prompt cũ ở READ (185 so với 109 ký tự) vì overhead template cộng excerpt inline, và việc bỏ vòng tool-read làm đổi hành vi model theo hướng tệ hơn. llama3.2 không chạy lại vì prompt mới không nhỏ hơn một cách đáng kể (185 so với 109 ký tự trên nền scaffold ~3,7k tokens); qwen3-1.7b không chạy lại vì chưa có duyệt tăng context. Kết luận của batch là `PARTIALLY_COMPLETED`: thiết kế tối ưu chưa được thực nghiệm ủng hộ và không có routing/capability nào được nâng từ kết quả này.

WS651 là audit sâu chỉ-đọc + prototype cách ly trên plugin `model-fallback` (bản copy trong thư mục tạm, fake ctx, không sửa live): cả 16 kiểm tra prototype (phân loại lỗi 429/401/context-limit/rout­es-exhausted, routing prompt thật → switchModel, pickNext theo tried-set, cooldown loại ứng viên, quota/context preflight từ profile đã học, nén L1 cho log lặp và blob một dòng, loop guard lặp tool) đều đạt qua `__test` surface của chính plugin. Kết luận thiết kế: CAI-side chỉ nên sở hữu identity/pins/snapshot/evidence-evaluation và cổng authorizeDispatch; plugin sở hữu mọi thứ runtime (chọn model, failover, cooldown, học quota/context, nén ngữ cảnh, vòng lặp, llama lifecycle). Thiếu sót thật được ghi gồm mapping Jan 3/8 model trong `localProfileFor`, `freeLLMPolicy` không tự khớp cụm "All models exhausted" (được `classify().exhaustedAll` bù ở tầng trên), và chưa có version identity trong ref — hợp đồng tối thiểu và thứ tự ưu tiên đã thiết kế trong báo cáo WS651, mọi thay đổi live cần Owner duyệt riêng.
WS667 nối shadow selection vào CLI thật bằng cờ `--shadow-registry` (đọc registry đã xác minh, tính hash file tại chỗ, kèm `--privacy-sensitive` tùy chọn) và cộng output reserve vào context yêu cầu của shadow cho nhất quán với policy gate; audit end-to-end từng stage kèm caller thực tế nằm trong báo cáo WS667 (CLI mặc định không truyền shadow/policy trừ khi được chỉ định tường minh).

WS652 chứng minh tích hợp cách ly end-to-end (test trong repo chạy trên bản copy plugin trong thư mục tạm): vá tối thiểu 3 dòng mapping Jan trong `localProfileFor` của bản copy làm đủ 8/8 local model resolve đúng profile và context phục vụ khớp WS645 (model không tồn tại fail-closed `unknown-local-model`); verified snapshot do pipeline CAI sinh (fixture entries có pin+evidence) được plugin copy — với `sharedCore` bật **chỉ trong fixture ctx** — tôn trọng đúng primary heavy/light và failover tiến trong danh sách ứng viên dùng chung. Plugin/config/profiles live không bị sửa; snapshot vận hành thật vẫn trống route như WS645 cho tới khi có capability evidence tương ứng.

## Sẵn sàng nối ApprovalBroker (chưa kích hoạt)

WS669 đóng lại khoảng trống self-development bằng model thật: `meta/muse-ember-1.1:free` (FREE đã xác minh, CODING 5/5 ở WS662) tự sinh diff thêm `describePolicy()` cho bản copy cách ly của chính `local-resource-policy.mjs`; diff được controller trích xuất, kiểm tra phạm vi, áp bằng `git apply --check` rồi verify qua coordinator tới DONE_VERIFIED (evidence trong `reports/model-patch-evidence.json`). Diff vẫn **chưa** được áp vào origin — việc áp dụng cần quyết định riêng.

Điểm nối nhỏ nhất đã tồn tại: `dispatch-authorizer.mjs` (`createBrokerDispatchAuthorizer`) là adapter duy nhất được phép import ApprovalBroker, trả về hàm đúng chữ ký `authorizeDispatch(request)` mà coordinator/controlled-executor/worker-autonomy/supervisor đã nhận qua injection. Hôm nay broker chỉ trả DENY ở mọi nhánh dispatch (request hợp lệ thành `PENDING_OWNER_APPROVAL`; sai action/params/binding thành `INVALID_REQUEST`/`BINDING_REJECTED`; hết hạn không tạo quyền mới), và `isAuthorized` chỉ chấp nhận đúng `decision:'ALLOW'` kèm `auditIntegrityOk !== false`. WS591 đã kiểm chứng contract này bằng broker thật trên fixture và qua coordinator (DENY -> executor 0 lần gọi). Việc wire broker vào production, mở bất kỳ nhánh ALLOW nào, hay chuyển task sang operational board đều cần quyết định Owner riêng — xem báo cáo WS591.

## Khôi phục broker trên fixture (WS594)

Khi sao chép một thư mục broker phục vụ diễn tập/khôi phục, hãy sao kèm nguyên vẹn `state.json`, file `wal.jsonl` và thư mục `dispatch-audit/` (kèm checkpoint) rồi đối chiếu SHA-256 trước/sau. Broker khôi phục từ bộ ba này nạp lại request PENDING ở đúng fingerprint; WAL hỏng từng dòng bị `MockWAL.load()` phát hiện (`WAL_INVALID_JSON`/`WAL_CHECKSUM_MISMATCH`), dispatch-audit bị sửa bị `verifyDispatchAuditStore` chặn ở BLOCKED, state hỏng làm `ApprovalBroker.create` fail-closed ngay khi nạp, và lock broker là single-writer có timeout. Khôi phục không bao giờ tạo ALLOW: quyết định vẫn DENY cho tới khi có grant kích hoạt riêng.

## Module chính

- `m0.5/project-control/local-mvp-smoke.mjs` — lệnh smoke một-lệnh, fixture tự tạo/tự dọn.
- `m0.5/project-control/local-task-intake.mjs` — intake/preview một task JSON, read-only, không dispatch.
- `m0.5/project-control/local-task-submit.mjs` — submit task đã validate vào TaskBoard ledger trong workspace cô lập; chỉ lưu, không claim/dispatch.
- `m0.5/project-control/local-task-board-view.mjs` — xem list/detail board cô lập qua `TaskBoard.load()`; read-only, không migrate/claim/dispatch.
- `m0.5/project-control/local-task-readiness.mjs` — kiểm tra offline schema/dependencies/handler/capability/resource của task cô lập; không chọn worker, không tạo inventory giả.
- `m0.5/project-control/local-task-export.mjs` — xuất một task cô lập (kèm dependency closure tùy chọn) theo `cai-isolated-task-export-v1`; read-only, không ghi ledger.
- `m0.5/project-control/local-task-import.mjs` — nhập gói export v1 vào isolated workspace bằng TaskBoard lock/atomic save hiện có; all-or-nothing, reset về CREATED.
- `m0.5/project-control/local-mvp-workflow.mjs` — guide read-only theo stage của isolated workspace + lệnh kế tiếp chính xác, kèm `--sample-task`; không tạo/ghi/chạy gì.
- `m0.5/project-control/local-handoff-check.mjs` — kiểm tra cấu trúc gói bàn giao offline theo hai tier (mvp/integrated); chỉ đọc, báo rõ từng path thiếu.
- `m0.5/project-control/local-mvp-pack.mjs` — đóng gói tier MVP thành thư mục mới ngoài repo theo đúng manifest của checker, rồi tự kiểm tra gói vừa tạo; không ghi đè đích đã tồn tại.
- `m0.5/project-control/local-coding-loop.mjs` — vòng coding offline (validate/analyse/plan/diff/apply cách ly/test allowlist); chế độ `--coordinator` chạy qua TaskBoard + coordinator hiện có với cổng DENY mặc định.
- `m0.5/project-control/local-coding-promotion.mjs` — đóng gói review bất biến + promotion vào worktree/branch cách ly sau approval gắn hash (hết hạn, single-use); không chạm `master`.
- `m0.5/project-control/local-cognitive-core.mjs` — cognitive planning + supervised submit: `buildCognitiveProposal` (WS637, observe/plan/propose thuần) và `submitCognitiveProposal`/`runCognitiveTaskBoardIntegration` (WS638, submit qua local-task-submit + một chu kỳ coordinator DENY, executor 0 lần gọi).
- `m0.5/project-control/model-registry.mjs` — Model Registry offline (WS640): validation fail-closed, version identity + fingerprint, capability verified chỉ qua evidence; không gọi provider, không phải authorization.
- `m0.5/project-control/task-intelligence-router.mjs` — Task Intelligence + Model Router thuần (WS641): phân loại 8 loại task, định tuyến theo verified capabilities/context với fallback ≤3; không ghi board, giữ checkpoint, không cấp quyền.
- `m0.5/project-control/shared-model-core.mjs` — Shared Model Core dùng chung với plugin model-fallback (WS642B): ref↔identity, version pins/fingerprint, task-type→route, runtime-profile evidence, candidate refs/snapshot; bản vendored trong thư mục plugin phải khớp hash, flag plugin đang OFF.
- `m0.5/project-control/model-snapshot-pipeline.mjs` — Registry→Verified Snapshot (WS643): build/verify/consume envelope fingerprinted tất định từ registry+evidence+pins; từ chối tamper/stale/thiếu pin; không sửa plugin live.
- `m0.5/project-control/model-inventory.mjs` (+ `model-inventory.json`) — kiểm kê model từ nguồn cục bộ (WS644): FREE chỉ khi có nguồn xác minh (llama-local), version thiếu nguồn là UNVERIFIED; không gọi inference, không đọc credentials.
- `m0.5/project-control/local-model-identity.mjs` (+ `local-models/` artifacts) — immutable identity theo artifact digest cho llama-local (WS645): registry/pins vận hành với evidence từng model; routes trống cho tới khi có capability/context evidence tương ứng.
- `m0.5/project-control/gguf-metadata.mjs` (+ `local-models/gguf-metadata.json`) — đọc metadata header GGUF chỉ-đọc (WS646): architecture/context khai báo/tokenizer/quantization của 8 artifact; metadata không bao giờ tự thành capability evidence.
- `docs/examples/local-task.sample.json` — task mẫu hợp lệ dùng ngay cho intake/submit.
- `m0.5/project-control/coordinator-model-executor.mjs` — composition coordinator + guarded runtime + model adapter.
- `m0.5/project-control/coordinator.mjs` — claim/authorization/DF-3 completion path.
- `m0.5/project-control/controlled-executor.mjs` — dispatch gate và intent/result audit.
- `m0.5/project-control/cai-runner.mjs` — OpenCode executor, parse/redact, evidence enrichment, transient retry theo policy hiện hữu.
- `m0.5/project-control/model-adapter.mjs` — map task sang runtime item và chuẩn hóa result/evidence.
- `m0.5/project-control/result-schema.mjs` — result schema và DF-3 evidence verification.
- `m0.5/project-control/sandbox-profile.mjs` — bwrap profile, system binds tối thiểu, spawn env cố định.

## Luồng xử lý

TaskBoard fixture -> coordinator authorization trước spawn -> guarded runtime/intent audit -> sandbox (`sourceDir` read-only, chỉ writableDir `/tmp/cai-mvp-sandbox-test`, network disabled, env cố định) -> fake OpenCode executable -> parse/redact/enrich evidence -> model adapter -> DF-3 recompute SHA-256/containment -> `DONE_VERIFIED` và RESULT audit -> restart không rerun task đã completed.

DENY và `PENDING_AUTH` không spawn runtime. Evidence thiếu/sai hash/ngoài root, runtime exception/timeout/exit không có evidence hợp lệ, BLOCKED/UNKNOWN/FAILED đều fail-closed và không thành DONE.

## Lỗi thường gặp và cách sửa

Mọi CLI đều trả lỗi một dòng có mã (exit 1 cho lỗi dữ liệu/đường dẫn, exit 2 cho usage) và không in stack trace:

| Thông báo | Nguyên nhân thường gặp | Cách sửa |
|---|---|---|
| `INPUT_NOT_FOUND` | Sai đường dẫn file task/gói | Kiểm tra lại đường dẫn; chạy từ repo root bằng `npm run ...` hoặc đường dẫn tuyệt đối tới file |
| `INVALID_JSON` | File không phải JSON hợp lệ | Mở file kiểm tra dấu ngoặc/phẩy; xuất lại bằng `mvp:export --json` thay vì sửa tay |
| `INVALID_TASK_INPUT` + danh sách field | Thiếu `task_id`/mô tả/acceptance hoặc sai kiểu/enum | Bổ sung các field bị nêu; dùng `mvp:workflow -- --sample-task` làm mẫu |
| `WORKSPACE_INSIDE_REPO` / `OUTPUT_INSIDE_SOURCE` | Workspace/đích đóng gói nằm trong repo | Chọn thư mục tạm **ngoài** repo, ví dụ `/tmp/my-workspace` |
| `DUPLICATE_TASK_ID` | Task đã tồn tại trong workspace | Chọn ID mới (đổi `task_id` trong file) hoặc workspace khác |
| `MISSING_DEPENDENCY` | Dependency chưa có trong gói/board đích | Submit/import dependency trước, hoặc dùng export kèm `--include-dependencies` |
| `OUTPUT_ALREADY_EXISTS` | Thư mục đích đóng gói đã có | Chọn đường dẫn đích mới trống |
| `BOARD_CORRUPT` / `BOARD_SCHEMA_UNSUPPORTED` | Ledger cô lập hỏng hoặc không phải schema v2 | Dùng workspace mới; các lệnh read-only không tự sửa/migrate dữ liệu |
| `TASK_NOT_FOUND` | Sai ID task | Chạy `mvp:board` để xem danh sách ID hiện có |
| Smoke `ENOENT` khi đặt checkout dưới `/tmp` | Sandbox tmpfs che `/tmp` | Đặt checkout ngoài `/tmp` (ví dụ dưới thư mục home); các lệnh còn lại không bị ảnh hưởng |

## Giới hạn hiện tại

- Intake WS573 chỉ preview; submit WS574/import WS578 chỉ lưu vào isolated workspace; board view WS575/readiness WS576/export WS577/workflow guide WS580 và vòng round-trip WS579 chỉ đọc/ghi isolated workspaces tạm — chưa nạp vào board vận hành và chưa dispatch bằng provider thật.
- Chỉ fake executable/injected transport; chưa gọi provider/model/session thật.
- Authorizer ALLOW trong smoke là stub fixture, không phải kích hoạt DF-1 thật.
- Chưa chạy DF-10/live workload, TrustRoot/D4, retention apply hay operational stateDir.
- Git baseline hiện tại trên `master` là commit `e1764a758a24f33fc3e24533337ffe88e8b68b22` (WS620 new-user acceptance; đã gồm merge PR #1 `a949147` và toàn bộ chuỗi WS606–619, tất cả đã push lên GitHub Private `origin/master`). Chuỗi lịch sử neo tại commit `4bbc0a71c3608df53125d6b9b38d7b9067a4133a` (reconcile WS603; cây tại baseline `4bbc0a7` có 573 file) chốt trên WS602 commit `9c25f9a8511f9822d1538d6485b86d841e4ab61d` (cây 571 file) trên initial commit `afea4ce945186d2b4b8277bf62610383dce27bbc` (567 file, root commit, WS600); chưa có tag/release. Lưu ý WS608: ledger vận hành `TASK-LEDGER.json` cố ý không thuộc tier portable nào (không bao giờ vào Git); test hash-tripwire dùng synthetic fixture trên clean clone/CI.

## Bước tiếp theo để tới provider thật

Cần grant/quyết định Owner riêng cho các bước nạp task vào board vận hành và live gates: thiết kế bước chuyển/promotion từ isolated workspace vào board hiện có kèm authorization thật, chọn binary/session/provider thật trong sandbox, cấu hình authorization thật thay stub, xác minh fallback/plugin chain bằng workload offline trước rồi mới tới live smoke, và quyết định retention target/threshold cùng release baseline. Không tự mở rộng quyền từ tài liệu này.

## Cập nhật WS746–WS751 (2026-12-24)

- WS746 intake gate: `mvp:submit` ghi intake-audit hash-chain, task CREATED + trace_id, governance NOT_GRANTED fail-closed, replay/tamper fail-closed.
- WS747 dispatch: `mvp:dispatch` claim qua lease/fencing chỉ khi authorizeDispatch ALLOW ràng buộc request/task/trace; `mvp:trace` timeline đầu-cuối, verify chain, redact.
- WS748 execute/verify/complete: executor inject dưới lease + heartbeat, verify evidence sha256 trong isolated workspace, `DONE_VERIFIED` + final report; mặc định EXECUTOR_NOT_CONFIGURED fail-closed.
- WS749 telemetry vận hành: provider/model/stage/cost_class/tokens/retry/owner_intervention vào execution-audit + final report; `mvp:telemetry` tổng hợp theo model/stage; PAID bị từ chối ZERO-PAYMENT; không benchmark riêng.
- WS750 OpenCode executor: `--opencode-executor --model <provider/model-free>` chỉ model FREE, không `--auto`, cwd isolated, evidence + telemetry FREE.
- WS751 archive rotation: `npm run mvp:archive-rotate -- --dir <archives> [--keep <n>] [--max-age-days <n>] [--apply]`; dry-run mặc định, apply chuyển bản thừa sang `cold/` kèm manifest/audit hash-chain, không xóa vĩnh viễn, hash lệch fail-closed.
- WS753 routing recommendation: `npm run mvp:telemetry -- --workspace <isolated-dir> --recommend [--stage <stage>] [--min-samples <n>]`; chỉ tư vấn model FREE đủ mẫu (mặc định >=5), thiếu mẫu `INSUFFICIENT_SAMPLES`, không tự đổi routing. Worker máy nhỏ/TV box: xem `docs/SMALL-DEVICE-WORKER.md` (chuẩn bị, chưa transport/D2).
- WS755 (2026-12-24): telemetry thật 5/5 mẫu RECOMMENDED (advisory); `mvp:worker-check` validator offline worker máy nhỏ; retention dry-run rotate 0.
