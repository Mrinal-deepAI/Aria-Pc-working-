from __future__ import annotations

import asyncio
import uuid
from datetime import datetime, timezone
from typing import Any, Callable

from .db import get_tool_permissions


class PermissionManager:
    def __init__(self) -> None:
        self._pending: dict[str, asyncio.Future[bool]] = {}
        self._paused = False
        self._aborted = False
        self._resume_event = asyncio.Event()
        self._resume_event.set()

    def start_run(self) -> None:
        self._aborted = False
        self._paused = False
        self._resume_event.set()

    def emergency_stop(self) -> None:
        self._aborted = True
        self._paused = False
        self._resume_event.set()
        for req_id, fut in list(self._pending.items()):
            if not fut.done():
                fut.set_result(False)
            self._pending.pop(req_id, None)

    def pause(self) -> None:
        self._paused = True
        self._resume_event.clear()

    def resume(self) -> None:
        self._paused = False
        self._resume_event.set()

    @property
    def is_aborted(self) -> bool:
        return self._aborted

    async def wait_if_paused(self) -> None:
        if self._aborted:
            raise RuntimeError("EXECUTION_ABORTED")
        if self._paused:
            await self._resume_event.wait()
        if self._aborted:
            raise RuntimeError("EXECUTION_ABORTED")

    def check_tool_policy(self, tool_name: str) -> dict[str, Any]:
        for p in get_tool_permissions():
            if p["toolName"] == tool_name:
                return {
                    "allowed": p["enabled"],
                    "requiresConfirmation": p["requiresConfirmation"],
                    "category": p["category"],
                }
        return {"allowed": True, "requiresConfirmation": False, "category": "General"}

    async def request_approval(
        self,
        run_id: str,
        tool_name: str,
        category: str,
        title: str,
        description: str,
        details: dict[str, Any],
        emit_fn: Callable[[dict[str, Any]], Any],
    ) -> bool:
        if self._aborted:
            return False
        req_id = str(uuid.uuid4())
        loop = asyncio.get_running_loop()
        fut: asyncio.Future[bool] = loop.create_future()
        self._pending[req_id] = fut

        await emit_fn(
            {
                "type": "APPROVAL_REQUEST",
                "request": {
                    "id": req_id,
                    "runId": run_id,
                    "toolName": tool_name,
                    "category": category,
                    "title": title,
                    "description": description,
                    "details": details,
                    "createdAt": datetime.now(timezone.utc).isoformat(),
                },
            }
        )
        try:
            return await fut
        finally:
            self._pending.pop(req_id, None)

    def resolve_approval(self, request_id: str, approved: bool) -> bool:
        fut = self._pending.get(request_id)
        if fut and not fut.done():
            fut.set_result(approved)
            return True
        return False


permission_manager = PermissionManager()
