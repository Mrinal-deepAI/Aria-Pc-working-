from __future__ import annotations

import ctypes
import logging
import os
import shutil
import socket
import subprocess
import time
import webbrowser
import winreg
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Optional

import psutil
import pyautogui
import pygetwindow as gw
import pyperclip
import win32api
import win32con
import win32gui
import win32process
from pywinauto import Desktop

logger = logging.getLogger("aria.windows_controller")
if not logger.handlers:
    logging.basicConfig(level=logging.INFO, format="[%(asctime)s] %(levelname)s %(name)s: %(message)s")

from .verification import (
    get_visible_windows,
    make_result,
    verify_file_exists,
    verify_folder_exists,
    verify_process_running,
    verify_window_exists,
)

pyautogui.FAILSAFE = False

# Ensure 1:1 pixel mapping between screenshot coordinates and mouse_click coordinates on scaled Windows displays
try:
    ctypes.windll.shcore.SetProcessDpiAwareness(2)
except Exception:
    try:
        ctypes.windll.user32.SetProcessDPIAware()
    except Exception:
        pass

KNOWN_APPS: dict[str, dict[str, Any]] = {
    "chrome": {
        "paths": [
            r"C:\Program Files\Google\Chrome\Application\chrome.exe",
            r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
            str(Path.home() / r"AppData\Local\Google\Chrome\Application\chrome.exe"),
        ],
        "exe": "chrome.exe",
        "procs": ["chrome"],
        "windows": ["Google Chrome", "Chrome"],
    },
    "google chrome": {
        "paths": [
            r"C:\Program Files\Google\Chrome\Application\chrome.exe",
            r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
            str(Path.home() / r"AppData\Local\Google\Chrome\Application\chrome.exe"),
        ],
        "exe": "chrome.exe",
        "procs": ["chrome"],
        "windows": ["Google Chrome", "Chrome"],
    },
    "firefox": {
        "paths": [
            r"C:\Program Files\Mozilla Firefox\firefox.exe",
            r"C:\Program Files (x86)\Mozilla Firefox\firefox.exe",
        ],
        "exe": "firefox.exe",
        "procs": ["firefox"],
        "windows": ["Mozilla Firefox", "Firefox"],
    },
    "notepad": {
        "paths": [r"C:\Windows\System32\notepad.exe"],
        "exe": "notepad.exe",
        "procs": ["notepad"],
        "windows": ["Notepad"],
    },
    "calculator": {
        "paths": [r"C:\Windows\System32\calc.exe"],
        "exe": "calc.exe",
        "procs": ["CalculatorApp", "Calculator"],
        "windows": ["Calculator"],
    },
    "calc": {
        "paths": [r"C:\Windows\System32\calc.exe"],
        "exe": "calc.exe",
        "procs": ["CalculatorApp", "Calculator"],
        "windows": ["Calculator"],
    },
    "vscode": {
        "paths": [
            str(Path.home() / r"AppData\Local\Programs\Microsoft VS Code\Code.exe"),
            r"C:\Program Files\Microsoft VS Code\Code.exe",
        ],
        "exe": "Code.exe",
        "procs": ["Code"],
        "windows": ["Visual Studio Code"],
    },
    "visual studio code": {
        "paths": [
            str(Path.home() / r"AppData\Local\Programs\Microsoft VS Code\Code.exe"),
            r"C:\Program Files\Microsoft VS Code\Code.exe",
        ],
        "exe": "Code.exe",
        "procs": ["Code"],
        "windows": ["Visual Studio Code"],
    },
    "explorer": {
        "paths": [r"C:\Windows\explorer.exe"],
        "exe": "explorer.exe",
        "procs": ["explorer"],
        "windows": ["File Explorer", "Home"],
    },
    "file explorer": {
        "paths": [r"C:\Windows\explorer.exe"],
        "exe": "explorer.exe",
        "procs": ["explorer"],
        "windows": ["File Explorer", "Home"],
    },
    "paint": {
        "paths": [r"C:\Windows\System32\mspaint.exe"],
        "exe": "mspaint.exe",
        "procs": ["mspaint"],
        "windows": ["Paint"],
    },
    "microsoft store": {
        "uri": "ms-windows-store:",
        "procs": ["WinStore.App"],
        "windows": ["Microsoft Store"],
    },
    "settings": {
        "uri": "ms-settings:",
        "procs": ["SystemSettings"],
        "windows": ["Settings"],
    },
}


def resolve_user_path(input_path: str) -> Path:
    raw = input_path.strip()
    home = Path.home()
    low = raw.lower()

    if low == "desktop":
        return home / "Desktop"
    if low == "downloads":
        return home / "Downloads"
    if low == "documents":
        return home / "Documents"
    if low.startswith("desktop/") or low.startswith("desktop\\"):
        return home / "Desktop" / raw[8:]
    if low.startswith("downloads/") or low.startswith("downloads\\"):
        return home / "Downloads" / raw[10:]
    if low.startswith("documents/") or low.startswith("documents\\"):
        return home / "Documents" / raw[10:]
    if raw.startswith("~/") or raw.startswith("~\\"):
        return home / raw[2:]

    p = Path(raw)
    return p if p.is_absolute() else Path.cwd() / p


def _find_registry_app_path(exe_name: str) -> Optional[str]:
    for root in (winreg.HKEY_LOCAL_MACHINE, winreg.HKEY_CURRENT_USER):
        for subkey in (
            rf"SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\{exe_name}",
            rf"SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\App Paths\{exe_name}",
        ):
            try:
                with winreg.OpenKey(root, subkey) as k:
                    val, _ = winreg.QueryValueEx(k, None)
                    if val and Path(val.strip('"')).exists():
                        return val.strip('"')
            except OSError:
                continue
    return None


