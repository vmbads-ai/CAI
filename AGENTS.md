# CAI Agent Configuration

**Purpose**: Support CAI (Continuous Autonomous Intelligence) foundation work: intake/governance/log/file management/KB/manifest, CI green on Node 18/26.

**Branch**: work on `cai/*` branches from `master`; PR #2 and PR #3 are merged (master `82da5721` at last measure); always measure HEAD/CI dynamically before acting. ChatGPT is out of the operating loop (historical evidence only).

---

## CAI Core Policies (from KB 16-EXECUTION-EFFICIENCY-POLICY, WORK953)

**12 quy tắc mặc định** (E1–E12):
| Mã | Quy tắc |
|---|---|
| `SURVEY_BEFORE_EDIT` | Khảo sát đủ phạm vi + dependency trước khi sửa; không lặp khi trạng thái không đổi; đo lại baseline thay vì tin số cũ. |
| `ONE_CONSOLIDATED_PLAN` | Lập kế hoạch tổng hợp trước triển khai; chọn giải pháp nhỏ nhất nhưng hoàn chỉnh. |
| `ONE_COMPLETE_EDIT_PER_FILE` | Gom mọi sửa của cùng một file trong một lượt chỉnh sửa hoàn chỉnh; tránh đọc/sửa lặp. |
| `REUSE_EXISTING` | Tái sử dụng kiến trúc, module, API, test và cơ chế hiện có; không tạo subsystem/engine trùng lặp. |
| `SINGLE_WRITER_FILE_OWNERSHIP` | Phân công worker theo nhóm file độc lập (tối đa 4); single-writer, ownership rõ. |
| `TEST_BY_GROUP_NO_RERUN_UNCHANGED` | Chạy test theo nhóm liên quan; không chạy lại test PASS khi code/dependency/môi trường không đổi. |
| `GROUP_ERRORS_BY_ROOT_CAUSE` | Gom lỗi theo nguyên nhân gốc, sửa theo cụm, phân loại trước khi kết luận; không sửa assertion để xanh giả. |
| `NO_AUDIT_ONLY_WORK` | Không tạo WORK/báo cáo audit-only không thêm giá trị thực tế. |
| `DO_NOT_STOP_WHILE_FEASIBLE` | Không dừng khi vẫn còn việc độc lập, khả thi và nằm trong phạm vi được cấp quyền; workstream bị chặn không dừng workstream khác. |
| `RECHECK_ONLY_WITH_REASON` | Chỉ đọc/kiểm/sửa lại khi có lý do kỹ thuật cụ thể đã ghi. |
| `PRESERVE_BASELINE_AND_RIGHTS` | Bảo toàn baseline, backup, exact manifest, protected hashes và quyền Git; không tự mở rộng quyền; không commit/push khi chưa được cấp. |
| `ONE_FINAL_EVIDENCE_REPORT` | Cuối chiến dịch: vòng kiểm chứng tổng thể + báo cáo kết quả có bằng chứng, phân biệt VERIFIED theo từng lớp (REPO/TEST/RUNTIME); phần chặn ghi backlog rõ ràng. |

**Quyết định ra quyết định**:
- Ưu tiên giải pháp ít thay đổi nhất nhưng giải quyết đầy đủ vấn đề.
- Không đánh đổi độ chính xác/an toàn để lấy tốc độ.
- Không tuyên bố VERIFIED nếu thiếu bằng chứng ở đúng lớp cần chứng minh.

**Kế thừa CODE**:
- `EXECUTION_EFFICIENCY_POLICY` (frozen) trong `m0.5/project-control/batch-engine.mjs` — tầng thấp nhất, không import vòng.
- `resolveMode()`/`buildProjectSpec()`/`runBatchMode()`/`runProjectMode` đều gắn `efficiency_policy`.
- Worker nhận `ctx.efficiency_policy` trong execution context.

---

## Authorization & Governance (FAIL-CLOSED)

| Quyền | Trạng thái |
|---|---|
| `dispatch_authorized` | Chỉ qua intake gate + `authorizeDispatch` ALLOW ngay trước side effect; mặc định DENY/NOT_GRANTED |
| `commit_authorized` | Branch `cai/*` từ master trong phạm vi Owner/WORK đã cấp |
| `PUSH_AUTHORIZED` | Branch `cai/*`, không force-push; PR + CI Node 18/26 xanh thì merge theo ủy quyền Owner hiện hành |
| **Protected Trio** | MATCH 3/3: lock.js / wal.js / TASK-LEDGER.json — không sửa semantics |
| **Technical decisions** | Trong gói ủy quyền Owner 2026-12-23, Muse quyết/ghi approval_ref/evidence/rollback |
| **Secret scan** | Bắt buộc trên diff trước commit/push; CLEAN mới được đẩy |
| **Zero PAYMENT/PAID** | DENY — không commit secret/token/operational store, không dịch vụ trả phí |

