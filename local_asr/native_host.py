# -*- coding: utf-8 -*-
"""
Chrome Native Messaging Host for 都到碗里来
- 使用 pythonw.exe + CREATE_NO_WINDOW 静默在后台启动 server.py（无黑框窗口）
- 注意：不要往 stdout 打印任何非协议文本！
"""

import json
import os
import struct
import subprocess
import sys
import urllib.request
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent
SERVER_PY = BASE_DIR / "server.py"
VENV_PYTHONW = BASE_DIR / ".venv" / "Scripts" / "pythonw.exe"
VENV_PYTHON = BASE_DIR / ".venv" / "Scripts" / "python.exe"
LOG_FILE = BASE_DIR / "server.log"
HEALTH_URL = "http://127.0.0.1:18765/health"


def read_message():
    raw_len = sys.stdin.buffer.read(4)
    if len(raw_len) < 4:
        return None
    msg_len = struct.unpack("<I", raw_len)[0]
    raw_msg = sys.stdin.buffer.read(msg_len)
    return json.loads(raw_msg.decode("utf-8"))


def send_message(payload: dict):
    encoded = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    sys.stdout.buffer.write(struct.pack("<I", len(encoded)))
    sys.stdout.buffer.write(encoded)
    sys.stdout.buffer.flush()


def is_server_running() -> bool:
    try:
        with urllib.request.urlopen(HEALTH_URL, timeout=1.0) as resp:
            return resp.status == 200
    except Exception:
        return False


def start_server_detached():
    if VENV_PYTHONW.exists():
        py_exe = str(VENV_PYTHONW)
    elif VENV_PYTHON.exists():
        py_exe = str(VENV_PYTHON)
    else:
        py_exe = sys.executable

    flags = 0
    startupinfo = None
    if os.name == "nt":
        flags = (
            getattr(subprocess, "DETACHED_PROCESS", 0x00000008)
            | getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0x00000200)
            | getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000)
        )
        startupinfo = subprocess.STARTUPINFO()
        startupinfo.dwFlags |= subprocess.STARTF_USESHOWWINDOW
        startupinfo.wShowWindow = 0  # SW_HIDE

    log_fp = open(LOG_FILE, "ab")
    subprocess.Popen(
        [py_exe, str(SERVER_PY)],
        cwd=str(BASE_DIR),
        stdin=subprocess.DEVNULL,
        stdout=log_fp,
        stderr=log_fp,
        creationflags=flags,
        startupinfo=startupinfo,
        close_fds=True,
    )


def main():
    msg = read_message()
    if msg is None:
        return
    if msg.get("action") in ("watchLibrary","watchAppend","upgradeDiscussion"):
        try:
            from pulse_store import handle
            send_message(handle(msg))
        except Exception as exc:
            send_message({"ok":False,"error":"评论监测服务异常（"+type(exc).__name__+"）"})
        return
    if msg.get("action") in {"board","desktop","enqueue","cancel","retry","home"}:
        try:
            from task_center import dispatch
            send_message(dispatch(msg))
        except Exception as exc:
            send_message({"ok":False,"error":"本机任务中心异常（"+type(exc).__name__+"）"})
        return
    if msg.get("action") == "vaultStatus":
        try:
            from archive_vault import VAULT
            ready = VAULT.is_dir() and not VAULT.is_junction() and not VAULT.is_symlink()
            send_message({"ok": ready, "vault": VAULT.name, "package": True})
        except Exception:
            send_message({"ok": False})
        return
    if msg.get("action") in ("package", "exportFile"):
        try:
            from work_package import package, export_file
            result = package(msg["item"]) if msg["action"] == "package" else export_file(msg)
            send_message(result)
        except Exception as exc:
            send_message({"ok": False, "error": "本地写入失败，请检查目录和权限（"+type(exc).__name__+"）"})
        return
    if msg.get("action") == "archive":
        try:
            from archive_vault import archive
            send_message(archive(msg["item"]))
        except Exception as exc:
            send_message({"ok": False, "error": "归档失败，请检查库路径和写入权限（" + type(exc).__name__ + "）"})
        return
    if msg.get("action") == "start":
        try:
            if not is_server_running():
                start_server_detached()
            send_message({"ok": True, "alreadyRunning": is_server_running()})
        except Exception as e:
            send_message({"ok": False, "error": str(e)})
    else:
        send_message({"ok": True})


if __name__ == "__main__":
    main()
