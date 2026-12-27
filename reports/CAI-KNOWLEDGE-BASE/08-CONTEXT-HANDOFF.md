# 08-CONTEXT-HANDOFF — Bàn giao ngữ cảnh cho ChatGPT / phiên mới

File này là điểm tiếp nhận duy nhất khi chuyển sang cuộc hội thoại mới. Đọc theo thứ tự: **README.md (mục lục + đường đọc nhanh) → file này → 03-CURRENT-STATE.md → 04-DECISIONS-AND-AUTHORITY.md**. Sau khi đọc, phiên mới phải tự kiểm chứng nhanh bằng Git (HEAD/status/protected) rồi mới tiếp tục công việc — xem mẫu Context Acknowledgement ở cuối file.

## 1. Snapshot bàn giao mới nhất (cập nhật mỗi WORK)

**Ngày:** 2026-12-23 · **Từ đợt:** WORK-07 (KB sync + failure classification + PR body update)  
**Repo:** `$HOME/linux-setup`, nhánh `remediation/github-promotion-03`, HEAD `af6f2ac2`  
**Census tại mốc đo hiện hành:** tracked 1891 · staged 0 · modified 8 file test fixes + AGENTS.db · reports untracked 107 (preflight); 317 local vs git diff; 3 file remediation additions (ws999/ws1000/ws1001)  
**Protected Trio:** MATCH 3/3 verified (lock.js / wal.js / TASK-LEDGER.json) — không sửa  
**CURRENT-1_MODS:** 111 file drift maintained as pre-commit baseline (không widen)  
**97 failures classify:** 12 user-side config (outside repo) + 43 governance (R1 baseline cần Owner auth) + 42 environment-dependent  
**test:mvp:** 884 pass / 97 fail (ổn định qua 3 lượt run)  
**WS743-745:** 21/21 PASS (reconciliation/governance/five state-pins)  

## 2. Context Acknowledgement (bắt buộc cho phiên mới)

Đọc xong file này, phiên mới phải ghi nhận bằng cách trả lời:

- **HEAD/remote readback:** `af6f2ac2` trên `remediation/github-promotion-03`
- **CI status:** test:mvp Node 18/26 đang chạy; 97 failures classify (xem WORK-06)
- **Protected Trio:** MATCH 3/3 — không sửa
- **CURRENT-1_MODS:** 111 drift files baseline, không widen
- **Owner action pending:** Grant `commit_authorized: true` cho 43 governance R1 baseline để green CI

## 3. Cách khôi phục ngữ cảnh (QUY TRÌNH)

1. Đọc file này
2. Kiểm tra nhanh bằng Git: `git rev-parse HEAD`, `git status --short`, `git stash list`
3. Xem WORK-06 report (`reports/CAI-WORK-PR2-CI-GREEN-06-REPORT.md`) để phân loại failure
4. Nếu cầnOwner authorization: Xêu hailing-eyed:`commit_authorized: true` cho R1 baseline
5. Tiếp tục công việc hoặc chờ decisãoOwner

## 4. File pointers (theo thứ tự ưu tiên)

1. **README.md** — mục lục + đường đọc nhanh
2. **03-CURRENT-STATE.md** — trạng thái repo tại mốc đo
3. **04-DECISIONS-AND-AUTHORITY.md** — quyết định của Owner, ranh giới quyền
4. **05-WORK-HISTORY-INDEX.md** — điều hướng tới từng báo cáo WORK
5. **06-VERIFICATION-LEDGER.md** — khẳng định nào đã VERIFIED
6. **07-BACKLOG-AND-DEFERRED.md** — việc tồn đệm
7. **14-CURRENT-READINESS.md** — assessment readiness
8. **15-EXECUTION-LESSONS.md** — 14 bài học thực thi đã kiểm chứng
9. **01-ARCHITECTURE-MASTER.md** — bản đồ kiến trúc as-built
10. **02-REPOSITORY-MAP.md** — bản đồ repo
11. **09-TEST-AND-RUNTIME-STATUS.md** — trạng thái test/runtime
12. **CAI-CHATGPT-HANDOFF-SHORT.md** — bản compact clipboard (bắt buộc refresh)
13. **CAI-CHATGPT-HANDOFF.md** — bản đầy đủ (opt-in combined mode)


## Update 2026-12-23 — autonomous operation
- Owner authorized Muse to decide technical CAI matters within the authorization bundle, recording approval_ref/evidence/rollback and explaining simply; escalate only legal/payment/identity/secret/merge/release/force-push/Protected Trio/Governance semantics/production/irreversible data loss.
- PR #2 head after portable-governance fix: `d5fc5b1ef3166fb242e862b165d13132c9cee0ed`; CI for this head not yet verified via connector (403 on check/status). Previous reported CI: 838 pass / 36 fail / 107 skipped.
- Protected Trio MATCH 3/3 on Owner machine. Local untracked runtime/report state remains large (supervisor-state ~836 MB, ~54.6k untracked files) and must be organized by classification/retention/checksum before any deletion or move.
- Next: verify CI, intake gate minimal implementation, log/observability, file organization, KB/evidence sync. No merge without separate Owner grant and green gates.

