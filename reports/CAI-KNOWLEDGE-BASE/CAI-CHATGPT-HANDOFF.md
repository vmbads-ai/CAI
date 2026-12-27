# CAI-CHATGPT-HANDOFF.md — Bản đầy đủ (WORK853)

**Mục đích:** đây là bản bàn giao ngữ cảnh dự án CAI đầy đủ, dùng khi phiên mới (ChatGPT/OpenCode) cần nắm toàn bộ trạng thái mà không có lịch sử chat. **Source of Truth:** repository `git` + chuỗi báo cáo `reports/CAI-WORK-*.md`; file này chỉ tổng hợp và trỏ nguồn. Nguồn kiến trúc duy nhất: `m0.5/docs/ARCHITECTURE-MASTER.md`.
**Bản cô đọng để dán vào ChatGPT ngay:** `CAI-CHATGPT-HANDOFF-SHORT.md` (sinh từ file này theo quy ước mục 9; không được phép bỏ quyết định/giới hạn khi cô đọng).
**Trạng thái tài liệu:** `DOCUMENTATION_VERIFIED · HANDOFF_READY` · **Cập nhật:** 2026-12-16 (WORK853: audit thay đổi chờ, đề xuất commit scope) trên nền WORK852.
**Workspace:** `$HOME/linux-setup`

## 1. CAI identity & mục tiêu

- **CAI (Continuous Autonomous Intelligence):** hệ thống thực thi dự án tự chủ — phân rã task, cấp quyền dispatch, định tuyến model, quản lý vòng đời thực thi, qua một entry point CLI duy nhất.
- **Mục tiêu giai đoạn hiện tại:** hoàn thiện **Local/Offline MVP** (đã OPERATIONALLY_READY theo KB 14); Production/Hosted còn chờ quyết định Owner (mục 6).
- **Ba mode** AUTO / BATCH / PROJECT chia sẻ **một Core Runtime** duy nhất trên nền batch-engine (WS701+). Không có engine song song.

## 2. Trạng thái repository (snapshot hiện hành, đo 2026-12-16 00:59 +07 bằng `cai-work-snapshot.mjs`, WORK853) — ĐÃ SUPERSEDED bởi §11 (WORK895) + §12 (WORK897); giữ làm lịch sử

- Nhánh `master`, HEAD `57eb9f9a62fb3ea4422c5b71f72eaa7069df182e` (B1 scenario C, 70 paths trên nền `b6a63ac…`).
- Tracked **1312** (pin B1 scenario C; pin trong ws732 vẫn anticipating 1263 — chờ đặt lại).
- Untracked-expanded **2637**; trong đó `reports/` untrackedOnDisk **118** (bản git 111; lệch 7 `*.bak-*` ignored) tại mốc đo hiện hành (đo 2026-12-16 00:59 +07 tại WORK853 sau EXECUTION-LOG, trước FINAL/manifest). Snapshot lịch sử: WORK852 preflight = 2633/114 — census trôi, luôn đo lại trước khi dùng.
- **Tracked modified (12 file Phase B/R1, chưa commit):**

| File | Nguồn | Nội dung |
|---|---|---|
| `scripts/cai-report-clipboard.mjs` | WS835-B1-R2 | Mặc định `--short-only` (chỉ SHORT + `report:`); combined opt-in giữ nguyên |
| `m0.5/project-control/tests/ws835-r3-combined-clipboard.test.mjs` | WS835-B1-R2 | 10 test: combined/contract/short-only/backend-fail/readback-mismatch/generic |
| `AGENTS.md` | WS831/WS832 + WS835-R3 + B1 | Contract clipboard toàn cục + trạng thái CLIPBOARD_* |
| `m0.5/docs/ARCHITECTURE-MASTER.md` | WS831/WS832 + WS835-R3 + B1 | §18 contract toàn cục (không đổi ranh giới quyền) |
| `CAI-CHATGPT-HANDOFF.md` (file này) | WORK847 | Snapshot hiện hành 23:4x + §9 contract (giữ nguyên kể từ B1-COMMIT) |
| `CAI-CHATGPT-HANDOFF-SHORT.md` | WORK853 | Refresh WORK853 (2467 bytes; sha `70709736…` trong §9.2) |
| `03-CURRENT-STATE.md` | WORK847 | Snapshot hiện hành + dòng WS845/WORK846/WORK847 |
| `05-WORK-HISTORY-INDEX.md` | WORK847 | Dòng WORK847 |
| `06-VERIFICATION-LEDGER.md` | WORK847 | Dòng 84–102 + hash manifest WORK847 (dòng cuối sổ) |
| `07-BACKLOG-AND-DEFERRED.md` | WORK847 | B10 cập nhật hai blocker (JS upstream + poll 401) |
| `08-CONTEXT-HANDOFF.md` | WORK847 | Snapshot §1 WORK847 |
| `15-EXECUTION-LESSONS.md` | WORK847 | Thêm dòng nhật ký WORK847 |

