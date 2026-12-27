# 07-BACKLOG-AND-DEFERRED — Việc tồn đọng

**Cập nhật:** 2026-12-23 (WORK-07).

## Hoàn thành WORK-05/06/07

| # | Việc | Trạng thái |
|---|---|---|
| B1 | WS732 pin 1888→1891 + 3 file remediation test (ws999/ws1000/ws1001) | ✅ Đã commit `ea12f3f` |
| B2 | WS743A reconciliation/5 state-pins/governance | ✅ Đã xong; 21/21 PASS |
| B3 | WS744 final manifest/tracked-count/five state-pins | ✅ Đã xong; PASS |
| B4 | WS745 final manifest/state-pin closure/governance | ✅ Đã xong; PASS |
| B5 | AGENTS.md: CAI-focused config (removed EndeavourOS/MacBook) | ✅ Đã commit `af6f2ac` |
| B6 | 97 failures classify sang 3 nhóm (12+43+42) | ✅ Đã xong; WORK-06 report |
| B7 | KB03/06/08/14 đồng bộ với head af6f2ac | ✅ Đã cập nhật |
| B8 | Secret scan + manifest evidence có phương pháp/phạm/số/file/kết quả/hash | ✅ Đã bổ sung |

## Chờ quyết định Owner (ưu tiên)

| # | Việc | Điều kiện tiếp tục |
|---|---|---|
| B9 | **Owner grant `commit_authorized: true` cho 43 governance R1 baseline** | Without this, CI test:mvp không thể green; 97 failures Stay classified |
| B10 | **Xác minh CI PR #2 check Node 18/26 test:mvp** | Chờ Owner action + push + monitor CI |

## Backlog INDEX

| # | Mô tả | Trạng thái |
|---|---|---|
| WS732 | Pin 1888→1891, .gitignore CURRENT-1_MODS, branch check | ✅ Complete |
| WS743A | Reconciliation, 5 state-pins, scope guard | ✅ Complete |
| WS744 | Final manifest, tracked-count, 5 state-pins | ✅ Complete |
| WS745 | Final manifest, state-pin closure, scope guard | ✅ Complete |
| PR body audit truthful | 97 failures + blocker list, không tuyên bố CI green | ✅ Complete |
| Secret scan + manifest evidence | Phương pháp/phạm/số/file/kết quả/hash | ✅ Complete |
| README update an toàn | Không đổi semantics, không nội dung ngoài dự án | ✅ Complete (ongoing) |
| Protected Trio MATCH 3/3 | Verify clean-clone behavior | ✅ Complete |

**KPIs:** 884/97 test:mvp; 21/21 WS743-745 PASS; Protected Trio MATCH 3/3; 0 secret commit.


## Update 2026-12-23 — autonomous operation
- Owner authorized Muse to decide technical CAI matters within the authorization bundle, recording approval_ref/evidence/rollback and explaining simply; escalate only legal/payment/identity/secret/merge/release/force-push/Protected Trio/Governance semantics/production/irreversible data loss.
- PR #2 head after portable-governance fix: `d5fc5b1ef3166fb242e862b165d13132c9cee0ed`; CI for this head not yet verified via connector (403 on check/status). Previous reported CI: 838 pass / 36 fail / 107 skipped.
- Protected Trio MATCH 3/3 on Owner machine. Local untracked runtime/report state remains large (supervisor-state ~836 MB, ~54.6k untracked files) and must be organized by classification/retention/checksum before any deletion or move.
- Next: verify CI, intake gate minimal implementation, log/observability, file organization, KB/evidence sync. No merge without separate Owner grant and green gates.

## Update 2026-12-23 23:22 +07 — B9/B10 đóng

