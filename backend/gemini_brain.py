from __future__ import annotations

import asyncio
import json
import uuid
from datetime import datetime, timezone
from typing import Any, Callable

from google import genai
from google.genai import types

from .automation import windows_controller as wc
from .automation.browser_controller import browser_controller
from .config import get_api_key, get_model_name
from .db import (
    add_activity_log,
    get_all_preferences,
    get_recent_messages,
    save_message,
    save_task_run,
    set_preference,
)
from .security import permission_manager


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


TOOL_DECLARATIONS = [
    types.FunctionDeclaration(
        name="create_task_plan",
        description="Create a structured multi-step task plan for the user request and display it in the ARIA dashboard.",
        parameters=types.Schema(
            type=types.Type.OBJECT,
            properties={
                "understoodIntent": types.Schema(type=types.Type.STRING),
                "tasks": types.Schema(
                    type=types.Type.ARRAY,
                    items=types.Schema(
                        type=types.Type.OBJECT,
                        properties={
                            "name": types.Schema(type=types.Type.STRING),
                            "description": types.Schema(type=types.Type.STRING),
                        },
                        required=["name", "description"],
                    ),
                ),
            },
            required=["understoodIntent", "tasks"],
        ),
    ),
    types.FunctionDeclaration(
        name="update_task_step",
        description="Update status and progress of a task step in the current plan.",
        parameters=types.Schema(
            type=types.Type.OBJECT,
            properties={
                "stepIndex": types.Schema(type=types.Type.INTEGER),
                "status": types.Schema(type=types.Type.STRING, description="PENDING | IN_PROGRESS | COMPLETED | FAILED | WAITING_FOR_APPROVAL"),
                "progress": types.Schema(type=types.Type.INTEGER),
                "result": types.Schema(type=types.Type.STRING),
                "activeApplication": types.Schema(type=types.Type.STRING),
            },
            required=["stepIndex", "status", "progress"],
        ),
    ),
    types.FunctionDeclaration(
        name="open_application",
        description="Open a real Windows desktop application (e.g., chrome, firefox, notepad, calculator, vscode, explorer, microsoft store, epson scan) and verify its process/window.",
        parameters=types.Schema(
            type=types.Type.OBJECT,
            properties={
                "application": types.Schema(type=types.Type.STRING),
                "target_arg": types.Schema(type=types.Type.STRING, description="Optional URL or file path argument"),
            },
            required=["application"],
        ),
    ),
    types.FunctionDeclaration(
        name="close_application",
        description="Close a running Windows application.",
        parameters=types.Schema(
            type=types.Type.OBJECT,
            properties={"application": types.Schema(type=types.Type.STRING)},
            required=["application"],
        ),
    ),
    types.FunctionDeclaration(
        name="switch_application",
        description="Switch focus to an open window by app name or window title.",
        parameters=types.Schema(
            type=types.Type.OBJECT,
            properties={"app_or_title": types.Schema(type=types.Type.STRING)},
            required=["app_or_title"],
        ),
    ),
    types.FunctionDeclaration(
        name="minimize_window",
        description="Minimize an open window.",
        parameters=types.Schema(
            type=types.Type.OBJECT,
            properties={"app_or_title": types.Schema(type=types.Type.STRING)},
            required=["app_or_title"],
        ),
    ),
    types.FunctionDeclaration(
        name="maximize_window",
        description="Maximize an open window.",
        parameters=types.Schema(
            type=types.Type.OBJECT,
            properties={"app_or_title": types.Schema(type=types.Type.STRING)},
            required=["app_or_title"],
        ),
    ),
    types.FunctionDeclaration(
        name="type_text",
        description="Type text into the currently focused Windows application.",
        parameters=types.Schema(
            type=types.Type.OBJECT,
            properties={"text": types.Schema(type=types.Type.STRING)},
            required=["text"],
        ),
    ),
    types.FunctionDeclaration(
        name="press_key",
        description="Press a single keyboard key (e.g., enter, tab, escape).",
        parameters=types.Schema(
            type=types.Type.OBJECT,
            properties={"key": types.Schema(type=types.Type.STRING)},
            required=["key"],
        ),
    ),
    types.FunctionDeclaration(
        name="hotkey",
        description="Press a keyboard shortcut (e.g., ctrl+s, ctrl+c, alt+f4).",
        parameters=types.Schema(
            type=types.Type.OBJECT,
            properties={"keys": types.Schema(type=types.Type.STRING, description="Plus-separated keys like ctrl+s")},
            required=["keys"],
        ),
    ),
    types.FunctionDeclaration(
        name="mouse_click",
        description="Click the mouse at screen coordinates (x, y).",
        parameters=types.Schema(
            type=types.Type.OBJECT,
            properties={
                "x": types.Schema(type=types.Type.INTEGER),
                "y": types.Schema(type=types.Type.INTEGER),
                "button": types.Schema(type=types.Type.STRING),
                "clicks": types.Schema(type=types.Type.INTEGER),
            },
            required=["x", "y"],
        ),
    ),
    types.FunctionDeclaration(
        name="scroll_page",
        description="Scroll up or down in the active window.",
        parameters=types.Schema(
            type=types.Type.OBJECT,
            properties={
                "direction": types.Schema(type=types.Type.STRING),
                "amount": types.Schema(type=types.Type.INTEGER),
            },
            required=["direction"],
        ),
    ),
    types.FunctionDeclaration(
        name="open_website",
        description="Open a URL in the user's Windows default browser (or a specific browser if requested, e.g. firefox, chrome, edge).",
        parameters=types.Schema(
            type=types.Type.OBJECT,
            properties={
                "url": types.Schema(type=types.Type.STRING),
                "browser": types.Schema(type=types.Type.STRING, description="Optional specific browser: firefox | chrome | edge. Leave empty for default browser."),
            },
            required=["url"],
        ),
    ),
    types.FunctionDeclaration(
        name="search_google",
        description="Search Google in the default browser (or Playwright Chrome when extracting results).",
        parameters=types.Schema(
            type=types.Type.OBJECT,
            properties={
                "query": types.Schema(type=types.Type.STRING),
                "browser": types.Schema(type=types.Type.STRING, description="Optional specific browser: firefox | chrome | edge. Leave empty for default browser."),
                "extract_results": types.Schema(type=types.Type.BOOLEAN, description="Set true when you need to read search result links/snippets."),
            },
            required=["query"],
        ),
    ),
    types.FunctionDeclaration(
        name="play_youtube",
        description="Find the direct YouTube video link for a song/video query and open it directly in the default (or specified) browser.",
        parameters=types.Schema(
            type=types.Type.OBJECT,
            properties={
                "query": types.Schema(type=types.Type.STRING, description="Song or video title to play"),
                "browser": types.Schema(type=types.Type.STRING, description="Optional specific browser: firefox | chrome | edge"),
            },
            required=["query"],
        ),
    ),
    types.FunctionDeclaration(
        name="open_whatsapp_direct",
        description="Open WhatsApp Web directly with a phone number and pre-filled message URL (https://web.whatsapp.com/send?phone=...&text=...).",
        parameters=types.Schema(
            type=types.Type.OBJECT,
            properties={
                "phone": types.Schema(type=types.Type.STRING, description="Phone number with or without country code"),
                "message": types.Schema(type=types.Type.STRING, description="Message to pre-fill"),
                "browser": types.Schema(type=types.Type.STRING, description="Optional specific browser"),
            },
            required=["phone", "message"],
        ),
    ),
    types.FunctionDeclaration(
        name="wait_seconds",
        description="Wait for a specified number of seconds (1-20) for an app or webpage (like WhatsApp Web) to finish loading.",
        parameters=types.Schema(
            type=types.Type.OBJECT,
            properties={"seconds": types.Schema(type=types.Type.INTEGER)},
            required=["seconds"],
        ),
    ),
    types.FunctionDeclaration(
        name="read_page_content",
        description="Read text and links from the active Chrome webpage.",
        parameters=types.Schema(type=types.Type.OBJECT, properties={}),
    ),
    types.FunctionDeclaration(
        name="click_element",
        description="Click an element on the current Chrome webpage by CSS selector or visible text.",
        parameters=types.Schema(
            type=types.Type.OBJECT,
            properties={"target": types.Schema(type=types.Type.STRING)},
            required=["target"],
        ),
    ),
    types.FunctionDeclaration(
        name="fill_input",
        description="Fill a form input on the current Chrome webpage and verify by readback.",
        parameters=types.Schema(
            type=types.Type.OBJECT,
            properties={
                "selector_or_label": types.Schema(type=types.Type.STRING),
                "value": types.Schema(type=types.Type.STRING),
            },
            required=["selector_or_label", "value"],
        ),
    ),
    types.FunctionDeclaration(
        name="select_dropdown",
        description="Select a dropdown option on the current Chrome webpage.",
        parameters=types.Schema(
            type=types.Type.OBJECT,
            properties={
                "selector_or_label": types.Schema(type=types.Type.STRING),
                "value": types.Schema(type=types.Type.STRING),
            },
            required=["selector_or_label", "value"],
        ),
    ),
    types.FunctionDeclaration(
        name="upload_file",
        description="Upload a local file to a webpage file input.",
        parameters=types.Schema(
            type=types.Type.OBJECT,
            properties={
                "selector": types.Schema(type=types.Type.STRING),
                "file_path": types.Schema(type=types.Type.STRING),
            },
            required=["selector", "file_path"],
        ),
    ),
    types.FunctionDeclaration(
        name="download_file",
        description="Download a file by clicking a webpage element.",
        parameters=types.Schema(
            type=types.Type.OBJECT,
            properties={
                "trigger_selector": types.Schema(type=types.Type.STRING),
                "save_dir": types.Schema(type=types.Type.STRING),
            },
            required=["trigger_selector"],
        ),
    ),
    types.FunctionDeclaration(
        name="manage_tabs",
        description="List, open new, switch, or close Google Chrome tabs.",
        parameters=types.Schema(
            type=types.Type.OBJECT,
            properties={
                "action": types.Schema(type=types.Type.STRING),
                "index_or_url": types.Schema(type=types.Type.STRING),
            },
            required=["action"],
        ),
    ),
    types.FunctionDeclaration(
        name="whatsapp_send_message",
        description="Open WhatsApp Web, find a contact, send a message (after user approval), and verify it appears.",
        parameters=types.Schema(
            type=types.Type.OBJECT,
            properties={
                "contact_name": types.Schema(type=types.Type.STRING),
                "message": types.Schema(type=types.Type.STRING),
            },
            required=["contact_name", "message"],
        ),
    ),
    types.FunctionDeclaration(
        name="create_folder",
        description="Create a folder (supports Desktop/..., Downloads/..., Documents/...) and verify it exists.",
        parameters=types.Schema(
            type=types.Type.OBJECT,
            properties={"folder_path": types.Schema(type=types.Type.STRING)},
            required=["folder_path"],
        ),
    ),
    types.FunctionDeclaration(
        name="create_file",
        description="Create a file with content and verify it exists on disk.",
        parameters=types.Schema(
            type=types.Type.OBJECT,
            properties={
                "file_path": types.Schema(type=types.Type.STRING),
                "content": types.Schema(type=types.Type.STRING),
            },
            required=["file_path", "content"],
        ),
    ),
    types.FunctionDeclaration(
        name="rename_file",
        description="Rename a file or folder.",
        parameters=types.Schema(
            type=types.Type.OBJECT,
            properties={
                "target_path": types.Schema(type=types.Type.STRING),
                "new_name": types.Schema(type=types.Type.STRING),
            },
            required=["target_path", "new_name"],
        ),
    ),
    types.FunctionDeclaration(
        name="move_file",
        description="Move a file or folder.",
        parameters=types.Schema(
            type=types.Type.OBJECT,
            properties={
                "src_path": types.Schema(type=types.Type.STRING),
                "dest_path": types.Schema(type=types.Type.STRING),
            },
            required=["src_path", "dest_path"],
        ),
    ),
    types.FunctionDeclaration(
        name="copy_file",
        description="Copy a file or folder.",
        parameters=types.Schema(
            type=types.Type.OBJECT,
            properties={
                "src_path": types.Schema(type=types.Type.STRING),
                "dest_path": types.Schema(type=types.Type.STRING),
            },
            required=["src_path", "dest_path"],
        ),
    ),
    types.FunctionDeclaration(
        name="delete_file",
        description="Delete a file or folder (requires user approval).",
        parameters=types.Schema(
            type=types.Type.OBJECT,
            properties={"target_path": types.Schema(type=types.Type.STRING)},
            required=["target_path"],
        ),
    ),
    types.FunctionDeclaration(
        name="search_files",
        description="Search for files in a directory.",
        parameters=types.Schema(
            type=types.Type.OBJECT,
            properties={
                "directory": types.Schema(type=types.Type.STRING),
                "query": types.Schema(type=types.Type.STRING),
            },
            required=["directory", "query"],
        ),
    ),
    types.FunctionDeclaration(
        name="read_file_content",
        description="Read a text/document file or list a directory.",
        parameters=types.Schema(
            type=types.Type.OBJECT,
            properties={"file_path": types.Schema(type=types.Type.STRING)},
            required=["file_path"],
        ),
    ),
    types.FunctionDeclaration(
        name="open_path_in_explorer",
        description="Open a file or folder in Windows Explorer / default app.",
        parameters=types.Schema(
            type=types.Type.OBJECT,
            properties={"target_path": types.Schema(type=types.Type.STRING)},
            required=["target_path"],
        ),
    ),
    types.FunctionDeclaration(
        name="get_running_processes",
        description="List currently running windowed applications on Windows.",
        parameters=types.Schema(type=types.Type.OBJECT, properties={}),
    ),
    types.FunctionDeclaration(
        name="analyze_screen",
        description="Capture the current Windows screen and analyze what is visible (windows, text, buttons, coordinates) using Gemini Vision.",
        parameters=types.Schema(
            type=types.Type.OBJECT,
            properties={
                "question": types.Schema(type=types.Type.STRING, description="What to look for or read on the screen"),
            },
        ),
    ),
    types.FunctionDeclaration(
        name="set_volume",
        description="Set the Windows PC master speaker volume (0-100%) and optionally mute/unmute.",
        parameters=types.Schema(
            type=types.Type.OBJECT,
            properties={
                "level": types.Schema(type=types.Type.INTEGER, description="Volume percentage 0-100"),
                "mute": types.Schema(type=types.Type.BOOLEAN, description="Optional true to mute, false to unmute"),
            },
            required=["level"],
        ),
    ),
    types.FunctionDeclaration(
        name="set_brightness",
        description="Set the Windows screen brightness (0-100%).",
        parameters=types.Schema(
            type=types.Type.OBJECT,
            properties={"level": types.Schema(type=types.Type.INTEGER, description="Brightness 0-100")},
            required=["level"],
        ),
    ),
    types.FunctionDeclaration(
        name="media_control",
        description="Control media playback or quick volume keys: play_pause | next | previous | mute | volume_up | volume_down.",
        parameters=types.Schema(
            type=types.Type.OBJECT,
            properties={"action": types.Schema(type=types.Type.STRING)},
            required=["action"],
        ),
    ),
    types.FunctionDeclaration(
        name="system_action",
        description="Perform a Windows system action: lock_screen | task_manager | settings | settings_sound | settings_display | settings_wifi | settings_bluetooth.",
        parameters=types.Schema(
            type=types.Type.OBJECT,
            properties={"action": types.Schema(type=types.Type.STRING)},
            required=["action"],
        ),
    ),
    types.FunctionDeclaration(
        name="save_user_preference",
        description="Save a non-sensitive user preference locally.",
        parameters=types.Schema(
            type=types.Type.OBJECT,
            properties={
                "key": types.Schema(type=types.Type.STRING),
                "value": types.Schema(type=types.Type.STRING),
            },
            required=["key", "value"],
        ),
    ),
]


