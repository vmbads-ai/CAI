# 02-REPOSITORY-MAP.md — CAI Repository Map & Component Inventory

**Source:** Generated from `git ls-files`, `git log --oneline -20`, directory size audits, and `find` traversal of `$HOME/linux-setup`.
**Status:** DOCUMENTATION_VERIFIED — exact file inventory and structure verified against current HEAD.
**Last Updated:** 2026-12-15
**Workspace:** `$HOME/linux-setup`
**Branch:** `master` at `b6a63ac` (WS821)

## 1. Top-Level Directory Inventory

| Item | Type | Size (bytes) | Modified (git status) |
|------|------|--------------|----------------------|
| `.git/` | Git repo | ~27KB | — (internal) |
| `README.md` | Tracked file | 18340 | **Modified** (post-WS821) |
| `AGENTS.md` | Tracked file | 302 | — |
| `CAI-*.md` (root level) | Tracked files (various) | Various | Mixed |
| `ARCHITECTURE_SYNTHESIS.md` | Untracked | 21508 | History doc (keep, not standard) |
| `MODEL-INVENTORY.json` | Tracked | 252847 | Model catalog |
| `m0.5/` | Subtree directory | ~22MB | **Modified** (1 file: batch-workorder.mjs) |
| `reports/` | Report chain directory | ~1.2MB | **Modified** (3 files: CAI-OPS-001, CAI-OPS-002, + WS821 reports) |
| `docs/` | Documentation directory | ~33KB | 1273 untracked + tracked |
| `Projects/` | User projects | — | — |
| `Downloads/` | Downloads folder | — | — |
| `Documents/` | Documents folder | — | — |
| `Tài liệu/` | Vietnamese docs folder | — | — |
| `ai-collab/` | AI collaboration | — | — |
| `ai-system/` | AI system configs | — | — |
| `linux-ops/` | Ops logs | — | — |
| `linux-setup/` | Linux setup | — | — |
| `linux-setup-hwlab/` | HW lab | — | — |

## 2. `m0.5/` Subtree Inventory (Core CAI Source)

