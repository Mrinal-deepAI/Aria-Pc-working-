from __future__ import annotations

import json
import sqlite3
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

DATA_DIR = Path.cwd() / "data"
DATA_DIR.mkdir(parents=True, exist_ok=True)
DB_PATH = DATA_DIR / "aria.db"


def _conn() -> sqlite3.Connection:
    conn = sqlite3.connect(str(DB_PATH), check_same_thread=False)
    conn.row_factory = sqlite3.Row
    return conn


def init_db() -> None:
    conn = _conn()
    cur = conn.cursor()
    cur.executescript(
        """
        PRAGMA journal_mode = WAL;

        CREATE TABLE IF NOT EXISTS messages (
            id TEXT PRIMARY KEY,
            role TEXT NOT NULL,
            content TEXT NOT NULL,
            timestamp TEXT NOT NULL,
            run_id TEXT,
            completed_actions TEXT,
            generated_files TEXT,
            is_error INTEGER DEFAULT 0
        );

        CREATE TABLE IF NOT EXISTS task_runs (
            id TEXT PRIMARY KEY,
            user_command TEXT NOT NULL,
            understood_intent TEXT NOT NULL,
            current_action TEXT NOT NULL,
            active_application TEXT,
            overall_progress INTEGER DEFAULT 0,
            status TEXT NOT NULL,
            created_at TEXT NOT NULL,
            completed_at TEXT,
            summary TEXT,
            generated_files TEXT DEFAULT '[]'
        );

        CREATE TABLE IF NOT EXISTS tasks (
            id TEXT PRIMARY KEY,
            run_id TEXT NOT NULL,
            order_index INTEGER NOT NULL,
            name TEXT NOT NULL,
            description TEXT NOT NULL,
            status TEXT NOT NULL,
            progress INTEGER DEFAULT 0,
            start_time TEXT,
            completion_time TEXT,
            result TEXT
        );

        CREATE TABLE IF NOT EXISTS activity_logs (
            id TEXT PRIMARY KEY,
            timestamp TEXT NOT NULL,
            level TEXT NOT NULL,
            tool_name TEXT,
            message TEXT NOT NULL,
            details TEXT
        );

        CREATE TABLE IF NOT EXISTS preferences (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS tool_permissions (
            tool_name TEXT PRIMARY KEY,
            category TEXT NOT NULL,
            description TEXT NOT NULL,
            requires_confirmation INTEGER NOT NULL DEFAULT 0,
            enabled INTEGER NOT NULL DEFAULT 1
        );
        """
    )

    defaults = [
        ("open_application", "Application Control", "Launch desktop applications", 0, 1),
        ("close_application", "Application Control", "Close running applications", 1, 1),
        ("switch_application", "Application Control", "Switch focus to an open window", 0, 1),
        ("minimize_window", "Application Control", "Minimize a window", 0, 1),
        ("maximize_window", "Application Control", "Maximize a window", 0, 1),
        ("type_text", "Input Automation", "Type text into the active window", 0, 1),
        ("press_key", "Input Automation", "Press a keyboard key", 0, 1),
        ("hotkey", "Input Automation", "Press a keyboard shortcut", 0, 1),
        ("mouse_click", "Input Automation", "Click at screen coordinates", 0, 1),
        ("scroll_page", "Input Automation", "Scroll the active window or page", 0, 1),
        ("open_website", "Browser Automation", "Open websites in Google Chrome", 0, 1),
        ("search_google", "Browser Automation", "Search Google in Chrome", 0, 1),
        ("read_page_content", "Browser Automation", "Read text and links from active webpage", 0, 1),
        ("click_element", "Browser Automation", "Click elements on a webpage", 0, 1),
        ("fill_input", "Browser Automation", "Fill form inputs on a webpage", 1, 1),
        ("select_dropdown", "Browser Automation", "Select dropdown option on a webpage", 0, 1),
        ("upload_file", "Browser Automation", "Upload local files to a webpage", 1, 1),
        ("download_file", "Browser Automation", "Download files from a webpage", 0, 1),
        ("manage_tabs", "Browser Automation", "List, open, switch, or close browser tabs", 0, 1),
        ("whatsapp_send_message", "Messaging", "Send WhatsApp messages to a contact", 1, 1),
        ("create_folder", "File Management", "Create folders on disk", 0, 1),
        ("create_file", "File Management", "Create or write files/reports", 0, 1),
        ("rename_file", "File Management", "Rename files or folders", 0, 1),
        ("move_file", "File Management", "Move files or folders", 0, 1),
        ("copy_file", "File Management", "Copy files or folders", 0, 1),
        ("delete_file", "File Management", "Delete files or folders", 1, 1),
        ("search_files", "File Management", "Search for files in user directories", 0, 1),
        ("read_file_content", "File Management", "Read supported text/document files", 0, 1),
        ("open_path_in_explorer", "File Management", "Open file or folder in Windows Explorer", 0, 1),
    ]
    cur.executemany(
        "INSERT OR IGNORE INTO tool_permissions (tool_name, category, description, requires_confirmation, enabled) VALUES (?, ?, ?, ?, ?)",
        defaults,
    )
    conn.commit()
    conn.close()