- B9 (R1 baseline `commit_authorized`) và B10 (xác minh CI PR #2): **đã xong** — CI Node 18/26 xanh, PR #2 đã merge (`8ccffa2e`).
- Backlog kế tiếp theo thứ tự: (1) branch-gate `cai/*` + KB sync + redaction log/intake; (2) intake gate tối thiểu tái sử dụng Task Intake hiện hữu; (3) log/observability truy vết Request→Report, redaction/retention/recovery test; (4) manifest evidence đầy đủ; (5) dependency update trên cây sạch khi test đạt.
- Owner-gated/deferred giữ nguyên: release/force-push, Protected Trio/Governance semantics, production/hosted, paid, D2/transport implementation.

## Update 2026-12-23 23:30 +07 — intake gate xong phần tối thiểu

- Đã xong: branch-gate `cai/*` + KB sync + redaction (PR #3); intake gate tối thiểu WS746 (trace/idempotency/audit hash-chain/manifest, NOT_GRANTED fail-closed).
- Backlog kế tiếp: (1) log/observability đầy đủ Request→Work Order→Task→Worker→Attempt→Files→Tests→Report + retention/rotation/recovery test; (2) nối task `CREATED` từ gate vào Core Runtime claim/dispatch có authorizeDispatch ALLOW thật (approval broker/WebAuthn vẫn Owner-gated); (3) manifest evidence cho commit/push/PR/CI; (4) dependency update trên cây sạch; (5) model registry/routing telemetry khi dùng thật.
- Owner-gated/deferred giữ nguyên: release/force-push, Protected Trio/Governance semantics, production/hosted, paid, D2/transport implementation, secret/privacy.

- WS747 xong: dispatch ALLOW + trace đầu-cuối. Tiếp: execute/verify/complete dưới lease, model registry telemetry vận hành, dependency cây sạch, retention archive rotation thật.
- WS748 xong: execute/verify/complete dưới lease + heartbeat + final report. Tiếp: model registry telemetry vận hành, dependency cây sạch, retention archive rotation thật, nối executor thật OpenCode/worker qua Core Runtime (approval broker Owner-gated).

## WS751 archive rotation + OpenCode telemetry thật (2026-12-24)
- `mvp:archive-rotate`: dry-run mặc định, apply chuyển archive thừa sang `cold/` kèm manifest/audit, không xóa, hash lệch fail-closed.
- OpenCode executor thật model free `opencode/nemotron-3.5-lightning-free` trên task isolated: DONE_VERIFIED, telemetry 5594 token vào/35 ra, 12,7s, success 1/1, audit verified.

## WS753 routing recommendation + worker máy nhỏ (2026-12-24)
- Xong: `mvp:telemetry --recommend` (FREE, đủ mẫu >=5/stage, INSUFFICIENT_SAMPLES trung thực, không tự đổi routing) + `docs/SMALL-DEVICE-WORKER.md` chuẩn bị worker TV box.
- Tiếp: tích lũy telemetry thật đủ mẫu rồi mới xét đổi routing; worker máy nhỏ/transport sau nền tảng + duyệt D2 riêng; retention apply theo lịch khi archive thừa.

## WS755 worker máy nhỏ offline + telemetry đủ mẫu (2026-12-24)
- Telemetry thật OpenCode model free `opencode/nemotron-3.5-lightning-free`: 5/5 attempts DONE_VERIFIED, success_rate 1, duration avg 17,9s, tokens 61.696 vào/803 ra, audit hash-chain verified (10 records). `mvp:telemetry --recommend`: RECOMMENDED cho stage execute (chỉ tư vấn, auto_apply=false; chưa tự đổi routing, cần thêm mẫu/model đối chứng).
- WS755: `mvp:worker-check --file <envelope.json>` validator offline hợp đồng worker máy nhỏ/TV box (lease/fencing/heartbeat seq/idempotent id/evidence hash+path+size limits/LIGHT only/telemetry FREE/secret-field chặn). Không transport, không mạng, không credential; D2 vẫn NOT AUTHORIZED.
- Retention: dry-run archives hiện hữu giữ 2/2, rotate 0 (chưa có bản thừa để apply). Dependency: npm audit 0, không outdated.

## WS756 P0 hardening + evidence (2026-12-24)
- Evidence A kiểm toán 117 skipped + Evidence B offline sạch Node 18/26 + decision log 11 mục P0 (docs/P0-*). 75/117 skipped chạy+pass trên canonical cùng head; 42 plugin live ngoài repo chưa verified, rủi ro MEDIUM chấp nhận có ghi chép, xem lại 2027-01-24.
- WS756: audit append khóa liên tiến trình + anchor chống truncation/rollback; ALLOW bắt buộc bound+expiry, re-authorize giữa execute; evidence chống symlink/task khác/test fail; canary redact; UNKNOWN reconcile operator (mvp:reconcile); archive manifest PLANNED/rollback/restore; Playwright optionalDependencies (npm ci offline exit 0); WS572 ENOENT fix.
- Offline đo lại head WS756: Node 18/26 cùng 921 pass/0 fail/117 skipped, 0 egress, task chuẩn DONE_VERIFIED. Canonical full: 996 pass/0 fail/42 skipped. Census 1922.
- Tiếp: vendor/chạy thật 42 plugin test hoặc giữ rủi ro; crash kill -9 thật; telemetry model đối chứng; transport/D2 vẫn Owner-gated riêng.

## WS757 crash kill-9 + telemetry đối chứng (2026-12-24)
- `mvp:recover --operator`: lease hết hạn CLAIMED/RUNNING/VERIFYING → UNKNOWN + audit/anchor, dangling intent, idempotent, tamper fail-closed; kill -9 thật giữa execute đã VERIFIED, reconcile RETRY → DONE_VERIFIED fencing mới.
- Telemetry nhẹ đối chứng: deepseek-v4.1-flash-free 5/5 avg 4,3s vs nemotron-3.5-lightning-free 5/5 avg 17,9s; recommend advisory, chưa đổi routing.
- 42 plugin model-fallback BLOCKED có evidence (ACL, pin SHA, nguy cơ credential); cần Owner copy vào workspace. Census 1924, canonical 998 pass/0 fail/42 skipped.

## WS758 acceptance verifier + telemetry code thật (2026-12-24)
- Sửa gốc: DONE_VERIFIED của executor OpenCode trước đây chỉ dựa exit 0 + test tự khai. Nay `createAcceptanceVerifier` (lệnh operator khai, không shell, cwd isolated, timeout) + CLI `--opencode-executor` bắt buộc `--verify-command`, thiếu → fail-closed trước spawn; test khai báo đổi tên `opencode-exit-0`.
- Telemetry code thật 3 task (LRU/CSV/mergeIntervals, verifier ẩn ngoài workspace) × 2 model FREE: deepseek 3/3 avg 13,2s tokens 16.789/2.750; nemotron 2/3 (1 timeout 300s → UNKNOWN → operator reconcile FAILED) avg 150,6s gồm timeout tokens 94.068/6.562. Audit verified. Cộng WS757: deepseek 8/8, nemotron 7/8; vẫn advisory, chưa tự đổi routing.
- Tiếp: Owner copy plugin gỡ 42 skipped; áp routing mặc định chỉ khi Owner duyệt cơ chế + telemetry vận hành giữ lợi thế; retention apply khi archive thừa; transport/D2 + approval broker/WebAuthn Owner-gated riêng.

## WS759 P1 hardening (2026-12-24)
- Registry: GIFTED/TRIAL + billing evidence (authorization/billing_risk/payment/auto-charge/terms hash/quota), usable chỉ khi billing-safe; evidence symlink/size chặn.
- Telemetry poisoning: provenance core_bound/executor_reported, identity mismatch fail, khuyến nghị chỉ verified_attempts + sàn mẫu cứng 5, report loại bản ghi poison/trùng (poisoned_excluded). Telemetry lịch sử không provenance không còn nuôi khuyến nghị, cần tích lũy lại mẫu core_bound.
- Prompt injection: SYSTEM RULES + khung UNTRUSTED TASK DATA; env child allowlist không rò secret. Resource: runChildBounded trần output/timeout/SIGKILL escalation; evidence/ledger/envelope caps.
- Clock skew: ALLOW TTL ≤15p + issued tương lai chặn; heartbeat lease implausible; lock/archive/worker mtime-expiry tương lai fail-closed. Migration: schema tương lai chặn, state lạ -> UNKNOWN, backup hash verify.
- Trần 4 worker thật trong claim + leaseMs ≤60p + ownership cha/con. OpenCode version gate >=2.4.0 <3.0.0 (Owner v2.4.6), executor_version vào telemetry. Duration monotonic performance.now.
- Retention: hash chunk, sidecar/cold symlink chặn, manifest atomic, audit sha/size. Dependency npm audit 0, outdated trống. Evidence docs/WS759-EVIDENCE.md, census 1928.
- Tiếp: Owner copy plugin gỡ 42 skipped; tích lũy telemetry core_bound; retention apply khi archive thừa; transport/D2 + approval broker/WebAuthn Owner-gated riêng.

## WS760 telemetry core_bound đủ mẫu (2026-12-24)
- 10 task code LIGHT qua intake/dispatch/OpenCode FREE/verifier ẩn: DeepSeek V4.1 Flash free 5/5 DONE_VERIFIED avg 14,0s tokens 26.953/2.599; Nemotron 3.5 Lightning free 5/5 avg 27,8s tokens 54.904/4.882; provenance core_bound, audit verified 20 records, poisoned_excluded 0.
- Recommend stage execute: DeepSeek, advisory_only, auto_apply=false; chưa tự đổi routing, tiếp tục tích lũy telemetry vận hành đa dạng.
- Retention dry-run keep=2: giữ 2/2 rotate 0 blocked 0, chưa apply. Dependency npm audit 0, outdated trống. Evidence docs/WS760-EVIDENCE.md.
- Tiếp: Owner copy plugin gỡ 42 skipped; telemetry vận hành thật; retention apply khi archive thừa; transport/D2 + approval broker/WebAuthn Owner-gated riêng.

## WS761 telemetry vận hành khó hơn + đồng bộ KB/P0 (2026-12-24)
- 10 task code khó hơn (LRU/mergeIntervals/parseCsv/deepEqual/promisePool) x 2 model FREE, verifier ẩn: DeepSeek 5/5 avg 23,8s; Nemotron 4/5, timeout 180s ở parseCsv -> UNKNOWN -> reconcile FAIL. Cộng dồn core_bound 10 mẫu/model: DeepSeek 10/10 avg 18,9s tokens 55.975/7.715; Nemotron 9/10 avg 70,1s tokens 141.706/14.010; audit verified 42 records. Recommend DeepSeek advisory, auto_apply=false.
- KB03/08/14 + P0 decision log đồng bộ WS756-WS760 (trước stale). Retention giữ 2/2 rotate 0; npm audit 0, outdated trống. Evidence docs/WS761-EVIDENCE.md.
- Tiếp: Owner copy plugin gỡ 42 skipped; áp routing mặc định chỉ khi Owner duyệt cơ chế; retention apply khi archive thừa; transport/D2 + approval broker/WebAuthn Owner-gated riêng.

## WS762 P2 manifest + retention .bak + telemetry model thứ ba (2026-12-24)
- mvp:manifest (git-evidence-manifest.mjs, schema cai-git-evidence-manifest-v1): manifest evidence Git/PR/CI offline chỉ đọc git local — head/branch (fallback GITHUB_HEAD_REF)/clean-dirty tên file redact secret-like/divergence origin/master/census/Protected Trio sha256; PR/CI operator-supplied validated enum; manifest_sha256 canonical JSON; --verify fail-closed (tamper/head lệch/symlink/oversize chặn). Test ws762 5/5 vào test:mvp.
- Retention vận hành: 1133 file *.bak* ignored (17.820.347 byte, 0 tracked) nén archives/bak-files-20261224T0304+07.tar.zst (1.045.825 byte, sha256 2ea6418e…) + manifest sha256 1133 dòng; verify giải nén đếm+hash 1133/1133 rồi mới gỡ bản mở rộng, còn 0 .bak; rollback = giải nén archive. Không commit archive. Retention dry-run keep=2 giữ 3 archive rotate 0; npm audit 0, outdated trống.
- Telemetry model FREE thứ ba mimo-v2.6-flash-free cùng 5 task khó WS761 qua intake/dispatch/execute/verifier ẩn: 5/5 DONE_VERIFIED avg 83,7s tokens 30.648/10.156, core_bound. Cộng dồn: DeepSeek 10/10 avg 18,9s, Mimo 5/5, Nemotron 9/10; audit verified 52 records; recommend DeepSeek advisory_only auto_apply=false, chưa tự đổi routing. Evidence docs/WS762-EVIDENCE.md, census 1933.
- Tiếp: Owner copy plugin gỡ 42 skipped (blocker duy nhất cần Owner); áp routing mặc định chỉ khi Owner duyệt cơ chế; transport/D2 + approval broker/WebAuthn Owner-gated riêng.

## WS763 telemetry model FREE thứ tư + retention inventory (2026-12-24)
- hy4-flash-free cùng 5 task khó WS761 qua intake/dispatch/execute/verifier ẩn: 4/5 DONE_VERIFIED avg 28,8s tokens 39.912/7.096 core_bound; parseCsv bị verifier ẩn bắt lỗi -> READY, failed=1, không UNKNOWN. Cộng dồn 30 attempts: DeepSeek 10/10 avg 18,9s, Mimo 5/5 avg 83,7s, Nemotron 9/10 avg 70,1s, Hy4 4/5; audit verified 62 records, poisoned_excluded 0; recommend DeepSeek advisory_only auto_apply=false, chưa tự đổi routing. Còn flint/iceman/muse-ember/nemotron-super-vl/subq-savant free chưa đo.
- Retention inventory chỉ đọc, không xóa/di chuyển: m0.5/r64 1,1G disk/107.646 file, m0.5/r65 254M/36.678 file, m0.5/r47-isolated-profile 246M/34.665 file; cả ba 0 tracked, ignored toàn bộ, tham chiếu tracked chỉ .gitignore/report lịch sử/ws610 check-ignore. r65/workspace gần như bản sao r47 (diff chỉ 1 file khác); r47 chứa data/opencode snapshot 219M + opencode.db 17M (dữ liệu phiên, có thể nhạy cảm). Đề xuất archive từng thư mục kèm manifest sha256 + verify giải nén 100% + rollback trong docs/WS763-EVIDENCE.md; chưa thực thi vì chưa đủ evidence/Owner duyệt retention. Đĩa trống 105G.
- Evidence docs/WS763-EVIDENCE.md, census 1934.
- Tiếp: Owner copy plugin gỡ 42 skipped (blocker duy nhất cần Owner); áp routing mặc định chỉ khi Owner duyệt cơ chế; archive r64/r65/r47 khi Owner duyệt retention; transport/D2 + approval broker/WebAuthn Owner-gated riêng.

## WS764 telemetry model FREE thứ năm + thứ sáu (2026-12-24)
- flint-v1.1-free + iceman-free cùng 5 task khó WS761 qua intake/dispatch/execute/verifier ẩn, core_bound, 1 attempt/task, không retry: Flint 5/5 DONE_VERIFIED avg 55,6s tokens 37.966/14.963; Iceman 4/5 avg 87,0s (4 lượt xong avg 108,2s) tokens 59.019/6.002, promisePool OpenCode exit 1 sau 1,9s -> READY failed=1, không UNKNOWN/reconcile, stderr rỗng không suy đoán. Cộng dồn 40 attempts, 6 model FREE: DeepSeek 10/10 avg 18,9s, Flint 5/5, Mimo 5/5, Nemotron 9/10, Hy4 4/5, Iceman 4/5; audit verified 82 records, poisoned_excluded 0; recommend DeepSeek advisory_only auto_apply=false, chưa tự đổi routing. Còn muse-ember/nemotron-super-vl/subq-savant free chưa đo.
- Inventory chỉ đọc: mvp:manifest head e557ccd3 clean divergence 0/0 tracked 1934 Protected Trio sha256; retention dry-run keep=2 giữ 3/3 archive rotate 0 blocked 0, không apply/xóa; npm audit 0, outdated trống. Không archive r64/r65/r47.
- Evidence docs/WS764-EVIDENCE.md, census 1935.
- Tiếp: Owner copy plugin gỡ 42 skipped (blocker duy nhất cần Owner); telemetry 3 model free còn lại; áp routing mặc định khi Owner duyệt cơ chế; archive r64/r65/r47 khi Owner duyệt retention; transport/D2 + approval broker/WebAuthn Owner-gated riêng.

## WS765 telemetry 3 model FREE còn lại (2026-12-24)

- Muse Ember 1.1 free, Nemotron 3.5 Super VL free, SubQ Savant 1.4 free: mỗi model 0/5 DONE_VERIFIED, OpenCode exit 1 sau khoảng 2s, tokens 0/0, stderr rỗng; ghi nhận trung thực, không retry, không paid fallback. Đã đo đủ 9/9 model FREE khả dụng, cộng dồn 55 attempts, audit verified 112 records; recommend DeepSeek advisory_only, auto_apply=false, chưa tự đổi routing.
- Inventory: manifest head c79d5328 clean divergence 0/0 tracked 1935; retention dry-run giữ 3/3 rotate 0, không archive r64/r65/r47; npm audit 0, outdated trống.
- Evidence docs/WS765-EVIDENCE.md, census 1936.
- Tiếp: Owner copy plugin gỡ 42 skipped (blocker duy nhất cần Owner); áp routing mặc định chỉ khi Owner duyệt cơ chế; archive r64/r65/r47 khi Owner duyệt retention; transport/D2 + approval broker/WebAuthn Owner-gated riêng.

## WS766 KB sync + inventory chỉ đọc (2026-12-24)
- Đồng bộ KB03/08/14 với WS762–WS765 (manifest `mvp:manifest`, retention `.bak` archive, inventory r64/r65/r47 chưa archive chờ Owner, telemetry đủ 9/9 model FREE, DeepSeek recommend advisory, 3 model cuối 0/5 exit 1). Inventory chỉ đọc tại head `5430d5ee`: clean, divergence 0/0, census 1936, manifest_sha256 `0ce36611…`; retention dry-run keep=2 giữ 3/3 rotate 0 blocked 0; npm audit 0, outdated trống; đĩa trống 105G. Evidence `docs/WS766-EVIDENCE.md`, census 1937. Tiếp: Owner copy plugin gỡ 42 skipped; routing/archive r64/r65/r47/transport/D2 Owner-gated.

## WS767 telemetry theo stage plan/review + chặn khuyến nghị 0% (2026-12-24)
- Executor OpenCode trước khóa cứng telemetry stage=execute; nay `--stage plan|review|execute` (allowlist đóng, stage lạ fail-closed trước spawn, chỉ với --opencode-executor), prompt plan/review không sửa code, stage ràng buộc core_bound vào expectedTelemetry (đổi nhãn -> TELEMETRY_IDENTITY_MISMATCH:stage). Test ws767 5/5 vào test:mvp.
- Telemetry review thật 5 task tìm lỗi code, verifier ẩn: DeepSeek free 5/5 DONE_VERIFIED avg 4,9s tokens 20.435/921 core_bound -> recommend stage review RECOMMENDED DeepSeek advisory_only auto_apply=false; Flint free 0/5 exit 1 ~2,0s tokens 0/0 stderr rỗng. Stage plan 5 task: DeepSeek 0/5 + Nemotron 0/5 exit 1 ~1,9s (dấu hiệu quota free tạm cạn), không retry dồn/paid fallback. Cộng dồn 75 attempts, poisoned_excluded 0.
- Sửa gốc phát hiện khi đo: đủ mẫu nhưng 0 lượt hoàn thành từng được RECOMMENDED; nay loại NO_COMPLETED_ATTEMPTS, stage plan = NO_SUCCESSFUL_CANDIDATE. Evidence docs/WS767-EVIDENCE.md, census 1939. Retention dry-run keep=2 giữ 3/3 rotate 0 blocked 0; npm audit 0, outdated trống; vendor-model-fallback vẫn chưa có.
- Tiếp: đo lại plan khi quota free hồi; Owner copy plugin gỡ 42 skipped; áp routing mặc định khi Owner duyệt cơ chế; archive r64/r65/r47 khi Owner duyệt retention; transport/D2 + approval broker/WebAuthn Owner-gated riêng.

## WS768 probe quota free plan/review + inventory (2026-12-24)
- Probe 1 lượt/model qua intake/dispatch/execute/verifier ẩn: plan DeepSeek + Nemotron, review Mimo + Hy4 đều exit 1 ~2,4s tokens 0/0 — quota free chưa hồi, dừng đo không retry dồn/paid fallback. Cộng dồn 79 attempts, poisoned_excluded 0; recommend plan NO_SUCCESSFUL_CANDIDATE, review/execute DeepSeek advisory_only auto_apply=false, chưa đổi routing.
- Inventory chỉ đọc head 9ac870f8: manifest clean divergence 0/0 tracked 1939 manifest_sha256 ae83671b…; retention dry-run keep=2 giữ 3/3 rotate 0 blocked 0, không archive r64/r65/r47; npm audit 0, outdated trống; vendor-model-fallback vẫn chưa có. Evidence docs/WS768-EVIDENCE.md, census 1940.
- Tiếp: đo lại plan/review đối chứng khi quota free hồi (probe trước); Owner copy plugin gỡ 42 skipped; routing/archive r64/r65/r47/transport/D2 Owner-gated.

## WS769 KB sync WS767–WS768 + inventory chỉ đọc (2026-12-24)
- Đồng bộ KB03/08/14 với WS767 (stage telemetry plan/review, review DeepSeek 5/5 recommend advisory, plan NO_SUCCESSFUL_CANDIDATE, chặn khuyến nghị 0%) và WS768 (probe 4 model FREE exit 1, quota chưa hồi, 79 attempts); trước đó chỉ KB07 đã cập nhật ở PR #23/#24, KB03/08/14 stale ở WS766.
- Inventory chỉ đọc tại head fbde1780 (PR #24 merge): manifest clean divergence 0/0 tracked 1940 manifest_sha256 d6d34f1d… operator PR #24 CI pass/pass; retention dry-run keep=2 giữ 3/3 rotate 0 blocked 0, không archive r64/r65/r47; npm audit 0, outdated trống; đĩa trống 105G; vendor-model-fallback vẫn chưa có. Không probe quota lại (vừa probe WS768). Evidence docs/WS769-EVIDENCE.md, census 1941.
- Tiếp: đo lại plan/review đối chứng khi quota free hồi (probe trước); Owner copy plugin gỡ 42 skipped; routing/archive r64/r65/r47/transport/D2 Owner-gated.

## WS770 probe quota plan thành công + inventory (2026-12-24)
- Probe 1 lượt plan DeepSeek free qua intake/dispatch fixture ALLOW/execute/verifier ẩn: DONE_VERIFIED 27,2s tokens 7.435/1.413 — quota free đã hồi. Chạy thêm 4 lượt plan DeepSeek: tổng 5/5 DONE_VERIFIED avg 42,3s tokens 32.982/8.536 core_bound, retry 0, không paid fallback.
- Cộng dồn 84 attempts, poisoned_excluded 0, audit verified 170 records. Recommend plan nay RECOMMENDED DeepSeek (11 attempts/5 completed/6 failed quota cũ, success 0,4545; Nemotron plan loại NO_COMPLETED_ATTEMPTS), review/execute DeepSeek; advisory_only auto_apply=false, chưa đổi routing.
- Inventory chỉ đọc head 5960ed24: manifest clean divergence 0/0 tracked 1941 manifest_sha256 c0d6364d… operator PR #25 CI pass/pass; retention dry-run keep=2 giữ 3/3 rotate 0 blocked 0, không archive r64/r65/r47; npm audit 0, outdated trống; đĩa trống 105G; vendor-model-fallback vẫn chưa có. Evidence docs/WS770-EVIDENCE.md, census 1942.
- Tiếp: mẫu đối chứng plan/review khi quota còn (probe trước); Owner copy plugin gỡ 42 skipped; routing/archive r64/r65/r47/transport/D2 Owner-gated.

## WS771 probe đối chứng Nemotron plan + inventory (2026-12-24)
- Probe 1 lượt plan Nemotron Lightning free qua intake/dispatch fixture ALLOW/execute/verifier ẩn: OpenCode exit 1 sau 2,15s tokens 0/0 board READY, stderr rỗng — quota Nemotron chưa hồi (DeepSeek plan WS770 đã tốt). Dừng plan đúng quy tắc, không chạy thêm 4 lượt, không probe review Nemotron, không retry dồn/paid fallback.
- Cộng dồn 85 attempts, poisoned_excluded 0, audit verified 172 records. Nemotron plan 7 attempts/0 completed loại NO_COMPLETED_ATTEMPTS; recommend plan/review/execute DeepSeek advisory_only auto_apply=false, chưa đổi routing.
- Inventory chỉ đọc head bc12b795: manifest clean divergence 0/0 tracked 1942 manifest_sha256 e82b9515…; retention dry-run keep=2 giữ 3/3 rotate 0 blocked 0, không archive r64/r65/r47; npm audit 0, outdated trống; đĩa trống 105G; vendor-model-fallback vẫn chưa có. Evidence docs/WS771-EVIDENCE.md, census 1943.
- Tiếp: probe lại Nemotron plan/review khi quota model này hồi (probe trước) hoặc model FREE khác còn quota; Owner copy plugin gỡ 42 skipped; routing/archive r64/r65/r47/transport/D2 Owner-gated.

## WS772 probe đối chứng Mimo/Flint plan + inventory (2026-12-24)
- Probe 1 lượt plan Mimo free qua intake/dispatch fixture ALLOW/execute/verifier ẩn: OpenCode exit 1 sau 2,10s tokens 0/0 board READY, stderr rỗng — quota Mimo chưa hồi. Probe duy nhất 1 lượt plan Flint free: exit 1 sau 1,92s tokens 0/0 — quota Flint cũng chưa hồi. Dừng hẳn đo model, không probe review, không retry dồn/paid fallback.
- Cộng dồn 87 attempts, poisoned_excluded 0, audit verified 176 records. Mimo/Flint plan mỗi model 1 attempt/0 completed bị loại; recommend plan/review/execute DeepSeek advisory_only auto_apply=false, chưa đổi routing.
- Inventory chỉ đọc head aa2f2a91: manifest clean divergence 0/0 tracked 1943 manifest_sha256 270d93ca…; retention dry-run keep=2 giữ 3/3 rotate 0 blocked 0, không archive r64/r65/r47; npm audit 0, outdated trống; đĩa trống 105G; vendor-model-fallback vẫn chưa có. Evidence docs/WS772-EVIDENCE.md, census 1944.
- Tiếp: probe lại plan/review đối chứng khi quota FREE hồi (probe trước); Owner copy plugin gỡ 42 skipped; routing/archive r64/r65/r47/transport/D2 Owner-gated.

## WS773 probe plan 5 model FREE còn lại + inventory (2026-12-24)
- Probe 1 lượt plan mỗi model `hy4-flash-free`, `iceman-free`, `muse-ember-1.1-free`, `nemotron-3.5-super-vl-free`, `subq-savant-1.4-free` qua intake/dispatch fixture ALLOW/execute/verifier ẩn: cả năm OpenCode exit 1 ~1,9–2,0s tokens 0/0 board READY — quota chưa hồi. Không model nào đủ điều kiện thêm 4 lượt; không probe review, không retry dồn/paid fallback.
- Cộng dồn 92 attempts, poisoned_excluded 0, audit verified 186 records. Năm model plan mỗi model 1 attempt/0 completed bị loại; recommend plan/review/execute DeepSeek advisory_only auto_apply=false, chưa đổi routing.
- Inventory chỉ đọc head 0b4569f8: manifest clean divergence 0/0 tracked 1944 manifest_sha256 5cd20063…; retention dry-run keep=2 giữ 3/3 rotate 0 blocked 0, không archive r64/r65/r47; npm audit 0, outdated trống; đĩa trống 105G; vendor-model-fallback vẫn chưa có. Evidence docs/WS773-EVIDENCE.md, census 1945.
- Tiếp: probe lại plan/review đối chứng khi quota FREE hồi (probe trước, ưu tiên Hy4/Iceman/Mimo/Flint); Owner copy plugin gỡ 42 skipped; routing/archive r64/r65/r47/transport/D2 Owner-gated.

## WS774 tích hợp vendor-model-fallback + gỡ 42 skipped (2026-12-24)
- Vendor 73 file/5,3M: secret scan sạch 67 file đọc được; model-profiles.json* mode 600 không đọc được -> gitignore, không commit. Track index.js/shared-model-core.mjs/fallback-chain.json/shared-snapshot.json; gitignore log/status/model-profiles/*.bak; .bak-* ở nguyên local, không archive/xóa.
- Resolver live-trước/vendor-sau trong 17 test file; rebase patch ws671/673a/674/689 lên plugin a37af1d0… (pin cũ b297b1a5… là bản 2026-12-20); classify 5xx trước timeout trong patch ws673a (vendor giữ byte-identical live, Owner áp cho live khi refresh). Cụm plugin 96 pass/0 fail/1 skipped local; full suite skipped 43 -> 2. Evidence docs/WS774-EVIDENCE.md, census 1950.
- Tiếp: probe plan/review khi quota hồi; refresh vendor + pin khi plugin live đổi; routing/archive r64/r65/r47/transport/D2 Owner-gated.

## WS775 routing mặc định DeepSeek free + archive .bak (2026-12-24)
- Mặc định deepseek-v4.1-flash-free + fallback FREE flint/mimo/nemotron-lightning (telemetry execute 5/5, 5/5, 9/10); resolveModelRouting + CLI --fallback-model; test ws775 7 test, cụm ws775/750/753 18/18. Evidence docs/WS775-EVIDENCE.md, census 1952.
- Archive 61/66 .bak vendor đọc được (tar.zst + sha256 manifest, verify 61/61) trong m0.5/project-control/archives/ (gitignored); 5 model-profiles .bak mode 600 không đọc được; chưa xóa .bak vật lý vì ACL muse-cai r-x trên thư mục vendor — Owner xóa bằng rm *.bak *.bak-* sau archive. Tiếp: probe plan/review khi quota hồi; Owner áp classify 5xx + thứ tự chain DeepSeek cho plugin live rồi refresh vendor/pin; transport/D2 Owner-gated.

## WS776 routing mặc định live + probe Hy4/Iceman (2026-12-24)
- WS776D-DF-1 execute không khai model: cả chuỗi FREE DeepSeek→Flint→Mimo→Nemotron exit != 0 trong 8,7s, telemetry core_bound retry_count=3 cost FREE, board READY — fallback WS775 chạy live đúng, quota FREE cạn tại ~06:38 +07, chưa DONE_VERIFIED qua routing mặc định.
- Probe plan hy4-flash-free + iceman-free mỗi 1 lượt: exit 1 ~2s tokens null — quota chưa hồi, dừng, không probe thêm/paid fallback. Cộng dồn 95 attempts, poisoned 0, recommend DeepSeek advisory_only auto_apply=false không đổi.
- Inventory head a6103f75: manifest clean tracked 1952 sha ca60699e…, retention dry-run giữ 7/7 rotate 0, npm audit 0/outdated trống, đĩa trống 104G, vendor .bak đã xóa vật lý. Evidence docs/WS776-EVIDENCE.md, census 1953.
- Tiếp: đo lại routing mặc định + probe plan/review khi quota hồi (probe trước); Owner áp classify 5xx/chain DeepSeek cho plugin live + refresh vendor/pin; transport/D2 + approval broker/WebAuthn Owner-gated.

## WS777 bundle RC + FreeLLMAPI control (2026-12-24)
- Evidence bundle head b7c5a98b + FreeLLMAPI executor kiem soat + Token Harbor :free gate + Mistral DENY + Node 26.15.1 advisory; test ws777 7/7. Evidence docs/WS777-EVIDENCE.md.
- Tiep: Edison chot gate bundle; DONE_VERIFIED routing mac dinh khi quota hoi; go Mistral khoi chuoi FreeLLMAPI local + tao key FreeLLMAPI rieng cho CAI (env local); nang Node he thong >=26.15.1 + restart; cau hinh Token Harbor cho muse-cai neu Owner muon; transport/D2 + approval broker/WebAuthn Owner-gated.

## WS778-WS780 Mistral DENY + Owner bundle + agy bridge (2026-12-24)
- WS778/PR34: gate DENY Mistral ke ca -free/:free/allowlist. WS779/PR35:
  decision log plugin noi bo phi thuong mai khong phan phoi lai, Node
  policy 26.15.1+, model classification, TV box viec nhe.
- WS780: cau agy hep qua SSH tracked tools/agy-bridge/, runtime .cai-agy/
  gitignore, smoke AGY-BRIDGE-OK + review gate 0 hard FAIL, packet delta
  <=16KiB, telemetry hash-only, verifier doc lap. Evidence
  docs/WS780-EVIDENCE.md, census 1960.
- Con mo: Node he thong >=26.15.1 (Owner sudo), key FreeLLMAPI rieng CAI
  (Owner dan local), DONE_VERIFIED routing mac dinh khi quota FREE hoi,
  transport/D2 + approval broker/WebAuthn Owner-gated.