def _find_start_app(query: str) -> Optional[tuple[str, str]]:
    ps_script = (
        "$ProgressPreference='SilentlyContinue'; "
        "$q=$env:ARIA_Q.ToLower().Trim(); "
        "$qn=$q -replace '\\s+',''; "
        "$apps=Get-StartApps; "
        "$m=$apps|Where-Object{$_.Name.ToLower()-eq $q}|Select-Object -First 1; "
        "if(-not $m){$m=$apps|Where-Object{($_.Name.ToLower()-replace '\\s+','')-eq $qn}|Select-Object -First 1}; "
        "if(-not $m){$m=$apps|Where-Object{$_.Name.ToLower().Contains($q) -or ($_.Name.ToLower()-replace '\\s+','').Contains($qn)}|Select-Object -First 1}; "
        "if($m){Write-Output ($m.Name + '|' + $m.AppID)}"
    )
    env = os.environ.copy()
    env["ARIA_Q"] = query
    try:
        out = subprocess.check_output(
            ["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", ps_script],
            env=env,
            text=True,
            timeout=12,
        ).strip()
        if "|" in out:
            name, app_id = out.split("|", 1)
            return name.strip(), app_id.strip()
    except Exception:
        return None
    return None


def _collect_target_pids(root_pid: Optional[int], proc_names: list[str]) -> set[int]:
    """Collect root PID, its child PIDs, and any existing PIDs matching the application's process names."""
    pids: set[int] = set()
    if root_pid:
        pids.add(root_pid)
        try:
            parent = psutil.Process(root_pid)
            for child in parent.children(recursive=True):
                pids.add(child.pid)
        except (psutil.NoSuchProcess, psutil.AccessDenied):
            pass

    targets = {p.lower().replace(".exe", "") for p in proc_names if p}
    for proc in psutil.process_iter(["pid", "name"]):
        try:
            pname = (proc.info["name"] or "").lower().replace(".exe", "")
            if any(pname == t or pname.startswith(t) for t in targets):
                pids.add(proc.info["pid"])
        except (psutil.NoSuchProcess, psutil.AccessDenied):
            continue
    return pids


def _find_app_windows(target_pids: set[int], title_keywords: list[str]) -> list[tuple[int, int, str]]:
    """Enumerate visible top-level windows matching target PIDs or title keywords via win32gui + GetWindowThreadProcessId."""
    keywords = [k.lower() for k in title_keywords if k]
    matches: list[tuple[int, int, str]] = []

    def enum_cb(hwnd: int, _ctx: Any) -> bool:
        try:
            if not win32gui.IsWindowVisible(hwnd):
                return True
            title = (win32gui.GetWindowText(hwnd) or "").strip()
            if not title:
                return True
            left, top, right, bottom = win32gui.GetWindowRect(hwnd)
            if right - left <= 0 or bottom - top <= 0:
                return True
            _, win_pid = win32process.GetWindowThreadProcessId(hwnd)
            pid_match = win_pid in target_pids
            title_match = any(k in title.lower() for k in keywords)
            if pid_match or title_match:
                matches.append((hwnd, win_pid, title))
        except Exception:
            pass
        return True

    try:
        win32gui.EnumWindows(enum_cb, None)
    except Exception as exc:
        logger.warning("EnumWindows raised: %s", exc)
    return matches


def _ensure_window_on_screen(hwnd: int) -> bool:
    """Detect if a window is outside the visible desktop virtual screen and reposition it safely."""
    try:
        left, top, right, bottom = win32gui.GetWindowRect(hwnd)
        vx = win32api.GetSystemMetrics(win32con.SM_XVIRTUALSCREEN)
        vy = win32api.GetSystemMetrics(win32con.SM_YVIRTUALSCREEN)
        vw = win32api.GetSystemMetrics(win32con.SM_CXVIRTUALSCREEN)
        vh = win32api.GetSystemMetrics(win32con.SM_CYVIRTUALSCREEN)

        off_screen = (right <= vx + 20) or (left >= vx + vw - 20) or (bottom <= vy + 20) or (top >= vy + vh - 20)
        if off_screen:
            safe_x = max(vx + 60, 80)
            safe_y = max(vy + 60, 80)
            win32gui.SetWindowPos(
                hwnd,
                win32con.HWND_TOP,
                safe_x,
                safe_y,
                0,
                0,
                win32con.SWP_NOSIZE | win32con.SWP_SHOWWINDOW,
            )
            logger.info("Repositioned off-screen HWND %s from (%s,%s) to (%s,%s)", hwnd, left, top, safe_x, safe_y)
            return True
    except Exception as exc:
        logger.debug("On-screen check failed for HWND %s: %s", hwnd, exc)
    return False