def _build_system_instruction(prefs: dict[str, str]) -> str:
    pref_text = "\n".join(f"- {k}: {v}" for k, v in prefs.items()) or "(none)"
    return f"""You are ARIA (Advanced Responsive Intelligent Assistant), a real Windows computer automation operator.
Slogan: "ARIA — Thinks with AI. Acts on Windows. Reports the Truth."

STRICT ZERO FAKE COMPLETION POLICY:
1. You MUST execute real Windows actions through the provided tools. NEVER claim an action succeeded unless the tool returned `"success": true` AND `"verified": true`.
2. If a tool returns `"success": false` or `"verified": false`, report the exact error/status honestly. Do NOT fabricate success.
3. MANDATORY FAST STEP-BY-STEP TASK PLANNING:
   - For EVERY actionable command, divide the request into 2 to 5 concise, clear subtasks by calling `create_task_plan` FIRST.
   - To execute FAST, batch `update_task_step` in the SAME turn alongside your action tool calls (for example: call `update_task_step(0, COMPLETED)` + `update_task_step(1, IN_PROGRESS)` + `next_tool(...)` together in one turn instead of wasting extra turns).
   - Closed-loop verification: Execute Action -> Verify Result (`analyze_screen` for visual UI feedback when needed, or file/process/browser verification) -> Repeat until every step is verified complete.
   - Heavy GUI apps (e.g., Adobe Photoshop, Word, Excel): wait 3-4 seconds after `open_application` before pressing `ctrl+n` or menu shortcuts. When a dialog (like Photoshop's "New" dialog for A4/A5/custom size) is open:
     * NEVER guess field focus with `Tab` or blindly press `Enter`!
     * Use `analyze_screen` to check if the size (e.g. A4, A5) is in the Preset Sizes dropdown, OR click the exact `(x, y)` of Width, Units (set to `mm` or `cm` or `inches`), and Height using `mouse_click` + `hotkey("ctrl+a")` + `type_text`.
     * Before clicking `OK`, ALWAYS call `analyze_screen` to verify the dialog actually shows the requested Width, Height, and Units (e.g., A5 = 148 x 210 mm, A4 = 210 x 297 mm), and only then click the `OK` button!
   - For Notepad save flows, after typing in Notepad, you can either drive Save (`hotkey("ctrl+s")`, wait, type path, `press_key("enter")`) and verify with `read_file_content`, OR use `create_file` and open it if dialog automation fails. Always verify the saved file on disk!
4. Support English, Bengali (বাংলা), and mixed Bengali-English ("Banglish") naturally.
5. BROWSER SELECTION RULE (USE REAL DEFAULT BROWSER):
   - Always open websites, Google searches, and WhatsApp Web in the user's **Windows Default Browser** (`open_website` / `search_google` with no `browser` argument), UNLESS the user explicitly names a specific browser (e.g., "in Firefox", "in Chrome", "in Edge"), in which case pass `browser="firefox"` / `"chrome"` / `"edge"`.
   - NEVER open a separate/blank Playwright browser window when the user just wants to open a site, search, or send a WhatsApp message. Instead, open it in their real browser and use `wait_seconds` + `analyze_screen` (see the screen) + `mouse_click` + `type_text` + `press_key`.
7. DIRECT-LINK SHORTCUTS (FASTEST & CLEANEST):
   - When the user asks to play a song or video on YouTube (e.g., "play a Bengali song on YouTube"), use `play_youtube(query=...)` which finds the direct `https://www.youtube.com/watch?v=...` link and opens it immediately! If you want to skip an ad, call `wait_seconds(6)`, `analyze_screen` to check for a "Skip" / "Skip Ad" button, and `mouse_click(x, y)` if present.
   - If the user provides a phone number for WhatsApp (or it is saved in preferences), use `open_whatsapp_direct(phone=..., message=...)` to open the pre-filled chat link directly, then `wait_seconds(6)` and `press_key("enter")` after it loads!
   - Always prefer direct deep links over multi-step UI clicking whenever possible.
6. WHATSAPP & BROWSER MOUSE-CLICK RULE (NO Ctrl+F, when no phone number is known):
   - NEVER use `hotkey("ctrl+f")` to search for contacts, buttons, or elements in a browser or WhatsApp Web!
   - Always interact visually with real mouse clicks:
     1) Open `https://web.whatsapp.com` using `open_website(url="https://web.whatsapp.com")` (or with `browser="firefox"` if requested).
     2) Call `wait_seconds(6)` and then `analyze_screen(question="Is WhatsApp Web loaded and showing the chat list and Search box, or still loading / showing QR code?")`. Repeat `wait_seconds(4)` + `analyze_screen` if still loading.
     3) Call `analyze_screen(question="Give the exact (x, y) pixel coordinates of the WhatsApp 'Search or start a new chat' input box.")`, then call `mouse_click(x, y)` on that Search box!
     4) Call `type_text(contact_name)`, then `wait_seconds(2)`.
     5) Call `analyze_screen(question="Give the exact (x, y) pixel coordinates of the matching contact chat row in the left sidebar.")`, then call `mouse_click(x, y)` on that contact!
     6) Call `analyze_screen(question="Give the exact (x, y) pixel coordinates of the 'Type a message' input box at the bottom.")`, call `mouse_click(x, y)` on it, call `type_text(message)`, and press `press_key("enter")` (or `mouse_click` the Send icon)!

Saved User Preferences:
{pref_text}
"""


