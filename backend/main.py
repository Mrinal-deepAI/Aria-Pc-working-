from __future__ import annotations

import asyncio
import json
import sys
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

# When launched via pythonw.exe (windowless), sys.stdout/stderr are None; redirect to data/backend.log
if sys.stdout is None or sys.stderr is None:
    _log_dir = Path.cwd() / "data"
    _log_dir.mkdir(parents=True, exist_ok=True)
    _log_file = open(_log_dir / "backend.log", "a", encoding="utf-8", buffering=1)
    if sys.stdout is None:
        sys.stdout = _log_file  # type: ignore[assignment]
    if sys.stderr is None:
        sys.stderr = _log_file  # type: ignore[assignment]

from fastapi import FastAPI, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from .automation import windows_controller as wc
from .config import get_config_status, get_port, load_env, validate_and_save_api_key
from .db import (
    get_activity_logs,
    get_recent_messages,
    get_recent_task_runs,
    get_task_run,
    get_tool_permissions,
    init_db,
    update_tool_permission,
)
from .gemini_brain import process_user_command
from .security import permission_manager

load_env()
init_db()

clients: set[WebSocket] = set()
current_status: str = "ONLINE" if get_config_status()["configured"] else "OFFLINE"
is_executing: bool = False


async def broadcast(event: dict[str, Any]) -> None:
    global current_status
    if event.get("type") == "STATUS_UPDATE":
        current_status = str(event.get("status", current_status))
    payload = json.dumps(event)
    dead: list[WebSocket] = []
    for ws in list(clients):
        try:
            await ws.send_text(payload)
        except Exception:
            dead.append(ws)
    for ws in dead:
        clients.discard(ws)


async def _stats_loop() -> None:
    while True:
        await asyncio.sleep(3)
        if not clients:
            continue
        try:
            stats = await asyncio.to_thread(wc.get_system_information)
            await broadcast({"type": "SYSTEM_STATS", "stats": stats})
        except Exception:
            pass


@asynccontextmanager
async def lifespan(_app: FastAPI):
    task = asyncio.create_task(_stats_loop())
    try:
        yield
    finally:
        task.cancel()