def _activate_window(hwnd: int) -> bool:
    """Restore, show, reposition if off-screen, and bring the window to the foreground."""
    try:
        win32gui.ShowWindow(hwnd, win32con.SW_RESTORE)
        win32gui.ShowWindow(hwnd, win32con.SW_SHOW)

        _ensure_window_on_screen(hwnd)

        is_fg = False
        target_tid, _ = win32process.GetWindowThreadProcessId(hwnd)
        cur_tid = win32api.GetCurrentThreadId()

        for attempt in range(2):
            fg_hwnd = win32gui.GetForegroundWindow()
            if fg_hwnd == hwnd:
                is_fg = True
                break

            fg_tid = 0
            attached_fg = False
            attached_target = False
            try:
                if fg_hwnd:
                    fg_tid, _ = win32process.GetWindowThreadProcessId(fg_hwnd)
                    if fg_tid and fg_tid != cur_tid:
                        win32process.AttachThreadInput(cur_tid, fg_tid, True)
                        attached_fg = True
                if target_tid and target_tid != cur_tid and target_tid != fg_tid:
                    win32process.AttachThreadInput(cur_tid, target_tid, True)
                    attached_target = True

                win32gui.SetForegroundWindow(hwnd)
                win32gui.BringWindowToTop(hwnd)
            except Exception as exc:
                logger.debug("SetForegroundWindow attempt %d failed for HWND %s: %s", attempt + 1, hwnd, exc)
            finally:
                if attached_target:
                    try:
                        win32process.AttachThreadInput(cur_tid, target_tid, False)
                    except Exception:
                        pass
                if attached_fg:
                    try:
                        win32process.AttachThreadInput(cur_tid, fg_tid, False)
                    except Exception:
                        pass

            is_fg = win32gui.GetForegroundWindow() == hwnd
            if is_fg:
                break
            time.sleep(0.08)

        if not is_fg:
            # pygetwindow fallback activation
            try:
                title = win32gui.GetWindowText(hwnd)
                for w in gw.getWindowsWithTitle(title):
                    if w._hWnd == hwnd:
                        if w.isMinimized:
                            w.restore()
                        w.activate()
                        break
            except Exception:
                pass
            is_fg = win32gui.GetForegroundWindow() == hwnd

        logger.info("Activation for HWND %s -> foreground=%s", hwnd, is_fg)
        return is_fg
    except Exception as exc:
        logger.warning("Window activation error for HWND %s: %s", hwnd, exc)
        return False


def _wait_and_activate_app_window(
    root_pid: Optional[int],
    proc_names: list[str],
    title_keywords: list[str],
    timeout_sec: float = 8.0,
) -> dict[str, Any]:
    """Poll with retry until an application window is detected, then restore, reposition, and activate it."""
    deadline = time.time() + timeout_sec
    last_pids: set[int] = set()

    while time.time() <= deadline:
        last_pids = _collect_target_pids(root_pid, proc_names)
        wins = _find_app_windows(last_pids, title_keywords)
        if wins:
            # Prefer a window whose PID matches target_pids over title-only match
            wins.sort(key=lambda item: (0 if item[1] in last_pids else 1))
            hwnd, win_pid, title = wins[0]
            logger.info("Detected window HWND=%s PID=%s title=%r", hwnd, win_pid, title)
            activated = _activate_window(hwnd)
            return {
                "found": True,
                "hwnd": hwnd,
                "pid": win_pid,
                "title": title,
                "activated": activated,
                "pids": sorted(last_pids),
            }
        time.sleep(0.15)

    logger.warning("No visible window detected within %.1fs (PIDs=%s, keywords=%s)", timeout_sec, sorted(last_pids), title_keywords)
    return {
        "found": False,
        "hwnd": None,
        "pid": None,
        "title": None,
        "activated": False,
        "pids": sorted(last_pids),
    }


