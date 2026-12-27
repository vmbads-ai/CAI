# 03-CURRENT-STATE — Trạng thái hiện tại (snapshot có mốc thời gian)

**Đo tại:** 2026-12-23 (WORK-07, `git rev-parse HEAD` + census trực tiếp)
**Mốc trước:** 2026-12-16 (WORK895 preflight)
**HEAD:** `af6f2ac2` trên `remediation/github-promotion-03` (local, ahead origin)
**Tracked:** 1891 (pin ws732 sau WORK924 + 3 file remediation: ws999, ws1000, ws1001)
**Modified tracked:** 8 file test fixes (ws732/734/741/742/743/743a/744/745 + AGENTS.md) + .gitignore trong CURRENT-1_MODS
**Untracked-expanded:** 107 reports (preflight); 317 files local vs git diff; 3 file remediation test additions (ws999/ws1000/ws1001)
**Modified (8 files):**
- m0.5/project-control/tests/ws732-repository-integrity.test.mjs (pin 1888→1891, .gitignore thêm CURRENT-1_MODS)
- m0.5/project-control/tests/ws734-commit-manifest.test.mjs (branch check fix)
- m0.5/project-control/tests/ws741-postcore-closure.test.mjs (branch check fix)
- m0.5/project-control/tests/ws742-commit-readiness.test.mjs (branch check + anchor hash)
- m0.5/project-control/tests/ws743-commit-review.test.mjs (anchor hash fix)
- m0.5/project-control/tests/ws743a-manifest-reconciliation.test.mjs (multiple anchor hashes, branch check, scope guard)
- m0.5/project-control/tests/ws744-commit-readiness.test.mjs (anchor hashes, five state-pins)
- m0.5/project-control/tests/ws745-postcommit-integrity.test.mjs (manifest counts, governance hash, state-pin closure)
- AGENTS.md (CAI-focused config: removed EndeavourOS/MacBook, added WORK953 policies)

**CURRENT-1_MODS:** 111 file drift maintained as pre-commit baseline (không widen)

**Protected Trio MATCH 3/3:**
- `c73c8b95c82f4cf963a952aa947dbd61fa73d607a02837f21ddb304b94da38c0` (lock.js)
- `4430dcde7be592b867ca89b27dce707754582172e8f52069c4af45c031091007` (wal.js)
- `3a2264198d514d9bf57efe03a8dde7a0390f738a9c7721bf75655c4e5b120391` (TASK-LEDGER.json)

**97 failures classify (WORK-06):**
- 12 user-side config (WS700-711, `~/.config/opencode/plugins/model-fallback/`, outside repo)
- 43 governance (R1 baseline commit cần `commit_authorized: true` Owner)
- 42 environment-dependent (WS7[0-9] \ WS700-711; wobble giữa runs)

**test:mvp:** 884 pass / 97 fail (ổn định qua 3 lượt chạy)
**WS743-745:** 21/21 PASS


## Update 2026-12-23 — autonomous operation
- Owner authorized Muse to decide technical CAI matters within the authorization bundle, recording approval_ref/evidence/rollback and explaining simply; escalate only legal/payment/identity/secret/merge/release/force-push/Protected Trio/Governance semantics/production/irreversible data loss.
- PR #2 head after portable-governance fix: `d5fc5b1ef3166fb242e862b165d13132c9cee0ed`; CI for this head not yet verified via connector (403 on check/status). Previous reported CI: 838 pass / 36 fail / 107 skipped.
- Protected Trio MATCH 3/3 on Owner machine. Local untracked runtime/report state remains large (supervisor-state ~836 MB, ~54.6k untracked files) and must be organized by classification/retention/checksum before any deletion or move.
- Next: verify CI, intake gate minimal implementation, log/observability, file organization, KB/evidence sync. No merge without separate Owner grant and green gates.

## Update 2026-12-23 23:22 +07 — PR #2 MERGED, CI xanh (thay thế snapshot phía trên)

