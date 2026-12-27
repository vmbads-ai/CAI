#!/usr/bin/env python3
"""WS836 harness do khay: StatusNotifierWatcher toi thieu.

libappindicator chi dang ky bieu tuong khay khi co watcher (tren GNOME,
tien ich AppIndicator/KStatusNotifierItem dong vai nay). File nay chi de
do giao thuc trong phien D-Bus cach ly + Xvfb, khong phai san pham,
khong chay trong phien do hoa that cua nguoi dung.
Dung: python3 status-notifier-watcher-measure.py <file-ghi-dang-ky>
"""
import sys

import gi
gi.require_version("Gio", "2.0")
from gi.repository import Gio, GLib  # noqa: E402

XML = (
    '<node><interface name="org.kde.StatusNotifierWatcher">'
    '<method name="RegisterStatusNotifierItem">'
    '<arg type="s" direction="in"/></method>'
    '<method name="RegisterStatusNotifierHost">'
    '<arg type="s" direction="in"/></method>'
    '<property name="RegisteredStatusNotifierItems" type="as" access="read"/>'
    '<property name="IsStatusNotifierHostRegistered" type="b" access="read"/>'
    '<property name="ProtocolVersion" type="i" access="read"/>'
    '<signal name="StatusNotifierItemRegistered"><arg type="s"/></signal>'
    '<signal name="StatusNotifierHostRegistered"/>'
    '</interface></node>'
)

items = []
out = open(sys.argv[1], "a", encoding="utf-8")


def on_method(conn, sender, path, iface, method, params, inv):
    arg = params.unpack()[0] if params and params.n_children() else ""
    out.write(f"{method} {sender} {arg}\n")
    out.flush()
    if method == "RegisterStatusNotifierItem":
        items.append(sender + str(arg))
    inv.return_value(None)


def on_get(conn, sender, path, iface, prop):
    if prop == "RegisteredStatusNotifierItems":
        return GLib.Variant("as", items)
    if prop == "IsStatusNotifierHostRegistered":
        return GLib.Variant("b", True)
    return GLib.Variant("i", 0)


def on_bus(conn, name):
    info = Gio.DBusNodeInfo.new_for_xml(XML)
    conn.register_object("/StatusNotifierWatcher", info.interfaces[0],
                         on_method, on_get, None)


Gio.bus_own_name(Gio.BusType.SESSION, "org.kde.StatusNotifierWatcher",
                 Gio.BusNameOwnerFlags.NONE, on_bus, None, None)
GLib.MainLoop().run()
