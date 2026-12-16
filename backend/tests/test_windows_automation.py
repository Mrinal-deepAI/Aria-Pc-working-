from __future__ import annotations

import asyncio
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from backend.automation import windows_controller as wc
from backend.automation.browser_controller import browser_controller
from backend.automation.verification import verify_file_exists, verify_folder_exists


def record(test_name: str, passed: bool, detail: str) -> bool:
    status = "PASS" if passed else "FAIL"
    print(f"[{status}] {test_name} -> {detail}")
    return passed


async def run_all_tests() -> int:
    results: list[bool] = []

    # TEST 1: Open Notepad
    r1 = wc.open_application("Notepad")
    results.append(record("TEST 1: Open Notepad", bool(r1["success"] and r1["verified"]), r1["details"]))

    # TEST 2: Open Calculator
    r2 = wc.open_application("Calculator")
    results.append(record("TEST 2: Open Calculator", bool(r2["success"] and r2["verified"]), r2["details"]))

    # TEST 3: Open Google Chrome
    r3 = wc.open_application("Google Chrome")
    results.append(record("TEST 3: Open Google Chrome", bool(r3["success"] and r3["verified"]), r3["details"]))

    # TEST 4: Open Google and search for Python tutorials
    r4 = await browser_controller.google_search("Python tutorials")
    r4_ok = bool(r4["success"] and r4["verified"] and len(r4.get("results", [])) > 0)
    results.append(record("TEST 4: Search Google for Python tutorials", r4_ok, r4["details"]))

    # TEST 5: Create folder named ARIA_TEST on Desktop
    r5 = wc.create_folder("Desktop/ARIA_TEST")
    ok5, msg5 = verify_folder_exists(wc.resolve_user_path("Desktop/ARIA_TEST"))
    results.append(record("TEST 5: Create Desktop/ARIA_TEST folder", bool(r5["success"] and ok5), msg5))

    # TEST 6: Create text file containing Hello ARIA
    test6_path = "Desktop/ARIA_TEST/hello_aria.txt"
    r6 = wc.create_file(test6_path, "Hello ARIA")
    ok6, msg6, _ = verify_file_exists(wc.resolve_user_path(test6_path), expected_content="Hello ARIA")
    results.append(record("TEST 6: Create text file with Hello ARIA", bool(r6["success"] and ok6), msg6))

    # TEST 7: Open Notepad, type a sentence and save it
    sentence = "Hello ARIA automated Notepad test."
    save_target = wc.resolve_user_path("Desktop/ARIA_TEST/notepad_saved.txt")
    if save_target.exists():
        save_target.unlink()

    wc.open_application("Notepad")
    time.sleep(1.5)
    wc.switch_application("Notepad")
    time.sleep(0.8)
    wc.type_text(sentence)
    time.sleep(0.6)
    wc.hotkey("ctrl+shift+s")
    time.sleep(1.5)
    # Focus Save As dialog reliably via pywinauto if open
    try:
        from pywinauto import Desktop
        dlg = Desktop(backend="uia").window(title_re=".*Save.*")
        dlg.wait("visible", timeout=4)
        edit = dlg.child_window(title="File name:", control_type="Edit")
        edit.set_focus()
        edit.set_edit_text(str(save_target))
        time.sleep(0.3)
        dlg.child_window(title="Save", control_type="Button").click_input()
    except Exception:
        wc.type_text(str(save_target))
        time.sleep(0.5)
        wc.press_key("enter")
    time.sleep(1.5)
    ok7, msg7, _ = verify_file_exists(save_target, expected_content=sentence)
    results.append(record("TEST 7: Open Notepad, type sentence, and save", ok7, msg7))

    # Cleanly close browser before event loop exits
    if browser_controller._context is not None:
        await browser_controller._context.close()
    if browser_controller._playwright is not None:
        await browser_controller._playwright.stop()

    passed_count = sum(1 for x in results if x)
    print(f"\nSUMMARY: {passed_count}/{len(results)} tests PASSED.")
    return 0 if passed_count == len(results) else 1


if __name__ == "__main__":
    raise SystemExit(asyncio.run(run_all_tests()))