File mới WS838 (chưa track): `scripts/cai-work-snapshot.mjs`, `m0.5/project-control/tests/ws838-work-snapshot.test.mjs`. Tracked modified WS838 thêm `README.md` (sửa số bài học 12→14) → tổng modified hiện hành 13.

- Protected trio **MATCH** tại mốc đo (WS835-B1-COMMIT, preflight exit 0 + sha256sum): `lock.js` `c73c8b95…`, `wal.js` `4430dcde…`, `TASK-LEDGER.json` `3a226419…`.
- Full suite gần nhất trên HEAD `b6a63ac`: **2022/2023 pass, 0 fail, 1 skipped** (plugin `cai-auto-report` chưa cài — NOT TESTED, WS821). Trên working tree (đo lại WS833): 2024 tests / 1999 pass / 24 fail toàn bộ là precondition anticipating do chưa commit (đã phân loại ở WS828/829/830/833), 0 fail chức năng; 1 skipped = plugin `cai-auto-report`.
- B1 scenario C đã commit `57eb9f9` (70 paths); không push/merge/release nào sau đó; staged rỗng (Phase B chưa commit).

## 3. Kiến trúc — bất biản cần nhớ (chi tiết: Master §1–§17)

1. Một Core Runtime cho AUTO/BATCH/PROJECT trên batch-engine.
2. Fail-closed mặc định: path chưa định nghĩa/allowlist thiếu/provenance thiếu/mode lạ → denial trung thực (exit 2 hoặc `BLOCKED`), không bao giờ DONE giả.
3. Single-writer có khóa (board lock là điểm tuần tự hóa duy nhất); trần **4 workers** song song trong một run.
4. Staged theo contract; provenance gate; strip special-bits khi publish.
5. Architecture Master là nguồn thiết kế tổng duy nhất; tài liệu cũ giữ làm lịch sử.
6. Cognitive Core chỉ là propose-only shadow adapter trên hạ tầng sẵn có (WS810).

## 4. Ranh giới quyền (không có phê duyệt thì không làm)

- Không commit / push / merge / release / production trừ khi WORK hiện tại ghi rõ được cấp (WS822–835-R3/B1: NOT GRANTED, trừ đúng commit B1 `57eb9f9` đã duyệt).
- Protected trio đóng băng: sửa `lock.js`/`wal.js` cần Owner P0 + change-control + backup + rollback + full regression + SHA-256; `TASK-LEDGER.json` canonical không sửa; `STATE_LOCK`/`STATE_DURABILITY` **CLOSED** (Owner ratified Option A, WORK888).
- Workspace-safe only: không sudo/root, không OS/systemd/firewall/SSH/user/package; không đổi cổng 3001.
- TVBox (192.168.1.2) chỉ qua `tvbox-admin` read-only (L0); thay đổi cần Owner duyệt L4 kèm plan + rollback.
- Không đọc/in/copy/commit secret; UNKNOWN fail-closed; không tự resume khi không chứng minh được ownership.
- Workstream song song (WS826/WS827/CAI-KNOWLEDGE-BASE…) ghi file vào `reports/` — file của họ không xóa/di chuyển/đăng ký thay.

## 5. Mức độ tin cậy của khẳng định (chi tiết: KB 06)