- PR #2 (`remediation/github-promotion-03`) **đã merge** 2026-12-23T16:21:51Z, merge commit `8ccffa2e76131bd7768ce1af8158a49fb3b34b72` trên `master`.
- CI run `51379348884` tại head `ccb8c67f`: Node 18 pass, Node 26 pass (đọc bằng `gh` trên máy Owner).
- Local `master` fast-forward tới merge commit, cây sạch, Protected Trio MATCH 3/3.
- Nhánh làm việc kế tiếp: `cai/foundation-next-01` từ master (KB sync + branch-gate `cai/*` + redaction log/intake).
- ChatGPT không còn trong vận hành (chỉ giữ evidence lịch sử). Việc tiếp: intake gate tối thiểu qua Task Intake → Authorization/Governance → Core Runtime, log/observability truy vết đầu-cuối, manifest evidence, dependency trên cây sạch.

## Update 2026-12-23 23:30 +07 — PR #3 merged, intake gate WS746 (thay thế snapshot phía trên)

- PR #3 (`cai/foundation-next-01`) **đã merge**; `master` tại `82da5721`, cây sạch, Protected Trio MATCH 3/3.
- Nhánh `cai/foundation-next-02`: intake gate tối thiểu Task Intake → Authorization/Governance → Core Runtime staging. `mvp:intake` nhận thêm `request_id`/`idempotency_key`/`approval_ref`/`file_ownership`; `mvp:submit` ghi intent/result audit hash-chain (`<workspace>/intake-audit/`, tái sử dụng `dispatch-intent-audit`) dưới cùng TaskBoard lock, task `CREATED` kèm `trace_id`, trả manifest evidence `cai-intake-manifest-v1` (task/ledger sha256, audit verified).
- Governance tại intake luôn `NOT_GRANTED` fail-closed; `approval_ref` là provenance, không phải grant; replay request identity → `DUPLICATE_REQUEST_ID`; dispatch vẫn cần `authorizeDispatch` ALLOW ngay trước side effect.
- AGENTS.md đồng bộ (bỏ stale PR #2/branch cũ, ChatGPT chỉ còn lịch sử). Test WS746 7/7; WS573/WS574 giữ 26/26.
- Việc tiếp: log/observability truy vết Request→Final Report (claim/lease/execution/test/recovery events), retention/rotation, manifest cho Git/PR/CI, dependency trên cây sạch.

## Update 2026-12-23 23:50 +07 - WS747 dispatch ALLOW + trace

- PR #4 merged f991e035; branch cai/foundation-next-03: mvp:dispatch claim CREATED chỉ khi ALLOW ràng buộc request/task/trace + decision_id + hạn; mặc định NOT_GRANTED. mvp:trace timeline đầu-cuối, verify hash-chain, redact, retention append-only. WS747 6/6, pin group 48/48.

## Update 2026-12-24 - WS748 execute/verify/complete
- PR #5 merged 8488b11d; branch cai/foundation-next-04: mvp:execute chạy executor inject dưới lease + heartbeat, verify evidence sha256 trong workspace, complete DONE_VERIFIED + final report; mvp:heartbeat gia hạn lease idempotent theo seq. Execution-audit hash-chain, replay idempotent, tamper fail-closed, trace Request→Final Report. WS748 8/8.

## WS751 archive rotation + OpenCode telemetry thật (2026-12-24)
- `mvp:archive-rotate`: dry-run mặc định, apply chuyển archive thừa sang `cold/` kèm manifest/audit, không xóa, hash lệch fail-closed.
- OpenCode executor thật model free `opencode/nemotron-3.5-lightning-free` trên task isolated: DONE_VERIFIED, telemetry 5594 token vào/35 ra, 12,7s, success 1/1, audit verified.

## WS753 telemetry routing recommendation + worker máy nhỏ (2026-12-24)
- `mvp:telemetry --recommend [--stage <stage>] [--min-samples <n>]`: khuyến nghị model theo stage từ telemetry vận hành thật, chỉ tư vấn (`advisory_only`, `auto_apply=false`), không tự đổi routing. Chỉ model FREE đủ mẫu tối thiểu (mặc định >=5 attempts cùng stage+model); xếp hạng success_rate cao, duration avg thấp, tokens thấp, owner intervention thấp. Thiếu mẫu -> `INSUFFICIENT_SAMPLES`; PAID/UNKNOWN/GIFTED/TRIAL bị loại; audit hash-chain hỏng -> fail-closed.
- Chuẩn bị worker máy nhỏ/TV box: `docs/SMALL-DEVICE-WORKER.md` (lease/heartbeat/idempotent/result hash/Core verify, credential tối thiểu); chưa triển khai transport/D2, làm sau nền tảng.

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
- WS762 (PR #18): `mvp:manifest` (`git-evidence-manifest.mjs`, schema `cai-git-evidence-manifest-v1`) manifest evidence Git/PR/CI offline chỉ đọc git local — head/branch/clean-dirty (redact secret-like)/divergence origin/master/census/Protected Trio sha256; PR/CI operator-supplied validated enum; `manifest_sha256` canonical JSON; `--verify` fail-closed. Retention vận hành: 1133 file `*.bak*` ignored đã archive `archives/bak-files-20261224T0304+07.tar.zst` + manifest sha256 1133 dòng, verify giải nén 1133/1133 rồi mới gỡ bản mở rộng, còn 0 `.bak`; rollback = giải nén archive. Telemetry model FREE thứ ba Mimo 5/5.
- WS763 (PR #19): telemetry Hy4 4/5; retention inventory chỉ đọc `m0.5/r64` (1,1G/107.646 file), `m0.5/r65` (254M/36.678), `m0.5/r47-isolated-profile` (246M/34.665) — cả ba 0 tracked, ignored toàn bộ, chưa archive, chờ Owner duyệt retention (đề xuất trong `docs/WS763-EVIDENCE.md`).
- WS764 (PR #20): telemetry Flint 5/5, Iceman 4/5 (promisePool exit 1). WS765 (PR #21, merge `5430d5ee`, census 1936): 3 model FREE còn lại Muse Ember/Nemotron Super VL/SubQ Savant mỗi model 0/5, OpenCode exit 1 sau khoảng 2s, tokens 0/0, stderr rỗng, không retry, không paid fallback. Đã đo đủ 9/9 model FREE khả dụng, cộng dồn 55 attempts, audit verified 112 records; recommend DeepSeek `advisory_only=true`, `auto_apply=false`, chưa tự đổi routing.
- WS766: đồng bộ KB03/08/14 (trước stale ở WS760) + inventory chỉ đọc tại head `5430d5ee` (clean, divergence 0/0, census 1936, manifest_sha256 `0ce36611…`); retention dry-run keep=2 giữ 3/3 archive rotate 0 blocked 0; npm audit 0, outdated trống; đĩa trống 105G. Không apply/xóa/archive gì; evidence `docs/WS766-EVIDENCE.md`.
- Readiness: implementation ~91–92%; verified thận trọng 84–89%. Blocker plugin vẫn cần Owner copy `cp -r ~/.config/opencode/plugins/model-fallback $HOME/linux-setup/vendor-model-fallback` để gỡ 42 skipped. Áp routing mặc định cần Owner duyệt cơ chế; archive r64/r65/r47 cần Owner duyệt retention; transport/D2 + approval broker/WebAuthn Owner-gated riêng.

## WS767–WS768 telemetry theo stage + probe quota + WS769 KB sync (2026-12-24)
- WS767 (PR #23, merge `9ac870f8`, census 1939): executor OpenCode hết khóa cứng stage=execute; `--stage plan|review|execute` allowlist đóng (stage lạ `EXECUTOR_STAGE_INVALID` fail-closed trước spawn, chỉ với `--opencode-executor`), prompt plan/review không sửa code, stage ràng buộc core_bound vào expectedTelemetry (đổi nhãn -> `TELEMETRY_IDENTITY_MISMATCH:stage`). Test ws767 5/5 vào `test:mvp`; full local 1065 tests/1022 pass/0 fail/43 skipped.
- Telemetry review thật (5 task tìm lỗi code, verifier ẩn): DeepSeek free 5/5 DONE_VERIFIED avg 4,9s tokens 20.435/921 -> recommend stage review DeepSeek advisory_only auto_apply=false; Flint free 0/5 exit 1 ~2,0s tokens 0/0. Stage plan: DeepSeek 0/5 + Nemotron 0/5 exit 1 ~1,9s, dấu hiệu quota free tạm cạn. Sửa gốc: đủ mẫu nhưng 0 lượt hoàn thành không còn RECOMMENDED (loại `NO_COMPLETED_ATTEMPTS`), plan = `NO_SUCCESSFUL_CANDIDATE`. Cộng dồn 75 attempts, poisoned_excluded 0.
- WS768 (PR #24, merge `fbde1780`, census 1940): probe 1 lượt/model (plan DeepSeek/Nemotron, review Mimo/Hy4) đều exit 1 ~2,4s tokens 0/0 — quota free chưa hồi, dừng không retry dồn/paid fallback. Cộng dồn 79 attempts, poisoned_excluded 0; recommend plan `NO_SUCCESSFUL_CANDIDATE`, review/execute DeepSeek advisory_only auto_apply=false, chưa đổi routing.
- WS769: đồng bộ KB03/08/14 với WS767–WS768 (trước stale ở WS766; chỉ KB07 đã cập nhật ở PR #23/#24) + inventory chỉ đọc tại head `fbde1780` (clean, divergence 0/0, tracked 1940, manifest_sha256 `d6d34f1d…`, operator PR #24 CI pass/pass); retention dry-run keep=2 giữ 3/3 rotate 0 blocked 0; npm audit 0, outdated trống; đĩa trống 105G; `vendor-model-fallback` vẫn chưa có. Không probe quota lại, không apply/xóa/archive; evidence `docs/WS769-EVIDENCE.md`.
- Readiness: implementation ~91–92%; verified thận trọng 84–89%. Blocker plugin vẫn cần Owner copy `cp -r ~/.config/opencode/plugins/model-fallback $HOME/linux-setup/vendor-model-fallback` để gỡ 42 skipped. Đo lại plan/review đối chứng khi quota hồi (probe trước); áp routing mặc định cần Owner duyệt cơ chế; archive r64/r65/r47 cần Owner duyệt retention; transport/D2 + approval broker/WebAuthn Owner-gated riêng.

## WS770 probe quota plan thành công (2026-12-24)
- Probe plan DeepSeek free DONE_VERIFIED (quota hồi), thêm 4 lượt: 5/5 DONE_VERIFIED avg 42,3s tokens 32.982/8.536 core_bound. Cộng dồn 84 attempts, poisoned_excluded 0, audit verified 170 records; recommend plan nay RECOMMENDED DeepSeek (11/5 completed, 6 fail quota cũ WS767/768), review/execute DeepSeek, advisory_only auto_apply=false, chưa đổi routing. Inventory head 5960ed24 clean divergence 0/0 tracked 1941 manifest c0d6364d…; retention giữ 3/3 rotate 0; npm audit 0/outdated trống; vendor-model-fallback chưa có. Evidence docs/WS770-EVIDENCE.md, census 1942. Readiness implementation ~91–92%, verified 84–89%.

## WS771 probe đối chứng Nemotron plan (2026-12-24)
- Probe 1 lượt plan Nemotron Lightning free (cache TTL) qua intake/dispatch fixture ALLOW/execute/verifier ẩn: exit 1 sau 2,15s tokens 0/0 board READY — quota Nemotron chưa hồi; dừng plan, không probe review, không retry/paid fallback. Cộng dồn 85 attempts, poisoned_excluded 0, audit verified 172 records; Nemotron plan 7/0 completed loại NO_COMPLETED_ATTEMPTS. Recommend plan/review/execute DeepSeek advisory_only auto_apply=false, chưa đổi routing. Inventory head bc12b795 clean divergence 0/0 tracked 1942 manifest e82b9515…; retention giữ 3/3 rotate 0; npm audit 0/outdated trống; vendor-model-fallback chưa có. Evidence docs/WS771-EVIDENCE.md, census 1943. Readiness implementation ~91–92%, verified 84–89%.

## WS772 probe đối chứng Mimo/Flint plan (2026-12-24)
- Probe 1 lượt plan Mimo free (cache TTL) qua intake/dispatch fixture ALLOW/execute/verifier ẩn: exit 1 sau 2,10s tokens 0/0 board READY — quota Mimo chưa hồi; probe duy nhất 1 lượt plan Flint free: exit 1 sau 1,92s tokens 0/0 — quota Flint cũng chưa hồi; dừng hẳn, không probe review, không retry/paid fallback. Cộng dồn 87 attempts, poisoned_excluded 0, audit verified 176 records; Mimo/Flint plan mỗi model 0/1 bị loại. Recommend plan/review/execute DeepSeek advisory_only auto_apply=false, chưa đổi routing. Inventory head aa2f2a91 clean divergence 0/0 tracked 1943 manifest 270d93ca…; retention giữ 3/3 rotate 0; npm audit 0/outdated trống; vendor-model-fallback chưa có. Evidence docs/WS772-EVIDENCE.md, census 1944. Readiness implementation ~91–92%, verified 84–89%.

## WS773 probe plan 5 model FREE còn lại (2026-12-24)
- Probe 1 lượt plan mỗi model Hy4/Iceman/Muse Ember/Nemotron Super VL/Subq Savant (đều id `-free` xác minh từ `opencode models`, cache TTL) qua intake/dispatch fixture ALLOW/execute/verifier ẩn: cả năm exit 1 ~1,9–2,0s tokens 0/0 board READY — quota chưa hồi; dừng từng model, không thêm lượt, không probe review, không retry/paid fallback. Cộng dồn 92 attempts, poisoned_excluded 0, audit verified 186 records; cả 9 model FREE nay đều có attempt plan, mẫu thành công vẫn chỉ DeepSeek. Recommend plan/review/execute DeepSeek advisory_only auto_apply=false, chưa đổi routing. Inventory head 0b4569f8 clean divergence 0/0 tracked 1944 manifest 5cd20063…; retention giữ 3/3 rotate 0; npm audit 0/outdated trống; vendor-model-fallback chưa có. Evidence docs/WS773-EVIDENCE.md, census 1945. Readiness implementation ~91–92%, verified 84–89%.

## WS774 tích hợp vendor-model-fallback (2026-12-24)
- Owner copy plugin vào vendor-model-fallback (73 file/5,3M); secret scan 67 file đọc được sạch, 6 model-profiles 600 không đọc được nên không commit. Track 4 file nguồn/cấu hình (index.js a37af1d0…, shared-model-core eb8968b0… khớp canonical, fallback-chain 25189c1e…, shared-snapshot), gitignore log/status/model-profiles/*.bak, không xóa file Owner. Resolver WS774 trong 17 test file: live plugin trước, vắng thì vendor tracked; rebase 4 candidate patch ws671/673a/674/689 từ b297b1a5… lên a37af1d0…, sửa classify 504 gateway timeout thành PROVIDER_UNAVAILABLE trong patch ws673a. Cụm plugin 97 test: 55 pass/42 skipped -> 96 pass/0 fail/1 skipped local (WS644 cần opencode.jsonc máy; CI thêm WS715 log skip). Full suite skipped 43 -> 2 local. Evidence docs/WS774-EVIDENCE.md, census 1950. Readiness implementation ~91–92%, verified nâng thận trọng 87–90%.

## WS775 routing mặc định DeepSeek free (2026-12-24)
- Owner duyệt mặc định executor CAI: opencode/deepseek-v4.1-flash-free, fallback chỉ FREE flint/mimo/nemotron-lightning free; ZERO-PAYMENT gate từ chối mọi model UNKNOWN/PAID trong chuỗi trước spawn; fallback chỉ khi exit!=0, timeout UNKNOWN không fallback; telemetry core_bound theo allowed_models. Khuyến nghị telemetry vẫn advisory auto_apply=false. Vendor chain giữ byte-identical live (Flint trước). Evidence docs/WS775-EVIDENCE.md, census 1952.

- WS776 (2026-12-24): routing mặc định WS775 chạy live — chuỗi FREE DeepSeek→Flint→Mimo→Nemotron đều exit != 0 (quota cạn ~06:38 +07), retry_count=3, không paid fallback; probe plan Hy4/Iceman exit 1. Telemetry 95 attempts. Evidence docs/WS776-EVIDENCE.md.

## WS777 evidence bundle RC + FreeLLMAPI control (2026-12-24)
- Bundle mot head b7c5a98b (PR #32): clean clone HOME sach chan mang Node 18.20.8 + Node 26.15.1 cung 1072 tests/995 pass/0 fail/77 skipped (56 canonical-protected + 18 broker-env chay tren canonical + 3 khong P0); canonical local Node 26.15.1 1070 pass/2 skipped khong P0 (WS644 opencode.jsonc, WS678 backup da don). Offline semantics: core offline, model FREE online, ZERO-PAYMENT khong dong nghia offline. Plugin provenance: vendor 4 file, giay phep UNKNOWN.
- Node CVE-2026-143945: may Owner v26.14.0 duoi ban va 26.15.1, Arch repo moi 26.15.0-1; tarball chinh thong 26.15.1 user-local da verify SHA va dung cho evidence; Owner can nang Node he thong + restart tien trinh Node.
- Mistral: docs chinh thuc Free mode khong API, 402 toi khi PAYG/prepaid/paid plan -> DENY ZERO-PAYMENT; can go model Mistral khoi chuoi FreeLLMAPI local.
- FreeLLMAPI executor kiem soat: chi profile cai-small/code/plan/review/private, cam auto:default, loopback only, key env, X-Routed-Via/X-Fallback-Trail telemetry core_bound, X-Session-Id=task_id, Idempotency-Key theo attempt, tran fallback 4-5, routed Mistral fail-closed, verifier doc lap bat buoc; test ws777 7/7. Token Harbor :free qua gate FREE. Live FreeLLMAPI 401 thieu key CAI rieng.
- OpenCode muse-cai: 8 model -free + big-pickle UNKNOWN (chan); subq-savant khong con live. TV box: khong Docker/OpenCode/FreeLLMAPI, profile nhe cai-small/cai-review tai ~/cai-freellmapi/profiles.json (khong key), khong AI Horde worker. Evidence docs/WS777-EVIDENCE.md.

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
- EXTEND adaptive-experience: evaluateImprovementProposal chi hoc VERIFIED >=3 mau, loai infra/quota/mang + REPORTED, bat buoc nhanh rieng/test hoi quy xanh/so lieu truoc-sau co loi ich khong hoi quy >10%/rollback; thieu promotion_approval_ref dung o READY_FOR_PROMOTION_APPROVAL, tu cap quyen BLOCKED, cham Protected Trio/Governance/secret/paid/D2 -> OWNER. Evidence docs/WS797-EVIDENCE.md. Implementation 91-92%, verified 90-92% giu nguyen.

## WS796 provider env + config co lap (2026-12-24)
- EXTEND local-task-dispatch: env pass-through hep *_API_KEY gan allowlist model, OPENCODE_CONFIG operator khai (hash pin tuy chon, tat project config), cost TRIAL/GIFTED + han het fail-closed, scrub key khoi artifact, verifier khong thay key. Mo duong task chuan cho x-apikey FREE/Claudemi TRIAL (het 27/12)/Malibu FREE, chi du lieu cong khai/da loc. Evidence docs/WS796-EVIDENCE.md. Implementation 91-92%, verified 90-92% giu nguyen.

## WS795 toi gian repo + feature inventory (2026-12-24)
- EXTEND cai-knowledge-governance: --inventory census category/bytes/tham chieu/unreferenced/trung noi dung, advisory khong tu xoa; moc 1984 tracked/14MB, production-modules 86 deu duoc tham chieu, duplicate 0, unreferenced 4 security-tests REVIEW legacy. Evidence docs/WS795-EVIDENCE.md. Implementation 91-92%, verified 90-92% giu nguyen.

## WS798 plugin context guard (2026-12-24)
- EXTEND shared-model-core (2 ban byte-identical): verifyPluginContext kiem schema/core_version/pin fingerprint/route fail-closed; vendor-model-fallback/plugin-pin.json sha256 4 file, distribution internal-noncommercial-only, sharedCore mac dinh tat, live phai khop pin moi bat, lech khong tu sync. Evidence docs/WS798-EVIDENCE.md. Implementation 91-92%, verified 90-92% giu nguyen.
## WS798 OpenCode run treo stdin/config snapshot (2026-12-24)
- EXTEND dispatch: dong stdin child, snapshot opencode.json sanitize model/small_model vao workspace luc chay roi xoa, fail-closed neu workspace da co config khac. Claudemi baseURL dung /api/v1. Evidence docs/WS798-EVIDENCE.md. Implementation 91-92%, verified 90-92% giu nguyen.

## WS799 OpenCode standalone executor (2026-12-24)
- Executor luon --standalone de private server ke thua env provider; background service khong thay key. Evidence docs/WS799-EVIDENCE.md. Implementation 91-92%, verified 90-92% giu nguyen.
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
- product-trust.mjs: cap nhat repo chinh thuc ghim stable + sao luu truoc + repo ban dung khong ghi de + quay lui, du lieu nguoi dung khong dung toi; sao luu checksum; go cai mac dinh giu du lieu, xoa du lieu xac nhan rieng; goi chan doan che secret + scan chan xuat; quet cai-scratch mo coi dry-run; telemetry mac dinh tren may truong cho phep; ra soat giay phep thieu LICENSE goc la blocker, plugin noi bo khong kem ban ngoai, Playwright tuy chon Apache-2.0 (THIRD-PARTY-NOTICES). HY-11: chan doan may chi de xuat + do truoc/sau + ke hoach khoi phuc tung he + dien tap mo phong crash/treo/mang/quota/vong khoi dong, chua tuyen bo phuc hoi may that. Workflow ma tran Win/mac/Ubuntu Node18/26. Evidence docs/WS811-EVIDENCE.md.

## WS813 dien tap giao viec that + anh Linux + beta noi bo (2026-12-24)
- product-drill.mjs + monitor /api/drill loopback: viec mau an toan tren may tron vong nhan viec -> tien do 4 buoc -> ket qua + bang chung checksum -> Hoan tac/Dung/Toi bi ket che secret/het quota gia lap -> lam tiep khong trung, khong paid fallback, khong sua he thong that. Sua P1 nut viec mau/doi ten/tat micro/cau goi tren /bat-dau truoc day khong noi hanh dong.
- Anh chup man hinh that Linux docs/user/images/bat-dau-linux.png gan huong dan + KB, khong du lieu rieng tu; Win/mac cho anh may sach. docs/user/BETA-NOI-BO.md checklist HY-9 phan tu lam 4/4 + mau phan hoi; blocker beta con LICENSE/repo access/CI matrix/may sach/ky so. Evidence docs/WS813-EVIDENCE.md.

## WS815 viec mau model free that + launcher + de tiep can (2026-12-24)
- product-sample-task: viec mau cong khai tron vong qua OpenCode model free mac dinh khong key, HOME cach ly trong, bo bien key/token, verifier doc lap, het quota dung an toan bao binh dan khong paid. Song Linux done_verified CLI 7,7s + HTTP /api/sample 10,2s. Chua chung minh may Win/mac sach/duong nguoi dung moi cai dat tron vong.
- product-launcher + /bat-dau: nut noi E CAI, widget Linux .desktop mo /bat-dau, khay he thong/phim tat ke hoach, tu khoi dong mac dinh tat; Win/mac thiet ke tuong duong verified=false. De tiep can WCAG AA/chu to/nut lon/phim tat Alt+M/S/V, che do nhe refresh 120s 1 viec mot luc. Evidence docs/WS815-EVIDENCE.md, full local 1141 pass/0 fail/2 skipped.