app = FastAPI(title="ARIA Python Automation Backend", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:3050", "http://127.0.0.1:3050", "http://localhost:5173"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class ApiKeyReq(BaseModel):
    apiKey: str
    model: str | None = None


class CommandReq(BaseModel):
    text: str


class PermissionReq(BaseModel):
    toolName: str
    requiresConfirmation: bool
    enabled: bool


class OpenFileReq(BaseModel):
    targetPath: str


class AppControlReq(BaseModel):
    target: str
    action: str


class ApproveReq(BaseModel):
    requestId: str
    approved: bool


@app.get("/api/health")
def health() -> dict[str, Any]:
    return {"ok": True, "status": current_status, "engine": "python-fastapi", "timestamp": datetime.now(timezone.utc).isoformat()}


@app.get("/api/system/status")
async def system_status() -> dict[str, Any]:
    return await asyncio.to_thread(wc.get_system_information)


@app.get("/api/config")
def config_status() -> dict[str, Any]:
    return get_config_status()


@app.post("/api/config/apikey")
async def save_api_key(req: ApiKeyReq) -> Any:
    ok, err = await asyncio.to_thread(validate_and_save_api_key, req.apiKey, req.model)
    if not ok:
        return JSONResponse(status_code=400, content={"ok": False, "error": err or "Invalid API key"})
    await broadcast({"type": "STATUS_UPDATE", "status": "ONLINE", "detail": "Connected to Google Gemini"})
    return {"ok": True, "config": get_config_status()}


@app.get("/api/history")
def history() -> dict[str, Any]:
    return {
        "messages": get_recent_messages(60),
        "taskRuns": get_recent_task_runs(25),
        "activityLogs": get_activity_logs(120),
    }


@app.get("/api/permissions")
def permissions() -> dict[str, Any]:
    return {"permissions": get_tool_permissions()}


@app.post("/api/permissions")
def set_permission(req: PermissionReq) -> dict[str, Any]:
    update_tool_permission(req.toolName, req.requiresConfirmation, req.enabled)
    return {"ok": True, "permissions": get_tool_permissions()}


@app.post("/api/open-file")
async def open_file(req: OpenFileReq) -> dict[str, Any]:
    return await asyncio.to_thread(wc.open_path_in_explorer, req.targetPath)


@app.post("/api/app-control")
async def app_control(req: AppControlReq) -> dict[str, Any]:
    if req.action == "close":
        return await asyncio.to_thread(wc.close_application, req.target)
    if req.action == "minimize":
        return await asyncio.to_thread(wc.minimize_window, req.target)
    if req.action == "maximize":
        return await asyncio.to_thread(wc.maximize_window, req.target)
    return await asyncio.to_thread(wc.switch_application, req.target)


async def _run_command(text: str) -> None:
    global is_executing
    is_executing = True
    try:
        await process_user_command(text, broadcast)
    finally:
        is_executing = False


@app.post("/api/assistant/command")
@app.post("/api/command")
@app.post("/api/tasks/execute")
async def assistant_command(req: CommandReq) -> dict[str, Any]:
    trimmed = req.text.strip()
    if not trimmed:
        raise HTTPException(status_code=400, detail="Command text is required")
    if is_executing:
        raise HTTPException(status_code=409, detail="ARIA is currently executing a task.")
    asyncio.create_task(_run_command(trimmed))
    return {"ok": True, "status": "ACCEPTED"}


@app.get("/api/tasks/{task_id}")
def get_task(task_id: str) -> dict[str, Any]:
    run = get_task_run(task_id)
    if not run:
        raise HTTPException(status_code=404, detail="Task not found")
    return run


@app.post("/api/tasks/{task_id}/stop")
async def stop_task(task_id: str) -> dict[str, Any]:
    permission_manager.emergency_stop()
    await broadcast({"type": "STATUS_UPDATE", "status": "ONLINE", "detail": f"Stopped task {task_id}"})
    return {"ok": True}


@app.post("/api/tasks/{task_id}/approve")
def approve_task(_task_id: str, req: ApproveReq) -> dict[str, Any]:
    ok = permission_manager.resolve_approval(req.requestId, req.approved)
    return {"ok": ok}


async def _ws_handler(ws: WebSocket) -> None:
    global is_executing
    await ws.accept()
    clients.add(ws)
    try:
        await ws.send_text(json.dumps({"type": "STATUS_UPDATE", "status": current_status}))
        stats = await asyncio.to_thread(wc.get_system_information)
        await ws.send_text(json.dumps({"type": "SYSTEM_STATS", "stats": stats}))

        while True:
            raw = await ws.receive_text()
            try:
                msg = json.loads(raw)
            except Exception:
                continue

            mtype = msg.get("type")
            if mtype == "USER_COMMAND":
                text = (msg.get("text") or "").strip()
                if not text:
                    continue
                if is_executing:
                    await ws.send_text(json.dumps({"type": "ERROR", "message": "ARIA is currently executing a task."}))
                    continue
                asyncio.create_task(_run_command(text))
            elif mtype == "APPROVAL_RESPONSE":
                permission_manager.resolve_approval(str(msg.get("requestId", "")), bool(msg.get("approved")))
            elif mtype == "CONTROL_ACTION":
                act = msg.get("action")
                if act == "STOP":
                    permission_manager.emergency_stop()
                    await broadcast({"type": "STATUS_UPDATE", "status": "ONLINE", "detail": "Emergency stop triggered"})
                elif act == "PAUSE":
                    permission_manager.pause()
                    await broadcast({"type": "STATUS_UPDATE", "status": "PAUSED", "detail": "Execution paused"})
                elif act == "RESUME":
                    permission_manager.resume()
                    await broadcast({"type": "STATUS_UPDATE", "status": "EXECUTING", "detail": "Execution resumed"})
            elif mtype == "SET_VOICE_STATE":
                if not is_executing:
                    st = msg.get("state")
                    nxt = "LISTENING" if st == "LISTENING" else ("SPEAKING" if st == "SPEAKING" else ("ONLINE" if get_config_status()["configured"] else "OFFLINE"))
                    await broadcast({"type": "STATUS_UPDATE", "status": nxt})
    except WebSocketDisconnect:
        pass
    finally:
        clients.discard(ws)


@app.websocket("/ws/events")
@app.websocket("/ws")
async def websocket_endpoint(ws: WebSocket) -> None:
    await _ws_handler(ws)


# Serve built React frontend
CLIENT_DIST = Path.cwd() / "dist" / "client"
if CLIENT_DIST.exists():
    assets_dir = CLIENT_DIST / "assets"
    if assets_dir.exists():
        app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="assets")

    @app.get("/{full_path:path}")
    def serve_spa(full_path: str) -> FileResponse:
        target = CLIENT_DIST / full_path
        if full_path and target.exists() and target.is_file():
            return FileResponse(str(target))
        return FileResponse(str(CLIENT_DIST / "index.html"))


if __name__ == "__main__":
    import uvicorn

    uvicorn.run("backend.main:app", host="127.0.0.1", port=get_port(), reload=False)
