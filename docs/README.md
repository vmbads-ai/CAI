# CAI M0.5 docs

- `docs/STRUCTURE.md` — đề xuất cấu trúc gọn gàng (không move/delete; không sửa historical). 
- `docs/INDEX.md` — danh mục read-only. 
- `docs/LOCAL-MVP-HANDOFF.md` — cách chạy/kiểm thử Local MVP offline (WS572). 

## Project locations
- `docs/` — báo cáo/phiên bản CAI M0.5. 
- `m0.5/docs/` — tài liệu thiết kế M0.5 (`09-approval-broker-design.md`, `00-index.md`, `r54/r55/r56/r60`,...). 
- `m0.5/project-control/` — `CAI-M0.5-AUTONOMOUS-PROJECT-COMPLETION-WORKLIST.md`, `ACCEPTANCE-MATRIX.md`, `DEPENDENCY-GRAPH.md`, `P0-*`, `BLOCKERS.md`, `TASK-LEDGER.json`,... 
- `m0.5/CAI-*`, `m0.5/CAI-BLOCKER-REGISTER.md`. 
- `m0.5/approval-broker/src/lock.js` + `wal.js` + `m0.5/project-control/TASK-LEDGER.json` — **protected**. 
- scratch `/tmp/opencode/...` — not repo. 

## Rào chắn
No edit `lock.js`/`wal.js`/`TASK-LEDGER`; no delete/move historical; no new engine; no unlocking; no `PASS_VERIFIED` giả; no secret. 