- **VERIFIED:** full suite trên master (WS821); AUTO mặc định khi thiếu `--mode` (WS819+merge WS821 `d4e98ac`); NL resume tới execution (WS816); checkpoint hỏng fail-closed (WS816/WS817); resume idempotent; concurrency trần 4 + board lock; parser dependency tiếng Việt ở working tree (WS822+WS828-R1); protected trio nguyên vẹn (preflight từng đợt); KB 15 lessons L-01..L-13 + phân loại 5 nhóm (WS835, L-13 ở WS837); clipboard một payload FINAL+SHORT (WS835-R3), B1 commit `57eb9f9` + contract prefix `report:` test 8/8 (WS835-B1-COMMIT); targeted WS837: extension 6/6 + clipboard 10/10 + ws754 15/15 & 18/18 = 49/49 PASS; 7 nguồn nghiên cứu ngoài đã đọc ghi nguồn (WebSearch tích hợp HTTP 402 đã ghi, bù bằng webfetch); WS838: snapshot script + test 7/7, targeted tổng 56/56 PASS, quy trình 6 giai đoạn manifest-last (KB 08 §3, L-14); WS839: pilot P3 `--domain` + P4 `--profile` + P6 metrics trên snapshot script, targeted 62/62 PASS; WS840: Web MCP Bridge v1.8.2 audit + upstream tests PASS + WS demo adapter chỉ-đọc (origin xấu đóng 1008) — DEMO_ONLY, GUI ChatGPT Free thật NOT TESTED; WS841: tái kiểm WS840 bằng evidence mới (tests + round-trip PASS, cổng đóng sau test); desktop compatibility từ docs chính thức (OpenAI custom MCP cần HTTPS/tunnel — Free native MCP NOT VERIFIED; Claude Desktop Linux beta; VS Code MCP stdio/HTTP trên Linux); thiết kế một-adapter/nhiều-transport (không subsystem mới); WS842: snapshot script thêm `--verify-manifest` + profile `closeout` + `stale_scan hits=0` tường minh, chuẩn hoá E1–E6 (KB08 §3), đo closeout 506ms/4 lượt → 149ms/1 lượt, targeted 18/18; WS842-R1 audit độc lập: mọi Acceptance Criteria VERIFIED (đóng B9 DEFERRED), số đo tái lập 491/124ms cùng workload, targeted chạy lại 18/18, tamper→CHANGED exit 1; WS843: B10 chuẩn bị đầy đủ — adapter v2 (/tmp) cả tên brief (`cai_get_status`/`cai_list_reports`/`cai_read_report`) lẫn WS841, demo WS local PASS (evil origin 1008, cổng đóng sau test), GUI checklist bàn giao Owner, trạng thái giữ `B10_OWNER_ACTION_REQUIRED` (GUI thật NOT TESTED); WS844: Secure MCP Tunnel chính thức READY phía local — tunnel-client outbound-only nối adapter stdio v3 đúng 3 read-only tools (readOnlyHint), demo WS+stdio PASS, negative 1008, eligibility Free NOT VERIFIED, Owner tự tạo tunnel_id/runtime key; WS845: tunnel-client v0.0.23 đã cài tại `~/Projects/cai-tunnel/` (checksum verify), adapter v3 chép bền vững, profile `cai-local` đã init — doctor chỉ FAIL `control_plane_api_key` (exit 2) → Owner nhập key + `run` + connector ChatGPT theo runbook bền; B10 giữ `B10_OWNER_ACTION_REQUIRED`; WORK846-R1 RCA: lỗi metadata nằm phía OpenAI (adapter chạy không-metadata PASS, forged metadata vô hiệu), đồng thời tunnel poll 401 liên tục (`last_successful=0`) — Owner sửa runtime key/quyền rồi connector plain Tunnel; WORK847: invocation mang tên `mcp__CAI__js` (không tồn tại trong inventory cục bộ → tầng connector OpenAI), poll vẫn `tunnel_use_forbidden` 76/76 do process chưa restart, nháp OpenAI support ở FINAL WORK847; WORK848: B10 VERIFIED đóng — Owner sửa poll 401 + restart tunnel (poll xanh, metrics 6 tools/call end-to-end 200), ChatGPT gọi thành công cả ba tools (ánh xạ tên tool Owner-REPORTED), đối chiếu 701=672+29 non-md, traversal/symlink/integrity PASS; WORK849: scripts vận hành tunnel theo phiên tại `~/Projects/cai-tunnel/scripts/` (status theo metrics READY, start chống trùng fail-closed, stop dry-run/SIGTERM-only) + runbook lifecycle — stop thật trên session sống NOT TESTED (không ngắt phiên Owner); WORK850: hardening bằng fixture cô lập — toàn bộ nhánh scripts test thật PASS (missing-key/doctor/port-conflict BLOCKED, lifecycle gồm stop thật trên fixture, adapter-dead sau gia cố pgrep), E1–E6 đủ dữ liệu → B9/L-14 READY_TO_CLOSE chờ Owner ratify; WORK851 audit độc lập xác nhận READY_TO_CLOSE (đối chiếu trọn WORK849–850, manifests tự-verify 2/2) — CLOSED_VERIFIED chỉ khi Owner phê duyệt kèm commit; tunnel READY_WITH_RESIDUALS; WORK852: Owner đã ratify 2026-12-16 → B9/L-14 CLOSED_VERIFIED chính thức (KB06 dòng 117, KB07 đã đóng); WORK853 audit read-only: đề xuất Batch A (17 lõi) + B (65 reports) READY, extension chờ LICENSE, legacy ~2.550 + ignored 262.670 loại khỏi đợt đầu — `READY_FOR_COMMIT` chỉ là đề xuất, chưa có quyền commit.
- **NOT TESTED:** plugin `cai-auto-report` (chưa cài → 1 skipped duy nhất); hosted providers / WebAuthn ALLOW path / TVBox thiết bị thật (chưa được cấp); API OpenCode authenticated qua bridge (không đọc pairing token); adapter stdio trên VS Code/MCP Inspector/Claude Desktop Linux (B11 — chưa thử nghiệm). (B10 GUI qua Secure Tunnel đã VERIFIED ở WORK848 — ánh xạ tên tool do Owner báo cáo, corroborated bằng metrics.)
- **REPORTED:** chi tiết báo cáo WS776–WS808 (lịch sử kiểm chứng của các đợt đó, KB không tự kiểm lại toàn bộ).

