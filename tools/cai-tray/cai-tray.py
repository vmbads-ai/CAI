#!/usr/bin/env python3
"""WS836: bieu tuong khay he thong CAI tren Linux (StatusNotifier/AppIndicator).

Bam bieu tuong -> menu "Mo CAI" mo trang Bat dau tren chinh may nay
(http://127.0.0.1:49380/bat-dau). Khong doc trang/cookie, khong gui mang,
khong luu du lieu. GNOME khong co khay goc: can tien ich AppIndicator/
KStatusNotifierItem thi bieu tuong moi hien; khong co thi dung bieu tuong
ung dung, nut noi E CAI va phim tat Ctrl+Alt+C.

Chay thu:  python3 tools/cai-tray/cai-tray.py
Thoat:     menu "Thoat" tren bieu tuong khay.
"""
import os
import subprocess
import sys

START_URL = os.environ.get("CAI_START_URL", "http://127.0.0.1:49380/bat-dau")
if not START_URL.startswith("http://127.0.0.1:"):
    print("CAI khay: chi mo dia chi tren chinh may nay (127.0.0.1).", file=sys.stderr)
    raise SystemExit(2)


def icon_path():
    env = os.environ.get("CAI_TRAY_ICON")
    if env and os.path.exists(env):
        return env
    here = os.path.dirname(os.path.abspath(__file__))
    cand = os.path.join(here, "..", "cai-browser-extension", "icon128.png")
    return cand if os.path.exists(cand) else "utilities-terminal"


def open_cai(_item=None):
    subprocess.Popen(["xdg-open", START_URL],
                     stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def main():
    try:
        import gi
        gi.require_version("Gtk", "3.0")
        gi.require_version("AppIndicator3", "0.1")
        from gi.repository import AppIndicator3, Gtk
    except Exception:
        print("Máy này chưa có thư viện khay hệ thống (AppIndicator). "
              "Bạn vẫn gọi CAI bằng biểu tượng ứng dụng, nút nổi Ê CAI "
              "hoặc phím tắt Ctrl+Alt+C.", file=sys.stderr)
        return 2

    indicator = AppIndicator3.Indicator.new(
        "cai-tray", icon_path(),
        AppIndicator3.IndicatorCategory.APPLICATION_STATUS)
    indicator.set_status(AppIndicator3.IndicatorStatus.ACTIVE)
    indicator.set_title("CAI — Gọi trợ lý")

    menu = Gtk.Menu()
    open_item = Gtk.MenuItem(label="Mở CAI")
    open_item.connect("activate", open_cai)
    menu.append(open_item)
    hint = Gtk.MenuItem(label="Phím tắt: Ctrl+Alt+C")
    hint.set_sensitive(False)
    menu.append(hint)
    quit_item = Gtk.MenuItem(label="Thoát biểu tượng khay")
    quit_item.connect("activate", lambda _i: Gtk.main_quit())
    menu.append(quit_item)
    menu.show_all()
    indicator.set_menu(menu)
    if os.environ.get("CAI_TRAY_READY_FILE"):
        with open(os.environ["CAI_TRAY_READY_FILE"], "w", encoding="utf-8") as fh:
            fh.write("ready\n")
    Gtk.main()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