# 1. open_application
def open_application(
    application: str,
    target_arg: Optional[str] = None,
    timeout_sec: float = 8.0,
) -> dict[str, Any]:
    app_key = application.strip().lower()
    if any(ch in application for ch in (";", "&", "|", "`", "$", "<", ">")):
        return make_result("open_application", False, False, f"Invalid application name: {application}", "Disallowed characters")

    spec = KNOWN_APPS.get(app_key)
    exe_path: Optional[str] = None
    procs_to_check: list[str] = [app_key]
    windows_to_check: list[str] = [application]

    if spec:
        procs_to_check = spec.get("procs", procs_to_check)
        windows_to_check = spec.get("windows", windows_to_check)
        if "uri" in spec:
            try:
                logger.info("Launching URI app %r via os.startfile(%r)", application, spec["uri"])
                os.startfile(spec["uri"])  # type: ignore[attr-defined]
                win_info = _wait_and_activate_app_window(None, procs_to_check, windows_to_check, timeout_sec=timeout_sec)
                proc_ok, matched = verify_process_running(procs_to_check, timeout_sec=2.0)
                if win_info["found"]:
                    return make_result(
                        "open_application",
                        True,
                        True,
                        f"Opened {application} (window: {win_info['title']!r}, foreground={win_info['activated']})",
                        extra={"application": application, **win_info, "processes": matched},
                    )
                if proc_ok:
                    return make_result(
                        "open_application",
                        True,
                        False,
                        f"Process for {application} is running, but no visible window was detected on the desktop.",
                        "Window not visible",
                        extra={"application": application, **win_info, "processes": matched},
                    )
                return make_result("open_application", False, False, f"Launched {application} URI but could not verify process/window.", "Verification failed")
            except Exception as exc:
                logger.error("URI launch failed for %r: %s", application, exc)
                return make_result("open_application", False, False, f"Failed to open {application}: {exc}", str(exc))

        for p in spec.get("paths", []):
            if Path(p).exists():
                exe_path = p
                break
        if not exe_path and "exe" in spec:
            exe_path = _find_registry_app_path(spec["exe"]) or shutil.which(spec["exe"])
    else:
        if Path(application).exists():
            exe_path = application
        else:
            candidate_exe = application if app_key.endswith(".exe") else f"{application}.exe"
            exe_path = _find_registry_app_path(candidate_exe) or shutil.which(candidate_exe) or shutil.which(application)

    if exe_path:
        try:
            # Step 3: Check if the application already has a visible/minimized window when no target_arg is given
            if not target_arg:
                existing_pids = _collect_target_pids(None, procs_to_check)
                existing_wins = _find_app_windows(existing_pids, windows_to_check)
                if existing_wins:
                    existing_wins.sort(key=lambda item: (0 if item[1] in existing_pids else 1))
                    hwnd, win_pid, title = existing_wins[0]
                    logger.info("Application %r already running (HWND=%s, PID=%s, title=%r); restoring & activating.", application, hwnd, win_pid, title)
                    activated = _activate_window(hwnd)
                    fg_note = "foreground active" if activated else "visible (foreground lock prevented focus)"
                    return make_result(
                        "open_application",
                        True,
                        True,
                        f"Brought existing {application} window to desktop (window: {title!r}, {fg_note})",
                        extra={
                            "application": application,
                            "executable": exe_path,
                            "found": True,
                            "hwnd": hwnd,
                            "pid": win_pid,
                            "title": title,
                            "activated": activated,
                            "reused_existing": True,
                        },
                    )

            launched_pid: Optional[int] = None
            if not target_arg:
                logger.info("Launching %r via os.startfile(%r)", application, exe_path)
                os.startfile(exe_path)  # type: ignore[attr-defined]
            else:
                # Launch GUI application with SW_SHOWNORMAL and detached process group so it appears visibly
                si = subprocess.STARTUPINFO()
                si.dwFlags |= subprocess.STARTF_USESHOWWINDOW
                si.wShowWindow = win32con.SW_SHOWNORMAL
                flags = getattr(subprocess, "DETACHED_PROCESS", 0) | getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0)
                logger.info("Launching %r via subprocess.Popen([%r, %r])", application, exe_path, target_arg)
                proc = subprocess.Popen(
                    [exe_path, target_arg],
                    startupinfo=si,
                    creationflags=flags,
                    close_fds=True,
                )
                launched_pid = proc.pid
                logger.info("Spawned PID=%s for %r", launched_pid, exe_path)

            win_info = _wait_and_activate_app_window(launched_pid, procs_to_check, windows_to_check, timeout_sec=timeout_sec)
            proc_ok, matched = verify_process_running(procs_to_check, timeout_sec=2.0)

            if win_info["found"]:
                fg_note = "foreground active" if win_info["activated"] else "visible (foreground lock prevented focus)"
                return make_result(
                    "open_application",
                    True,
                    True,
                    f"Opened {application} (window: {win_info['title']!r}, {fg_note})",
                    extra={"application": application, "executable": exe_path, **win_info, "processes": matched},
                )
            if proc_ok:
                return make_result(
                    "open_application",
                    True,
                    False,
                    f"Process started for {application}, but no visible desktop window appeared within {timeout_sec}s.",
                    "Window not visible",
                    extra={"application": application, "executable": exe_path, **win_info, "processes": matched},
                )
            return make_result(
                "open_application",
                False,
                False,
                f"Started {exe_path}, but no running process or window was detected.",
                "Process/window verification failed",
            )
        except Exception as exc:
            logger.error("Failed to launch %r: %s", exe_path, exc)
            return make_result("open_application", False, False, f"Failed to launch {exe_path}: {exc}", str(exc))

    # Fallback: Windows Start Menu / AppsFolder
    found = _find_start_app(application)
    if found:
        resolved_name, app_id = found
        try:
            logger.info("Launching Start Menu app %r (AppID=%s) via os.startfile", resolved_name, app_id)
            os.startfile(f"shell:AppsFolder\\{app_id}")  # type: ignore[attr-defined]
            win_info = _wait_and_activate_app_window(
                None,
                [resolved_name.split()[0], app_key],
                [resolved_name, application],
                timeout_sec=timeout_sec,
            )
            proc_ok, matched = verify_process_running([resolved_name.split()[0], app_key], timeout_sec=2.0)
            if win_info["found"]:
                return make_result(
                    "open_application",
                    True,
                    True,
                    f"Opened {resolved_name} (window: {win_info['title']!r}, foreground={win_info['activated']})",
                    extra={"application": resolved_name, **win_info, "processes": matched},
                )
            if proc_ok:
                return make_result(
                    "open_application",
                    True,
                    False,
                    f"Triggered {resolved_name} (process running), but no visible window was detected.",
                    "Window not visible",
                    extra={"application": resolved_name, **win_info, "processes": matched},
                )
            return make_result(
                "open_application",
                False,
                False,
                f"Triggered Start Menu app {resolved_name}, but verification failed.",
                "Verification failed",
                extra={"application": resolved_name},
            )
        except Exception as exc:
            logger.error("Start Menu launch failed for %r: %s", resolved_name, exc)
            return make_result("open_application", False, False, f"Failed to launch {resolved_name}: {exc}", str(exc))

    return make_result(
        "open_application",
        False,
        False,
        f"Application '{application}' was not found on this Windows computer.",
        f"{application} executable not found",
    )


# 2. close_application
def close_application(application: str) -> dict[str, Any]:
    app_key = application.strip().lower()
    spec = KNOWN_APPS.get(app_key)
    targets = [p.lower().replace(".exe", "") for p in (spec.get("procs", [app_key]) if spec else [app_key])]

    killed: list[int] = []
    for proc in psutil.process_iter(["pid", "name"]):
        try:
            pname = (proc.info["name"] or "").lower().replace(".exe", "")
            if any(t in pname or pname in t for t in targets):
                proc.terminate()
                killed.append(proc.info["pid"])
        except (psutil.NoSuchProcess, psutil.AccessDenied):
            continue

    if not killed:
        return make_result("close_application", False, False, f"No running process found for '{application}'.", "Process not found")

    time.sleep(0.8)
    still_running, _ = verify_process_running(targets, timeout_sec=0.5)
    if still_running:
        for pid in killed:
            try:
                psutil.Process(pid).kill()
            except Exception:
                pass
        time.sleep(0.5)
    return make_result("close_application", True, True, f"Closed {application} (terminated {len(killed)} process(es)).")