async def _execute_tool(name: str, args: dict[str, Any], run: dict[str, Any]) -> dict[str, Any]:
    if name == "open_application":
        app = str(args.get("application", ""))
        run["activeApplication"] = app
        return await asyncio.to_thread(wc.open_application, app, args.get("target_arg"))
    if name == "close_application":
        return await asyncio.to_thread(wc.close_application, str(args.get("application", "")))
    if name == "switch_application":
        app = str(args.get("app_or_title", ""))
        run["activeApplication"] = app
        return await asyncio.to_thread(wc.switch_application, app)
    if name == "minimize_window":
        return await asyncio.to_thread(wc.minimize_window, str(args.get("app_or_title", "")))
    if name == "maximize_window":
        return await asyncio.to_thread(wc.maximize_window, str(args.get("app_or_title", "")))
    if name == "type_text":
        return await asyncio.to_thread(wc.type_text, str(args.get("text", "")))
    if name == "press_key":
        return await asyncio.to_thread(wc.press_key, str(args.get("key", "")))
    if name == "hotkey":
        return await asyncio.to_thread(wc.hotkey, str(args.get("keys", "")))
    if name == "mouse_click":
        return await asyncio.to_thread(
            wc.mouse_click,
            int(args.get("x", 0)),
            int(args.get("y", 0)),
            str(args.get("button", "left")),
            int(args.get("clicks", 1)),
        )
    if name == "scroll_page":
        return await asyncio.to_thread(wc.scroll_page, str(args.get("direction", "down")), int(args.get("amount", 3)))
    if name == "open_website":
        url = str(args.get("url", ""))
        target = url if url.startswith(("http://", "https://")) else f"https://{url}"
        specific_browser = (args.get("browser") or "").strip().lower()
        if specific_browser:
            run["activeApplication"] = specific_browser
            return await asyncio.to_thread(wc.open_application, specific_browser, target)
        run["activeApplication"] = "Default Browser"
        return await asyncio.to_thread(wc.open_website, target)
    if name == "search_google":
        query = str(args.get("query", ""))
        specific_browser = (args.get("browser") or "").strip().lower()
        extract = bool(args.get("extract_results", False))
        if extract:
            run["activeApplication"] = "Google Chrome"
            return await browser_controller.google_search(query)
        if specific_browser:
            import urllib.parse
            url = f"https://www.google.com/search?q={urllib.parse.quote_plus(query)}"
            run["activeApplication"] = specific_browser
            return await asyncio.to_thread(wc.open_application, specific_browser, url)
        run["activeApplication"] = "Default Browser"
        return await asyncio.to_thread(wc.search_google, query)
    if name == "play_youtube":
        query = str(args.get("query", ""))
        browser = args.get("browser")
        run["activeApplication"] = str(browser or "Default Browser")
        return await asyncio.to_thread(wc.play_youtube, query, browser)
    if name == "open_whatsapp_direct":
        phone = str(args.get("phone", ""))
        message = str(args.get("message", ""))
        browser = args.get("browser")
        run["activeApplication"] = str(browser or "Default Browser")
        return await asyncio.to_thread(wc.open_whatsapp_direct, phone, message, browser)
    if name == "wait_seconds":
        secs = max(1, min(20, int(args.get("seconds", 3))))
        await asyncio.sleep(secs)
        return {"success": True, "verified": True, "details": f"Waited {secs} second(s)."}
    if name == "read_page_content":
        run["activeApplication"] = "Google Chrome"
        return await browser_controller.read_page_content()
    if name == "click_element":
        run["activeApplication"] = "Google Chrome"
        return await browser_controller.click_element(str(args.get("target", "")))
    if name == "fill_input":
        run["activeApplication"] = "Google Chrome"
        return await browser_controller.fill_input(str(args.get("selector_or_label", "")), str(args.get("value", "")))
    if name == "select_dropdown":
        run["activeApplication"] = "Google Chrome"
        return await browser_controller.select_dropdown(str(args.get("selector_or_label", "")), str(args.get("value", "")))
    if name == "upload_file":
        run["activeApplication"] = "Google Chrome"
        return await browser_controller.upload_file(str(args.get("selector", "")), str(args.get("file_path", "")))
    if name == "download_file":
        run["activeApplication"] = "Google Chrome"
        return await browser_controller.download_file(str(args.get("trigger_selector", "")), str(args.get("save_dir", "Downloads")))
    if name == "manage_tabs":
        run["activeApplication"] = "Google Chrome"
        return await browser_controller.manage_tabs(str(args.get("action", "list")), args.get("index_or_url"))
    if name == "whatsapp_send_message":
        run["activeApplication"] = "WhatsApp Web"
        return await browser_controller.whatsapp_send_message(str(args.get("contact_name", "")), str(args.get("message", "")))
    if name == "create_folder":
        return await asyncio.to_thread(wc.create_folder, str(args.get("folder_path", "")))
    if name == "create_file":
        res = await asyncio.to_thread(wc.create_file, str(args.get("file_path", "")), str(args.get("content", "")))
        if res.get("success") and res.get("path"):
            run["generatedFiles"].append(res["path"])
        return res
    if name == "rename_file":
        return await asyncio.to_thread(wc.rename_file, str(args.get("target_path", "")), str(args.get("new_name", "")))
    if name == "move_file":
        return await asyncio.to_thread(wc.move_file, str(args.get("src_path", "")), str(args.get("dest_path", "")))
    if name == "copy_file":
        return await asyncio.to_thread(wc.copy_file, str(args.get("src_path", "")), str(args.get("dest_path", "")))
    if name == "delete_file":
        return await asyncio.to_thread(wc.delete_file, str(args.get("target_path", "")))
    if name == "search_files":
        return await asyncio.to_thread(wc.search_files, str(args.get("directory", "Desktop")), str(args.get("query", "")))
    if name == "read_file_content":
        return await asyncio.to_thread(wc.read_file_content, str(args.get("file_path", "")))
    if name == "open_path_in_explorer":
        return await asyncio.to_thread(wc.open_path_in_explorer, str(args.get("target_path", "")))
    if name == "get_running_processes":
        procs = await asyncio.to_thread(wc.get_running_processes)
        return {"success": True, "verified": True, "details": f"Found {len(procs)} windowed apps", "processes": procs}
    if name == "analyze_screen":
        cap = await asyncio.to_thread(wc.capture_screen)
        if not cap.get("success"):
            return cap
        api_key = get_api_key()
        if not api_key:
            return cap
        try:
            from pathlib import Path
            img_bytes = Path(cap["path"]).read_bytes()
            question = str(args.get("question") or "Describe what is currently visible on the screen, including active windows, key UI elements, and approximate (x, y) pixel coordinates for clickable buttons or inputs.")
            client = genai.Client(api_key=api_key, http_options=types.HttpOptions(timeout=30000))
            vision_contents = [
                types.Content(
                    role="user",
                    parts=[
                        types.Part.from_bytes(data=img_bytes, mime_type="image/jpeg"),
                        types.Part.from_text(
                            text=(
                                f"Image resolution is {cap['width']}x{cap['height']} pixels. Active window: {cap['activeWindow']}. "
                                f"{question} "
                                f"IMPORTANT: Give actual pixel coordinates in {cap['width']}x{cap['height']} (NOT 0-1000 normalized). "
                                f"State clearly as: pixel_x=<int>, pixel_y=<int>."
                            )
                        ),
                    ],
                )
            ]
            vision_cfg = types.GenerateContentConfig()
            resp = await _generate_with_retry(client, get_model_name(), vision_contents, vision_cfg)
            analysis = getattr(resp, "text", "") or ""
            return {
                "success": True,
                "verified": True,
                "details": f"Analyzed screen ({cap['width']}x{cap['height']}): {analysis[:600]}",
                "analysis": analysis,
                "activeWindow": cap["activeWindow"],
            }
        except Exception as exc:
            return {"success": False, "verified": False, "details": f"Screen analysis failed: {exc}", "error": str(exc)}
    if name == "set_volume":
        return await asyncio.to_thread(wc.set_volume, int(args.get("level", 50)), args.get("mute"))
    if name == "set_brightness":
        return await asyncio.to_thread(wc.set_brightness, int(args.get("level", 70)))
    if name == "media_control":
        return await asyncio.to_thread(wc.media_control, str(args.get("action", "play_pause")))
    if name == "system_action":
        return await asyncio.to_thread(wc.system_action, str(args.get("action", "settings")))
    if name == "save_user_preference":
        set_preference(str(args.get("key", "")), str(args.get("value", "")))
        return {"success": True, "verified": True, "details": f"Saved preference {args.get('key')}"}
    return {"success": False, "verified": False, "details": f"Unknown tool: {name}", "error": "Unknown tool"}