## 6. Backlog & chờ Owner (chi tiết: KB 07)

| # | Việc | Điều kiện |
|---|---|---|
| B1 | Commit tích lũy WS822–835-R3 **đã hoàn thành** `57eb9f9` (scenario C, 70 paths, pin 1312) | Còn tồn: đặt lại pin ws732 theo 1312/45 (quyền riêng); KB 03/06 đã refresh ở R1 |
| B2 | Audit hash-chain ALLOW path + credential store durable + WebAuthn origin binding | Owner P0 + change-control + backup + rollback + regression + SHA-256 |
| B3 | **ĐÃ ĐÓNG (WORK888):** `STATE_LOCK`/`STATE_DURABILITY` Option A | Bằng chứng WS757+WORK887 (KB 14 §3) |
| B4 | Hosted providers / external model routing | Owner: contract, chi phí, licensing |
| B5 | Semantic/episodic memory đầy đủ | Benchmark chứng minh JSON hiện tại không đủ + thiết kế |
| B6 | Generator contracts khi source thiếu outputs | Thiết kế + test riêng (semantics hiện tại = contract WS806) |
| B7 | Feed lessons máy đọc được cho cognitive-core + checker drift tự động | DEFERRED: chỉ khi nhật ký KB 15 đủ ≥3 WORK kèm thiết kế riêng (KB 07) |
| B8 | WS837 đề xuất học kinh nghiệm coding agent (P1–P6, research-only) | Owner duyệt pilot hoặc defer; đề xuất: P3+P4+P6 khả thi ngay, P1/P2/P5 chờ dữ liệu B7 |
| B9 | Đo hiệu quả quy trình 6 giai đoạn + snapshot script (WS838) | Sau ≥1 WORK áp dụng, đếm lượt đo tay/edit hash trước–sau; không đạt thì thu hẹp/gỡ script |

## 7. Bước tiếp theo hợp lệ

1. Owner quyết định **B1** (commit theo manifest, đo census tại thời điểm commit).
2. Sau commit: cập nhật KB 03 + sổ kiểm chứng 06 với mốc mới; pin/snapshot ws732 lúc đó phải khớp thực tế.
3. Mở WORK tiếp theo chỉ với quyền được cấp tương ứng.