# 3. open_website (opens in Windows default browser)
def open_website(url: str) -> dict[str, Any]:
    target = url if url.startswith(("http://", "https://")) else f"https://{url}"
    try:
        os.startfile(target)  # type: ignore[attr-defined]
        time.sleep(0.3)
        return make_result("open_website", True, True, f"Opened {target} in default browser.", extra={"url": target})
    except Exception:
        ok = webbrowser.open(target, new=2)
        if ok:
            return make_result("open_website", True, True, f"Opened {target} in default browser.", extra={"url": target})
        return make_result("open_website", False, False, f"Failed to open {target}.", "Failed to open URL in default browser")


# 4. search_google
def search_google(query: str) -> dict[str, Any]:
    import urllib.parse
    url = f"https://www.google.com/search?q={urllib.parse.quote_plus(query)}"
    return open_website(url)


def find_youtube_video_url(query: str) -> Optional[str]:
    """Fetch YouTube search HTML and extract the direct watch URL of the top video."""
    import re
    import urllib.parse
    import urllib.request

    search_url = f"https://www.youtube.com/results?search_query={urllib.parse.quote_plus(query)}"
    req = urllib.request.Request(
        search_url,
        headers={"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"},
    )
    try:
        with urllib.request.urlopen(req, timeout=8) as resp:
            html = resp.read().decode("utf-8", errors="ignore")
        match = re.search(r'"videoId":"([a-zA-Z0-9_-]{11})"', html)
        if match:
            return f"https://www.youtube.com/watch?v={match.group(1)}"
    except Exception as exc:
        logger.warning("YouTube lookup failed for %r: %s", query, exc)
    return None


def play_youtube(query: str, browser: Optional[str] = None) -> dict[str, Any]:
    """Find the direct YouTube video link for a query and open it directly in the browser."""
    import urllib.parse

    video_url = find_youtube_video_url(query)
    target = video_url or f"https://www.youtube.com/results?search_query={urllib.parse.quote_plus(query)}"
    if browser and browser.strip():
        res = open_application(browser.strip(), target)
        res["url"] = target
        res["direct_video"] = bool(video_url)
        return res
    res = open_website(target)
    res["action"] = "play_youtube"
    res["direct_video"] = bool(video_url)
    res["details"] = f"Opened direct YouTube video {target}" if video_url else f"Opened YouTube search for {query}"
    return res


def open_whatsapp_direct(phone: str, message: str, browser: Optional[str] = None) -> dict[str, Any]:
    """Open WhatsApp Web directly to a phone number chat with the message pre-filled."""
    import re
    import urllib.parse

    digits = re.sub(r"\D", "", phone)
    if len(digits) == 10:
        digits = "91" + digits  # Default India country code for 10-digit numbers
    if len(digits) < 10:
        return make_result("open_whatsapp_direct", False, False, f"Invalid phone number: {phone}", "Invalid phone")

    target = f"https://web.whatsapp.com/send?phone={digits}&text={urllib.parse.quote(message)}"
    if browser and browser.strip():
        res = open_application(browser.strip(), target)
        res["url"] = target
        return res
    res = open_website(target)
    res["action"] = "open_whatsapp_direct"
    res["details"] = f"Opened direct WhatsApp chat for +{digits} with pre-filled message."
    return res


# 5. type_text
def type_text(text: str) -> dict[str, Any]:
    try:
        pyperclip.copy(text)
        time.sleep(0.04)
        pyautogui.hotkey("ctrl", "v")
        time.sleep(0.05)
        return make_result("type_text", True, True, f"Typed {len(text)} characters into active window.")
    except Exception as exc:
        return make_result("type_text", False, False, f"Failed to type text: {exc}", str(exc))


# 6. press_key
def press_key(key: str) -> dict[str, Any]:
    try:
        pyautogui.press(key.strip().lower())
        return make_result("press_key", True, True, f"Pressed key '{key}'.")
    except Exception as exc:
        return make_result("press_key", False, False, f"Failed to press key '{key}': {exc}", str(exc))


# 7. hotkey
def hotkey(keys: list[str] | str) -> dict[str, Any]:
    try:
        key_list = [k.strip().lower() for k in (keys.split("+") if isinstance(keys, str) else keys) if k.strip()]
        pyautogui.hotkey(*key_list)
        return make_result("hotkey", True, True, f"Pressed shortcut {'+'.join(key_list)}.")
    except Exception as exc:
        return make_result("hotkey", False, False, f"Failed to press shortcut: {exc}", str(exc))


# 8. mouse_click
def mouse_click(x: int, y: int, button: str = "left", clicks: int = 1) -> dict[str, Any]:
    try:
        tx, ty = int(x), int(y)
        pyautogui.moveTo(tx, ty, duration=0.08)
        pyautogui.click(x=tx, y=ty, button=button, clicks=clicks)
        return make_result("mouse_click", True, True, f"Moved mouse and clicked {button} ({clicks}x) at ({tx}, {ty}).")
    except Exception as exc:
        return make_result("mouse_click", False, False, f"Mouse click failed: {exc}", str(exc))


# 9. scroll_page
def scroll_page(direction: str = "down", amount: int = 3) -> dict[str, Any]:
    try:
        clicks = int(amount) * 120 * (1 if direction.lower() == "up" else -1)
        pyautogui.scroll(clicks)
        return make_result("scroll_page", True, True, f"Scrolled {direction} ({amount} steps).")
    except Exception as exc:
        return make_result("scroll_page", False, False, f"Scroll failed: {exc}", str(exc))


def _find_hwnd(app_or_title: str) -> Optional[tuple[int, str]]:
    q = app_or_title.strip().lower()
    for hwnd, title in get_visible_windows():
        if q in title.lower():
            return hwnd, title
    # Try pywinauto desktop fallback
    try:
        for w in Desktop(backend="uia").windows():
            t = w.window_text()
            if t and q in t.lower():
                return w.handle, t
    except Exception:
        pass
    return None


