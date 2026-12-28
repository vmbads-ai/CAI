# WS1058 evidence (2026-12-29)

- Do lai: master rieng 85747f405, public ca848f81a, 0 PR mo, monitor chinh 200, PSS 57,5MB sau ~101 phut (muc tieu ranh <50MB chua dat).
- Cach ly HOME trong: vo net-only PSS 20,2MB; monitor day du nap trang/API PSS 38,6-39MB, sau don ranh 38,8MB. Chenh voi may that den tu du lieu/cache that + phan manh heap.
- Tim thay: storyImportJobs giu job da ket thuc mai mai kem result (chu sach toi 1,5 trieu ky tu + anh bia), khong nam trong danh sach don ranh WS1055/1057. Meta tren dia da luu ket qua, status tu doc meta khi job khong con trong RAM.
- Sua: trimMonitorMemory bo job state != running (dem storyJobsPruned), giu job dang chay; don ranh lap lai moi chu ky thay vi mot lan de GC tra dan trang nho.
- Chua tuyen bo PSS may that <50MB: can do lai sau khi monitor chinh chay ban moi qua mot dem ranh.