## 8. Cách khôi phục trong phiên mới (bắt buộc)

1. Đọc `CAI-CHATGPT-HANDOFF-SHORT.md` (nhanh) hoặc file này (đầy đủ), rồi KB `README.md → 03 → 04`.
2. **Tự đo lại bằng Git trước khi tin bất kỳ số nào:** `git rev-parse HEAD`, `git status --porcelain`, census `-z`, protected hashes (`scripts/cai-environment-preflight.mjs`).
3. Nếu lệch với snapshot ở trên: tin số đo mới, ghi nhận lệch trong báo cáo WORK đang làm.
4. Trả lời **Context Acknowledgement** (mẫu ở KB 08 §4) trước khi nhận việc.
5. Chỉ đọc thêm báo cáo WORK gốc khi cần bằng chứng một khẳng định cụ thể (theo KB 05).

## 9. Quy ước duy trì & sinh bản SHORT (mỗi WORK có cập nhật bộ nhớ)

1. Cập nhật file này: phần snapshot mục 2 luôn là mốc mới nhất (ghi ngày giờ đo).
2. Sinh `CAI-CHATGPT-HANDOFF-SHORT.md` (compact, refresh WORK853 mục tiêu ≤2.500 bytes; đo 2467 bytes, sha256 `70709736d3bf…`; kiểm bằng `cai-work-snapshot.mjs --check-short --profile docs`): cô đọng theo đủ 7 mục bắt buộc (1 identity; 2 kiến trúc bất biến; 3 Git state gần nhất; 4 verification status; 5 authorization boundaries; 6 chờ Owner+bước tiếp theo; 7 Knowledge Base references). **Cấm** cô đọng bằng cách bỏ quyết định hoặc giới hạn (protected trio, cấm commit, fail-closed, B1…B11).
3. Kiểm tính nhất quán: mọi thông số then chốt (HEAD, tracked, danh sách modified, ranh giới, backlog, NOT TESTED) trong SHORT phải truy vết được về file này.
4. Lưu toàn bộ Final Report trong repository (embed SHORT không bắt buộc). Mặc định clipboard chỉ chứa SHORT HANDOFF: copy đúng một lần bằng `node scripts/cai-report-clipboard.mjs --path reports/CAI-KNOWLEDGE-BASE/CAI-CHATGPT-HANDOFF-SHORT.md --short-only` (script fail-closed nếu file không phải SHORT, dùng `--force`/`--latest`, hoặc kết hợp `--combined-report`; `--verify-only` để kiểm trước; verify SHA-256 readback; nếu không có backend → báo `CLIPBOARD_NOT_AVAILABLE`). Combined FINAL+SHORT chỉ dùng khi yêu cầu tường minh. ChatGPT tunnel/extension **RETIRED** (WORK894-R1); SHORT clipboard handoff thủ công giữ nguyên.
5. Cập nhật KB 03/05/06/07/08 theo quy trình ở KB 08 §3; Final Report của WORK chứa mục Context Handoff tóm tắt và ghi trạng thái clipboard (`CLIPBOARD_READY` chỉ khi readback khớp).
6. Cập nhật AGENTS.md/Master §18 chỉ khi quy trình thay đổi.

## 10. Bản đồ bộ nhớ (KB `reports/CAI-KNOWLEDGE-BASE/`)

`README.md` (điểm vào) · `00/01/02/09/14` (tổng quan/kiến trúc/bản đồ/test/readiness — từ WS827) · `03` snapshot · `04` quyết định/quyền · `05` mục lục WORK · `06` sổ kiểm chứng · `15` lessons L-01..L-14 · `07` backlog · `08` giao thức handoff · `CAI-CHATGPT-HANDOFF.md` (file này) · `CAI-CHATGPT-HANDOFF-SHORT.md` (bản dán nhanh).


## 11. Addendum WORK895 (2026-12-16) — sau WORK853