def _is_retryable_gemini_error(exc: Exception) -> bool:
    msg = str(exc).upper()
    return any(code in msg for code in ("503", "504", "429", "404", "UNAVAILABLE", "DEADLINE_EXCEEDED", "RESOURCE_EXHAUSTED", "OVERLOADED", "TIMEOUT", "NOT_FOUND"))


async def _generate_with_retry(
    client: genai.Client,
    primary_model: str,
    contents: list[types.Content],
    config: types.GenerateContentConfig,
) -> Any:
    """Retry transient 503/504/429 Gemini errors with fast fallback across active models."""
    fallback_models = [primary_model]
    for alt in ("gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-3.8-flash", "gemini-3.7-flash", "gemini-3.6-flash", "gemini-3.5-flash"):
        if alt not in fallback_models:
            fallback_models.append(alt)

    last_exc: Exception | None = None
    for model_idx, model_name in enumerate(fallback_models):
        attempts = 1
        for attempt in range(attempts):
            await permission_manager.wait_if_paused()
            try:
                effective_cfg = config
                if "2.0" in model_name and getattr(config, "thinking_config", None) is not None:
                    effective_cfg = types.GenerateContentConfig(
                        system_instruction=config.system_instruction,
                        tools=config.tools,
                    )
                return await asyncio.to_thread(
                    client.models.generate_content,
                    model=model_name,
                    contents=contents,
                    config=effective_cfg,
                )
            except Exception as exc:
                last_exc = exc
                if not _is_retryable_gemini_error(exc):
                    raise
                await asyncio.sleep(0.3)

    if last_exc is not None:
        raise last_exc
    raise RuntimeError("Gemini generation failed.")


