from __future__ import annotations

import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Optional

import psutil
import win32gui


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def make_result(
    action: str,
    success: bool,
    verified: bool,
    details: str,
    error: Optional[str] = None,
    extra: Optional[dict[str, Any]] = None,
) -> dict[str, Any]:
    res: dict[str, Any] = {
        "success": success,
        "action": action,
        "verified": verified,
        "execution_status": "COMPLETED" if (success and verified) else ("NEEDS_VERIFICATION" if success else "FAILED"),
        "details": details,
        "error": error,
        "timestamp": _now_iso(),
    }
    if extra:
        res.update(extra)
    return res


def get_visible_windows() -> list[tuple[int, str]]:
    windows: list[tuple[int, str]] = []

    def enum_cb(hwnd: int, _ctx: Any) -> bool:
        try:
            if win32gui.IsWindowVisible(hwnd):
                title = win32gui.GetWindowText(hwnd)
                if title and title.strip():
                    windows.append((hwnd, title.strip()))
        except Exception:
            pass
        return True

    try:
        win32gui.EnumWindows(enum_cb, None)
    except Exception:
        pass
    return windows


def verify_process_running(
    process_names: list[str],
    timeout_sec: float = 5.0,
) -> tuple[bool, list[dict[str, Any]]]:
    targets = {p.lower().replace(".exe", "") for p in process_names if p}
    deadline = time.time() + timeout_sec
    while time.time() <= deadline:
        matched: list[dict[str, Any]] = []
        for proc in psutil.process_iter(["pid", "name"]):
            try:
                pname = (proc.info["name"] or "").lower().replace(".exe", "")
                if any(pname == t or pname.startswith(t) for t in targets):
                    matched.append({"pid": proc.info["pid"], "name": proc.info["name"]})
            except (psutil.NoSuchProcess, psutil.AccessDenied):
                continue
        if matched:
            return True, matched
        time.sleep(0.35)
    return False, []


def verify_window_exists(
    title_keywords: list[str],
    timeout_sec: float = 5.0,
) -> tuple[bool, Optional[str]]:
    keywords = [k.lower() for k in title_keywords if k]
    deadline = time.time() + timeout_sec
    while time.time() <= deadline:
        for _hwnd, title in get_visible_windows():
            low = title.lower()
            if any(k in low for k in keywords):
                return True, title
        time.sleep(0.35)
    return False, None


def verify_folder_exists(folder_path: str | Path) -> tuple[bool, str]:
    p = Path(folder_path)
    if p.exists() and p.is_dir():
        return True, f"Verified directory exists at {p}"
    return False, f"Directory does not exist: {p}"


def verify_file_exists(
    file_path: str | Path,
    expected_content: Optional[str] = None,
) -> tuple[bool, str, Optional[int]]:
    p = Path(file_path)
    if not p.exists() or not p.is_file():
        return False, f"File does not exist: {p}", None
    size = p.stat().st_size
    if expected_content is not None:
        try:
            actual = p.read_text(encoding="utf-8", errors="replace")
            if expected_content.strip() not in actual:
                return False, f"File exists ({size} bytes) but expected content was not found.", size
        except Exception as exc:
            return False, f"File exists but could not be read for verification: {exc}", size
    return True, f"Verified file exists at {p} ({size} bytes)", size
