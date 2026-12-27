# Evidence Retention and Snapshot Compatibility Runbook

Áp dụng cho backlog runner trong `m0.5/project-control` sau WS47/WS49/WS553/WS554.

## 1. Evidence retention

### Nguyên tắc

- Mặc định retention là **dry-run**: chỉ phân loại và hiển thị, không xóa.
- Prune chỉ chạy khi có `--apply`, policy retention được bật tường minh (`evidence-retention-policy.json` trong stateDir, `--policy-file`, hoặc policy inline qua API) **và** tiêu chí tường minh do người vận hành chọn (`--older-than-ms`, `--older-than-days`, `--max-unreferenced-bytes`, và/hoặc `--max-evidence-bytes`). Code không tự đặt hạn retention mặc định; policy mặc định là disabled.
- Policy file dùng schema v1: `{version:1, enabled:true, applyRequiresExplicitCriteria:true, olderThanDays|max…}`. Mọi field không thuộc schema, version khác 1 hoặc giá trị âm/không phải số đều bị reject. CLI `--require-explicit-criteria` ép apply phải có tiêu chí trên command line/API dù policy file đặt cờ này thành false.
- Chỉ regular file nằm trực tiếp trong `.cai-backlog-evidence` mới có thể bị prune.
- Artifact đang được `backlog-progress.json` tham chiếu và artifact completion đã ghi trong `evidence-manifest.json` được bảo vệ.
- Apply bị từ chối fail-closed khi progress/manifest hỏng, referenced artifact thiếu hoặc hash không khớp, evidence dir/file là symlink, entry không phải regular file, hoặc đường dẫn thoát root.
- Apply ghi intent trước khi xóa và result sau khi xóa vào `evidence-retention-audit.jsonl` trong stateDir; retention manifest được ghi kèm trước prune.

### Dry-run

```bash
node m0.5/project-control/cai-supervisor.mjs evidence-retention \
  --root /home/user/linux-setup \
  --state-dir <stateDir> \
  --older-than-days 30
```

Không có `--apply` thì không file nào bị xóa. Output JSON gồm manifest phân loại theo `referenced`/`protected`/`completion_protected`, danh sách `candidates`, policy đã resolved (source/enabled/criteria), totals trước prune, mọi issues về missing/hash mismatch/symlink/containment và summary.

### Prune có chủ đích

Sau khi đã xem dry-run và chọn tiêu chí bằng quyết định vận hành riêng:

Ví dụ policy file trong stateDir (giá trị minh họa, không phải ngưỡng mặc định):

```json
{
  "version": 1,
  "enabled": true,
  "applyRequiresExplicitCriteria": true,
  "olderThanDays": 30,
  "maxUnreferencedBytes": 104857600,
  "maxEvidenceBytes": 1073741824
}
```

```bash
node m0.5/project-control/cai-supervisor.mjs evidence-retention \
  --root /home/user/linux-setup \
  --state-dir <stateDir> \
  --older-than-days 30 \
  --apply
```

Không có tiêu chí tường minh trên CLI/API thì lệnh trả `RETENTION_CRITERIA_REQUIRED`; có tiêu chí nhưng policy disabled trả `RETENTION_POLICY_DISABLED`. `maxEvidenceBytes` giới hạn tổng dung lượng mọi regular file trong evidence dir: candidates vẫn chỉ là file unreferenced, chọn oldest-first cho đến khi tổng sau prune không vượt cap nếu referenced bytes cho phép. Khi apply, từng candidate được revalidate ngay trước khi xóa: vẫn unreferenced, vẫn thỏa `olderThanMs`, vẫn regular file không symlink, vẫn nằm trong evidence dir thuộc root và SHA-256 vẫn khớp manifest đã audit. Audit intent/result ghi policy, criteria resolved và `totals_before`.

### Completion manifest

Khi một backlog item được chấp nhận là `COMPLETED`, supervisor ghi evidence vào `<stateDir>/evidence-manifest.json` trước khi lưu progress. Nếu ghi manifest thất bại, item chuyển sang `UNKNOWN` fail-closed thay vì COMPLETED. Manifest này bảo vệ completion evidence kể cả khi mảng evidence trong progress bị cắt bớt (hiện giữ tối đa 20 mục gần nhất/item).

## 2. Snapshot/checkpoint tương thích và stateDir mới

### Khi nào phải dùng stateDir mới