def save_message(msg: dict[str, Any]) -> None:
    conn = _conn()
    conn.execute(
        """
        INSERT OR REPLACE INTO messages (id, role, content, timestamp, run_id, completed_actions, generated_files, is_error)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            msg["id"],
            msg["role"],
            msg["content"],
            msg["timestamp"],
            msg.get("runId"),
            json.dumps(msg["completedActions"]) if msg.get("completedActions") else None,
            json.dumps(msg["generatedFiles"]) if msg.get("generatedFiles") else None,
            1 if msg.get("isError") else 0,
        ),
    )
    conn.commit()
    conn.close()


def get_recent_messages(limit: int = 50) -> list[dict[str, Any]]:
    conn = _conn()
    rows = conn.execute("SELECT * FROM messages ORDER BY timestamp DESC LIMIT ?", (limit,)).fetchall()
    conn.close()
    out = []
    for r in reversed(rows):
        out.append(
            {
                "id": r["id"],
                "role": r["role"],
                "content": r["content"],
                "timestamp": r["timestamp"],
                "runId": r["run_id"],
                "completedActions": json.loads(r["completed_actions"]) if r["completed_actions"] else None,
                "generatedFiles": json.loads(r["generated_files"]) if r["generated_files"] else None,
                "isError": bool(r["is_error"]),
            }
        )
    return out


def save_task_run(run: dict[str, Any]) -> None:
    conn = _conn()
    conn.execute(
        """
        INSERT OR REPLACE INTO task_runs
        (id, user_command, understood_intent, current_action, active_application, overall_progress, status, created_at, completed_at, summary, generated_files)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            run["id"],
            run["userCommand"],
            run["understoodIntent"],
            run["currentAction"],
            run.get("activeApplication"),
            run["overallProgress"],
            run["status"],
            run["createdAt"],
            run.get("completedAt"),
            run.get("summary"),
            json.dumps(run.get("generatedFiles", [])),
        ),
    )
    conn.execute("DELETE FROM tasks WHERE run_id = ?", (run["id"],))
    for t in run.get("tasks", []):
        conn.execute(
            """
            INSERT INTO tasks (id, run_id, order_index, name, description, status, progress, start_time, completion_time, result)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                t["id"],
                t["runId"],
                t["orderIndex"],
                t["name"],
                t["description"],
                t["status"],
                t["progress"],
                t.get("startTime"),
                t.get("completionTime"),
                t.get("result"),
            ),
        )
    conn.commit()
    conn.close()


def get_recent_task_runs(limit: int = 20) -> list[dict[str, Any]]:
    conn = _conn()
    runs = conn.execute("SELECT * FROM task_runs ORDER BY created_at DESC LIMIT ?", (limit,)).fetchall()
    out = []
    for r in runs:
        tasks = conn.execute("SELECT * FROM tasks WHERE run_id = ? ORDER BY order_index ASC", (r["id"],)).fetchall()
        out.append(
            {
                "id": r["id"],
                "userCommand": r["user_command"],
                "understoodIntent": r["understood_intent"],
                "currentAction": r["current_action"],
                "activeApplication": r["active_application"],
                "overallProgress": r["overall_progress"],
                "status": r["status"],
                "createdAt": r["created_at"],
                "completedAt": r["completed_at"],
                "summary": r["summary"],
                "generatedFiles": json.loads(r["generated_files"] or "[]"),
                "tasks": [
                    {
                        "id": t["id"],
                        "runId": t["run_id"],
                        "orderIndex": t["order_index"],
                        "name": t["name"],
                        "description": t["description"],
                        "status": t["status"],
                        "progress": t["progress"],
                        "startTime": t["start_time"],
                        "completionTime": t["completion_time"],
                        "result": t["result"],
                    }
                    for t in tasks
                ],
            }
        )
    conn.close()
    return out


def get_task_run(task_id: str) -> dict[str, Any] | None:
    for r in get_recent_task_runs(100):
        if r["id"] == task_id:
            return r
    return None


def add_activity_log(log: dict[str, Any]) -> None:
    conn = _conn()
    conn.execute(
        "INSERT INTO activity_logs (id, timestamp, level, tool_name, message, details) VALUES (?, ?, ?, ?, ?, ?)",
        (log["id"], log["timestamp"], log["level"], log.get("toolName"), log["message"], log.get("details")),
    )
    conn.commit()
    conn.close()


def get_activity_logs(limit: int = 100) -> list[dict[str, Any]]:
    conn = _conn()
    rows = conn.execute("SELECT * FROM activity_logs ORDER BY timestamp DESC LIMIT ?", (limit,)).fetchall()
    conn.close()
    return [
        {
            "id": r["id"],
            "timestamp": r["timestamp"],
            "level": r["level"],
            "toolName": r["tool_name"],
            "message": r["message"],
            "details": r["details"],
        }
        for r in rows
    ]


def get_tool_permissions() -> list[dict[str, Any]]:
    conn = _conn()
    rows = conn.execute("SELECT * FROM tool_permissions ORDER BY category, tool_name").fetchall()
    conn.close()
    return [
        {
            "toolName": r["tool_name"],
            "category": r["category"],
            "description": r["description"],
            "requiresConfirmation": bool(r["requires_confirmation"]),
            "enabled": bool(r["enabled"]),
        }
        for r in rows
    ]


def update_tool_permission(tool_name: str, requires_confirmation: bool, enabled: bool) -> None:
    conn = _conn()
    conn.execute(
        "UPDATE tool_permissions SET requires_confirmation = ?, enabled = ? WHERE tool_name = ?",
        (1 if requires_confirmation else 0, 1 if enabled else 0, tool_name),
    )
    conn.commit()
    conn.close()


def set_preference(key: str, value: str) -> None:
    conn = _conn()
    conn.execute(
        "INSERT OR REPLACE INTO preferences (key, value, updated_at) VALUES (?, ?, ?)",
        (key, value, datetime.now(timezone.utc).isoformat()),
    )
    conn.commit()
    conn.close()


def get_all_preferences() -> dict[str, str]:
    conn = _conn()
    rows = conn.execute("SELECT key, value FROM preferences").fetchall()
    conn.close()
    return {r["key"]: r["value"] for r in rows}
