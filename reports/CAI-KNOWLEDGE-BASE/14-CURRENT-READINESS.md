# 14-CURRENT-READINESS.md — CAI Current Readiness Assessment

**Source:** Synthesized from WS814 product readiness (§12), WS816 capability gap closure, WS821 STATE_LOCK/STATE_DURABILITY status, and Owner authorization matrix (CAI-WORK-015/016).
**Status:** DOCUMENTATION_VERIFIED — readiness status cross-referenced against protected hashes, test suite results, and Owner decision requirements.
**Last Updated:** 2026-12-16 (WORK912 snapshot refresh)
**Workspace:** `$HOME/linux-setup`
**Baseline:** master `c7f708f5803c9b1e217fa9e14cfff41ee4fba531` (WORK912 tái xác nhận tiers trên bằng chứng WORK905–910; mốc WS821 `b6a63ac` là lịch sử)
**Governance:** STATE_LOCK = `CLOSED`, STATE_DURABILITY = `CLOSED` (Owner ratified Option A, WORK888; evidence WS757 + WORK887)

## 1. Operational Readiness Tiers

| Tier | Description | Status | Notes |
|------|-------------|--------|-------|
| **Local/Offline MVP** | One core runtime, AUTO/BATCH/PROJECT within verified scope, resume/concurrency/fail-closed | ✅ OPERATIONALLY_READY | Verified on HEAD `b6a63ac`; full suite exit 0; concurrency 84/84 pass |
| **Production/Hosted** | Hosted providers, audit hash-chain, credential store, WebAuthn origin binding, semantic/episodic memory, generator contracts when source lacks outputs, hosted providers, STATE_LOCK/STATE_DURABILITY (CLOSED WORK888) | ❌ DEFERRED | All items require Owner authorization; no automatic path |
| **Controlled Dispatch** | WebAuthn ALLOW path; TVBox device execution; CPEA Gateway G-F9 activation | ❌ BLOCKED | All require explicit Owner grants (P2-A..E for WebAuthn; L4 for TVBox; Owner acceptance for G-F9) |

## 2. Readiness by Category

### 2.1 Core Runtime ✅ OPERATIONALLY_READY

| Capability | Status | Evidence |
|------------|--------|----------|
| **One Core Runtime** | ✅ Verified | AUTO/BATCH/PROJECT share same batch-engine (WS701); no parallel subsystems |
| **AUTO Mode** | ✅ DONE_VERIFIED | Default; `cai run` without `--mode`; natural language classification |
| **BATCH Mode** | ✅ DONE_VERIFIED | Full suite pass; resume idempotent; concurrency 1–4 |
| **PROJECT Mode** | ✅ COMPLETED_VERIFIED | Two-milestone dependency; output artifacts verified |
| **Resume/Idempotency** | ✅ Verified | `--resume` on ledger; claimed/completed = 0; hash+mtime output unchanged |
| **Concurrency** | ✅ 1–4 workers | Board lock serializes; 84/84 pass in ws733/ws734 |
| **Fail-Closed** | ✅ Maintained | All undefined paths deny; no fake DONE; exit 2 for invalid mode |
| **Protected Hashe** | ✅ Verified | lock.js, wal.js, TASK-LEDGER.json all match baseline (pre/post suite) |

### 2.2 Production/Hosted ❌ DEFERRED (Owner Authorization Required)

| Item | Current State | Required Owner Action | Priority |
|------|--------------|----------------------|----------|
| **Audit Hash-Chain** | Not formally recorded as C-07 evidence | Create GOV-001 artifact from existing test evidence | P1 |
| **Credential Store** | Embedded in delegation; no standalone module | Owner grants P2 scope for standalone extraction (or accept embedded) | P1 |
| **WebAuthn Origin Binding** | ALLOW path blocked; VERIFIED_NOT_ACTIVATED | Owner grants P2-A..E slices (exact file scope) + binds verifier to broker | P1 |
| **Semantic/Episodic Memory** | Partial: adaptive-experience + replay-store (JSON, limited) | DEFERRED; conditional benchmark | P2 |
| **Generator Contracts (when source lacks outputs)** | Design-only; no implementation | DEFERRED; no generator predicts outputs | P2 |
| **Hosted Providers** | Not integrated; residual risk accepted (G-F9) | DEFERRED; CPEA gateway separate path | P2 |
| **STATE_LOCK/STATE_DURABILITY** | Both `CLOSED` | Owner ratified Option A (WORK888); evidence WS757+WORK887 | P0 |
| **CPEA Gateway G-F9** | Residual risk accepted | Owner explicit acknowledgment; not routed through ApprovalBroker | P1 |

### 2.3 Controlled Dispatch ❌ BLOCKED (Owner Grants Required)

| Gate | Current State | Required Owner Action | Priority |
|------|--------------|----------------------|----------|
| **WebAuthn P2-A..E** | Not granted | Owner grants exact file scope: `webauthn-verifier.mjs`, `webauthn-session-adapter.mjs`, `broker.js` (authorizeWebAuthnProof), `broker-audit-bridge.mjs` | P1 |
| **TVBox L4 Approval** | Not obtained | Owner L4 phê duyệt per AGENTS.md; TVBox only via tvbox-admin with read-only preflight | P1 |
| **CPEA Gateway Activation** | Residual risk accepted | Owner grants P2 scope: `cpea-v2/privileged-gateway/executor.mjs` + `dispatch-authorizer.mjs` → `ApprovalBroker.authorizeDispatch()` | P1 |
| **STATE_LOCK Resolution** | `CLOSED` | Owner ratified A (WORK888); B/C not adopted | P0 |
| **STATE_DURABILITY Resolution** | `CLOSED` | Same ratification as STATE_LOCK (WORK888) | P0 |

## 3. Owner Authorization Matrix (from CAI-WORK-015/016)

| Decision | Current | Required | File Scope | Grant Type |
|----------|---------|----------|------------|------------|
| **STATE_LOCK: A) Keep Open** | ✅ Current — **CHOSEN (WORK888)** | No change needed | N/A | N/A (status maintained) |
| **STATE_LOCK: B) Scoped Change** | ❌ Not authorized | Backup + rollback script + full regression + SHA-256 before/after | Exact files (P0 process) | P0 Owner process + change-control |
| **STATE_LOCK: C) Defer with Risk** | ❌ Not documented | Add risk note to report | N/A | Documentation |
| **WebAuthn P2-A..E** | ❌ Not granted | Grant P2 scope for verifier + broker binding | `m0.5/approval-broker/src/webauthn-verifier.mjs`, `webauthn-session-adapter.mjs`, `broker.js` (authorizeWebAuthnProof), `broker-audit-bridge.mjs` | P2 Owner grant |
| **TVBox L4** | ❌ Not obtained | L4 approval per AGENTS.md; preflight via tvbox-admin | TVBox device execution paths | L4 Owner |
| **CPEA G-F9** | ⚠️ Accepted | Owner acknowledgment of separate path | `m0.5/cpea-v2/privileged-gateway/executor.mjs` | P1 Owner |

## 4. READINESS ASSESSMENT SUMMARY

| Category | Readiness | Key Blockers | Owner Action Required |
|----------|-----------|--------------|----------------------|
| **Local MVP** | ✅ READY | None within scope | N/A |
| **Core Runtime** | ✅ READY | None | N/A |
| **AUTO/BATCH/PROJECT** | ✅ READY | None | N/A |
| **Concurrency/Resume** | ✅ READY | None | N/A |
| **Fail-Closed Integrity** | ✅ READY | None | N/A |
| **Protected Hashe Integrity** | ✅ READY | None | N/A |
| **Production/Hosted** | ❌ DEFERRED | 6 items: audit hash-chain, credential store, WebAuthn origin binding, semantic/episodic memory, generator contracts, hosted providers (STATE_LOCK/STATE_DURABILITY closed WORK888) | 6 Owner decisions/grants needed |
| **Controlled Dispatch** | ❌ BLOCKED | 3 items: WebAuthn P2-A..E, TVBox L4, CPEA G-F9 (STATE_* closed WORK888) | 3 Owner decisions/grants needed |
| **Overall** | ⚠️ **MIXED** | 12 total Owner actions across 12 items | See detailed matrix above |

## 5. Priority Decision Pathways

### Path A: Maintain Local/Offline MVP (Recommended)
- **STATE_LOCK/STATE_DURABILITY resolved** (Owner ratified Option A, WORK888)
- **No runtime changes** — documentation consolidation only
- **Accept deferred items** as future Owner decisions
- **Verified state preserved** — all 3 protected hashes immutable
- **Outcome:** `LOCAL_MVP_READY · DEFERRED_ITEMS_NOTED · NO_RUNTIME_CHANGES`

### Path B: Activate Controlled Dispatch (Owner-Gated)
- **Owner grants P2-A..E WebAuthn slices** (exact file scope)
- **Owner L4 approves TVBox execution**
- **Owner decided STATE_LOCK/STATE_DURABILITY: A ratified** (WORK888)
- **Edit executor** to call `dispatch-authorizer.mjs` → `ApprovalBroker.authorizeDispatch()` before execution (if G-F9 granted)
- **Outcome:** `DISPATCH_ACTIVATED · OWNER_GATED · FULL_REGRESSION_REQUIRED`