Dùng stateDir mới trống khi plan hiện tại bổ sung hoặc thay đổi handler params (`test_file`, `files`, `expected_hashes`) so với checkpoint/snapshot đã tồn tại, hoặc khi supervisor trả:

- `PLAN_CHANGED_AFTER_EXECUTION_BEGAN`
- `PLAN_CHANGED_UNSAFE`
- detail `PLAN_ITEM_MODIFIED`

Không sửa progress/snapshot cũ để ép fingerprint khớp. Snapshot trước WS47 không lưu handler params nên hệ thống không thể tự suy diễn phần thiếu; đó là chủ đích fail-closed.

### Quy trình stateDir mới

1. Dừng runner/backlog loop đang dùng stateDir cũ. Không spawn thêm tiến trình trên cùng stateDir.
2. Bảo toàn nguyên vẹn stateDir cũ: ghi hash của `backlog-plan.snapshot.json`, `backlog-progress.json` và file plan; không sửa trạng thái item.
3. Tạo một thư mục stateDir mới, trống (không copy progress/snapshot cũ).
4. Chạy cùng plan bằng stateDir mới. Chỉ làm vậy khi các item có thể chạy lại an toàn/idempotent hoặc đó là item/plan mới; stateDir mới không kế thừa `COMPLETED` cũ. Nếu plan chứa item đã hoàn thành có side effect không idempotent, dừng và xử lý bằng quyết định riêng, không dùng quy trình này để chạy lại mù quáng.
5. Kiểm tra `<stateDir-moi>/backlog-plan.snapshot.json` chứa đúng handler params; kiểm tra restart cùng stateDir không chạy lại item đã `COMPLETED`.
6. Lưu lại cặp stateDir cũ/mới và lý do tạo state mới trong hồ sơ vận hành. StateDir cũ giữ làm bằng chứng đối chiếu cho đến khi được lưu trữ theo quyết định riêng.

### Downgrade

Không tái sử dụng stateDir đã được tạo bởi code có handler params bằng supervisor trước WS47: code cũ bỏ qua params khi tính fingerprint/stableItem nên có thể không phát hiện thay đổi params. Khi downgrade, dùng stateDir mới hoặc khôi phục trọn bộ state backup thuộc đúng phiên bản đó.

## 3. Xử lý lỗi thường gặp

- `PROGRESS_CORRUPT` / `EVIDENCE_MANIFEST_CORRUPT`: dừng retention/prune; bảo toàn state, không sửa tay để bypass.
- `MISSING_REFERENCED_ARTIFACT` / `MISSING_COMPLETION_ARTIFACT` / `EVIDENCE_SHA256_MISMATCH`: integrity đã suy giảm; retention apply từ chối. Cần điều tra nguồn artifact, không xóa để che lỗi.
- `EVIDENCE_FILE_SYMLINK` / `EVIDENCE_DIR_SYMLINK` / `EVIDENCE_PATH_ESCAPE`: không prune thư mục đó cho đến khi cấu trúc path được sửa bởi thao tác vận hành riêng và kiểm tra lại bằng dry-run.
- `EVIDENCE_WRITE_FAILED` trong `node.test.file`: kết quả không được coi là pass có evidence; kiểm tra quyền ghi và containment của evidence dir.

## 4. Handler parameter validation và authorization audit context (WS553)

Áp dụng cho `test_file`, `files` và `expected_hashes` ở cả supervisor plan load/planner và direct `executeItem`:

- Mọi path parameter phải là đường dẫn POSIX tương đối theo workspace root đã canonicalize; absolute path, Windows drive, backslash/NUL, trailing slash hoặc segment `..` bị từ chối trước khi handler đọc file/test. Duplicate slash và `./` được chuẩn hóa.
- `files` (nếu có) phải là mảng không rỗng; trùng lặp sau canonicalize được loại bỏ.
- Khóa `expected_hashes` dùng cùng quy tắc root-relative; giá trị phải đúng 64 ký tự hex và được lowercase; khóa trùng sau canonicalize bị từ chối.
- Field giống handler parameter nhưng không thuộc schema đã biết (ví dụ `testFile`, `expectedHash`, `filesList`, `params`) bị từ chối thay vì âm thầm loại bỏ. Metadata không giống handler parameter ngoài schema vẫn được bỏ qua như trước để tương thích plan cũ.
- `hashes.verify` revalidate ở executor và kiểm tra `realpath` của từng file nằm trong root trước khi đọc/hash; symlink thoát root trả `PATH_ESCAPE`.
- Authorization request cho backlog item gồm `handler`, `handler_param_keys`, canonical `handler_params`, `test_file` nếu có, `files_count` nếu có và `expected_hashes_count` + fingerprint nếu có. Supervisor log `BACKLOG_ITEM_START`/`BACKLOG_ITEM_DENIED_AUTH` ghi handler và param keys.
- Canonicalization có thể làm thay đổi fingerprint của plan cũ dùng `./`, duplicate slash, duplicate files hoặc hash chữ hoa. Khi gặp `PLAN_ITEM_MODIFIED` sau nâng cấp, xử lý bằng stateDir mới theo §2; không sửa snapshot cũ để ép khớp.

