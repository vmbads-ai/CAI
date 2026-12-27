#!/usr/bin/env python3
"""WS861: hop nhap key CAI hien len trong phien dang nhap cua Ethan.

Chay duoi user cua Ethan (tu khoi dong khi dang nhap, cai mot lan bang
install-cai-key-agent.sh). Canh file yeu cau .cai-agy-bridge/key-request*.json;
co yeu cau thi bat mot form an chu (yad, du phong zenity) de Ethan dan
mot hoac nhieu key cung luc.
Key ghi thang vao file <provider>.env quyen 600, cap ACL doc cho muse-cai
de CAI dung duoc, khong in/log/gui key di dau. Ket qua chi ghi trang thai.
Huy/het han thi xoa yeu cau, khong ghi gi.
"""
import json
import os
import re
import shutil
import subprocess
import sys
import time

ROOT = os.environ.get("CAI_ROOT") or os.path.abspath(
    os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
DIR = os.environ.get("CAI_KEY_DIR") or os.path.join(ROOT, ".cai-agy-bridge")
REQUEST = os.path.join(DIR, "key-request.json")
MULTI_REQUEST = os.path.join(DIR, "key-request-multi.json")
MAX_PROVIDERS = 20
RESULT = os.path.join(DIR, "key-result.json")
LOCK = os.path.join(DIR, ".key-agent.lock")
POLL_SECONDS = 1.0
PROVIDER_RE = re.compile(r"^[a-z0-9][a-z0-9-]{1,31}$")
ENV_VAR_RE = re.compile(r"^[A-Z][A-Z0-9_]{2,63}$")
ENV_FILE_RE = re.compile(r"^[a-z0-9][a-z0-9-]{1,31}\.env$")


def write_atomic(path, content, mode=0o600):
    tmp = "%s.tmp-%d" % (path, os.getpid())
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, mode)
    try:
        os.write(fd, content.encode("utf-8"))
    finally:
        os.close(fd)
    os.replace(tmp, path)
    os.chmod(path, mode)


def _valid_spec(spec):
    return (
        isinstance(spec, dict)
        and PROVIDER_RE.match(str(spec.get("provider", "")))
        and ENV_VAR_RE.match(str(spec.get("envVar", "")))
        and ENV_FILE_RE.match(str(spec.get("envFile", "")))
    )


def read_request():
    now_ms = int(time.time() * 1000)
    for request_path in (MULTI_REQUEST, REQUEST):
        try:
            with open(request_path, encoding="utf-8") as fh:
                req = json.load(fh)
        except Exception:
            continue
        try:
            providers = req.get("providers") if isinstance(req.get("providers"), list) else [req]
            valid = (
                re.fullmatch(r"[a-f0-9]{32}", str(req.get("id", "")))
                and 1 <= len(providers) <= MAX_PROVIDERS
                and all(_valid_spec(spec) for spec in providers)
                and len({spec["provider"] for spec in providers}) == len(providers)
                and len({spec["envVar"] for spec in providers}) == len(providers)
                and len({spec["envFile"] for spec in providers}) == len(providers)
                and int(req.get("expiresAt", 0)) > now_ms
            )
        except Exception:
            valid = False
        if not valid:
            try:
                os.unlink(request_path)
            except OSError:
                pass
            continue
        normalized = []
        for spec in providers:
            normalized.append({
                "provider": spec["provider"],
                "label": str(spec.get("label") or spec["provider"])[:80],
                "envVar": spec["envVar"],
                "envFile": spec["envFile"],
            })
        return {"id": req["id"], "providers": normalized}
    return None


def finish(req, status, provider_results=None):
    for request_path in (REQUEST, MULTI_REQUEST):
        try:
            os.unlink(request_path)
        except OSError:
            pass
    if provider_results is None:
        provider_results = [
            {"provider": spec["provider"], "status": status}
            for spec in req["providers"]
        ]
    # WS863: ket qua 660 de muse-cai doc duoc (600 dat ACL mask rong).
    write_atomic(RESULT, json.dumps({
        "id": req["id"],
        "provider": req["providers"][0]["provider"],
        "providers": provider_results,
        "status": status,
        "at": int(time.time() * 1000)}) + "\n", 0o660)


