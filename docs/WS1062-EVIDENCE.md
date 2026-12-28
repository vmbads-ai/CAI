# WS1062 evidence (2026-12-29)

- Dung that lai sau WS1060 tren monitor chinh: mo cua so sach lon that
  12.591.682 ky tu khong sap nua (heap 64MB) nhung >60s timeout; PSS
  47.129 -> 91.224kB, CPU monitor +723 ticks. Nguyen nhan: quet lai ca
  cuon 143.520 doan moi lan mo duoi CPUQuota 10%.
- Sua: da co muc luc luu + tong doan da biet thi dung phan tich ngay khi
  du cua so dang doc (stoppedEarly), giu hash/tong/muc luc da luu.
  Tim kiem trong sach van quet du.