## Update 2026-12-23 23:22 +07 — snapshot mới nhất (thay thế mục 1–2 phía trên)

- **Repo/branch:** `master` tại merge commit `8ccffa2e76131bd7768ce1af8158a49fb3b34b72`; nhánh làm việc `cai/foundation-next-01`.
- **PR #2:** MERGED 2026-12-23T16:21:51Z. **CI:** run `51379348884` Node 18/26 pass tại head `ccb8c67f`.
- **Protected Trio:** MATCH 3/3 — không sửa. **Cây:** sạch tại master trước khi tạo nhánh mới.
- **Vận hành:** Muse tự quyết kỹ thuật trong gói ủy quyền Owner, không chờ ChatGPT (chỉ giữ evidence lịch sử); escalate chỉ tiền/pháp lý/danh tính/secret/riêng tư/release/force-push/Protected Trio-Governance semantics/production/mất dữ liệu không khôi phục.
- **Việc tiếp:** intake gate, log/observability, manifest evidence, KB/handoff đồng bộ mỗi WORK.

## Update 2026-12-23 23:30 +07 — snapshot mới nhất (thay thế phía trên)

- **Repo/branch:** `master` `82da5721` (PR #2 + PR #3 đã merge); nhánh làm việc `cai/foundation-next-02`.
- **Intake gate (WS746):** `mvp:intake` preview + `mvp:submit` gate — audit hash-chain tại `<workspace>/intake-audit/`, `trace_id`, manifest `cai-intake-manifest-v1`, replay `DUPLICATE_REQUEST_ID`, governance `NOT_GRANTED` fail-closed, `approval_ref` chỉ provenance. OpenCode command `.opencode/commands/cai-intake.md`.
- **Protected Trio:** MATCH 3/3 — không sửa. **ChatGPT:** ngoài vận hành, chỉ evidence lịch sử.
- **Việc tiếp:** log/observability đầu-cuối, nối CREATED→Core Runtime dispatch có ALLOW thật, manifest Git/CI, dependency sạch.

- WS747: mvp:dispatch (ALLOW ràng buộc, dispatch-audit hash-chain, claim lease/fencing) + mvp:trace (timeline đầu-cuối, redact, integrity). Tiếp: execute/verify/complete, telemetry model registry.
- WS748: mvp:execute/mvp:heartbeat (lease/fencing/heartbeat, verify evidence, DONE_VERIFIED, execution-audit, final report, trace đầu-cuối). Tiếp: telemetry model registry, executor thật qua Core Runtime.

## WS751 archive rotation + OpenCode telemetry thật (2026-12-24)
- `mvp:archive-rotate`: dry-run mặc định, apply chuyển archive thừa sang `cold/` kèm manifest/audit, không xóa, hash lệch fail-closed.
- OpenCode executor thật model free `opencode/nemotron-3.5-lightning-free` trên task isolated: DONE_VERIFIED, telemetry 5594 token vào/35 ra, 12,7s, success 1/1, audit verified.

## WS753 routing recommendation + worker máy nhỏ (2026-12-24)
- `mvp:telemetry --recommend [--stage] [--min-samples]`: chỉ tư vấn model FREE đủ mẫu, thiếu mẫu INSUFFICIENT_SAMPLES, PAID/UNKNOWN loại, tamper fail-closed, không tự đổi routing.
- `docs/SMALL-DEVICE-WORKER.md`: hợp đồng worker TV box (lease/heartbeat/idempotent/result hash/Core verify, credential tối thiểu), chưa transport/D2.

## WS755 worker máy nhỏ offline + telemetry đủ mẫu (2026-12-24)
- Telemetry thật OpenCode model free `opencode/nemotron-3.5-lightning-free`: 5/5 attempts DONE_VERIFIED, success_rate 1, duration avg 17,9s, tokens 61.696 vào/803 ra, audit hash-chain verified (10 records). `mvp:telemetry --recommend`: RECOMMENDED cho stage execute (chỉ tư vấn, auto_apply=false; chưa tự đổi routing, cần thêm mẫu/model đối chứng).
- WS755: `mvp:worker-check --file <envelope.json>` validator offline hợp đồng worker máy nhỏ/TV box (lease/fencing/heartbeat seq/idempotent id/evidence hash+path+size limits/LIGHT only/telemetry FREE/secret-field chặn). Không transport, không mạng, không credential; D2 vẫn NOT AUTHORIZED.
- Retention: dry-run archives hiện hữu giữ 2/2, rotate 0 (chưa có bản thừa để apply). Dependency: npm audit 0, không outdated.

## WS756–WS760 hardening + telemetry core_bound (2026-12-24)
- WS756 P0 hardening/evidence (PR #12): audit khóa liên tiến trình + anchor chống truncation, ALLOW bound+expiry+re-authorize, evidence chống symlink/task khác, canary redact, `mvp:reconcile`, archive rollback/restore, offline sạch Node 18/26. 42 plugin model-fallback skipped chưa verified (MEDIUM, xem lại 2027-01-24).
- WS757 (PR #13): crash kill -9 thật VERIFIED, `mvp:recover` lease hết hạn → UNKNOWN + audit/anchor, reconcile RETRY fencing mới. Plugin BLOCKED cần Owner copy vào `vendor-model-fallback`.
- WS758 (PR #14): acceptance verifier bắt buộc cho OpenCode executor (thiếu → fail-closed trước spawn); telemetry code thật 2 model FREE.
- WS759 P1 hardening (PR #15): registry GIFTED/TRIAL billing evidence, telemetry provenance `core_bound` + sàn mẫu 5, prompt fencing + env allowlist, resource/clock/migration gates, trần 4 worker, OpenCode version gate.
- WS760 (PR #16, merge `a7a1ee64`): telemetry core_bound 5/5 mỗi model FREE (DeepSeek avg 14,0s; Nemotron avg 27,8s), recommend advisory DeepSeek, `auto_apply=false`. Retention giữ 2/2 rotate 0; npm audit 0, outdated trống. Census 1929, CI Node 18/26 xanh.
- Readiness: implementation ~91–92%; verified thận trọng 84–89%. Blocker duy nhất cần Owner: copy plugin model-fallback. Transport/D2 + approval broker/WebAuthn Owner-gated riêng.

## WS762–WS765 manifest, retention, telemetry đủ 9 model FREE + WS766 KB sync (2026-12-24)
- WS762 (PR #18): `mvp:manifest` manifest evidence Git/PR/CI offline chỉ đọc; retention 1133 file `*.bak*` đã archive kèm manifest sha256 + verify 1133/1133, còn 0 `.bak`; telemetry Mimo 5/5.
- WS763 (PR #19): telemetry Hy4 4/5; inventory r64/r65/r47 chỉ đọc (0 tracked, ignored), chưa archive chờ Owner duyệt retention.
- WS764 (PR #20): Flint 5/5, Iceman 4/5. WS765 (PR #21, merge `5430d5ee`, census 1936): Muse Ember/Nemotron Super VL/SubQ Savant mỗi model 0/5 exit 1, tokens 0/0, stderr rỗng, không retry/paid fallback. Đủ 9/9 model FREE, 55 attempts, audit verified 112 records; recommend DeepSeek advisory_only, auto_apply=false, chưa tự đổi routing.
- WS766: KB03/08/14 đồng bộ + inventory chỉ đọc head `5430d5ee` clean divergence 0/0 census 1936 manifest_sha256 `0ce36611…`; retention dry-run keep=2 giữ 3/3 rotate 0; npm audit 0, outdated trống; đĩa trống 105G; evidence `docs/WS766-EVIDENCE.md`.
- Readiness implementation ~91–92%, verified thận trọng 84–89%. Blocker: Owner copy plugin vào `vendor-model-fallback` gỡ 42 skipped. Routing mặc định/archive r64/r65/r47/transport/D2 + approval broker/WebAuthn Owner-gated.

## WS767–WS768 telemetry theo stage + probe quota + WS769 KB sync (2026-12-24)
- WS767 (PR #23, merge `9ac870f8`, census 1939): `--stage plan|review|execute` allowlist đóng, stage lạ fail-closed trước spawn, prompt plan/review không sửa code, stage core_bound trong expectedTelemetry. Review thật: DeepSeek free 5/5 avg 4,9s -> recommend review DeepSeek advisory_only auto_apply=false; Flint 0/5 exit 1. Plan: DeepSeek/Nemotron 0/5 exit 1 ~1,9s (quota free tạm cạn); sửa gốc loại `NO_COMPLETED_ATTEMPTS`, plan = `NO_SUCCESSFUL_CANDIDATE`. Cộng dồn 75 attempts, poisoned_excluded 0, test ws767 5/5.
- WS768 (PR #24, merge `fbde1780`, census 1940): probe plan DeepSeek/Nemotron + review Mimo/Hy4 đều exit 1 ~2,4s tokens 0/0 — quota chưa hồi, không retry dồn/paid fallback. Cộng dồn 79 attempts; recommend plan `NO_SUCCESSFUL_CANDIDATE`, review/execute DeepSeek advisory, chưa đổi routing.
- WS769: KB03/08/14 đồng bộ WS767–WS768 + inventory chỉ đọc head `fbde1780` clean divergence 0/0 tracked 1940 manifest_sha256 `d6d34f1d…`; retention dry-run keep=2 giữ 3/3 rotate 0; npm audit 0, outdated trống; đĩa trống 105G; evidence `docs/WS769-EVIDENCE.md`. Không probe quota lại, không archive/xóa.
- Readiness implementation ~91–92%, verified thận trọng 84–89%. Blocker: Owner copy plugin vào `vendor-model-fallback` gỡ 42 skipped. Routing mặc định/archive r64/r65/r47/transport/D2 + approval broker/WebAuthn Owner-gated; đo lại plan/review khi quota hồi (probe trước).

## WS770 probe quota plan thành công (2026-12-24)
- Plan DeepSeek free 5/5 DONE_VERIFIED avg 42,3s tokens 32.982/8.536 (probe trước, quota đã hồi); cộng dồn 84 attempts, audit verified 170, recommend plan/review/execute DeepSeek advisory_only auto_apply=false, chưa đổi routing. Inventory head 5960ed24 clean 0/0 tracked 1941; retention giữ 3/3 rotate 0; npm audit 0/outdated trống; evidence docs/WS770-EVIDENCE.md, census 1942. Blocker plugin/routing/archive/transport vẫn Owner-gated.

## WS771 probe đối chứng Nemotron plan (2026-12-24)
- Probe plan Nemotron Lightning free exit 1 2,15s tokens 0/0 — quota chưa hồi; dừng plan, không probe review, không retry/paid. Cộng dồn 85 attempts, audit verified 172, recommend plan/review/execute DeepSeek advisory_only auto_apply=false, chưa đổi routing. Inventory head bc12b795 clean 0/0 tracked 1942; retention giữ 3/3 rotate 0; npm audit 0/outdated trống; evidence docs/WS771-EVIDENCE.md, census 1943. Blocker plugin/routing/archive/transport vẫn Owner-gated.

## WS772 probe đối chứng Mimo/Flint plan (2026-12-24)
- Probe plan Mimo free exit 1 2,10s tokens 0/0 và Flint free exit 1 1,92s tokens 0/0 — quota cả hai chưa hồi; dừng hẳn, không probe review, không retry/paid. Cộng dồn 87 attempts, audit verified 176, recommend plan/review/execute DeepSeek advisory_only auto_apply=false, chưa đổi routing. Inventory head aa2f2a91 clean 0/0 tracked 1943; retention giữ 3/3 rotate 0; npm audit 0/outdated trống; evidence docs/WS772-EVIDENCE.md, census 1944. Blocker plugin/routing/archive/transport vẫn Owner-gated.

## WS773 probe plan 5 model FREE còn lại (2026-12-24)
- Probe plan Hy4/Iceman/Muse Ember/Nemotron Super VL/Subq Savant free mỗi model 1 lượt: cả năm exit 1 ~1,9–2,0s tokens 0/0 — quota chưa hồi; không thêm lượt, không probe review, không retry/paid. Cộng dồn 92 attempts, audit verified 186, recommend plan/review/execute DeepSeek advisory_only auto_apply=false, chưa đổi routing. Inventory head 0b4569f8 clean 0/0 tracked 1944; retention giữ 3/3 rotate 0; npm audit 0/outdated trống; evidence docs/WS773-EVIDENCE.md, census 1945. Blocker plugin/routing/archive/transport vẫn Owner-gated.

## WS774 tích hợp vendor-model-fallback (2026-12-24)
- Plugin đã track 4 file nguồn/cấu hình trong vendor-model-fallback (index a37af1d0…, chain 25189c1e…), runtime/log/profiles/.bak gitignore local; secret scan sạch, model-profiles 600 không commit. Test resolver live-trước/vendor-sau, patch ws671/673a/674/689 rebase lên bản hiện tại; cụm plugin 96/97 pass local (skip WS644 config máy, CI thêm WS715 log), full suite skipped 43 -> 2. Evidence docs/WS774-EVIDENCE.md, census 1950. Verified 87–90%; routing/archive/transport vẫn Owner-gated.

## WS775 routing mặc định DeepSeek free (2026-12-24)
- Executor không khai model dùng deepseek-v4.1-flash-free + fallback FREE flint/mimo/nemotron-lightning; ZERO-PAYMENT fail-closed; telemetry allowed_models core_bound. Archive .bak vendor 61 file verify OK, xóa vật lý chờ Owner (ACL). Evidence docs/WS775-EVIDENCE.md, census 1952.

- WS776: fallback FREE mặc định đã verified live (cả chuỗi quota cạn, READY, core_bound); việc kế tiếp khi quota hồi: probe 1 lượt routing mặc định lấy DONE_VERIFIED đầu tiên, rồi probe plan/review đối chứng Hy4/Iceman/Mimo/Flint. Evidence docs/WS776-EVIDENCE.md.

## WS777 bundle RC + FreeLLMAPI control (2026-12-24)
- Bundle head b7c5a98b clean offline Node 18/26.15.1, skipped phan loai du, canonical 1070/2 khong P0. FreeLLMAPI executor chi profile cai-*, cam auto:default/Mistral, loopback, telemetry routed/trail core_bound, verifier bat buoc; ws777 7/7. Mistral DENY (Free khong API). Node may v26.14.0 duoi ban va CVE-2026-143945, Arch chua co 26.15.1. TV box profile nhe khong key, khong service. Evidence docs/WS777-EVIDENCE.md. Tiep: Edison chot gate, go Mistral khoi chuoi local, key FreeLLMAPI CAI rieng, nang Node he thong, DONE_VERIFIED routing khi quota hoi.

## WS778–WS782 Mistral DENY, agy bridge, bundle, FreeLLMAPI live, FB/max_tokens (2026-12-24)
- WS778 (PR #34, merge faa9f129): validateFreeModel DENY Mistral ke ca -free/:free/allowlist. WS779 (PR #35): Owner bundle — plugin noi bo phi thuong mai khong phan phoi, Node >=26.15.1, agy FREE co dieu kien chua routing tu dong, Token Harbor :free key local, TV box viec nhe.
- WS780 (PR #36, merge b6edd28e): agy bridge tracked tools/agy-bridge, bundle mot head clean clone Node 18.20.8+26.15.1 cung 1079/1002/0/77 skipped phan loai, canonical 1079/1077/0/2; DONE_VERIFIED routing mac dinh live DeepSeek free. Node he thong da nang v26.15.1 + restart (NO-GO Node dong). Edison GO conditional Local/Offline MVP core noi bo, verified 90-92%.
- WS781 (PR #37, merge 0746023f, census 1961): plugin cluster dem rieng local 97/96/0/1, clean clone/CI 97/90/0/7; fallback chaos 42/42. FreeLLMAPI cai-small DONE_VERIFIED live (cloudflare gpt-oss-20b, 247/142 token); sau do cai-code/plan/review cung DONE_VERIFIED. Diem ton: plan routed OVH Qwen397B dot 2048 output; code dau chuoi model_not_found/502.
- WS782: bang FB01-FB10 anh xa test that (cum fallback 45/45 Node+Bun, them test FB04 timeout UNKNOWN khong fallback); executor FreeLLMAPI max_tokens theo profile small/private 512, plan/review 1024, code 2048 + finish_reason=length fail-closed; khuyen nghi chuoi plan/code cho dashboard (khong cham key). Archive reports gate FAIL (go 116 candidate vo 27/70 pin test) -> giu nguyen. Bun 1.5.0 runner phu: fallback 45/45, plugin 95/1skip/1fail -> khong thay CI Node. Evidence docs/WS782-EVIDENCE.md.
- Readiness: implementation 91-92%, verified 90-92% giu nguyen. Con Owner-gated: transport/D2, approval broker/WebAuthn.

## WS785 OPENCODE_OUTPUT_LIMIT test truc tiep (2026-12-24)
- Dong khoang trong WS782: test ws775 fake spawn phat >2MiB stdout -> kill, UNKNOWN/OPENCODE_OUTPUT_LIMIT, retry_count=0, chi primary spawn (khong fallback), khong artifact. Khong sua runtime. ws775 9/9, cum fallback 5 file 46/46 Node v26.15.1. Evidence docs/WS785-EVIDENCE.md. Implementation 91-92%, verified 90-92% giu nguyen.

## WS786 Architecture Master delta 2026-12-24
- Master §20 ghi lop executor/monitor sau WORK912: intake->governance->core, OpenCode FREE/FreeLLMAPI profiles/agy bridge, routing DeepSeek FREE + ZERO-PAYMENT/Mistral DENY, telemetry/verifier, monitor thuong truc + Control Room, Edison/Sunny da loc, hang doi con lai. Dinh chinh NOT_GRANTED o §2/§19. Evidence docs/WS786-EVIDENCE.md. Implementation 91-92%, verified 90-92% giu nguyen.

## WS787 REUSE/EXTEND/NEW/DEFER gate (2026-12-24)
- Cong may kiem truoc module moi: evaluateReuseGate trong capability-profile.mjs + truong reuse_gate o intake, fail-closed, khong subsystem moi, khong doi Protected Trio/Governance. Evidence docs/WS787-EVIDENCE.md. Implementation 91-92%, verified 90-92% giu nguyen.

## WS788 telemetry outcome classification (2026-12-24)
- EXTEND local-task-dispatch: outcome_class completed/quality/infra/unknown/blocked do Core gan, task_type core-bound, quality_success_rate loai loi quota/mang/unknown khoi hoc chat luong, bottleneck + quality_advisory chi tu van auto_apply=false, khong doi routing mac dinh. Evidence docs/WS788-EVIDENCE.md. Implementation 91-92%, verified 90-92% giu nguyen.

## WS789 context budget packet delta (2026-12-24)
- EXTEND capability-profile + local-task-intake: CONTEXT_BUDGETS theo task_class, evaluateContextBudget fail-closed, context_packet delta hash/KB refs chon loc/cache keys, raw_history_allowed=false, memory_authority=false, learn_from=VERIFIED_ONLY. Evidence docs/WS789-EVIDENCE.md. Implementation 91-92%, verified 90-92% giu nguyen.

## WS790 recovery-first resume (2026-12-24)
- EXTEND cai-mode + bin/cai: `cai resume --batch-id/--project-id` mot lenh suy mode, moi ket qua resume co recovery {status/duration_ms/side_effects/next_action/rollback}, checkpoint hong BLOCKED fail-closed khong gia DONE, drill du lieu gia khong lap side effect. Evidence docs/WS790-EVIDENCE.md. Implementation 91-92%, verified 90-92% giu nguyen.

## WS791 decision-policy (2026-12-24)
- EXTEND capability-profile + local-task-intake: evaluateDecisionPolicy route AUTO/CONSULT/OWNER/BLOCKED theo rui ro/chi phi/dao nguoc/bang chung, tham van advisory packet delta, Owner chi tien/phap ly/bi mat/rieng tu/OTP/Protected Trio/D2/release/paid, fail-closed tu cap quyen, route khong cap quyen. Evidence docs/WS791-EVIDENCE.md. Implementation 91-92%, verified 90-92% giu nguyen.

## WS792 legacy-direct narrowing (2026-12-24)
- EXTEND batch-engine: executionContractReport + makePolicyExecutorForLedger dinh tuyen theo tung task, du contract staged cach ly ke ca batch hon hop (LEGACY_DIRECT_MIXED), thieu contract legacy kem ly do MISSING_FILE_OWNERSHIP + dieu kien go + LEGACY_DIRECT_WARNING. Gop 3 ternary all-or-nothing o project/batch-run/automatic-loop. Evidence docs/WS792-EVIDENCE.md. Implementation 91-92%, verified 90-92% giu nguyen.

## WS793 TV box worker nhe (2026-12-24)
- EXTEND small-device-worker-contract: runLightTask allowlist sha256_text/manifest_digest/syntax_check_js, lease/heartbeat/idempotent/result-hash, gioi han input/timeout, fail-closed; cung 1 file chay standalone tren TV box, Core verify envelope offline. Dien tap that: manifest_digest ok 125ms, RAM available ~728MiB, idempotent khi chay lai, worker-check MacBook ok. Khong transport/D2, khong secret, khong AI Horde, local model chi ghi dieu kien. Evidence docs/WS793-EVIDENCE.md. Implementation 91-92%, verified 90-92% giu nguyen.

## WS794 quan sat xuyen suot (2026-12-24)
- EXTEND local-task-dispatch + cai-monitor: chain gon request/worker/model/test/result trong trace report (<800 chars, thieu telemetry thi null trung thuc), writeMonitorStatus nguyen tu redact fail-closed ACL_NOT_WRITABLE, script fix-monitor-acl.sh mot lan hep cho Owner. Evidence docs/WS794-EVIDENCE.md. Implementation 91-92%, verified 90-92% giu nguyen.

## WS797 tu cai tien co kiem soat (2026-12-24)
- evaluateImprovementProposal(entries, proposal) trong adaptive-experience: learn_from VERIFIED_ONLY, grants_authorization luon false, merge van qua PR/CI; noi vao intake khi co caller truyen entries that (hang doi legacy). Evidence docs/WS797-EVIDENCE.md.

## WS796 provider env + config co lap (2026-12-24)
- CLI execute them --free-model/--provider-env <ten>/--opencode-config/--cost-class/--trial-expires-at; key chi qua env operator, khong log/artifact. Claudemi trial het 27/12/2026, chi plan/review/code cong khai da loc gia tri cao, verifier doc lap, het han/quota dung khong gia han. Evidence docs/WS796-EVIDENCE.md.

## WS795 toi gian repo + feature inventory (2026-12-24)
- EXTEND cai-knowledge-governance: --inventory census category/bytes/tham chieu/unreferenced/trung noi dung, advisory khong tu xoa; moc 1984 tracked/14MB, production-modules 86 deu duoc tham chieu, duplicate 0, unreferenced 4 security-tests REVIEW legacy. Evidence docs/WS795-EVIDENCE.md. Implementation 91-92%, verified 90-92% giu nguyen.

## WS798 plugin context guard (2026-12-24)
- EXTEND shared-model-core (2 ban byte-identical): verifyPluginContext kiem schema/core_version/pin fingerprint/route fail-closed; vendor-model-fallback/plugin-pin.json sha256 4 file, distribution internal-noncommercial-only, sharedCore mac dinh tat, live phai khop pin moi bat, lech khong tu sync. Evidence docs/WS798-EVIDENCE.md. Implementation 91-92%, verified 90-92% giu nguyen.
## WS798 OpenCode run treo stdin/config snapshot (2026-12-24)
- OPENCODE_CONFIG khong duoc OpenCode 2.6.7 doc; executor tu snapshot config vao workspace. opencode run can stdin dong. Evidence docs/WS798-EVIDENCE.md.

## WS799 OpenCode standalone executor (2026-12-24)
- opencode run qua CAI dung --standalone + stdin dong + snapshot config. Evidence docs/WS799-EVIDENCE.md.
## WS801 Bun/Rust + embedding DEFER (2026-12-24)
- So lieu that: Node 45ms, inventory 0,49s, packet <100 token, KB 260KB, cho model 36-40s. DEFER muc13/14 kem dieu kien mo lai; hash ws697/ws699 gop ve plugin-pin.json. Evidence docs/WS801-EVIDENCE.md. Implementation 91-92%, verified 90-92% giu nguyen.

## WS802 security-tests REVIEW (2026-12-24)
- 4 file approval-broker security-tests chay thu cong 47/47 mock xanh (~0,4s), noi vao test:mvp qua ws802 test (CI Node18/26). Proxy security-tests dong bang WS802 FROZEN vi src/proxy.js chua tung tracked, mo lai khi src khoi phuc qua ra soat Owner-gated; khong xoa, khong kich hoat approval broker/WebAuthn/D2. Evidence docs/WS802-EVIDENCE.md. Implementation 91-92%, verified 90-92% giu nguyen.

## WS803 broker legacy suite + ra hang doi (2026-12-24)
- r30-integrity 8/8 + run-tests 9/9 mock xanh (~0,17s, khong mang/env/exec), noi vao ws802 test tong 64, CI Node18/26. Hang doi con lai: Ethan (fix-vendor-acl, FreeLLMAPI dashboard tab, plugin license), Owner-gated (muc15/WebAuthn/D2/proxy src/r34-wal), DEFER theo so lieu (Bun/Rust/embedding/gop budget). Evidence docs/WS803-EVIDENCE.md. Implementation 91-92%, verified 90-92% giu nguyen.

## WS804 x-apikey task chuan + pin config provider (2026-12-24)
- x-apikey/deepseek-v4.1-flash-1017 FREE qua intake/dispatch/execute/verifier DONE_VERIFIED 37s tokens 6709/703 core_bound, key chi qua env, config pin sha256, packet cong khai. EXTEND local-task-dispatch: co key provider ma thieu config/pin -> OPENCODE_CONFIG_PIN_REQUIRED truoc spawn. Evidence docs/WS804-EVIDENCE.md. Implementation 91-92%, verified 90-92% giu nguyen.

## WS805 registry env-provider-host-cost fail-closed (2026-12-24)
- EXTEND local-task-dispatch: registry dong MALIBU_API_KEY->malibu->api.malibu.tech->FREE, XAPIKEY_API_KEY->x-apikey->api.x-apikey.com->FREE, CLAUDEMI_API_KEY->claudemi->crs.claudemi.com->TRIAL. Co key ma env/provider/host/cost lech registry -> DENY truoc spawn; them provider qua PR/CI. Evidence docs/WS805-EVIDENCE.md. Implementation 91-92%, verified 90-92% giu nguyen.

## WS808 scrub encoded + artifact scan fail-closed (2026-12-24)
- EXTEND local-task-dispatch: scrubSecretValues thay key nguyen van + base64/base64url/hex/url-encoded/reverse/token ma hoa ca cum chua key; scanForSecretLeak bat ca dang chunked chen dau cach/gach + generic pattern. Artifact OpenCode + FreeLLMAPI (ke ca key gateway) scan truoc khi ghi, con dau vet -> SECRET_LEAK_BLOCKED khong ghi file. Evidence docs/WS808-EVIDENCE.md. Implementation 91-92%, verified 90-92% giu nguyen. Con hang doi WS800: spend cap TRIAL, scratch HOME/XDG.

## WS809 tran chi TRIAL + scratch HOME/XDG (2026-12-24)
- EXTEND local-task-dispatch dong WS800/HY-4: cost != FREE bat buoc trialSpendCapTokens+trialReserveTokens+trialSpendLedgerPath (CLI --trial-spend-*), thieu/sai DENY luc tao executor; ledger cai-trial-spend-ledger-v1 khoa O_EXCL, reserve temp+rename+fsync truoc spawn, committed+pending+reserve>cap -> TRIAL_SPEND_CAP_EXCEEDED khong spawn, ledger hong -> TRIAL_SPEND_LEDGER_INVALID, settle tokens_in+out hoac du reserve o finally moi duong ra. Co key -> scratch HOME/XDG theo platform win32 (USERPROFILE/APPDATA/LOCALAPPDATA/TEMP) / darwin+linux (XDG/TMPDIR), mode 700, chi xoa scratch tu tao, du lieu nguoi dung giu nguyen. Chot san pham: FREE mac dinh OpenCode khong key chay ngay khong cap/ledger/scratch; key/agy/FreeLLMAPI/model local tuy chon them sau; may Windows/macOS/Linux; dong goi tach chuong trinh/viec/du lieu/huong dan, OpenCode Desktop clone repo CAI ghim ban on dinh, pull cap nhat, du lieu tach repo (HY-5 kiem chung may sach Win/mac chua lam), cap nhat/go khong xoa du lieu nguoi dung chua hoi. Evidence docs/WS809-EVIDENCE.md. Implementation 91-92%, verified 90-92% giu nguyen.

## WS810 giai doan 2 san pham HY-5/6/7/12 (2026-12-24)
- product-onboarding.mjs: duong dan Win/mac/Linux du lieu tach repo, 11 buoc lan dau binh dan minh hoa tung he + resume, Don gian cap quyen mot lan/Nang cao tung quyen, clone repo chinh thuc ghim stable + pull ff-only, doctor thieu Git tung he + zip du phong, giong noi bam-moi-nghe khong nghe len + chon giong Bac/Trung/Nam nam/nu toc do nghe thu, tinh cach theo cam xuc + ca khia Tat/Nhe/Vua co rao chan, het quota cho hoi phuc, Toi bi ket che secret. Monitor /bat-dau loopback khong o nhap key. docs/user huong dan + tro giup/KB so do vi du. ma tran CI Win/mac/Ubuntu Node18/26 o docs/CI-PRODUCT-MATRIX.md (push workflow bi GitHub chan thieu workflow scope, cho bat). Chua kiem chung may Win/mac sach that + anh chup that + repo private. Evidence docs/WS810-EVIDENCE.md.

## WS811/WS812 giai doan 3 HY-8 + HY-11 lat an toan (2026-12-24)
- product-trust.mjs cap nhat/sao luu/go giu du lieu, chan doan che secret, quet scratch mo coi, telemetry tren may, ra giay phep (LICENSE goc blocker cho Ethan chon, plugin noi bo, Playwright Apache-2.0). HY-11 chan doan/do truoc-sau/ke hoach khoi phuc/dien tap mo phong, chua phuc hoi may that. Ma tran CI Win/mac. Evidence docs/WS811-EVIDENCE.md.

## WS813 dien tap giao viec that + anh Linux + beta noi bo (2026-12-24)
- product-drill.mjs + monitor /api/drill loopback: viec mau an toan tren may tron vong nhan viec -> tien do 4 buoc -> ket qua + bang chung checksum -> Hoan tac/Dung/Toi bi ket che secret/het quota gia lap -> lam tiep khong trung, khong paid fallback, khong sua he thong that. Sua P1 nut viec mau/doi ten/tat micro/cau goi tren /bat-dau truoc day khong noi hanh dong.
- Anh chup man hinh that Linux docs/user/images/bat-dau-linux.png gan huong dan + KB, khong du lieu rieng tu; Win/mac cho anh may sach. docs/user/BETA-NOI-BO.md checklist HY-9 phan tu lam 4/4 + mau phan hoi; blocker beta con LICENSE/repo access/CI matrix/may sach/ky so. Evidence docs/WS813-EVIDENCE.md.

## WS815 viec mau model free that + launcher + de tiep can (2026-12-24)
- product-sample-task: viec mau cong khai tron vong qua OpenCode model free mac dinh khong key, HOME cach ly trong, bo bien key/token, verifier doc lap, het quota dung an toan bao binh dan khong paid. Song Linux done_verified CLI 7,7s + HTTP /api/sample 10,2s. Chua chung minh may Win/mac sach/duong nguoi dung moi cai dat tron vong.
- product-launcher + /bat-dau: nut noi E CAI, widget Linux .desktop mo /bat-dau, khay he thong/phim tat ke hoach, tu khoi dong mac dinh tat; Win/mac thiet ke tuong duong verified=false. De tiep can WCAG AA/chu to/nut lon/phim tat Alt+M/S/V, che do nhe refresh 120s 1 viec mot luc. Evidence docs/WS815-EVIDENCE.md, full local 1141 pass/0 fail/2 skipped.