def prompt_keys(providers):
    """Mot form nhieu o an chu. Tra dict provider->key, hoac None neu huy.

    O trong duoc giu nguyen de handle() bo qua. Dung ky tu phan cach hiem
    de key chua dau | khong lam lech cot.
    """
    separator = "\x1f"
    labels = ", ".join(spec["label"] for spec in providers)
    text = ("CAI cần %d key: %s.\n"
            "Dán mỗi key vào đúng ô của nó rồi bấm Lưu một lần. "
            "Ô nào chưa có key thì để trống.\n"
            "Key chỉ lưu trên máy này, không gửi đi đâu."
            % (len(providers), labels))
    yad = shutil.which("yad")
    if yad:
        if len(providers) == 1:
            args = [yad, "--entry", "--hide-text", "--title=CAI — Nhập key",
                    "--text=" + text, "--entry-label=Key:"]
        else:
            args = [yad, "--form", "--title=CAI — Nhập nhiều key",
                    "--text=" + text, "--separator=" + separator]
            for spec in providers:
                # Dau hai cham trong label bi yad hieu la kieu truong.
                field_label = spec["label"].replace(":", " -")
                args.append("--field=%s:H" % field_label)
        args += ["--button=Lưu:0", "--button=Bỏ qua:1",
                 "--width=620", "--center", "--on-top"]
        proc = subprocess.run(args, capture_output=True, text=True, timeout=900)
        if proc.returncode != 0:
            return None
        values = proc.stdout.rstrip("\r\n").split(separator)
        if len(providers) == 1:
            values = [proc.stdout.strip()]
        if len(values) < len(providers):
            values += [""] * (len(providers) - len(values))
        return {spec["provider"]: values[i].strip()
                for i, spec in enumerate(providers)}
    zenity = shutil.which("zenity")
    if zenity:
        if len(providers) == 1:
            proc = subprocess.run(
                [zenity, "--password",
                 "--title=CAI — Nhập key %s" % providers[0]["label"]],
                capture_output=True, text=True, timeout=900)
            if proc.returncode != 0:
                return None
            return {providers[0]["provider"]: proc.stdout.strip()}
        args = [zenity, "--forms", "--title=CAI — Nhập nhiều key",
                "--text=" + text, "--separator=" + separator]
        for spec in providers:
            args.append("--add-password=%s" % spec["label"])
        proc = subprocess.run(args, capture_output=True, text=True, timeout=900)
        if proc.returncode != 0:
            return None
        values = proc.stdout.rstrip("\r\n").split(separator)
        if len(values) < len(providers):
            values += [""] * (len(providers) - len(values))
        return {spec["provider"]: values[i].strip()
                for i, spec in enumerate(providers)}
    return None


def handle(req):
    try:
        keys = prompt_keys(req["providers"])
    except Exception:
        keys = None
    if keys is None:
        finish(req, "cancelled")
        return
    entries = [(spec, str(keys.get(spec["provider"], "")).strip())
               for spec in req["providers"]]
    if any(len(key) > 4096 or any(c in key for c in "\r\n\0")
           for _spec, key in entries):
        finish(req, "cancelled")
        return
    filled = [(spec, key) for spec, key in entries if key]
    if not filled:
        finish(req, "cancelled")
        return
    setfacl = shutil.which("setfacl")
    for spec, key in filled:
        quoted = "'" + key.replace("'", "'\\''") + "'"
        env_path = os.path.join(DIR, spec["envFile"])
        write_atomic(env_path, "%s=%s\n" % (spec["envVar"], quoted), 0o600)
        if setfacl:
            subprocess.run([setfacl, "-m", "u:muse-cai:r", env_path],
                           capture_output=True, timeout=10)
    keys = None
    # WS1001: agent chay phien Ethan, ghi file env 600 + ACL cho muse-cai
    # doc (kho khoa he dieu hanh la cua rieng tung user, muse-cai khong
    # doc duoc kho cua Ethan) nen noi luu o day la file-0600, ghi ro.
    provider_results = [
        {"provider": spec["provider"],
         "status": "saved" if key else "skipped",
         **({"backend": "file-0600"} if key else {})}
        for spec, key in entries
    ]
    finish(req, "saved", provider_results)


def main():
    os.makedirs(DIR, exist_ok=True)
    # Mot agent duy nhat: khoa bang file, agent cu chet thi khoa cu bi thay.
    try:
        fd = os.open(LOCK, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        os.write(fd, str(os.getpid()).encode())
        os.close(fd)
    except FileExistsError:
        try:
            with open(LOCK, encoding="utf-8") as fh:
                pid = int(fh.read().strip() or "0")
            os.kill(pid, 0)
            return 0  # agent khac dang chay
        except Exception:
            try:
                os.unlink(LOCK)
            except OSError:
                pass
            return main()
    try:
        while True:
            req = read_request()
            if req:
                handle(req)
            time.sleep(POLL_SECONDS)
    except KeyboardInterrupt:
        return 0
    finally:
        try:
            os.unlink(LOCK)
        except OSError:
            pass


if __name__ == "__main__":
    raise SystemExit(main())