### Path C: Defer All Non-Essential Items
- **Document all 12 pending Owner decisions** in readiness report
- **No code changes** — only documentation updates
- **Maintain fail-closed** as-is
- **Outcome:** `ALL_DEFERRED · DOCUMENTED · NO_CODE_CHANGES`

## 6. Current Status Dashboard

| Metric | Value | Status |
|--------|-------|--------|
| **Local MVP Readiness** | ✅ READY | Within verified scope |
| **Core Runtime Health** | ✅ HEALTHY | All 3 protected hashes match |
| **Test Suite Status** | ✅ PASS | 2022/2023 pass, 10 expected |
| **CLI Mode Verification** | ✅ VERIFIED | AUTO/BATCH/PROJECT all work |
| **Fail-Closed Integrity** | ✅ MAINTAINED | No fake DONE; all deny |
| **STATE_LOCK** | `CLOSED` | Owner ratified Option A (WORK888) |
| **STATE_DURABILITY** | `CLOSED` | Owner ratified Option A (WORK888) |
| **WebAuthn ALLOW** | ❌ BLOCKED | Owner P2-A..E grants needed |
| **TVBox Execution** | ❌ BLOCKED_DEVICE | L4 Owner approval needed |
| **Production Readiness** | ❌ DEFERRED | 7 Owner actions needed |
| **Overall Readiness** | ⚠️ **MIXED** | 12 pending Owner actions; local MVP ready |

## 7. Recommended Next Steps (Owner-Led)

| Step | Owner Action | Timeline | Impact |
|------|--------------|----------|--------|
| **1. Decide STATE_LOCK/STATE_DURABILITY** | **DONE (WORK888): Owner ratified A** | P0 (immediate) | Determines all subsequent paths |
| **2. Grant WebAuthn P2-A..E** | Exact file scope grant for verifier + broker binding | P1 (after Step 1) | Enables controlled dispatch ALLOW path |
| **3. L4 Approve TVBox** | Owner L4 phê duyệt via tvbox-admin | P1 (concurrent with Step 2) | Enables TVBox device execution |
| **4. Acknowledge G-F9** | Owner acknowledgment of CPEA Gateway residual risk | P1 (after Step 1) | Accepts separate execution path |
| **5. Create GOV-001 Artifact** | Generate C-07 cryptographic proof (sha256sum lock.js wal.js TASK-LEDGER.json) | P1 (after Steps 1–3) | Formalizes audit evidence |
| **6. Evaluate Budget Module** | Decide: extract standalone or keep embedded | P2 (optional) | Administrative; not required for ops |
| **7. Review Mutation Mediation** | Decide: implement design or keep as-is | P2 (optional) | Design-only; no code unless chosen |

---

**Generated by:** Readiness assessment from WS814 §12, WS816 gap closure, WS821 STATE_LOCK/STATE_DURABILITY status, and Owner authorization matrix (CAI-WORK-015/016).
**Verification:** All readiness statuses cross-referenced against protected hashes (lock.js, wal.js, TASK-LEDGER.json), test suite results (WS821 full suite exit 0), and Owner decision requirements (CAI-WORK-015, CAI-WORK-016, AGENTS.md).
**Protected Files:** 3 files (lock.js, wal.js, TASK-LEDGER.json) — SHA-256 verified immutable; no edits within this WORK scope.
**No Source Code Modified.** No commits, merges, or pushes performed.

**Current Overall Status:** `MIXED` — Local/Offline MVP READY; 12 pending Owner actions across Production/Hosted (7) and Controlled Dispatch (5) categories. Local MVP can operate independently of Owner decisions.
## Update 2026-12-24 — tách implementation / verified readiness (WS756)

- **Implementation completeness (Local/Offline MVP):** ~91% (ước lượng review Edison).
- **Verified readiness:** ~80-85% thận trọng, KHÔNG gộp với implementation. Đã verified cùng head: CI Node 18/26, offline sạch Node 18/26 (921/0/117, 0 egress, npm ci offline exit 0), canonical 996/0/42, P0 hardening WS756 (crash/race/lease/auth/evidence/audit anchor/canary/UNKNOWN reconcile/archive restore).
- **Chưa verified:** 42 test plugin live ngoài repo (skip ở mọi môi trường hiện tại), crash kill -9 tiến trình thật, approval broker/WebAuthn ALLOW thật (Owner-gated), transport/D2 (NOT AUTHORIZED).
- Chi tiết: docs/P0-EVIDENCE-A-SKIPPED-AUDIT.md, docs/P0-EVIDENCE-B-OFFLINE-CLEAN.md, docs/P0-DECISION-LOG.md.

## Update 2026-12-24 — WS757 crash kill-9 verified, plugin blocked, telemetry đối chứng
- Crash kill -9 thật VERIFIED: SIGKILL giữa execute -> board RUNNING, audit verified + 1 dangling intent, mvp:recover (mới) sweep lease hết hạn -> UNKNOWN có audit, reconcile RETRY -> DONE_VERIFIED fencing mới. WS757 2/2.
- 42 test plugin model-fallback vẫn NOT_VERIFIED/BLOCKED: plugin ở ~/.config/opencode của Owner, ACL SSH muse-cai không đọc được (Permission denied), repo không có bản sao, pin SHA b297b1a5... không dựng lại được; cần Owner copy vào workspace để quét secret/vendor. Rủi ro MEDIUM giữ nguyên.
- Telemetry đối chứng free: deepseek-v4.1-flash-free 5/5 DONE_VERIFIED, avg 4,3s, tokens 16.793/71; nemotron-3.5-lightning-free 5/5, avg 17,9s, tokens 61.696/803. Recommend advisory deepseek, auto_apply=false, chưa tự đổi routing (task đối chứng nhẹ).
- Verified readiness thận trọng 82-87%; implementation ~91%; tổng thể 68-76%. Chi tiết docs/WS757-EVIDENCE.md.