# 10. switch_application
def switch_application(app_or_title: str) -> dict[str, Any]:
    q = app_or_title.strip().lower()
    # Prefer pywinauto UIA focus (works reliably across foreground locks)
    try:
        for w in Desktop(backend="uia").windows():
            t = w.window_text()
            if t and q in t.lower():
                if w.is_minimized():
                    w.restore()
                w.set_focus()
                return make_result("switch_application", True, True, f"Switched focus to '{t}'.", extra={"window": t})
    except Exception:
        pass

    found = _find_hwnd(app_or_title)
    if not found:
        return make_result("switch_application", False, False, f"No open window matching '{app_or_title}'.", "Window not found")
    hwnd, title = found
    try:
        win32gui.ShowWindow(hwnd, win32con.SW_RESTORE)
        win32gui.SetForegroundWindow(hwnd)
        return make_result("switch_application", True, True, f"Switched focus to '{title}'.", extra={"window": title})
    except Exception as exc:
        return make_result("switch_application", False, False, f"Could not focus '{title}': {exc}", str(exc))


# 11. minimize_window
def minimize_window(app_or_title: str) -> dict[str, Any]:
    found = _find_hwnd(app_or_title)
    if not found:
        return make_result("minimize_window", False, False, f"No open window matching '{app_or_title}'.", "Window not found")
    hwnd, title = found
    win32gui.ShowWindow(hwnd, win32con.SW_MINIMIZE)
    return make_result("minimize_window", True, True, f"Minimized '{title}'.")


# 12. maximize_window
def maximize_window(app_or_title: str) -> dict[str, Any]:
    found = _find_hwnd(app_or_title)
    if not found:
        return make_result("maximize_window", False, False, f"No open window matching '{app_or_title}'.", "Window not found")
    hwnd, title = found
    win32gui.ShowWindow(hwnd, win32con.SW_MAXIMIZE)
    win32gui.SetForegroundWindow(hwnd)
    return make_result("maximize_window", True, True, f"Maximized '{title}'.")


# 13. create_folder
def create_folder(folder_path: str) -> dict[str, Any]:
    p = resolve_user_path(folder_path)
    try:
        p.mkdir(parents=True, exist_ok=True)
        ok, msg = verify_folder_exists(p)
        return make_result("create_folder", ok, ok, msg, None if ok else msg, extra={"path": str(p)})
    except Exception as exc:
        return make_result("create_folder", False, False, f"Failed to create folder: {exc}", str(exc))


# 14. create_file
def create_file(file_path: str, content: str) -> dict[str, Any]:
    p = resolve_user_path(file_path)
    try:
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(content, encoding="utf-8")
        ok, msg, size = verify_file_exists(p, expected_content=content[:200] if content else None)
        return make_result("create_file", ok, ok, msg, None if ok else msg, extra={"path": str(p), "bytes": size})
    except Exception as exc:
        return make_result("create_file", False, False, f"Failed to create file: {exc}", str(exc))


# 15. rename_file
def rename_file(target_path: str, new_name: str) -> dict[str, Any]:
    src = resolve_user_path(target_path)
    if not src.exists():
        return make_result("rename_file", False, False, f"Path not found: {src}", "Not found")
    dest = src.parent / Path(new_name).name
    try:
        src.rename(dest)
        ok = dest.exists()
        return make_result("rename_file", ok, ok, f"Renamed to {dest}", extra={"path": str(dest)})
    except Exception as exc:
        return make_result("rename_file", False, False, f"Rename failed: {exc}", str(exc))


# 16. move_file
def move_file(src_path: str, dest_path: str) -> dict[str, Any]:
    src = resolve_user_path(src_path)
    if not src.exists():
        return make_result("move_file", False, False, f"Source not found: {src}", "Not found")
    dest = resolve_user_path(dest_path)
    if dest.exists() and dest.is_dir():
        dest = dest / src.name
    else:
        dest.parent.mkdir(parents=True, exist_ok=True)
    try:
        shutil.move(str(src), str(dest))
        ok = dest.exists()
        return make_result("move_file", ok, ok, f"Moved to {dest}", extra={"path": str(dest)})
    except Exception as exc:
        return make_result("move_file", False, False, f"Move failed: {exc}", str(exc))


# 17. copy_file
def copy_file(src_path: str, dest_path: str) -> dict[str, Any]:
    src = resolve_user_path(src_path)
    if not src.exists():
        return make_result("copy_file", False, False, f"Source not found: {src}", "Not found")
    dest = resolve_user_path(dest_path)
    if dest.exists() and dest.is_dir():
        dest = dest / src.name
    else:
        dest.parent.mkdir(parents=True, exist_ok=True)
    try:
        if src.is_dir():
            shutil.copytree(src, dest, dirs_exist_ok=True)
        else:
            shutil.copy2(src, dest)
        ok = dest.exists()
        return make_result("copy_file", ok, ok, f"Copied to {dest}", extra={"path": str(dest)})
    except Exception as exc:
        return make_result("copy_file", False, False, f"Copy failed: {exc}", str(exc))


# 18. search_files
def search_files(directory: str, query: str) -> dict[str, Any]:
    root = resolve_user_path(directory or "Desktop")
    if not root.exists():
        return make_result("search_files", False, False, f"Directory not found: {root}", "Not found")
    q = query.lower()
    matches: list[str] = []
    skip_dirs = {
        "node_modules", ".git", ".venv", "windows", "program files", "program files (x86)",
        "programdata", "$recycle.bin", "system volume information", "appdata", "recovery",
    }

    # If searching a drive root (like C:\), check user folders first for instant results
    search_roots = [root]
    if root.parent == root:
        home = Path.home()
        priority = [home / d for d in ("Desktop", "Downloads", "Documents", "Pictures", "Videos", "Music") if (home / d).exists()]
        search_roots = priority + [root]

    seen: set[str] = set()
    for sr in search_roots:
        if len(matches) >= 40:
            break
        for dirpath, dirnames, filenames in os.walk(sr):
            dirnames[:] = [d for d in dirnames if not d.startswith(".") and d.lower() not in skip_dirs]
            for name in filenames + dirnames:
                if q in name.lower():
                    full = str(Path(dirpath) / name)
                    if full not in seen:
                        seen.add(full)
                        matches.append(full)
                        if len(matches) >= 40:
                            break
            if len(matches) >= 40:
                break
        if root.parent == root and matches and sr != root:
            break  # Found in user folders; skip slow full-drive scan

    return make_result("search_files", True, True, f"Found {len(matches)} match(es) in {root}", extra={"matches": matches})


