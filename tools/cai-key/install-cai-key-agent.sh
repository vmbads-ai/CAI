#!/bin/sh
# WS861: cai mot lan duy nhat. Sau do, khi CAI can key, o nhap tu hien len
# trong phien dang nhap cua ban; khong phai chay script nao nua.
# Cai: muc tu khoi dong ~/.config/autostart/cai-key-agent.desktop + chay ngay.
set -eu
ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/../.." && pwd)
AGENT="$ROOT/tools/cai-key/cai-key-agent.py"
AUTOSTART_DIR="$HOME/.config/autostart"
mkdir -p "$AUTOSTART_DIR"
cat > "$AUTOSTART_DIR/cai-key-agent.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=CAI — Hộp nhập key
Comment=Khi CAI cần key, hộp nhập hiện lên để bạn dán, key chỉ lưu trên máy này
Exec=/usr/bin/python3 $AGENT
Path=$ROOT
Icon=dialog-password
Terminal=false
Categories=Utility;
X-GNOME-Autostart-enabled=true
X-CAI-KeyAgent=opt-in;revocable
EOF
# Chay ngay neu chua chay (agent tu khoa mot ban duy nhat).
nohup /usr/bin/python3 "$AGENT" >/dev/null 2>&1 &
sleep 1
echo "Da cai xong. Tu nay CAI can key thi o nhap tu hien len de ban dan."
echo "Muốn tắt: xóa $AUTOSTART_DIR/cai-key-agent.desktop rồi đăng nhập lại."