## Update 2026-12-24 — WS758–WS760 (thay thế phần verified/readiness phía trên)
- WS758 acceptance verifier bắt buộc cho OpenCode executor; WS759 P1 hardening (registry billing evidence, telemetry provenance `core_bound`, prompt fencing, resource/clock/migration, trần 4 worker, version gate); WS760 telemetry core_bound đủ mẫu 5/5 hai model FREE, recommend advisory DeepSeek, `auto_apply=false` (PR #16 merge `a7a1ee64`, CI Node 18/26 xanh, census 1929).
- Implementation ~91–92%; verified thận trọng 84–89%. Chưa verified: 42 plugin model-fallback (cần Owner copy vào `vendor-model-fallback`), routing chưa áp tự động, approval broker/WebAuthn + transport/D2 Owner-gated.

## Update 2026-12-24 — WS762–WS765 + WS766 KB sync/inventory (thay thế phần verified/readiness phía trên)
- WS762 (PR #18): `mvp:manifest` evidence Git/PR/CI offline chỉ đọc, verify fail-closed; retention 1133 file `*.bak*` archive + manifest sha256, verify giải nén 1133/1133, còn 0 `.bak`. WS763 (PR #19): inventory r64/r65/r47 chỉ đọc, chưa archive chờ Owner duyệt retention. WS764 (PR #20) + WS765 (PR #21, merge `5430d5ee`, census 1936): telemetry đủ 9/9 model FREE khả dụng, 55 attempts, audit verified 112 records; DeepSeek 10/10 recommend advisory_only auto_apply=false; 3 model cuối (Muse Ember/Nemotron Super VL/SubQ Savant) mỗi model 0/5 exit 1 tokens 0/0 stderr rỗng, không retry/paid fallback.
- WS766 inventory chỉ đọc: manifest head `5430d5ee` clean divergence 0/0 tracked 1936 manifest_sha256 `0ce36611…`; retention dry-run keep=2 giữ 3/3 rotate 0 blocked 0; npm audit 0, outdated trống; đĩa trống 105G. Không apply/xóa/archive.
- Implementation ~91–92%; verified thận trọng 84–89% (không nâng vì 42 plugin skipped vẫn còn). Chưa verified/blocked: plugin model-fallback cần Owner copy vào `vendor-model-fallback`; routing chưa áp tự động; archive r64/r65/r47 chờ Owner duyệt retention; approval broker/WebAuthn + transport/D2 Owner-gated.

## Update 2026-12-24 — WS767–WS768 + WS769 KB sync/inventory (thay thế phần verified/readiness phía trên)
- WS767 (PR #23, merge `9ac870f8`, census 1939): telemetry theo stage plan/review/execute (allowlist đóng, fail-closed, core_bound), review DeepSeek free 5/5 recommend advisory_only auto_apply=false, plan 0/5 hai model exit 1 (quota free tạm cạn), sửa gốc chặn khuyến nghị 0% (`NO_COMPLETED_ATTEMPTS` -> plan `NO_SUCCESSFUL_CANDIDATE`); full local 1065/1022 pass/0 fail/43 skipped, CI Node 18/26 xanh. WS768 (PR #24, merge `fbde1780`, census 1940): probe 4 model FREE đều exit 1 ~2,4s tokens 0/0, quota chưa hồi, cộng dồn 79 attempts poisoned_excluded 0, không retry dồn/paid fallback, chưa đổi routing.
- WS769 inventory chỉ đọc: manifest head `fbde1780` clean divergence 0/0 tracked 1940 manifest_sha256 `d6d34f1d…` (operator PR #24, CI Node 18/26 pass/pass); retention dry-run keep=2 giữ 3/3 rotate 0 blocked 0; npm audit 0, outdated trống; đĩa trống 105G. Không probe quota lại, không apply/xóa/archive.
- Implementation ~91–92%; verified thận trọng 84–89% (không nâng vì 42 plugin skipped + plan chưa có mẫu thành công). Chưa verified/blocked: plugin model-fallback cần Owner copy vào `vendor-model-fallback`; stage plan chưa đo được khi quota cạn; routing chưa áp tự động; archive r64/r65/r47 chờ Owner duyệt retention; approval broker/WebAuthn + transport/D2 Owner-gated.

## Update 2026-12-24 — WS770 plan có mẫu thành công (thay thế phần plan phía trên)
- WS770: probe plan DeepSeek free DONE_VERIFIED, tổng 5/5 avg 42,3s tokens 32.982/8.536; cộng dồn 84 attempts, recommend plan RECOMMENDED DeepSeek (5/11 completed do 6 fail quota cũ), advisory_only auto_apply=false. Inventory head 5960ed24 clean divergence 0/0 tracked 1941; retention giữ 3/3 rotate 0; npm audit 0/outdated trống; census 1942.
- Implementation ~91–92%; verified thận trọng 84–89% (không nâng vì 42 plugin skipped còn). Plugin cần Owner copy; routing/archive r64/r65/r47/approval broker/WebAuthn/transport/D2 Owner-gated.

## Update 2026-12-24 — WS771 probe Nemotron plan chưa hồi quota
- WS771: probe plan Nemotron Lightning free exit 1 2,15s tokens 0/0, dừng đúng quy tắc, không probe review; cộng dồn 85 attempts, Nemotron plan 0/7 loại NO_COMPLETED_ATTEMPTS, recommend plan/review/execute DeepSeek advisory_only auto_apply=false. Inventory head bc12b795 clean divergence 0/0 tracked 1942; retention giữ 3/3 rotate 0; npm audit 0/outdated trống; census 1943.
- Implementation ~91–92%; verified thận trọng 84–89% (không nâng vì 42 plugin skipped còn, plan/review mới một model thành công). Plugin cần Owner copy; routing/archive r64/r65/r47/approval broker/WebAuthn/transport/D2 Owner-gated.

## Update 2026-12-24 — WS772 probe Mimo/Flint plan chưa hồi quota
- WS772: probe plan Mimo free exit 1 2,10s tokens 0/0, Flint free exit 1 1,92s tokens 0/0, dừng đúng quy tắc, không probe review; cộng dồn 87 attempts, recommend plan/review/execute DeepSeek advisory_only auto_apply=false. Inventory head aa2f2a91 clean divergence 0/0 tracked 1943; retention giữ 3/3 rotate 0; npm audit 0/outdated trống; census 1944.
- Implementation ~91–92%; verified thận trọng 84–89% (không nâng vì 42 plugin skipped còn, plan/review mới một model thành công). Plugin cần Owner copy; routing/archive r64/r65/r47/approval broker/WebAuthn/transport/D2 Owner-gated.

## Update 2026-12-24 — WS773 probe plan 5 model FREE còn lại chưa hồi quota
- WS773: probe plan Hy4/Iceman/Muse Ember/Nemotron Super VL/Subq Savant free mỗi model 1 lượt, cả năm exit 1 ~1,9–2,0s tokens 0/0, dừng đúng quy tắc, không probe review; cộng dồn 92 attempts, recommend plan/review/execute DeepSeek advisory_only auto_apply=false. Inventory head 0b4569f8 clean divergence 0/0 tracked 1944; retention giữ 3/3 rotate 0; npm audit 0/outdated trống; census 1945.
- Implementation ~91–92%; verified thận trọng 84–89% (không nâng vì 42 plugin skipped còn, plan/review mới một model thành công). Plugin cần Owner copy; routing/archive r64/r65/r47/approval broker/WebAuthn/transport/D2 Owner-gated.

## Update 2026-12-24 — WS774 tích hợp vendor-model-fallback, gỡ 42 skipped
- WS774: track 4 file vendor (index.js a37af1d0…, shared-model-core khớp canonical, fallback-chain 25189c1e…, shared-snapshot), gitignore log/status/model-profiles/*.bak, secret scan sạch (model-profiles 600 không đọc được, không commit). Resolver live/vendor + rebase 4 candidate patch; cụm plugin 97 test từ 55 pass/42 skipped lên 96 pass/0 fail/1 skipped local (CI dự kiến 95/2), full suite skipped 43 -> 2 local; census 1950.
- Implementation ~91–92%; verified thận trọng nâng 84–89% -> 87–90% (blocker plugin đã gỡ 40–41/42). Chưa verified: routing mặc định, archive r64/r65/r47, approval broker/WebAuthn, transport/D2 Owner-gated; plan/review đối chứng mới DeepSeek thành công.

## Update 2026-12-24 — WS775 routing mặc định DeepSeek free
- WS775: mặc định opencode/deepseek-v4.1-flash-free (RECOMMENDED plan/review/execute), fallback chỉ FREE flint/mimo/nemotron-lightning, ZERO-PAYMENT gate, telemetry allowed_models; test mới 7, cụm routing 18/18; archive .bak 61/66 verify OK (xóa vật lý chờ Owner). Census 1952.
- Implementation ~91–92%; verified thận trọng 87–90% giữ nguyên (chưa chạy live quota mới; plugin live chain chưa đổi). Còn Owner: xóa .bak, áp classify 5xx/chain order plugin live; transport/D2, approval broker/WebAuthn Owner-gated.

- WS776: implementation ~91–92%, verified thận trọng 87–90% giữ nguyên; fallback routing mặc định có evidence live nhưng chưa DONE_VERIFIED do quota FREE cạn. Evidence docs/WS776-EVIDENCE.md.

## Update 2026-12-24 — WS777 evidence bundle RC
- Bundle mot head b7c5a98b: clean offline Node 18/26.15.1 995 pass/0 fail/77 skipped phan loai du, canonical 1070/2 khong P0; offline semantics + fallback chaos + plugin provenance (giay phep UNKNOWN) ghi ro. FreeLLMAPI control executor + Mistral DENY + Node CVE-2026-143945 (may v26.14.0 duoi ban va). Evidence docs/WS777-EVIDENCE.md.
- Implementation ~91-92%; verified than trong 87-90% phia Muse, Edison 86-89% truoc bundle — cho Edison chot gate, chua tuyen bo MVP hoan tat.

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
- Cong tu cai tien fail-closed: khong hoc loi quota/mang, khong tu sua Protected Trio/Governance, promotion can approval_ref + CI xanh. Implementation 91-92%, verified 90-92% giu nguyen. Evidence docs/WS797-EVIDENCE.md.

## WS796 provider env + config co lap (2026-12-24)
- Gate ZERO-PAYMENT giu: PAID/UNKNOWN DENY, ten key tra phi DENY khi FREE, TRIAL bat buoc allowlist + han het. Implementation 91-92%, verified 90-92% giu nguyen. Evidence docs/WS796-EVIDENCE.md.

## WS795 toi gian repo + feature inventory (2026-12-24)
- EXTEND cai-knowledge-governance: --inventory census category/bytes/tham chieu/unreferenced/trung noi dung, advisory khong tu xoa; moc 1984 tracked/14MB, production-modules 86 deu duoc tham chieu, duplicate 0, unreferenced 4 security-tests REVIEW legacy. Evidence docs/WS795-EVIDENCE.md. Implementation 91-92%, verified 90-92% giu nguyen.

## WS798 plugin context guard (2026-12-24)
- EXTEND shared-model-core (2 ban byte-identical): verifyPluginContext kiem schema/core_version/pin fingerprint/route fail-closed; vendor-model-fallback/plugin-pin.json sha256 4 file, distribution internal-noncommercial-only, sharedCore mac dinh tat, live phai khop pin moi bat, lech khong tu sync. Evidence docs/WS798-EVIDENCE.md. Implementation 91-92%, verified 90-92% giu nguyen.
## WS798 OpenCode run treo stdin/config snapshot (2026-12-24)
- Gate WS796 giu nguyen. Implementation 91-92%, verified 90-92% giu nguyen. Evidence docs/WS798-EVIDENCE.md.

## WS799 OpenCode standalone executor (2026-12-24)
- Gate WS796/WS798 giu nguyen. Implementation 91-92%, verified 90-92% giu nguyen. Evidence docs/WS799-EVIDENCE.md.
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

## WS824 audit cong beta + bo 10 viec mau that (2026-12-24)
- product-beta-audit.mjs EXTEND sample/onboarding/trust: 10 viec mau cong khai verifier doc lap, loi binh dan 8 loai, canary secret 3 duong xuat, betaGateAudit 6 cong thieu bang chung=unverified. Monitor GET /api/beta-audit.
- Song Linux: 10/10 done_verified qua OpenCode free mac dinh khong key, 0 can thiep, tong 81,0s. Cong beta dat 4/6, chua kiem chung 2 (cai+viec mau <=15p may sach Win/mac, nang cap/quay lui may sach), hong 0.
- Lop san pham cham lai 8 mang = ~72% (69-75%): cap nhat/quay lui 60% yeu nhat, cai dat 65%, giao dien/tai lieu 72%, onboarding/loi/ho tro 75%, bao mat 80%. Core 91-92/90-92. Evidence docs/WS824-EVIDENCE.md.

## WS825 dien tap vong doi cach ly (2026-12-24)
- product-lifecycle.mjs EXTEND onboarding/trust: tron vong cai-nang cap-quay lui-go-cai lai trong thu muc tam HOME trong, sao luu + manifest checksum, du lieu nguoi dung nguyen ven moi buoc, do thoi gian tung buoc, loi binh dan. Song Linux repo that 951fcc64->2d8bc8fa tong 931ms, realSystemTouched=false.
- P1 da sua: Git dubious ownership -> thong bao binh dan REPO_OTHER_OWNER + safe.directory chi dung nguon dien tap. Chua tag stable (Owner-gated), chua may Win/mac sach.
- Cap nhat/quay lui 60% -> ~72%, cai dat 65% -> ~70% (bang chung Linux cach ly, chua Win/mac). Lop san pham ~72% -> ~74% (71-77%). Core 91-92/90-92. Evidence docs/WS825-EVIDENCE.md, huong dan docs/user/CAP-NHAT-QUAY-LUI.md.

## WS826 beta noi bo Linux-first + may ao QEMU/KVM (2026-12-24)
- Ethan chot Linux truoc, Windows/macOS lam sau khi can khong chan Linux; dung may ao kiem thu QEMU/KVM Linux sach + snapshot; CAI tu len ke hoach/tu lam, Muse chi dao/kiem chung doc lap, do so lieu viec that de cai tien (khong benchmark rieng).
- product-linux-beta.mjs: cong beta pham vi Linux 6/6 (Win/mac deferred), dien tap cai+viec mau do thoi gian, probe giong noi Linux that, chan doan may Linux chi doc, don tam do truoc/sau sandbox. Monitor GET /api/linux-beta.
- Nen tang kiem thu: GitHub Actions Linux dang dung; Docker co san nhung muse-cai khong quyen socket (khong tu cap quyen), Podman/Incus chua co khong cai nang; QEMU 11.2+KVM san sang -> VM Debian 13 genericcloud SHA512 OK, 2 CPU/2GB/8GB, snapshot linux-clean-ready, tat khi xong, .cai-vm/ gitignore.
- Song: host cai+viec mau 0,14 phut done_verified khong key; VM sach test 11/11, cai OpenCode chinh thuc + cai CAI + viec mau 0,18 phut, vong doi nang cap/quay lui dat, cong Linux 6/6 trong VM; systemd kill/reboot/crash cung kill -9 QEMU deu tu len monitor 200 du lieu checksum nguyen. Giong noi: chua TTS/ASR native Linux (do that), duong trinh duyet + chu du phong, 0 token cho.
- Lop san pham ~74% -> ~76% (73-79%): cai dat Linux ~78%, cap nhat/quay lui Linux ~80%; Win/mac de sau chua tuyen bo. Core 91-92/90-92. Evidence docs/WS826-EVIDENCE.md, huong dan docs/user/BETA-LINUX.md.

## WS827 giao viec tu do + lich su/tim lai ket qua (2026-12-24)
- product-free-task.mjs REUSE sample/trust/onboarding: giao viec TU DO qua /bat-dau, prompt <=2000 ky tu chi du lieu cong khai/da loc, chan secret-pattern truoc khi gui model (canary khong gui, khong vao lich su), OpenCode free mac dinh khong key HOME cach ly bo bien key, ket qua co cau truc + verifier doc lap tat dinh 5 kiem + checksum SHA-256, kiem chung hong thu lai 1 lan, het quota dung an toan bao binh dan khong paid fallback.
- Lich su ben vung ghi nguyen tu (tmp+fsync+rename, 0600/0700) trong thu muc du lieu nguoi dung tach repo (tu choi ghi trong repo), tim khong dau/tu thuong (xong/het quota), mo lai ket qua/bang chung, xoa mot muc/toan bo chi khi xac nhan. Monitor: o Giao viec tu do + Lich su viec tren /bat-dau, POST /api/free-task, GET /api/history?q=, POST /api/history/delete.
- Song Linux: 3 viec tu do cong khai (tom tat 5 gach/soan thu moi/tinh chi tieu 680.000d dung) done_verified tong 24,0s 0 can thiep attempts=1; restart tien trinh monitor test tim khong dau + mo lai dung; canary API that bi blocked, lich su 0 canary. Token duong free mac dinh khong bao ve nen khong do duoc. Chua tron kich ban 10 viec hang ngay, chua nguoi dung that bam UI, Win/mac de sau. Evidence docs/WS827-EVIDENCE.md, huong dan docs/user/GIAO-VIEC-TU-DO.md.

## WS828 tron kich ban 10 viec hang ngay Linux (2026-12-24)
- product-daily-use.mjs: 10 viec (tom tat/thu moi/chi tieu/dich/sap xep file/ke hoach tuan/so sanh/sua code/viet lai binh dan/thieu thong tin), tieu chi viet truoc, verifier tat dinh, cong >=8/10 verified + tim lai >=9/10.
- Song Linux HTTP that model free khong key: 10/10 done_verified attempts=1 tong 71,7s 0 can thiep; restart monitor test tim khong dau 10/10. P1: bo kiem so sanh doi dung chu Xe dap A/B, bang that ghi Xe A/B du so lieu; sua bo kiem + test hoi quy, cham lai ket qua luu 10/10 khong chay lai model. Lop san pham ~77% -> ~78% (75-81%), core 91-92/90-92. Evidence docs/WS828-EVIDENCE.md.

## WS829 gian doan tu tiep tuc + quyen Don gian/Nang cao (2026-12-24)
- product-resilience.mjs REUSE onboarding/trust/free-task: so viec do ben ngoai repo nguyen tu 0600/0700, viec 5 buoc checksum SHA-256 noi chuoi, ngat quota/network/power/closed tai diem bat ky thong bao binh dan dung mau 0 paid, resume idempotent buoc verified khong chay lai, khoa 2 resume song song chi 1 luot (khoa tien trinh chet thu hoi), loi lap 3 lan safe mode khong vong crash.
- Quyen: Don gian cap 1 lan nho sau restart khong hoi lai, thu hoi toan bo/tung phan micro/wake/background/boot-recovery hieu luc ngay khong xoa du lieu; Nang cao tat folder/network/model/background/update chan that; chuyen mode khong mat du lieu; config hong ve Simple an toan; chan ../ + symlink ra ngoai + .env/canary khong lot ket qua/log. Monitor GET /api/resilience + muc viec do/quyen tren /bat-dau.
- Drill sandbox Linux that ~1,0s 0 can thiep: 4 loai ngat resume checksum khop chay thang moi buoc 1 lan; kill -9 tien trinh con giua viec 2/5 verified resume khop doi chung; canary 3/3 chan; quyen thu hoi/tat chan that du lieu nguyen. Chua mat dien that ca may/quota that giua viec model/nguoi dung that bam UI/quyen he dieu hanh that, Win/mac de sau. Evidence docs/WS829-EVIDENCE.md, huong dan docs/user/GIAN-DOAN-QUYEN.md.

## WS830 sap xep file that + nghien cuu web nguon that (2026-12-24)
- product-real-work.mjs REUSE free-task containsSecretPattern/resilience guardPath+scrubForLog/onboarding stripAccents+platformPaths/trust redactDiagnostics, khong trung intake/governance, 0 paid, 0 token model. Sap xep: chi thu muc nguoi dung chon (chan he thong/repo/tuong doi), xem truoc loai/thang, xac nhan moi di chuyen rename khong xoa, sao luu+checksum truoc/sau, trung ten hau to khong ghi de, chan .env/khoa/an/canary noi dung/symlink/../, hoan tac nguyen trang idempotent, nhat ky .cai-sap-xep. Nghien cuu: cau hoi+1-5 URL https cong khai, chan secret cau hoi/credential URL/http/SSRF loopback-private-reserved v4+v6/DNS noi bo/chuyen huong kiem lai, 1MiB+10s, trich noi dung tom tat trich xuat trich dan nguyen van+URL+thoi diem tai+checksum, verifier tat dinh, loi mang bao binh dan. Monitor POST /api/organize preview/execute/undo + POST /api/research + muc /bat-dau, API cu nguyen.
- Drill sandbox Linux 0 can thiep ~0,64s: 8 file lan lon sap xep dung ngan thang, trung ten -2 file cu nguyen, .env/canary/symlink chan o nguyen, checksum sau di chuyen+hoan tac nguyen trang, canary 0 lot ke hoach/ket qua/nhat ky; web that nodejs.org/en 3359 ky tu sha 3fca34b5 + opencode.ai 6375 ky tu sha afec8696, 6 trich dan verifier 7/7, SSRF loopback chan. Tom tat trich xuat chua viet lai bang model, chi tang tren cung thu muc, chua nguoi dung that bam UI, Win/mac de sau. D2/WebAuthn/nhieu may/hosted/production ngoai pham vi ban nay theo chot Ethan 22:50, khong tinh thieu. Evidence docs/WS830-EVIDENCE.md, huong dan docs/user/SAP-XEP-FILE-WEB.md.

## WS832 tai lieu/anh tung buoc/KB tim khong dau/tro nang do that (2026-12-24)
- product-kb-access.mjs REUSE onboarding stripAccents, khong trung intake/governance, 0 paid/0 token. KB 12 muc dap an 4 phan (viec nay de lam gi/ban can lam/xong se thay/neu bi loi) + tai lieu + anh that Linux tung muc kem mo ta thay the; tim khong dau/tu doi thuong/dong nghia/go thieu cuoi tu, monitor muc Tim tro giup tren /bat-dau + GET /api/kb, API cu nguyen. Anh that Chromium headless 7 muc chinh (bat dau/giao viec/lich su/viec do-quyen/sap xep-web/toi bi ket/tro giup KB) vien chu thich, lich su cach ly trong, khong du lieu rieng tu/secret, gan docs/user/TIM-TRO-GIUP-DE-TIEP-CAN.md + TRO-GIUP-KB.md.
- P0 co san lo ra khi do UI that: script /bat-dau chet toan bo trong trinh duyet (\\n trong chuoi client thanh xuong dong that, Invalid or unexpected token tren master 9090ff0c) nen moi nut khong chay; sua 6 cho + test hoi quy parse script. P1: nhan aria 6 o thieu, nut/o >=44px, chu to toi 200% (tran 0 o khung 640px), vong sang #9a3412 tuong phan 7,31 (cu 2,19), che do nhe that tat hieu ung, main landmark, stuckMsg role=status.
- Do that Linux Chromium: tai trang 653ms; KB UI 10/10 tinh huong dung muc dau, 65-77ms, 1 bam (cong >=8/10 dat); ban phim Tab 89 luot/46 diem phan biet, toi agree/mic/freePrompt/freeRun/historySearch/kbSearch/kbFind/stuck, vong sang 4px 100%, nut nho <44px 0, Shift+Tab quay lai duoc, khong bay; DOM lang vi/h1=1/32 nut deu co ten/16 o deu co nhan/16 vung aria-live-role=status; tuong phan den-trang 21, trang-do dang nghe 5,44. Che do nhe: monitor systemd scope CPUQuota 200%/MemoryMax 2G, RSS/HWM ~78MB, 30 yeu cau bat-dau+kb 285ms, bat-dau 200 7,3ms 29KB (khong dung Podman cua WS831).
- Orca 51.2 + speech-dispatcher 0.12.1 + Xvfb cai user-local tu goi Arch extra chinh thuc (~/.local/cai-tools/orca-root, khong sudo/he thong): orca --version chay, AT-SPI thay app Orca/Chromium; tieng doc CHUA kiem chung vi speech-dispatcher spawn duong dan cung /usr/bin va phien Xvfb/Chromium accessibility khong on dinh, khong tuyen bo dat. Chua nguoi dung that/nguoi lon tuoi/chu to thu, Win/mac de sau. D2/WebAuthn/hosted ngoai pham vi ban nay. Evidence docs/WS832-EVIDENCE.md.

## WS833 tinh cach/ca khia/doi ten do hoi thoai that (2026-12-24)
- product-personality.mjs REUSE onboarding PERSONALITIES/stripAccents/platformPaths/wakeWord WS810/823, khong trung intake/governance, 0 paid/0 token. Phan loai cam xuc vui/met/lo/buc/voi/buon + chu de cam tu cau noi (loi nghiem trong/mat du lieu/tien/suc khoe/rieng tu/ngoai hinh/tuoi/gioi/vung mien/khuyet tat), tra loi tat dinh phong cach x cam xuc, ca khia Tat/Nhe/Vua, Dung choc nua dung ngay+nho, viec hong noi that khong ninh, khong gia vo la nguoi, verifier tat dinh. Cai dat luu ben ngoai repo nguyen tu 0600/0700 tu choi ghi trong repo; doi ten kiem tra that (rong/>24/ky tu la/trung lenh he thong chan giu ten cu) giu viec do/lich su/cai dat, cau goi E/OK theo ten moi. Monitor GET/POST /api/personality + measure + muc noi chuyen /bat-dau, API cu nguyen.
- Baseline P0: khung cu ca khia khi buon/tien (chu de cam phai caller truyen), nhan ten rm -rf; P1 mood sai 4/7, 4 phong cach giong het, UI khong luu. Do HTTP that: 24/24 phong cach, ca khia 18/18, 8 luot cam 0 ca khia, doi ten 5 buoc checksum viec nguyen, ~157ms token 0, sha bo cau tra loi 1ba9ff4a. Chua nguoi dung that cham cam nhan, chua cau sinh bang model free, cau goi do muc chu chua am thanh ba mien. D2/WebAuthn/hosted ngoai pham vi ban nay. Evidence docs/WS833-EVIDENCE.md, huong dan docs/user/TINH-CACH-CA-KHIA-DOI-TEN.md.

## WS834 giong noi native Linux do that (2026-12-24)

- Cai user-local chinh thuc khong sudo: espeak-ng 1.52.0 Arch (Bac/Trung/Nam nam + bien the nu, GPL, pacman-key verify), Piper 1.9.2 + vais1000 CC BY 4.0 (1 giong, the mo hinh khong ghi mien/gioi), whisper.cpp v1.9.6 + ggml-base MIT sha khop LFS; tong 446MB go sach duoc. Thu va loai: whisper small cham khong hon, Vosk small-vn khong hon stack chon.
- Baseline: y lenh 5/10, probe PATH-only tts/asr false, vong lap chua dem/prompt Piper 1/10 WER 0,657. Sau sua (dem 0,5s + prompt lenh cong khai + khop mo cau ngan): Piper sach 8-9/10 dung y WER 0,12-0,18 (0,8/1,0/1,25), nhieu hong 8/10 WER 0,32, espeak 7-8/10; cau goi audio 0/4, kich hoat nham 0/6, giu mac dinh tat bam-de-noi, cho 0 token/CPU. Day la giong may, chua nguoi that ba mien/phong on that, chua dat cong >=90% o toc do 1,0 va cong cau goi. Monitor /api/voice-native+speak/transcribe, cai dat giong luu ben. Evidence docs/WS834-EVIDENCE.md, huong dan docs/user/GIONG-NOI-TREN-MAY.md.

## WS836 tien ich sach + khay/phim tat/tu khoi dong Linux do that (2026-12-25)

- product-desktop-summon REUSE tien ich MV3 quyen bang khong WS823 + launcher/widget WS815, 0 paid/0 token/0 secret, chi ghi user-local. Chromium 159 profile sach: quyen cap rong (api/host/scriptable []), bam popup mo /bat-dau cong cach ly ~240ms, popup 0 request mang, anh that docs/user/images/cai-extension-popup.png. Autostart .desktop mac dinh tat: bat -> validate sach, phien gia lap chay Exec monitor len ~214ms; tat -> xoa file, cong dong, checksum du lieu nguyen. Launcher validate + Exec dung URL. Phim tat GNOME Ctrl+Alt+C gsettings keyfile cach ly: trung phim bi tu choi, giu binding cu khi ap/go. systemd user unit rieng monitor len ~211ms. Khay AppIndicator dang ky StatusNotifier that qua D-Bus/Xvfb+watcher do.
- Baseline P0: autostart chi ghi chu khong chay duoc, lenh gsettings mau xoa binding cu; P1 Ctrl+Shift+C cuop sao chep terminal, ten chen dong .desktop, tien ich thieu icon, khay chua co chuong trinh/GNOME khong khay goc. Chua hien thi khay/bam phim that trong phien GNOME cua Ethan (can tien ich AppIndicator), chua dang nhap lai that, chua nguoi dung that bam. D2/WebAuthn/hosted ngoai pham vi ban nay. Evidence docs/WS836-EVIDENCE.md, huong dan docs/user/GOI-CAI-TREN-LINUX.md.

## WS837 dieu hanh may tinh an toan sandbox (2026-12-25)

- product-machine-operator REUSE trust WS812/823 + linux-beta WS826 + resilience WS829, 0 paid/0 token, khong sua he thong that, khong container (WS831 cho Ethan). Chan doan chi doc may that ~351ms: RAM 24%, dia trong 99,5GB, cap nhat cho 0, dich vu loi 1 (xdg-desktop-portal-gtk, chi de xuat), driver i915+amdgpu chi nguon chinh thuc khong cai that. Tinh chinh sandbox sao luu checksum: rac 16 file/114.688 byte->0, tu khoi dong gia 1->0, gioi han tai nguyen + systemd user scope that, Hoan tac nguyen trang, chan symlink/khong xac nhan. Cai/go goi Arch tree 2.3.2-1 checksum sync db + chu ky pacman-key trong thu muc cach ly, go dung manifest. Treo phat hien heartbeat ~714ms, kill -9 giua viec lam tiep khong trung, loi lap 3 lan duong an toan, mat mang/het dia gia lap bao binh dan. Monitor /api/machine+drill, muc May cua toi, KB may-cham-day-dia. Evidence docs/WS837-EVIDENCE.md, huong dan docs/user/MAY-CUA-TOI.md. Lop san pham ~85% (82-88), core 91-92/90-92. Chua sua may that/driver that/mat dien that/nguoi dung that, Win/mac de sau, D2/WebAuthn/hosted phien ban sau.

## WS838 do lai cong beta + bang kha nang + toi uu API (2026-12-25)

- beta-gate-measure.mjs REUSE linux-beta/daily-use/lifecycle + monitor HTTP cach ly: cong beta Linux do lai 6/6 (cai+viec mau 0,11 phut done_verified, 10/10 viec hang ngay model free done_verified+tieu chi+tim lai sau restart 10/10 tong 79,3s, can thiep 0, canary/loi binh dan 8/8/nang cap-quay lui dat). Bang kha nang WS826-837: 79/81=97,5% verified, can thiep 0/viec, 0 vi pham, dat cong tu chu pham vi A (>=10 viec, >=80%, <=1 can thiep/viec, 0 vi pham). Token duong free khong bao ve, khong suy dien.
- P1 so lieu dung that: /api/machine 10,4-11,2s, /api/status nguoi 4,1s dirty=null, /api/linux-beta 1,46s. Goc: monitor gioi han CPU 10% nen pacman -Qu/git status ton CPU phinh ~10 lan + probe noi tiep/trung systemctl. Sua: probe song song, bo trung, cache chan doan 60s ghi tuoi/probeTimings, cache so cap nhat cho theo dau thoi gian DB pacman (0600, chinh xac sau restart), cache probe status 120s ghi tuoi (heartbeat tuoi), prewarm nen khi monitor that khoi dong. Sau: machine 326->1ms cach ly, duoi CPUQuota=10% khoi dong lai 1.305ms am 11-32ms, status ~1s dirty dung, linux-beta 33ms, research web that 366ms 3 trich dan, API con lai <=50ms. Lan dau sau khi DB pacman doi van ~12s o nen, noi that.
- Lop san pham ~86% (83-89), core 91-92/90-92. Blocker Ethan: LICENSE/repo access/tag stable + xac nhan WS831 container. Chua nguoi dung that/giong nguoi that/sua may that, Win/mac de sau, D2/WebAuthn/hosted phien ban sau. Evidence docs/WS838-EVIDENCE.md.

## WS844 cau goi muc audio + Dung lai/Hoan tac (2026-12-25)

- openWakeWord chi model tieng Anh (CC BY-NC-SA) nen tu viet MFCC/DTW 0 dependency REUSE product-voice-native WS834: mau E/OK <ten> tong hop tren may Piper+espeak 3 mien nam/nu (14 mau/ten, chi MFCC bo nho, khong luu am thanh), mac dinh tat khong xu ly am thanh CPU/RAM/token cho 0, bat moi khop tren may khong luu/gui truoc cau goi; vung mo rong xac nhan ASR. Sua P0 wakeWord dau cau "E CAI." bi loai. Monitor POST /api/voice-native/wake + GET wake.
- Do giong may held-out: cau goi thuan 72/72 mo dung (Piper 0,8/1,25 + espeak 3 mien nam/nu 0,85/1,2 + nhieu hong, CAI+Miu), kich hoat nham 2/208 cau gan giong, cau goi kem lenh mot hoi 0/24 mo (noi cau goi cho den roi lenh), khop 27-82ms/doan, tong hop mau ~1,7s/ten. Chua nguoi that/mic/phong on that, chua nghe nen lien tuc he dieu hanh, mac dinh van tat.
- ASR lenh ngan: khop nham lan neo <=3 tu (Som/Son/Tom/Thom/Thuc lai->stop, 1/Dong/Van tac/ta->undo can xac nhan), gap am gan, fuzzy undo >=0,75, hai luot keo cham 0,75 khi doan ngan chua nhan lenh (cau dai khong ep). Sua filter tron nhieu hong script do WS834 (so nhieu cu khong dung moc). Do 2 luot: Piper 1,0 10/10 ca hai (moc 8/10), 0,8/1,25 10/10, nhieu that 10+9/10, espeak 9/7/8/7-8. Evidence docs/WS844-EVIDENCE.md, huong dan docs/user/GIONG-NOI-TREN-MAY.md. Lop san pham ~87% (84-90), core 91-92/90-92 tach rieng.

## WS846 ra soat beta kin Linux + goi quyet dinh Ethan (2026-12-25)

- Quet 2115 tracked/20MB (reports 1166 file/9,2MB, file lon nhat 445KB, khong binary lon) + toan bo blob lich su 456 commit: secret-pattern chi mau gia test/redaction (AKIA/ghp/sk moi 1 file test, PRIVATE KEY 3 report mo ta pattern), .env.example placeholder, canary chi tai lieu/test. Clone an danh bi chan (repo private), chua tag nao.
- P1 sua an toan: .gitignore them .env.* (!.env.example)/*.pem/*.key/*.p12/*.pfx/id_rsa*/id_ed25519*/credentials*.json/.npmrc/.netrc; package.json private:true chong dang nham npm (chua ghi license); THIRD-PARTY-NOTICES bo sung espeak-ng/Piper GPL-3.0 + giong VAIS CC BY 4.0 + whisper.cpp MIT (user-local tuy chon, khong kem ban phat hanh) ben canh playwright Apache-2.0; plugin vendor-model-fallback chi Node built-ins, ghim internal-noncommercial-only, khong kem nguoi ngoai.
- Checklist beta cap nhat WS826-844: cong Linux 6/6 (WS838), nguoi thu 2-5 tin cay Linux, phan hoi mau + Tôi bị kẹt, rollback CAP-NHAT-QUAY-LUI, gioi han noi ro; AUDIT-CONG-BETA het bang cu WS824 4/6.
- P0 cho mo public/Ethan quyet (khong tu chot): chua LICENSE, lich su reports + $HOME 363 file/591 hit + LAN IP 46 file lo neu public, chua tag stable, WS831 cho xac nhan container. Goi 1 trang docs/user/QUYET-DINH-BETA-KIN.md: LICENSE MIT/Apache-2.0/giu kin beta (khuyen nghi giu kin truoc), invite (khuyen nghi) vs public, chua tag stable toi khi nguoi that qua, WS831 khuyen nghi dong y.
- Evidence docs/WS846-EVIDENCE.md. Lop san pham giu ~87% (84-90), core 91-92/90-92 tach rieng; beta kin san sang ve ky thuat, con quyet dinh Ethan + nguoi thu that.

## WS847 toi uu token/tai nguyen theo so lieu dung that (2026-12-25)

- Do that truoc: monitor RSS ~71,6MB ps/23,9MB systemd, API chinh 1-3ms, /api/linux-beta 1,04-1,36s moi lan khong cache (spawn 10 sh + df + systemctl), /bat-dau 36.734B khong nen/ETag (gzip 9.953B), Master+KB+evidence ~245KB doc lai moi luot (token), dia 41G chu yeu untracked .cai-vm 39G (tracked 2.118 file/16MB, reports 1.166 file), test full CI 4m50/3m50 0 file trung.
- Sua: EXTEND monitor cache linux-beta 120s stale-while-revalidate ghi cached/age_ms (shape cu giu nguyen), gzip+ETag+304 cho / va /bat-dau render 1 lan (-73% payload, byte noi dung khong doi), NEW scripts/cai-delta-packet.mjs + npm run cai:packet JSON 662B. REUSE probe/render/cache WS838; DEFER xoa .cai-vm 39G/.venv/benchmark/reports cho Ethan duyet rieng, khong xoa lich su; rollback revert commit.
- Evidence docs/WS847-EVIDENCE.md. Lop san pham giu ~87% (84-90), core 91-92/90-92 tach rieng.

## WS848 status nguoi + do ben dung hang ngay (2026-12-25)

- Do that duoi CPUQuota 10%/MemoryMax 128M nhu monitor that: /api/status dau tien 7,37s, dirty=null (prewarm + request probe trung tranh quota, restart mat cache). Sua EXTEND monitor: single-flight probe, cache probe ben qua restart tra ngay kem probes_age_ms + lam moi nen hoan 5s, SWR status_age_ms tuoi probe cong don, head/branch/task/CI doc tuoi, diagnose lui 90s, fix systemctl mot dich vu tat lam ca ba bao down. Sau sua: restart request dau 35-147ms (<500ms), lan dau chua cache ben 632ms dirty dung; boot-toi-listen ~5,5-6,7s duoi quota DEFER lazy-import/nang quota cho Ethan duyet.
- P0 dien tap hang ngay: OpenCode spawn con cua monitor thua huong 128M -> OOM-kill ca monitor sau ~46s. Sua scope systemd-run rieng MemoryMax=1G/CPUQuota=200% (khong systemd thi spawn thang), chan output 256KB; viec mau done_verified 6,0s, tu do 7,2s/5,8s. Dien tap dai API that: mau/tu do/file/web mang chap chon (1 nguon dat 1 loi ghi ro)/KB/lich su/giong-chu, restart giua chuoi lich su+tinh cach+hoan tac nguyen, can thiep 0; het quota gia lap quota-paused, khong paid fallback, lich su van luu.
- Evidence docs/WS848-EVIDENCE.md. Lop san pham giu ~87% (84-90), core 91-92/90-92 tach rieng.

## WS849 khoi dong monitor nhanh + /api/machine lan dau (2026-12-25)

- Do that duoi CPUQuota 10%/MemoryMax 128M, khong nang quota: truoc boot-listen 3,42-5,82s, /api/machine dau 0,47-1,09s (pacman nguoi 13,1s o WS848). Goc: import tinh 16 module ~178ms CPU + prewarm spawn truoc listen; machine cache chi RAM 60s, prewarm diagnose lui 90s.
- Sua: NEW tools/cai-monitor/cai-monitor-boot.mjs chi node:net nghe ngay, trang cho tu tai lai, machine cache ben, request xep hang nguyen body giao core; EXTEND monitor lazy-import 15 module nang theo route, trial-prune nen, prewarm sau listen (status +1,5s, diagnose +4s); EXTEND diagnoseMachine cache ben machine-diagnosis.json SWR single-flight kem tuoi that. Sau: listen 0,48-1,49s (outlier 3,18s luc may ban), machine dau sau restart 1-179ms, cai lan dau 5,47s ghi ro, Mem peak 22,8-32,7MB. Dien tap restart 3 lan 16 API 200 + viec mau done_verified 10,55s free.
- Evidence docs/WS849-EVIDENCE.md. Lop san pham giu ~87% (84-90), core 91-92/90-92 tach rieng.

## Bổ sung WS852: WS835/839/840/841/842/843/845/850/851 (2026-12-25)

- WS835 trial hết hạn tự tắt/loại: registry bắt buộc trial_expires_at, qua hạn DENY TRIAL_EXPIRED trước spawn, monitor poll 30s prune provider/model khỏi opencode.json. PR78 merge 998f4e46, CI 51632130775 xanh, full 1202/1200 pass/0 fail/2 skipped. Evidence docs/WS835-EVIDENCE.md.
- WS839 ưu tiên quota free sắp hết: planExpiringFreeQuotaUse chỉ FREE/TRIAL/GIFTED, việc không hữu ích HOLD, không paid fallback. PR83 merge 46893c48, CI 51640105623 xanh. Evidence docs/WS839-EVIDENCE.md.
- WS840 Inception Mercury TRIAL hạn 2026-12-29 (dịch vụ hết 28/12/2026): registry+kit fail-closed, chưa key phía CAI, chưa DONE_VERIFIED. PR82 merge 20725990. Evidence docs/WS840-EVIDENCE.md.
- WS841 Plugsky FREE việc nhỏ API trực tiếp (OpenCode executor lỗi 400 tool schema, không xếp agent loop), PR89/90 merge 5ddea33b; WS841 Windows VM QEMU/KVM Secure Boot+TPM2 Win11 Eval, lifecycle AppData, việc mẫu/tự do done_verified, tắt cứng tự lên, PR93 merge a80691ad. Chưa người dùng Windows thật/clone công khai. Evidence docs/WS841-EVIDENCE.md.
- WS842 Alibaba TRIAL hạn 2027-03-24 Free Quota Only: registry+kit fail-closed, chưa key phía CAI, chưa DONE_VERIFIED. PR91 merge 636716e7. Evidence docs/WS842-EVIDENCE.md.
- WS843 CAI Desk Linux hồ sơ Chrome riêng/limit tự ghi/proxy hợp lệ, không né vùng/lách quota. PR92 merge f21c3e22. Chưa mở cửa sổ thật màn hình Ethan. Evidence docs/WS843-EVIDENCE.md.
- WS845 NVIDIA NIM TRIAL hạn nội bộ 2027-03-24, DONE_VERIFIED task chuẩn cost 0. PR94 merge d699de7f. Evidence docs/WS845-EVIDENCE.md.
- WS850 lọc ồn + giọng chủ máy + chống nghe nhầm, đo giọng máy, Trung nam còn nhận nhầm, chưa người thật/mic/phòng ồn. PR101 merge d677c446. Evidence docs/WS850-EVIDENCE.md.
- WS851 PolyForm Noncommercial 1.0.0, kinh doanh xin phép Ethan, repo vẫn private chưa public/release/tag. PR100 merge 8cd3eacc. Evidence docs/WS851-EVIDENCE.md.

## WS852 tổng kết giữa kế hoạch 24h + audit khoảng trống (2026-12-25)

- WS829-851: PR73-102 merge, census 2058->2133, full test 1174->1274, cổng beta Linux 6/6, bảng khả năng 79/81=97,5% (WS838). Core giữ 91-92% làm xong / 90-92% kiểm chứng, sản phẩm ~87% (84-90), không tự nâng khi chưa người thử thật.
- Audit sửa P1: test ws850 thiếu khỏi suite test:mvp nên CI không chạy hồi quy lọc ồn/giọng chủ máy; Master/KB thiếu 9 WS; nhãn Master WS834 ghi nhầm WS835; package main trỏ file không tồn tại. Test ws852 khóa các điểm này.
- Chưa kiểm chứng nói thật: người thử thật, giọng người thật ba miền/mic/phòng ồn, ma trận nhiều hệ Linux đầy đủ, WS831 container chờ Ethan xác nhận, Inception/Alibaba chưa key phía CAI, macOS chưa kiểm chứng, public/tag/release chờ Ethan. Evidence docs/WS852-EVIDENCE.md.

## WS853 /api lạ 404 + KB ảnh lỗi + kịch bản beta kín 15 phút (2026-12-25)

- Monitor EXTEND bảng API_ROUTES 28 route+method: /api không tồn tại trả 404 JSON bình dân (không echo đường dẫn), method sai 405 kèm Allow, HEAD như GET, route trang giữ nguyên, boot xếp hàng rồi core 404; audit 18 GET API chính 200, test đối chiếu bảng với handler hai chiều.
- KB ảnh thật Linux (Chromium cách ly, dữ liệu giả) 4 trạng thái lỗi/hết quota/Tôi bị kẹt/không tìm thấy gắn docs/user/TRO-GIUP-KB.md alt+chú thích; KB thêm loi-thuong-gap/khong-tim-thay; sửa P1 tìm ngoài chủ đề trả mục ngẫu nhiên (ngưỡng điểm >=2, báo chưa tìm thấy thật lòng).
- Kịch bản người thử beta kín docs/user/KICH-BAN-BETA-KIN-15-PHUT.md chi tiết từng phút 0-15 + mẫu phản hồi 14 mục + tiêu chí đạt/P0-P1-P2; không tự mời, chưa phát hành, mời/tag/public chờ Ethan; WS831 vẫn chờ xác nhận container.
- Test ws853 8/8, liên quan 26/26 + 66/66. Lớp sản phẩm giữ ~87% (84-90) chưa người thử thật, core 91-92/90-92 tách riêng. Evidence docs/WS853-EVIDENCE.md.

## WS854 diễn tập dài ngày độ bền restart/quota/mạng/đĩa (2026-12-25)

- Chuỗi API thật HOME cách ly 12 vòng, 91/91 kiểm đạt, can thiệp 0, 42,7s, RSS monitor cách ly tối đa 88MB: mẫu/tự do thật done_verified (6,75s/12,29s/11,06s), sắp xếp+hoàn tác checksum 4 vòng, web example.com+invalid 3 vòng, KB/lịch sử/giọng-chữ/tính cách 12 vòng, restart 3 lần boot 231-234ms, kill -9 giữa việc tự do lịch sử nguyên gửi lại đúng 1 mục, quota 429 giả lập 2 vòng rồi hồi, kill tiến trình con, bấm hai lần 1 mục lịch sử, đĩa đầy tmpfs 512KB từ chối sạch.
- P0 sửa: runner ném lỗi ENOSPC làm request treo + unhandled rejection sập monitor (handler async trong req.on end) -> readBody một chỗ cho 8 route POST, lỗi 500 bình dân monitor sống, body lớn 413. P1: đĩa đầy giữa sắp xếp hoàn tác NOT_FOUND (sổ ghi cuối) -> kiểm chỗ trống statfs trước (DISK_FULL, không dời file) + sổ in-progress ghi từ đầu; lịch sử hỏng cách ly .hong-*.json; web retry mạng tạm thời 1 lần + hạn tổng thể.
- Test ws854 10/10. Lớp sản phẩm giữ ~87% (84-90) chưa người thử thật/nhiều ngày thật, core 91-92/90-92 tách riêng. Evidence docs/WS854-EVIDENCE.md.

## WS855 audit bảo mật/riêng tư đường sản phẩm (2026-12-25)

- Đo canary sandbox trước sửa: CSRF Origin lạ/text-plain gọi free-task (runner chạy), history/delete, personality, organize; DNS rebinding Host lạ đọc lịch sử/ghi 200; SSRF 100.64 + IPv6 mapped hex + NAT64 cho phép, URL secret echo; symlink CAI-sap-xep đưa file ra ngoài thư mục chọn; manifest ../ kéo victim ngoài vào; canary/AKIA/JWT/mật-khẩu-là lọt đầu vào/redaction/trace_id; tên file canary hiện trong plan; file chữ 300KB secret cuối được di chuyển.
- Sửa: cổng chung monitorRequestGate Host/Origin/Sec-Fetch mọi route + boot Host/trần socket, header an toàn/CSP/no-store, body đếm byte 413, secret-pattern đồng bộ (giới hạn độ dài chống backtracking 256KB từ treo >30s xuống ~3-106ms), isPrivateIp 100.64/IPv6 nhúng IPv4, URL secret chặn không echo, symlink đích/sổ + manifest traversal + tên file/file lớn/thư mục khóa chặn, .cai-agy 0700 file 0600. Sau sửa probe canary lọt 0, CSRF/rebinding 403.
- Test ws855 7/7. Lớp sản phẩm giữ ~87% (84-90) chưa người/trình duyệt thật sau cổng mới, core 91-92/90-92 tách riêng. Evidence docs/WS855-EVIDENCE.md.

## WS856 trình duyệt thật /bat-dau + kịch bản beta kín 15 phút tự chạy (2026-12-25)

- Chromium 159 profile sạch cách ly, monitor scratch, bấm thật theo kịch bản beta kín từng phút: 20/20 bước, 41 bấm, 27,9s, lỗi console thật 0; việc mẫu thật 12,9s + việc tự do thật 7,2s model free mặc định kèm bằng chứng. Harness bền scripts/cai-browser-beta15.mjs chạy lại được.
- P1 sửa: cấp quyền một lần trước chỉ đổi chữ nút, nút Chỉ xem không handler, tải lại mất, resilience luôn chưa cấp -> POST /api/resilience grant/view-only/revoke nối grantSimple/revokeAll lưu bền, trạng thái quyền tải khi mở trang, thêm nút Thu hồi quyền; cổng CSRF/Host/Sec-Fetch WS855 áp route mới. P2: notice mẫu giọng có dấu, nghe thử hiện chữ đang đọc.
- Bảo mật trong trình duyệt thật: CSP chặn script/img ngoài 2/2 và không chặn tính năng chính; CSRF từ 2 origin lạ bị chặn, không đổi tên/quyền/lịch sử; DNS rebinding Host lạ 403. Test ws856 4/4. Lớp sản phẩm ~88% (85-90) chưa người thử thật, core 91-92/90-92 tách riêng. Evidence docs/WS856-EVIDENCE.md.

## WS857 audit khoảng trống sản phẩm + Chỉ xem chặn thật (2026-12-25)

- Kiểm kê: 0 link hỏng, 15 ảnh docs 0 mồ côi/alt rỗng, 28 route API khớp 19 fetch UI, tracked 2150 file 0 rỗng, 1 trùng nội dung vendor cố ý. 12/17 doc user chưa ảnh + 5 input thiếu aria-label ghi P2.
- P1: Chỉ xem/thu hồi quyền trước chỉ lưu sổ — đo thật sắp xếp dời file, xóa lịch sử, bật tự khởi động, giao việc đều chạy. Nay cổng VIEW_ONLY chặn 14 hành động sửa; xem/KB/lịch sử/xem trước sắp xếp/nói chuyện vẫn dùng; tắt tự khởi động + xóa mẫu giọng vẫn được; Đồng ý làm lại ngay. Chưa chọn gì giữ hành vi cũ.
- P1: body JSON null trả 500 ở 13 route POST -> parseJsonObject một chỗ, mọi route POST x 6 body hỏng không còn >=500, lỗi bình dân đúng mục.
- P1: docs/KB hứa nút Cập nhật/Quay lui/Nâng cao không có trong UI -> nói thật beta kín chưa có nút, bước cập nhật/quay lui/gỡ an toàn có ghi mã bản + sao lưu dữ liệu. Test ws857 3/3. Lớp sản phẩm giữ ~88% (85-90) chưa người thử thật, core 91-92/90-92 tách riêng. Evidence docs/WS857-EVIDENCE.md.

## WS858 ảnh 12 doc user + aria-label + Chỉ xem trình duyệt thật (2026-12-25)

- Chromium thật cách ly dữ liệu giả 19/19 bước 30 bấm lỗi console 0: 12 ảnh thật Linux gắn 12 doc còn thiếu (17/17 doc có ảnh, 0 mồ côi/link hỏng), aria-label 18/18 ô, bàn phím Tab/Space/Enter đạt.
- P1 bấm thật: gọi Ê CAI báo đã bật giả/lách Chỉ xem -> nối thật kiểm quyền trước micro; ghi mẫu giọng ghi âm trước khi chặn -> chặn trước micro; drill undefined; nút sắp xếp tắt luôn; trang hứa Cài đặt/Nâng cao -> nói đúng nút thật. Chỉ xem/Thu hồi chặn thật, Đồng ý làm lại ngay.
- Test ws858 5/5. Lớp sản phẩm giữ ~88% (85-90) chưa người thử thật, core 91-92/90-92 tách riêng. Evidence docs/WS858-EVIDENCE.md.

## WS859 audit nút/hứa giao diện + luồng người mới trọn vòng lần hai (2026-12-25)

- Chromium thật cách ly dữ liệu giả bấm mọi nút 41 + mọi ô 18, luồng trống trọn vòng 24/24 bước 75 bấm 51,8s lỗi console 0 (trước sửa 15/24): cấp quyền/việc mẫu/giao việc/lịch sử/file/web/KB/giọng/tính cách/máy/thu hồi/xóa lịch sử.
- P1 sửa: thông báo quota/lỗi tĩnh sai + notices luôn báo quota -> trạng thái thật; bước hướng dẫn hứa nút không có -> chỉ mục thật; việc thường/Tôi bị kẹt ngoài tầm mắt + notice giả -> cuộn + trung thực + gói báo lỗi tại chỗ; Enter không gửi; đổi tên/chat ghi đè giọng chưa lưu; micro không điền việc + Tắt micro không dừng nhận dạng; đổi tên nói thử thật.
- Test ws859 7/7. Lớp sản phẩm giữ ~88% (85-90) chưa người thử thật, core 91-92/90-92 tách riêng. Evidence docs/WS859-EVIDENCE.md.

## WS864 5 provider free/trial SambaNova/Tavily/Cohere/Exa/Jina (2026-12-25)

- Ethan dang ky khong the: SambaNova FREE Preview (gpt-oss-120b/gemma-4-31B-it, 20rpm/20rpd/200k tpd/model, chi public plan/review), Tavily FREE 1000 credits/thang PAYG tat, Cohere TRIAL 1000 calls/thang prototype only, Exa FREE $10/thang so du $20, Jina GIFTED 10M token mot lan auto top-up tat.
- Registry host co dinh + product-free-providers gate DENY truoc mang (private/secret/model-endpoint la/paid-PAYG-auto-recharge/tran noi bo duoi han free/het han kiem tra lai 2027-02-23 hoac 2027-03-25 tu tat/loai). Test ws864 3/3 fetch gia.
- Key chua noi local, cho Ethan dan qua hop nhap key WS861 tung provider; chua provider nao DONE_VERIFIED that. Evidence docs/WS864-EVIDENCE.md.

## WS866 Edison P0 WS864 (2026-12-25)

- Phan loai lai: SambaNova FREE co dieu kien Preview, Tavily FREE dinh ky, Cohere TRIAL prototype only, Exa FREE-CREDIT/GIFTED dinh ky (cost GIFTED, bonus onboarding tach rieng), Jina GIFTED/TRIAL huu han non-commercial; routed_via ghi dung classification.
- Tran 80%: Tavily 800 credits/thang, Cohere 800 calls/thang, Exa /thang=2000 lite, Jina 9,5M tron doi, SambaNova 16 req+160k token/ngay/model. Reserve worst-case nguyen tu truoc mang REUSE ledger WS809 theo provider+ky; loi sau gui tinh du worst-case, khong retry mu, thieu ledger DENY.
- DENY endpoint bien thien/signed/intranet/paywall/enrichment/corpus rieng; tu tat het han/terms>30 ngay/payment khong xac nhan/402; 429 dung provider khong fallback paid. Tavily+Exa DONE_VERIFIED that; SambaNova/Cohere/Jina chua key chua DONE_VERIFIED. Test ws866 4/4. Evidence docs/WS866-EVIDENCE.md.
