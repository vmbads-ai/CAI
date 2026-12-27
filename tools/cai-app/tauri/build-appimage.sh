#!/bin/bash
# WS928: dung vo app CAI (Tauri 2) + dong goi AppImage bam la mo.
# Dung: bash tools/cai-app/tauri/build-appimage.sh [duong-dan-AppImage-ra]
# Mac dinh ra <repo>/CAI-x86_64.AppImage. AppImage dung WebKitGTK cua
# he thong (webkit2gtk-4.1), khong nhung trinh duyet rieng.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/../../.." && pwd)"
OUT="${1:-$ROOT/CAI-x86_64.AppImage}"
BIN="$HERE/src-tauri/target/release/cai"
APPDIR="$HERE/src-tauri/target/appimage/AppDir"

# appimagetool chinh thuc (AppImage/appimagetool), ghim hash: lech la dung.
APPIMAGETOOL_URL="https://github.com/AppImage/appimagetool/releases/download/continuous/appimagetool-x86_64.AppImage"
APPIMAGETOOL_SHA256="e8c1169c4af66c3184d7ee110713d4be04befe671fa358e2c1591ee840553b03"

echo "Dang bien dich vo CAI (lan dau hoi lau)..."
cargo build --release --manifest-path "$HERE/src-tauri/Cargo.toml"
test -x "$BIN"

rm -rf "$APPDIR"
mkdir -p "$APPDIR/usr/bin" \
  "$APPDIR/usr/share/applications" \
  "$APPDIR/usr/share/icons/hicolor/128x128/apps"
cp "$BIN" "$APPDIR/usr/bin/cai"
for size in 16 32 48 128; do
  dir="$APPDIR/usr/share/icons/hicolor/${size}x${size}/apps"
  mkdir -p "$dir"
  cp "$ROOT/tools/cai-browser-extension/icon${size}.png" "$dir/cai.png"
done
mkdir -p "$APPDIR/usr/share/icons/hicolor/scalable/apps"
cp "$ROOT/docs/user/images/cai-logo.svg" \
  "$APPDIR/usr/share/icons/hicolor/scalable/apps/cai.svg" 2>/dev/null || true
cp "$APPDIR/usr/share/icons/hicolor/128x128/apps/cai.png" "$APPDIR/cai.png"
ln -s cai.png "$APPDIR/.DirIcon"
cat > "$APPDIR/ai.vmbads.cai.desktop" <<'DESKTOP'
[Desktop Entry]
Type=Application
Name=CAI
Comment=Trợ lý làm việc trên máy này — mở lên là dùng
Exec=cai
Icon=cai
Terminal=false
Categories=Utility;
StartupNotify=true
StartupWMClass=ai.vmbads.cai
DESKTOP
cp "$APPDIR/ai.vmbads.cai.desktop" "$APPDIR/usr/share/applications/ai.vmbads.cai.desktop"
cat > "$APPDIR/AppRun" <<'APPRUN'
#!/bin/sh
HERE="$(dirname "$(readlink -f "$0")")"
exec "$HERE/usr/bin/cai" "$@"
APPRUN
chmod +x "$APPDIR/AppRun" "$APPDIR/usr/bin/cai"

TOOL="$(command -v appimagetool || true)"
if [ -z "$TOOL" ]; then
  CACHE="${XDG_CACHE_HOME:-$HOME/.cache}/cai"
  TOOL="$CACHE/appimagetool-x86_64.AppImage"
  if [ ! -x "$TOOL" ]; then
    mkdir -p "$CACHE"
    echo "Dang tai cong cu dong goi chinh thuc..."
    curl -fL --retry 3 -o "$TOOL.tmp" "$APPIMAGETOOL_URL"
    mv "$TOOL.tmp" "$TOOL"
    chmod +x "$TOOL"
  fi
  echo "$APPIMAGETOOL_SHA256  $TOOL" | sha256sum -c - >/dev/null || {
    echo "Cong cu dong goi khong khop hash da ghim, dung lai de kiem tra." >&2
    exit 1
  }
fi

echo "Dang dong goi AppImage..."
ARCH=x86_64 "$TOOL" --appimage-extract-and-run "$APPDIR" "$OUT"
chmod +x "$OUT"
echo "Xong: $OUT"
echo "Bam dup vao file nay la mo CAI. Cai bieu tuong vao danh sach ung dung:"
echo "  bash tools/cai-app/tauri/install-shell.sh"