- HEAD `c7f708f…` (ahead origin 82); tracked 1572; staged 0; modified 10 (closeout WORK888/889/895 chưa commit).
- Commits campaign: 61a2c4f (R+N) · ae0d46f (D1) · 739ad6d (D1b) · 093e7e0 (D1c) · d334f57 (D1d) · c7f708f (closeout) — tất cả local, chưa push.
- STATE_LOCK/STATE_DURABILITY **CLOSED** (WORK888 Option A; WS757 + WORK887 evidence). WORK752 patches OBSOLETE_SUPERSEDED.
- ChatGPT tunnel/extension **RETIRED** (WORK894-R1): không runtime dependency; SHORT clipboard handoff thủ công qua Owner giữ nguyên.
- Full suite EXIT 0 (2070/0/1); real-project fixture fail→fix→COMPLETED_VERIFIED (WORK894).
- Chờ Owner: push; D1e/D2/D3 registration; live checks (clipboard timed, T10 install). Chi tiết: reports/CAI-WORK-895-*.


## 12. Addendum WORK897 (2026-12-16) — handoff reconciliation

Snapshot WORK895 (§11) là **lịch sử**; mốc hiện hành tại WORK897:

- **HEAD:** `c7f708f5803c9b1e217fa9e14cfff41ee4fba531` trên `master` (local, ahead origin 82, chưa push).
- **Tracked:** 1572 · **Staged:** 0 · **Modified:** 11 (closeout WORK888/889/895/896/897 docs+tests, chưa commit) · **Reports untracked:** 137 (gồm deliverables WORK897).
- **WORK gần nhất:** WORK897 (addendum này) trên nền WORK896 (Autonomous Completion Campaign, READY_WITH_LIMITATIONS) và WORK895 (completion campaign).
- **Quyết định Owner còn hiệu lực:** STATE_LOCK/STATE_DURABILITY **CLOSED** (Option A WORK888); ChatGPT tunnel/extension **RETIRED/OUT_OF_SCOPE** (WORK894-R1) — không khôi phục, không coi là runtime dependency; model dispatch **NOT_GRANTED**; commits local (61a2c4f…c7f708f) chưa push; protected trio đóng băng (hashes không đổi).
- **Backlog & điều kiện tiếp tục:** push decision; commit closeout tích hợp (11 tracked + D1e reports); D2 (37, patches chỉ là proposal đã dán nhãn obsolete); D3 governance theo vùng; live checks (clipboard timed intactness, T10 plugin install). Chi tiết: reports/CAI-WORK-897-FINAL-REPORT.md + FINAL-BACKLOG WORK896.
- **Verification:** không kế thừa VERIFIED từ handoff cũ — số liệu trên đo trực tiếp tại WORK897 (git + snapshot script + preflight). Clean-tree full-suite EXIT 0 neo ở WORK891 hậu-commit; WORK896 dirty-tree 2065 pass/5 clean-guards/0 content-fails.


## 13. Addendum WORK912 (2026-12-16) — canonical snapshot refresh

Snapshot WORK897 (§12) là lịch sử; mốc hiện hành tại WORK912:

- **HEAD:** `c7f708f5803c9b1e217fa9e14cfff41ee4fba531` trên `master` (local, ahead origin 82/behind 0, chưa push).
- **Tracked:** 1572 · **Staged:** 0 · **Modified:** 38 (gồm Architecture Master/KB01/KB14 được refresh trong WORK912, chưa commit) · **Reports untracked:** 330 sau deliverables WORK912 (321 tại khảo sát).
- **Architecture:** Master gốc (`m0.5/docs/`) được cập nhật header + đếm lại 83 modules + **§19 delta hậu-WS821**; KB01/KB14 header baseline lên cùng HEAD. Bất biến §1 giữ nguyên. STATE_* CLOSED (WORK888); tunnel RETIRED (WORK894-R1); model dispatch NOT_GRANTED; deterministic repair trong ownership đã verified (WORK908–910).
- **Verification gần nhất:** WORK910 targeted 121/121 PASS exit 0; WORK911 census 43/43 PASS; WORK912 census batch tại FINAL-REPORT WORK912.
- **Chờ Owner (packet WORK910 D1–D9):** push; closeout commit; D2/D3; dispatch/model-patch; Brave CDP; live checks. Không tự thực hiện khi chưa phê duyệt.