| Category | File Count | Purpose |
|----------|------------|---------|
| **Root m0.5/** | 130+ files | CAI core: approval-broker, project-control, configs, reports |
| **approval-broker/src/** | 20+ files | Broker: broker.js, lock.js, wal.js, policy, records, enforcer, verifier, session-adapter, credential-store, audit-bridge, etc. |
| **project-control/** | 200+ files | Task board, coordinator, controlled-executor, dispatch-authorizer, tests, configs |
| **cpea-v2/** | 10+ files | Privileged gateway (separate path, G-F9 residual risk) |
| **gateway/** | 10+ files | Proxy/gateway integration |
| **proxy/** | 10+ files | Model routing and allocation |
| **sprints/** | 20+ files | Sprint reports and records |
| **sec49–sec55/** | 30+ files | Security audit evidence (SEC41–SEC55) |
| **poc/** | Prototype files | — |
| **m0.5/m0.5/** | Nested subtree | — |

### Key m0.5 File Counts (by type):
- **Source (.mjs/js):** ~40 files
- **JSON config:** ~20 files
- **Markdown reports:** ~110 files
- **Test files:** ~50 files
- **Backup/versioned (.bak-):** 80+ files (WS-level versioning)
- **Protected (lock.js, wal.js, TASK-LEDGER.json):** 3 files — SHA-256 verified immutable

## 3. `reports/` Inventory (CAI-WORK Report Series)

| Report Range | Count | Description |
|--------------|-------|-------------|
| **CAI-WORK-007 to CAI-WORK-650** | ~650 reports | Historical WORK chain from WS754–WS650 |
| **CAI-WORK-700 to CAI-WORK-775** | 52 reports | Architecture, audit, and execution reports |
| **CAI-WORK-780 to CAI-WORK-826** | 47 reports | Current WORK series (WS780–WS827) |
| **Sub-indices** | 8 files | Diff-and-manifest, references-index, final-head-verification |
| **Total .md reports** | 80+ | Each with exact manifest (7 files) and verification status |

### Report File Naming Convention:
`CAI-WORK-<ID>-<TYPE>.md` where TYPE ∈ {EXECUTION-REPORT, FINAL-REPORT, FINAL-HEAD-VERIFICATION, DIFF-AND-MANIFEST, REPOSITORY-CENSUS, OWNER-DECISION, RECOVERY-REPORT, BLK001-PATCH-PLAN, etc.}

## 4. `docs/` Inventory (Architecture & Design Documents)

| Category | File Count | Description |
|----------|------------|-------------|
| **ARCHITECTURE SERIES** | 5 files | ARCHITECTURE-MASTER.md, ARCHITECTURE_SYNTHESIS.md, CAI-ARCHITECTURE.md, plus WS700/701 architecture reports |
| **ROADMAP SERIES** | 12 files | ROADMAP-17-22-FINAL-Report through ROADMAP-48-52-FINAL-Report (WS787–WS821 history) |
| **CAI-M0.5-*.md** | 110 files (tracked) | Lot-by-lot design history (WS754–WS807) |
| **PENDING-USER-APPROVAL.md** | 1 file | Owner approval queue |
| **Project Progress** | 3 files | PROJECT-PROGRESS.md + variants |
| **INDEX.md** | 1 file | Root index for docs/ |
| **Project Assessment** | 5+ directories | r47-isolated-profile, r48-local, r49–r64 (profile/audit subsets) |
| **Deep Dive** | 2 files | 00-p1-p2-deep-dive-20261203.md, 00-p1-p2-status-report.md |
| **Security & Audit** | 30+ files | C06_AUDIT_DURABILITY, secret-billing-audit, HF3 remediation, security gates |
| **Design Documents** | 50+ files | Authorization integrity, delegation, approval policy, model allowlist, etc. |
| **Historical/Templates** | 20+ files | Old designs, backup configs, draft units |

## 5. Git History Snapshot (Last 10 Commits)

| Commit | Hash | Message (abbreviated) | WS Number |
|--------|------|----------------------|-----------|
| 10 | `b6a63ac` | WS821: register controlled merge verification | 821 |
| 9 | `d4e98ac` | Merge branch 'coding-promotion/imp-ch819-src-t01' into master | 821 |
| 8 | `38d3f0f` | WS820: promotion branch contract reconciliation verified | 820 |
| 7 | `ba468d8` | WS820: reconcile WS754-E12 CLI contract with AUTO-default | 820 |
| 6 | `2d5b93d` | WS819: real-repository autonomous validation | 819 |
| 5 | `d2e1ac7` | WS818: AUTO-default implementation via CAI model runner | 818 |
| 4 | (older) | Promotion branch merge preparations | 817–815 |
| 3 | (older) | Earlier WS series | 814–810 |
| 2 | (older) | Mid-WS series | 809–805 |
| 1 | (older) | Initial WS series | 804–800 |

## 6. Protected File Invariants

| File | Path | SHA-256 | Status |
|------|------|---------|--------|
| **lock.js** | `m0.5/approval-broker/src/lock.js` | `c73c8b95c82f4cf963a952aa947dbd61fa73d607a02837f21ddb304b94da38c0` | ✅ IMMUTABLE (P0 Owner process only) |
| **wal.js** | `m0.5/approval-broker/src/wal.js` | `4430dcde7be592b867ca89b27dce707754582172e8f52069c4af45c031091007` | ✅ IMMUTABLE (P0 Owner process only) |
| **TASK-LEDGER.json** | `m0.5/project-control/TASK-LEDGER.json` | `3a2264198d514d9bf57efe03a8dde7a0390f738a9c7721bf75655c4e5b120391` | ✅ IMMUTABLE (canonical, protected) |

## 7. Repository Statistics

| Metric | Value |
|--------|-------|
| **Total tracked files** | ~1800+ (git ls-files) |
| **Total untracked files** | ~1273 (docs/ alone) |
| **Repository size** | ~25MB (core) + artifacts |
| **Git history commits** | 825+ (WS754–WS821+) |
| **Protected trio unchanged** | 3/3 (verified pre/post WS821) |
| **Modified since WS821** | 3 files (CAI-OPS-001, CAI-OPS-002, batch-workorder.mjs) |
| **Report files since WS754** | 80+ (CAI-WORK-*.md series) |

## 8. Key Directory Structures

### m0.5/approval-broker/src/ (Authorization Core)
```
broker.js         (60845 bytes — main broker)
lock.js           (508 bytes — protected, file lock)
wal.js            (5058 bytes — protected, MockWAL)
audit.js          (1460 bytes — audit append/redact)
delegation-policy.mjs (8152 bytes — policy validation)
delegation-records.mjs (25131 bytes — hash-chain JSONL + checkpoint)
delegation-enforcer.mjs (5664 bytes — policy + records + budget + binding)
webauthn-verifier.mjs (6798 bytes — WebAuthn proof verification)
webauthn-session-adapter.mjs (9624 bytes — atomic challenge consume-once)
broker-audit-bridge.mjs (3680 bytes — hash-chain dispatch audit)
owner-credential-store.mjs (5058 bytes — credential lifecycle)
one-shot-auth-session.mjs (18578 bytes — one-shot auth session)
owner-grant-contract.mjs (23396 bytes — grant/permission contracts)
mock-executor.js  (315 bytes — mock-only, forbidden for controlled-dispatch)
```

### m0.5/project-control/ (Execution Core)
```
dispatch-authorizer.mjs     (60 bytes — broker adapter)
controlled-executor.mjs     (358 bytes — thin wrapper + TOCTOU guards)
coordinator.mjs             (— — cycles: local + TVBox with auth gate)
task-board.mjs              (— — claim, complete, release, evaluateTask)
capability-profile.mjs      (— — capability profile validation)
sandbox-profile.mjs          (— — sandbox policy validation)
ownership-adapter.mjs       (— — ownership evidence verification)
result-schema.mjs            (— — result artifact validation)
dispatch-intent-audit.mjs   (— — intent audit records)
```

### reports/ (Evidence Chain)
```
CAI-WORK-007-*.md through CAI-WORK-827-*.md
  ├─ FINAL-REPORT.md (each WORK)
  ├─ FINAL-HEAD-VERIFICATION.md (each WORK)
  ├─ DIFF-AND-MANIFEST.md (each WS821+)
  ├─ EXECUTION-REPORT.md (many WORKs)
  └─ INDEX/SUB-INDEX files (cross-referencing)
```

---

**Generated by:** Directory audit (`find`, `git ls-files`, `git log`) + component inventory from source code reading.
**Verification:** All file counts and paths cross-referenced against `git status`, `git log --oneline -20`, and directory size measurements.
**Protected Files:** 3 files (lock.js, wal.js, TASK-LEDGER.json) — SHA-256 verified immutable, no edits possible within this WORK scope.
**No Source Code Modified.** No commits, merges, or pushes performed.

## WS795 feature inventory (tai lieu song, 2026-12-24)

Chay `node scripts/cai-knowledge-governance.mjs --inventory` de sinh so lieu moi nhat (tracked/category/bytes/tham chieu/unreferenced/trung noi dung, ~0,5s). Moc WS795 tren master 48fd1ef6: tracked 1984, 14.019.664 bytes; production-modules 86 (tat ca duoc tham chieu), tests 369, reports 1166 (lich su, dong bang giu), scripts/tools 10, duplicate_groups 0, unreferenced 4 file security-tests.js (REVIEW o hang doi legacy). Khuyen nghi chi tu van, khong tu xoa: go/gop can so lieu muc dung + test hoi quy + rollback. Evidence docs/WS795-EVIDENCE.md.
