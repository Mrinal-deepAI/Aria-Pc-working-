from __future__ import annotations

import os
from pathlib import Path
from typing import Optional

from dotenv import load_dotenv
from google import genai

ENV_PATH = Path.cwd() / ".env"


def load_env() -> None:
    if ENV_PATH.exists():
        load_dotenv(dotenv_path=ENV_PATH, override=True)


def get_api_key() -> Optional[str]:
    load_env()
    key = (os.getenv("GEMINI_API_KEY") or "").strip()
    return key if len(key) > 10 else None


def get_model_name() -> str:
    load_env()
    m = (os.getenv("GEMINI_MODEL") or "gemini-3.5-flash-lite").strip()
    if m in ("gemini-2.5-flash", "gemini-2.0-flash", "gemini-2.0-flash-lite", "gemini-2.5-flash-lite"):
        return "gemini-3.5-flash-lite"
    return m


def get_port() -> int:
    load_env()
    try:
        p = int(os.getenv("PORT") or "3050")
        return p if p > 0 else 3050
    except ValueError:
        return 3050


def mask_api_key(key: Optional[str]) -> Optional[str]:
    if not key:
        return None
    if len(key) <= 8:
        return "****"
    return f"{key[:6]}...{key[-4:]}"


def get_config_status() -> dict[str, object]:
    key = get_api_key()
    return {
        "configured": bool(key),
        "maskedKey": mask_api_key(key),
        "model": get_model_name(),
        "port": get_port(),
    }


def validate_and_save_api_key(api_key: str, model: Optional[str] = None) -> tuple[bool, Optional[str]]:
    trimmed = api_key.strip()
    if len(trimmed) < 15:
        return False, "Please enter a valid Google Gemini API key."

    chosen_model = (model or get_model_name()).strip()
    try:
        client = genai.Client(api_key=trimmed)
        # Verify the API key via models.list() first (unaffected by temporary 503 model spikes)
        models_iter = client.models.list()
        first_model = next(iter(models_iter), None)
        if first_model is None:
            return False, "Gemini API key did not return any accessible models."
    except Exception as exc:
        return False, f"Gemini API key validation failed: {exc}"

    env_map: dict[str, str] = {}
    if ENV_PATH.exists():
        for line in ENV_PATH.read_text(encoding="utf-8").splitlines():
            s = line.strip()
            if not s or s.startswith("#") or "=" not in s:
                continue
            k, v = s.split("=", 1)
            env_map[k.strip()] = v.strip()

    env_map["GEMINI_API_KEY"] = trimmed
    env_map["GEMINI_MODEL"] = chosen_model
    env_map.setdefault("PORT", str(get_port()))

    lines = ["# ARIA Local Environment Configuration (Do NOT commit or expose to frontend)"]
    for k, v in env_map.items():
        lines.append(f"{k}={v}")
    ENV_PATH.write_text("\n".join(lines) + "\n", encoding="utf-8")

    os.environ["GEMINI_API_KEY"] = trimmed
    os.environ["GEMINI_MODEL"] = chosen_model
    return True, None