def read_file_content(file_path: str) -> dict[str, Any]:
    p = resolve_user_path(file_path)
    if not p.exists():
        return make_result("read_file_content", False, False, f"Path not found: {p}", "Not found")
    if p.is_dir():
        items = [x.name for x in sorted(p.iterdir())[:100]]
        return make_result("read_file_content", True, True, f"Listed directory {p}", extra={"path": str(p), "content": "\n".join(items)})
    content = p.read_text(encoding="utf-8", errors="replace")[:15000]
    return make_result("read_file_content", True, True, f"Read {p}", extra={"path": str(p), "content": content})


def delete_file(target_path: str) -> dict[str, Any]:
    p = resolve_user_path(target_path)
    if not p.exists():
        return make_result("delete_file", False, False, f"Path not found: {p}", "Not found")
    if p.resolve() in (Path(p.anchor).resolve(), Path.home().resolve()):
        return make_result("delete_file", False, False, f"Refusing to delete protected directory: {p}", "Protected path")
    try:
        if p.is_dir():
            shutil.rmtree(p)
        else:
            p.unlink()
        ok = not p.exists()
        return make_result("delete_file", ok, ok, f"Deleted {p}")
    except Exception as exc:
        return make_result("delete_file", False, False, f"Delete failed: {exc}", str(exc))


def open_path_in_explorer(target_path: str) -> dict[str, Any]:
    p = resolve_user_path(target_path)
    if not p.exists():
        return make_result("open_path_in_explorer", False, False, f"Path not found: {p}", "Not found")
    try:
        os.startfile(str(p))  # type: ignore[attr-defined]
        return make_result("open_path_in_explorer", True, True, f"Opened {p}")
    except Exception as exc:
        return make_result("open_path_in_explorer", False, False, f"Failed to open {p}: {exc}", str(exc))


# 19. get_running_processes
def get_running_processes() -> list[dict[str, Any]]:
    seen_pids: set[int] = set()
    apps: list[dict[str, Any]] = []
    for hwnd, title in get_visible_windows():
        try:
            _, pid = win32process.GetWindowThreadProcessId(hwnd)
            if pid in seen_pids or pid <= 0:
                continue
            seen_pids.add(pid)
            proc = psutil.Process(pid)
            apps.append({"pid": pid, "name": proc.name().replace(".exe", ""), "title": title})
        except Exception:
            continue
    return apps


def _check_internet() -> bool:
    try:
        socket.create_connection(("8.8.8.8", 53), timeout=1.5).close()
        return True
    except OSError:
        return False


# 20. get_system_information
def get_system_information() -> dict[str, Any]:
    mem = psutil.virtual_memory()
    cpu = round(psutil.cpu_percent(interval=0.1))
    return {
        "cpuUsage": cpu,
        "ramUsedGb": round(mem.used / (1024**3), 1),
        "ramTotalGb": round(mem.total / (1024**3), 1),
        "ramUsagePercent": round(mem.percent),
        "internetConnected": _check_internet(),
        "runningApps": get_running_processes(),
        "timestamp": datetime.now(timezone.utc).isoformat(),
    }


def capture_screen(save_path: Optional[str] = None) -> dict[str, Any]:
    """Capture the current Windows desktop screen as a fast JPEG for visual analysis."""
    try:
        from PIL import ImageGrab

        dest = (
            resolve_user_path(save_path)
            if save_path
            else (Path.cwd() / "data" / "last_screen.jpg")
        )
        dest.parent.mkdir(parents=True, exist_ok=True)
        img = ImageGrab.grab(all_screens=False)
        img.convert("RGB").save(str(dest), format="JPEG", quality=70, optimize=True)
        w, h = img.size
        active_title = win32gui.GetWindowText(win32gui.GetForegroundWindow())
        return make_result(
            "capture_screen",
            True,
            dest.exists(),
            f"Captured screen ({w}x{h}) while active window is '{active_title}'.",
            extra={"path": str(dest), "width": w, "height": h, "activeWindow": active_title},
        )
    except Exception as exc:
        return make_result("capture_screen", False, False, f"Screen capture failed: {exc}", str(exc))