**Fail-closed**: Unknown → block; không blind retry/unsafe auto-resume; no DONE without evidence.

---

## Project Workflow (from KB WS831→08→03→04→15)

**Trước WORK**: Đọc `08-CONTEXT-HANDOFF.md` → `03-CURRENT-STATE.md` → `04-DECISIONS-AND-AUTHORITY.md`; đo lại HEAD/status/census/protected hashes với Git.

**Sau WORK verified**: Cập nhật KB 03 (snapshot có ngày), 05 (history index), 06 (verification ledger), 07 (backlog); refresh snapshot 08; include short Context Handoff trong final report.

**Phân loại failure**: REAL / ENVIRONMENT / TEST-EXPECTATION / CONFIGURATION / PRECONDITION — trước khi kết luận.

**Không**: Tạo runtime/coordinator/subsystem trùng lặp; tự mở rộng quyền/phạm vi; commit secret/untracked chưa phân loại.

---

## CI & Test Status

- PR #2 merged 2026-12-23 (CI Node 18/26 xanh tại head `ccb8c67f`, merge `8ccffa2e`); PR #3 (`cai/foundation-next-01`) merged, master `82da5721`.
- `npm test` = `test:mvp`; chỉ tuyên bố xanh khi GitHub checks thực tế pass tại đúng head.
- **Protected Trio**: hashes `c73c8b95...` (lock.js), `4430dcde...` (wal.js), `3a226419...` (TASK-LEDGER.json) — đo lại mỗi WORK.

---

## Git & PR Policies

| Hành động | Quy tắc |
|---|---|
| **Branch** | `cai/*` từ master |
| **Commit/Push** | Không force-push; không rewrite history; remote readback khớp local HEAD; stage đúng danh sách file |
| **Merge to master** | Khi CI Node 18/26 xanh + evidence/secret scan/Protected Trio đạt, theo ủy quyền Owner hiện hành |
| **Force-push/release** | Không được phép |
| **Owner auth** | Ngoài phạm vi đã cấp (Protected Trio/Governance semantics/production/secret/paid/legal) vẫn cần quyền riêng |
| **CI monitoring** | Chờ GitHub Actions check Node 18/26 `test:mvp`; sửa đến xanh hoặc chỉ còn blocker thật có evidence + giải pháp |
| **Final report** | `reports/CAI-WORK-<ID>-REPORT.md`; scope, changes, hash trước/sau, kiểm thử, trạng thái, bằng chứng, việc còn tồn đọng |

---

## KB & Handoff References

- **KB canonical**: `reports/CAI-KNOWLEDGE-BASE/` — `README.md`
- **Quy trình**: Đọc `08-CONTEXT-HANDOFF.md` → `03-CURRENT-STATE.md` → `04-DECISIONS-AND-AUTHORITY.md` → `15-EXECUTION-LESSONS.md`
- **Sau WORK**: Cập nhật KB 03/05/06/07; refresh 08; báo cáo final
- **ChatGPT handoff/clipboard**: lịch sử, không còn dùng trong vận hành (Owner bỏ ChatGPT 2026-12-23); không browser relay
- **Không**: tạo subsystem/engine trùng lặp; tự mở rộng quyền; commit untracked/generated chưa phân loại

---

## Recent foundation work (2026-12-23)

- PR #2 merged sau khi sửa gốc CI sandbox npm path; PR #3 thêm branch gate `cai/*`, đồng bộ KB, mở rộng secret redaction.
- `cai/foundation-next-03`: intake gate tối thiểu (WS746) — xem mục Task Intake Gate dưới.
- **Protected Trio**: MATCH 3/3, đo lại mỗi WORK.

**Chỉ tuyên bố CI xanh khi GitHub checks thực tế pass tại đúng head.**