## 5. Snapshot/fingerprint version contract (WS554)

- **v1 legacy:** `backlog-plan.snapshot.json` là mảng plan items; progress không có `fingerprint_version`. Code hiện hành vẫn đọc được để tương thích. Plan không params có fingerprint v1/v2 giống nhau.
- **v2 hiện hành:** snapshot là envelope `{version:2, snapshot_version:2, fingerprint_version:2, plan_fingerprint, updated_at, items}`; progress mang `fingerprint_version:2` và `snapshot_version:2`.
- Code hiện hành reject fail-closed `SNAPSHOT_VERSION_UNSUPPORTED` khi progress/snapshot khai báo version tương lai, reject `SNAPSHOT_PROGRESS_MISMATCH` khi envelope fingerprint khác progress fingerprint, và reject `SNAPSHOT_DOWNGRADE_SUSPECTED` khi progress v2 đi kèm snapshot legacy trong lúc plan có handler params.
- Code trước WS47 kỳ vọng snapshot là mảng. Với snapshot envelope v2 của plan có params, fingerprint tính theo kiểu cũ khác fingerprint đã lưu nên code cũ dừng ở `PLAN_CHANGED_AFTER_EXECUTION_BEGAN` trước khi gọi executor; đây là lớp bảo vệ downgrade. Với snapshot legacy array do chính code cũ tạo, code cũ vẫn strip params như đã chứng minh ở WS552 — vì vậy không dùng lại stateDir có params khi downgrade.
- Upgrade từ v1 param-less sang v2 được phép sau khi reconcile thành công: code ghi lại envelope v2. Upgrade từ state thiếu params sang plan có params bị chặn như mutation; dùng stateDir mới, không tự điền params và không sửa fingerprint cũ để ép khớp.
- Ghi snapshot thất bại ở startup/reload/replan trả `SNAPSHOT_WRITE_FAILED` fail-closed thay vì tiếp tục với snapshot/progress lệch nhau.
- WS559 continuity prevalidation: snapshot hiện hữu luôn được đọc và đối chiếu trước khi stamp fingerprint/dispatch, kể cả khi progress fingerprint khớp hoặc bị thiếu. Snapshot corrupt/missing (khi progress đã có fingerprint), envelope fingerprint khác progress, hoặc snapshot items không còn khớp ổn định với plan đều fail-closed và giữ nguyên checkpoint. Thay đổi handler params ở bất kỳ trạng thái nào (PENDING/CLAIMED/RUNNING/COMPLETED/FAILED/BLOCKED/UNKNOWN) không được tự động kế thừa attempts/evidence sang logic mới; muốn chạy logic mới phải dùng item ID mới trong state mới hoặc plan mới do operator xác định rõ.
- Backlog progress vocabulary hợp lệ gồm `PENDING`, `CLAIMED`, `RUNNING`, `COMPLETED`, `FAILED`, `BLOCKED`, `SKIPPED`, `FAILED_MAX_RETRIES`, `UNKNOWN`. Status thiếu/lạ/chữ thường, attempts không phải số nguyên không âm, evidence không phải mảng, hoặc item không phải object đều khiến progress bị coi là corrupt và dừng fail-closed trước executor.
- `CLAIMED` là in-flight: mặc định bị quarantine thành `BLOCKED` với blocker `CLAIMED_IN_FLIGHT_QUARANTINED`, không tăng attempts và không dispatch. Chỉ opt-in riêng `requeueClaimedOnStart:true` mới requeue CLAIMED thành `PENDING`; opt-in cũ `requeueRunningOnStart` chỉ áp dụng cho `RUNNING`.