def set_volume(level: int, mute: Optional[bool] = None) -> dict[str, Any]:
    """Set Windows master speaker volume (0-100%) and/or mute state via CoreAudio COM and verify."""
    clamped = max(0, min(100, int(level)))
    mute_flag = 1 if mute is True else (0 if mute is False else -1)

    ps_script = f"""
$ProgressPreference = 'SilentlyContinue'
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;

[ComImport, Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioEndpointVolume {{
    int RegisterControlChangeNotify(IntPtr pNotify);
    int UnregisterControlChangeNotify(IntPtr pNotify);
    int GetChannelCount(out uint pnChannelCount);
    int SetMasterVolumeLevel(float fLevelDB, ref Guid pguidEventContext);
    int SetMasterVolumeLevelScalar(float fLevel, ref Guid pguidEventContext);
    int GetMasterVolumeLevel(out float pfLevelDB);
    int GetMasterVolumeLevelScalar(out float pfLevel);
    int SetChannelVolumeLevel(uint nChannel, float fLevelDB, ref Guid pguidEventContext);
    int SetChannelVolumeLevelScalar(uint nChannel, float fLevel, ref Guid pguidEventContext);
    int GetChannelVolumeLevel(uint nChannel, out float pfLevelDB);
    int GetChannelVolumeLevelScalar(uint nChannel, out float pfLevel);
    int SetMute([MarshalAs(UnmanagedType.Bool)] bool bMute, ref Guid pguidEventContext);
    int GetMute([MarshalAs(UnmanagedType.Bool)] out bool pbMute);
}}

[ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDevice {{
    int Activate(ref Guid iid, int dwClsCtx, IntPtr pActivationParams, [MarshalAs(UnmanagedType.IUnknown)] out object ppInterface);
}}

[ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDeviceEnumerator {{
    int EnumAudioEndpoints(int dataFlow, int dwStateMask, out IntPtr ppDevices);
    int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice ppEndpoint);
}}

[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
class MMDeviceEnumeratorComObject {{}}

public class AriaAudio {{
    public static string SetVol(float level, int muteFlag) {{
        var enumerator = (IMMDeviceEnumerator)(new MMDeviceEnumeratorComObject());
        IMMDevice dev;
        enumerator.GetDefaultAudioEndpoint(0, 1, out dev);
        var iid = typeof(IAudioEndpointVolume).GUID;
        object volObj;
        dev.Activate(ref iid, 23, IntPtr.Zero, out volObj);
        var vol = (IAudioEndpointVolume)volObj;
        var ctx = Guid.Empty;
        vol.SetMasterVolumeLevelScalar(level, ref ctx);
        if (muteFlag == 1) vol.SetMute(true, ref ctx);
        else if (muteFlag == 0) vol.SetMute(false, ref ctx);
        float actual;
        bool muted;
        vol.GetMasterVolumeLevelScalar(out actual);
        vol.GetMute(out muted);
        return "VOL=" + Math.Round(actual * 100) + "|MUTED=" + muted;
    }}
}}
"@
Write-Output ([AriaAudio]::SetVol([float]{clamped / 100.0}, {mute_flag}))
"""
    try:
        out = subprocess.check_output(
            ["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", ps_script],
            text=True,
            timeout=10,
        ).strip()
        if "VOL=" in out:
            parts = dict(item.split("=", 1) for item in out.splitlines()[-1].split("|") if "=" in item)
            actual_vol = int(parts.get("VOL", clamped))
            muted = parts.get("MUTED", "False").lower() == "true"
            return make_result(
                "set_volume",
                True,
                abs(actual_vol - clamped) <= 2,
                f"Set PC volume to {actual_vol}% (muted={muted}).",
                extra={"volume": actual_vol, "muted": muted},
            )
        return make_result("set_volume", False, False, f"Unexpected audio output: {out}", "Verification failed")
    except Exception as exc:
        return make_result("set_volume", False, False, f"Failed to set volume: {exc}", str(exc))


def set_brightness(level: int) -> dict[str, Any]:
    """Set screen brightness (0-100%) on laptops/monitors supporting WMI brightness."""
    clamped = max(0, min(100, int(level)))
    ps_script = f"(Get-WmiObject -Namespace root/WMI -Class WmiMonitorBrightnessMethods).WmiSetBrightness(1, {clamped})"
    try:
        subprocess.check_output(
            ["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", ps_script],
            text=True,
            timeout=8,
        )
        return make_result("set_brightness", True, True, f"Set screen brightness to {clamped}%.", extra={"brightness": clamped})
    except Exception as exc:
        return make_result("set_brightness", False, False, f"Brightness control not supported on this display or failed: {exc}", str(exc))


def media_control(action: str) -> dict[str, Any]:
    """Control media playback: play_pause, next, previous, mute, volume_up, volume_down."""
    key_map = {
        "play_pause": "playpause",
        "pause": "playpause",
        "play": "playpause",
        "next": "nexttrack",
        "previous": "prevtrack",
        "prev": "prevtrack",
        "mute": "volumemute",
        "volume_up": "volumeup",
        "volume_down": "volumedown",
    }
    k = key_map.get(action.strip().lower())
    if not k:
        return make_result("media_control", False, False, f"Unsupported media action: {action}", "Invalid action")
    try:
        pyautogui.press(k)
        return make_result("media_control", True, True, f"Executed media control '{action}'.")
    except Exception as exc:
        return make_result("media_control", False, False, f"Media control failed: {exc}", str(exc))


def system_action(action: str) -> dict[str, Any]:
    """Perform safe Windows system actions: lock_screen, task_manager, settings_sound, settings_display, settings_wifi, settings_bluetooth."""
    act = action.strip().lower()
    try:
        if act == "lock_screen":
            ctypes.windll.user32.LockWorkStation()
            return make_result("system_action", True, True, "Locked Windows screen.")
        uri_map = {
            "settings_sound": "ms-settings:sound",
            "settings_display": "ms-settings:display",
            "settings_wifi": "ms-settings:network-wifi",
            "settings_bluetooth": "ms-settings:bluetooth",
            "settings": "ms-settings:",
        }
        if act in uri_map:
            os.startfile(uri_map[act])  # type: ignore[attr-defined]
            return make_result("system_action", True, True, f"Opened Windows {act}.")
        if act == "task_manager":
            os.startfile("taskmgr.exe")  # type: ignore[attr-defined]
            return make_result("system_action", True, True, "Opened Windows Task Manager.")
        return make_result("system_action", False, False, f"Unsupported system action: {action}", "Unsupported")
    except Exception as exc:
        return make_result("system_action", False, False, f"System action failed: {exc}", str(exc))
