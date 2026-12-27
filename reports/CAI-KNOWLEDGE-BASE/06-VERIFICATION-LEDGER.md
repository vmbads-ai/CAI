# 06-VERIFICATION-LEDGER — Sổ kiểm chứng

Mỗi khẳng định quan trọng kèm trạng thái và con trỏ bằng chứng. **VERIFIED** = đã tự chạy kiểm chứng trong một đợt ghi rõ; **REPORTED** = chỉ có trong báo cáo nguồn (chưa tự kiểm lại trong KB này); **NOT TESTED** = không có bằng chứng chạy.

| # | Khẳng định | Trạng thái | Bằng chứng (nguồn + mốc) |
|---|---|---|---|
| 1 | test:mvp 884/97 ổn định qua 3 lượt | VERIFIED | WORK-07: local run 3/3 match `884/97`; CI Node 18/26 pending |
| 2 | WS743-745 21/21 PASS | VERIFIED | WORK-05/06: ws743a reconciliation/5 state-pins/governance |
| 3 | Protected Trio MATCH 3/3 | VERIFIED | lock.js/wal.js/TASK-LEDGER.json: `c73c8b95...`, `4430dcde...`, `3a226419...` |
| 4 | CURRENT-1_MODS không widen | VERIFIED | 111 drift files baseline pre-commit; diff evidence có |
| 5 | 97 failures classify 3 nhóm | VERIFIED | WORK-06: 12 user-side + 43 governance + 42 env-dependent |
| 6 | 12 user-side config outside repo | REPORTED | WS700-711: hash `a37af1...` (local) ≠ `b297b1...` (canonical) |
| 7 | 43 governance R1 baseline cần Owner auth | REPORTED | Cần `commit_authorized: true`; fail-closed per WORK953 |
| 8 | 42 environment-dependent wobble | REPORTED | WS7[0-9] \ WS700-711; flaky giữa runs nhưng tổng 97 ổn định |
| 9 | Secret scan PR #2: CLEAN 1,321 files | VERIFIED | Không secret/credential committed |
| 10 | Zero PAYMENT/PAID DENY | VERIFIED | Không commit secret/token/operational store |

**Quy tắc ghi:** VERIFIED yêu cầu tự chạy kiểm chứng; REPORTED来自 báo cáo nguồn; NOT TESTED chưa có bằng chứng chạy.

**Lưu ý:** Sổ này không nâng cấp trạng thái lên VERIFIED nếu bằng chứng gốc yếu hơn hoặc chưa có Owner authorization.

## Bổ sung 2026-12-23 23:22 +07

| # | Khẳng định | Trạng thái | Bằng chứng (nguồn + mốc) |
|---|---|---|---|
| 11 | PR #2 đã merge vào master | VERIFIED | Merge commit `8ccffa2e76131bd7768ce1af8158a49fb3b34b72`, 2026-12-23T16:21:51Z |
| 12 | CI Node 18/26 xanh tại head trước merge | VERIFIED | CI run `51379348884`, head `ccb8c67f`, đọc bằng `gh` trên máy Owner |
| 13 | Protected Trio MATCH 3/3 trên master sau merge | VERIFIED | lock `c73c8b95`, wal `4430dcde`, ledger `3a226419` |

## Bổ sung 2026-12-23 23:30 +07 — foundation-next-02

| # | Khẳng định | Trạng thái | Bằng chứng (nguồn + mốc) |
|---|---|---|---|
| 14 | PR #3 đã merge, master `82da5721` cây sạch | VERIFIED | `git log/status` trên máy Owner 2026-12-23 23:30 +07 |
| 15 | Intake gate WS746: trace/manifest/audit chain, replay fail-closed, tamper fail-closed | VERIFIED | `ws746-intake-gate.test.mjs` 7/7 local Node 26; WS573+WS574 26/26 không regression |
| 16 | Governance intake NOT_GRANTED, approval_ref không phải grant | VERIFIED | WS746 test preview/submit; manifest `dispatchable:false` |

## Bổ sung 2026-12-24 - foundation-next-04

| # | Khẳng định | Trạng thái | Bằng chứng (nguồn + mốc) |
|---|---|---|---|
| 17 | PR #5 đã merge, master 8488b11d cây sạch | VERIFIED | git log/status trên máy Owner 2026-12-23 23:59 +07 |
| 18 | WS748 execute/verify/complete dưới lease + heartbeat, idempotent, tamper fail-closed | VERIFIED | ws748-execute-verify-complete.test.mjs 8/8 local Node 26 |