## Task Intake Gate (WS746)
- Mọi prompt công việc trong workspace CAI phải qua Task Intake → Authorization/Governance → Core Runtime → worker/OpenCode; OpenCode không tự tiếp nhận/điều phối ngoài cổng CAI. Lệnh OpenCode: `.opencode/commands/cai-intake.md`.
- Đường chuẩn: `npm run mvp:intake -- <task.json>` (preview read-only) → `npm run mvp:submit -- --task <task.json> --workspace <isolated-dir>` (gate). Task JSON khai `request_id`, `idempotency_key`, `approval_ref`, `file_ownership`, `acceptance_criteria`.
- Gate tái sử dụng hạ tầng hiện hữu, không subsystem trùng: WS573 validation, TaskBoard lock/load/save, `dispatch-intent-audit` hash-chain (fsync, verify trước/sau append) tại `<workspace>/intake-audit/`.
- Dưới cùng TaskBoard lock: intent audit (trace_id/request_id/task_sha256/quyết định governance) → kiểm tra duplicate task/dependency → ghi board `CREATED` kèm trace → result audit → manifest evidence (`cai-intake-manifest-v1`: task/ledger sha256, audit record ids/last_hash/verified) trả cho caller.
- Governance tại intake luôn `NOT_GRANTED` fail-closed; `approval_ref` chỉ là provenance, không phải grant. Dispatch vẫn cần `authorizeDispatch` ALLOW ngay trước side effect; task `CREATED` chưa dispatchable (manifest ghi `governance_reasons`).
- Replay `request_id`/`idempotency_key` → `DUPLICATE_REQUEST_ID` trước khi ghi board; lần thử bị chặn (thiếu dependency/trùng task) được ghi INTENT+RESULT BLOCKED và không tái dùng được request identity. Audit chain bị sửa → submit kế tiếp fail-closed.
- Agent CAI/OpenCode mặc định deny-first: chỉ đọc trạng thái, tạo phiếu intake, báo cáo; sửa file/chạy lệnh/dispatch chỉ khi phiếu việc và authorization cho phép rõ phạm vi, file ownership, acceptance và rollback.
- Việc thiếu quyền, secret, merge/release/force-push ngoài ủy quyền, paid route hoặc production phải fail-closed và ghi evidence.

## Dispatch & Trace (WS747)
- npm run mvp:dispatch -- --workspace <isolated-dir> --task-id <id> --worker <id>: claim task CREATED qua TaskBoard (lease/fencing/heartbeat) chỉ khi authorizeDispatch inject trả ALLOW ràng buộc đúng request_id/task_id/trace_id, có decision_id, chưa hết hạn. Mặc định NOT_GRANTED fail-closed; --fixture-allow chỉ diễn tập isolated workspace, ALLOW thật phải từ ApprovalBroker authorizer.
- Audit hash-chain <workspace>/dispatch-audit/ (intent trước claim, result sau), replay dispatch request_id fail-closed, tamper intake/dispatch audit fail-closed.
- npm run mvp:trace -- --workspace <isolated-dir> --task-id <id>: timeline Request->Intake->Authorization->Dispatch->Board, verify hash-chain, redact secret-shaped values, retention append-only/archive checksum, không xóa evidence khi chưa Owner quyết.

## Execute/Verify/Complete (WS748)
- npm run mvp:execute -- --workspace <isolated-dir> --task-id <id> --worker <id> --lease-id <id> --fencing-token <n>: chạy executor inject dưới lease còn hạn (heartbeat định kỳ + thủ công, timeout → UNKNOWN fail-closed), verify evidence sha256 thật trong workspace (validateCompletionResult; evidence trong file_ownership hoặc artifacts/) + verifier inject, rồi complete DONE_VERIFIED. Mặc định không executor → EXECUTOR_NOT_CONFIGURED fail-closed; --fixture-executor chỉ diễn tập isolated workspace (ghi artifacts/<task-id>-result.txt), executor thật do Core Runtime/worker inject, không tự chạy shell/provider.
- npm run mvp:heartbeat -- ... [--seq <n>]: gia hạn lease qua TaskBoard.heartbeat; seq trùng idempotent, seq lùi/sai fencing/lease hết hạn fail-closed.
- Audit hash-chain <workspace>/execution-audit/ (intent trước execute, result sau); replay cùng executionRequestId sau DONE_VERIFIED trả final report cũ, không re-execute; tamper intake/dispatch/execution audit fail-closed. Executor fail → READY/FAILED theo attempt, blocked → BLOCKED, unknown/timeout → UNKNOWN cần reconcile.
- mvp:trace mở rộng timeline Request→Intake→Authorization→Dispatch→Execution→Board + final_reports (cai-final-report-v1) đầu-cuối.