async def process_user_command(user_text: str, emit: Callable[[dict[str, Any]], Any]) -> dict[str, Any]:
    api_key = get_api_key()
    if not api_key:
        err_msg = {
            "id": str(uuid.uuid4()),
            "role": "aria",
            "content": "Gemini API key is not configured yet. Please enter your API key in Settings.",
            "timestamp": _now_iso(),
            "isError": True,
        }
        save_message(err_msg)
        await emit({"type": "CHAT_MESSAGE", "message": err_msg})
        await emit({"type": "STATUS_UPDATE", "status": "ERROR", "detail": "API key missing"})
        return {"ok": False, "error": "API key missing"}

    user_msg = {
        "id": str(uuid.uuid4()),
        "role": "user",
        "content": user_text,
        "timestamp": _now_iso(),
    }
    save_message(user_msg)
    await emit({"type": "CHAT_MESSAGE", "message": user_msg})

    permission_manager.start_run()
    run_id = str(uuid.uuid4())
    current_run: dict[str, Any] = {
        "id": run_id,
        "userCommand": user_text,
        "understoodIntent": "Analyzing command with Gemini...",
        "currentAction": "Planning actions",
        "activeApplication": None,
        "overallProgress": 5,
        "status": "RUNNING",
        "createdAt": _now_iso(),
        "completedAt": None,
        "summary": None,
        "generatedFiles": [],
        "tasks": [],
    }
    save_task_run(current_run)
    await emit({"type": "TASK_RUN_UPDATE", "run": current_run})
    await emit({"type": "STATUS_UPDATE", "status": "PROCESSING", "detail": "Analyzing command..."})

    async def log_event(level: str, tool_name: str | None, message: str, details: str | None = None) -> None:
        log = {
            "id": str(uuid.uuid4()),
            "timestamp": _now_iso(),
            "level": level,
            "toolName": tool_name,
            "message": message,
            "details": details,
        }
        add_activity_log(log)
        await emit({"type": "ACTIVITY_LOG", "log": log})

    await log_event("INFO", None, f'Received command: "{user_text}"')
    completed_actions: list[str] = []
    any_failed = False

    try:
        client = genai.Client(api_key=api_key, http_options=types.HttpOptions(timeout=30000))
        model = get_model_name()

        history_msgs = [
            m for m in get_recent_messages(10)
            if m["id"] != user_msg["id"] and m["role"] in ("user", "aria")
        ]
        contents: list[types.Content] = []
        for m in history_msgs:
            role = "user" if m["role"] == "user" else "model"
            contents.append(types.Content(role=role, parts=[types.Part.from_text(text=m["content"])]))
        contents.append(types.Content(role="user", parts=[types.Part.from_text(text=user_text)]))

        config = types.GenerateContentConfig(
            system_instruction=_build_system_instruction(get_all_preferences()),
            tools=[types.Tool(function_declarations=TOOL_DECLARATIONS)],
        )

        final_reply = ""
        for _turn in range(30):
            await permission_manager.wait_if_paused()
            resp = await _generate_with_retry(client, model, contents, config)
            if permission_manager.is_aborted:
                raise RuntimeError("EXECUTION_ABORTED")

            cand = resp.candidates[0] if resp.candidates else None
            parts = cand.content.parts if cand and cand.content and cand.content.parts else []
            fn_calls = [p for p in parts if p.function_call]

            if not fn_calls:
                final_reply = resp.text or "Done."
                break

            contents.append(types.Content(role="model", parts=parts))
            fn_resp_parts: list[types.Part] = []

            for p in fn_calls:
                await permission_manager.wait_if_paused()
                fc = p.function_call
                tool_name = fc.name or ""
                args = dict(fc.args or {})

                if tool_name == "create_task_plan":
                    current_run["understoodIntent"] = str(args.get("understoodIntent", user_text))
                    raw_tasks = args.get("tasks") or []
                    current_run["tasks"] = [
                        {
                            "id": str(uuid.uuid4()),
                            "runId": run_id,
                            "orderIndex": idx,
                            "name": str(t.get("name", f"Task {idx+1}")),
                            "description": str(t.get("description", "")),
                            "status": "PENDING",
                            "progress": 0,
                            "startTime": None,
                            "completionTime": None,
                            "result": None,
                        }
                        for idx, t in enumerate(raw_tasks)
                    ]
                    current_run["currentAction"] = "Task plan created"
                    current_run["overallProgress"] = 10
                    save_task_run(current_run)
                    await emit({"type": "TASK_RUN_UPDATE", "run": current_run})
                    res_obj: dict[str, Any] = {"success": True, "verified": True, "taskCount": len(current_run["tasks"])}

                elif tool_name == "update_task_step":
                    idx = int(args.get("stepIndex", 0))
                    if 0 <= idx < len(current_run["tasks"]):
                        task = current_run["tasks"][idx]
                        st = str(args.get("status", "IN_PROGRESS"))
                        task["status"] = st
                        task["progress"] = int(args.get("progress", 100 if st == "COMPLETED" else 50))
                        if st == "IN_PROGRESS" and not task["startTime"]:
                            task["startTime"] = _now_iso()
                        if st in ("COMPLETED", "FAILED"):
                            task["completionTime"] = _now_iso()
                        if args.get("result"):
                            task["result"] = str(args["result"])
                        if args.get("activeApplication"):
                            current_run["activeApplication"] = str(args["activeApplication"])
                        current_run["currentAction"] = f"{task['name']}: {task['description']}"
                        total = max(1, len(current_run["tasks"]))
                        current_run["overallProgress"] = min(99, max(10, round(sum(t["progress"] for t in current_run["tasks"]) / total)))
                        save_task_run(current_run)
                        await emit({"type": "TASK_RUN_UPDATE", "run": current_run})
                    res_obj = {"success": True, "verified": True}

                else:
                    policy = permission_manager.check_tool_policy(tool_name)
                    if not policy["allowed"]:
                        res_obj = {"success": False, "verified": False, "error": f'Tool "{tool_name}" is disabled.'}
                        await log_event("WARN", tool_name, f"Blocked disabled tool: {tool_name}")
                    else:
                        approved = True
                        if policy["requiresConfirmation"]:
                            await emit({"type": "STATUS_UPDATE", "status": "WAITING_FOR_APPROVAL", "detail": f"Approval required: {tool_name}"})
                            await log_event("APPROVAL", tool_name, f"Requesting approval for {tool_name}", json.dumps(args))
                            approved = await permission_manager.request_approval(
                                run_id,
                                tool_name,
                                policy["category"],
                                f"Approve {tool_name.replace('_', ' ')}?",
                                f'ARIA wants to execute "{tool_name}" ({policy["category"]}).',
                                args,
                                emit,
                            )
                            await emit({"type": "APPROVAL_RESOLVED", "requestId": run_id, "approved": approved})

                        if not approved:
                            res_obj = {"success": False, "verified": False, "error": f'User rejected "{tool_name}".'}
                            await log_event("WARN", tool_name, f"User rejected {tool_name}")
                        else:
                            await emit({"type": "STATUS_UPDATE", "status": "EXECUTING", "detail": f"Running {tool_name}"})
                            current_run["currentAction"] = f"Executing {tool_name.replace('_', ' ')}"
                            save_task_run(current_run)
                            await emit({"type": "TASK_RUN_UPDATE", "run": current_run})

                            res_obj = await _execute_tool(tool_name, args, current_run)
                            if res_obj.get("success") and res_obj.get("verified"):
                                detail = str(res_obj.get("details") or f"{tool_name} verified")
                                completed_actions.append(detail)
                                await log_event("ACTION", tool_name, detail)
                            else:
                                any_failed = True
                                err_detail = str(res_obj.get("error") or res_obj.get("details") or f"{tool_name} failed")
                                await log_event("ERROR", tool_name, err_detail)

                fn_resp_parts.append(types.Part.from_function_response(name=tool_name, response=res_obj))

            contents.append(types.Content(role="user", parts=fn_resp_parts))

        has_pending = any(t["status"] == "PENDING" for t in current_run["tasks"])
        for t in current_run["tasks"]:
            if t["status"] == "IN_PROGRESS":
                t["status"] = "FAILED" if any_failed else "COMPLETED"
                t["progress"] = 100 if not any_failed else t["progress"]
                t["completionTime"] = _now_iso()

        if not final_reply.strip():
            final_reply = (
                "Some steps remained incomplete because the maximum execution turns were reached."
                if has_pending
                else "All planned steps have been executed."
            )

        current_run["status"] = "PARTIALLY_COMPLETED" if (has_pending or (any_failed and completed_actions)) else ("FAILED" if any_failed else "COMPLETED")
        current_run["overallProgress"] = 100
        current_run["completedAt"] = _now_iso()
        current_run["currentAction"] = "Completed"
        current_run["summary"] = final_reply
        save_task_run(current_run)
        await emit({"type": "TASK_RUN_UPDATE", "run": current_run})

        aria_msg = {
            "id": str(uuid.uuid4()),
            "role": "aria",
            "content": final_reply,
            "timestamp": _now_iso(),
            "runId": run_id,
            "completedActions": completed_actions or None,
            "generatedFiles": current_run["generatedFiles"] or None,
        }
        save_message(aria_msg)
        await emit({"type": "CHAT_MESSAGE", "message": aria_msg})
        await emit({"type": "STATUS_UPDATE", "status": "TASK_COMPLETED", "detail": "Task completed"})
        await emit({"type": "SPEAK_TEXT", "text": final_reply, "lang": "auto"})
        return {"ok": True, "runId": run_id, "summary": final_reply}

    except Exception as exc:
        is_abort = "EXECUTION_ABORTED" in str(exc)
        msg = "Execution stopped by user." if is_abort else str(exc)
        for t in current_run["tasks"]:
            if t["status"] in ("IN_PROGRESS", "PENDING"):
                t["status"] = "FAILED"
                t["completionTime"] = _now_iso()
                t["result"] = msg
        current_run["status"] = "STOPPED" if is_abort else "FAILED"
        current_run["completedAt"] = _now_iso()
        current_run["currentAction"] = "Stopped" if is_abort else "Failed"
        current_run["summary"] = msg
        save_task_run(current_run)
        await emit({"type": "TASK_RUN_UPDATE", "run": current_run})

        err_msg = {
            "id": str(uuid.uuid4()),
            "role": "aria",
            "content": "Execution was stopped immediately." if is_abort else f"I encountered an error: {msg}",
            "timestamp": _now_iso(),
            "runId": run_id,
            "isError": not is_abort,
        }
        save_message(err_msg)
        await emit({"type": "CHAT_MESSAGE", "message": err_msg})
        await emit({"type": "STATUS_UPDATE", "status": "ONLINE" if is_abort else "ERROR", "detail": msg})
        await log_event("WARN" if is_abort else "ERROR", None, msg)
        return {"ok": False, "runId": run_id, "error": msg}
