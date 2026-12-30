"""Materials Project API key status and configuration for the web UI."""

from __future__ import annotations

import asyncio
import hashlib
import ipaddress
import logging
import os
import re
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel, ConfigDict

router = APIRouter(prefix="/api")
logger = logging.getLogger(__name__)

CACHE_SECONDS = 600
FAILURE_CACHE_SECONDS = 30  # undecided results (network trouble) are retried soon
PROBE_TIMEOUT_SECONDS = 15
LAUNCHER_WINDOW_ENV = "AUTRIX_LAUNCHER_WINDOW"  # set by AUTRIX.exe when it starts this server (legacy DARA_LAUNCHER_WINDOW also kept)
_AUTH_MARKERS = ("401", "403", "unauthorized", "unauthorised", "forbidden", "invalid api key", "api key")
_VALID_KEY = re.compile(r"^[\x21-\x7e]{1,256}$")

# sha256(key) -> (monotonic time, lifetime in seconds, payload)
_cache: dict[str, tuple[float, float, dict]] = {}


class MpKeyRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    api_key: str


def key_hint() -> str:
    """Plain instruction to enter or replace the Materials Project API key."""
    return "Set your API key in Settings › Materials Project API key…"


def _is_loopback_host(host: str) -> bool:
    cleaned = host.strip().lower()
    if cleaned in {"localhost", "::1"} or (cleaned == "testclient" and os.environ.get("PYTEST_CURRENT_TEST")):
        return True
    try:
        addr = ipaddress.ip_address(cleaned)
    except ValueError:
        return False
    if addr.is_loopback:
        return True
    mapped = getattr(addr, "ipv4_mapped", None)
    return mapped is not None and mapped.is_loopback


def _require_loopback(request: Request | None) -> None:
    host = getattr(getattr(request, "client", None), "host", None) if request is not None else None
    if host and not _is_loopback_host(str(host)):
        raise HTTPException(status_code=403, detail="API key changes are only accepted from this computer.")


def _broadcast_environment_change() -> None:
    if sys.platform != "win32":
        return
    try:
        import ctypes

        hwnd_broadcast = 0xFFFF
        wm_settingchange = 0x001A
        smto_abortifhung = 0x0002
        ctypes.windll.user32.SendMessageTimeoutW(
            hwnd_broadcast, wm_settingchange, 0, "Environment", smto_abortifhung, 1000, None
        )
    except Exception:  # noqa: BLE001
        logger.debug("Could not broadcast WM_SETTINGCHANGE", exc_info=True)


def _persist_user_mp_key(api_key: str) -> None:
    """Persist ``MP_API_KEY`` for the current Windows user and clear any first-run skip marker."""
    if os.environ.get("PYTEST_CURRENT_TEST"):
        return
    local_app_data = os.environ.get("LOCALAPPDATA", "").strip()
    if local_app_data:
        for folder in ("AUTRIX", "DARA"):
            skip_marker = Path(local_app_data) / folder / "mp-api-setup-skipped"
            try:
                skip_marker.unlink(missing_ok=True)
            except OSError:
                pass
    if sys.platform == "win32":
        import winreg

        with winreg.CreateKeyEx(winreg.HKEY_CURRENT_USER, r"Environment", 0, winreg.KEY_SET_VALUE) as key:
            winreg.SetValueEx(key, "MP_API_KEY", 0, winreg.REG_SZ, api_key)
        _broadcast_environment_change()


def _remove_user_mp_key() -> None:
    """Remove any persisted Windows user ``MP_API_KEY``."""
    if os.environ.get("PYTEST_CURRENT_TEST"):
        return
    if sys.platform == "win32":
        import winreg

        try:
            with winreg.OpenKey(winreg.HKEY_CURRENT_USER, r"Environment", 0, winreg.KEY_SET_VALUE) as key:
                winreg.DeleteValue(key, "MP_API_KEY")
        except FileNotFoundError:
            pass
        _broadcast_environment_change()


def sync_worker_mp_key(env: dict) -> None:
    """Refresh ``env['MP_API_KEY']`` from Windows user environment when available."""
    if sys.platform != "win32" or os.environ.get("PYTEST_CURRENT_TEST"):
        return
    try:
        import winreg

        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, r"Environment") as key:
            value, _ = winreg.QueryValueEx(key, "MP_API_KEY")
    except OSError:
        return
    if isinstance(value, str) and value.strip():
        env["MP_API_KEY"] = value.strip()


def _probe_mp_key(key: str | None = None) -> None:
    """Make one small request with ``key`` (or ``MP_API_KEY`` from env); raises on failure."""
    from mp_api.client import MPRester

    token = key if key is not None else os.environ["MP_API_KEY"]
    with MPRester(token) as client:
        client.materials.summary.search(material_ids=["mp-149"], fields=["material_id"])


def _clean(message: str, key: str) -> str:
    text = str(message).replace(key, "***") if key else str(message)
    text = " ".join(text.split())
    return text[:200]


def _classify(exc: BaseException, key: str) -> dict:
    text = f"{type(exc).__name__} {exc}".lower()
    if any(marker in text for marker in _AUTH_MARKERS):
        return {"valid": False, "error": "The Materials Project rejected this API key."}
    logger.warning("Materials Project key check failed: %s", _clean(exc, key))  # the cause, for the server log only
    return {
        "valid": None,
        "error": "Could not reach the Materials Project. Check the internet connection, then press Re-check.",
    }


def _unconfigured_status() -> dict:
    return {"configured": False, "valid": None, "checked_at": None, "error": None, "key_hint": key_hint()}


async def _probe_outcome(candidate: str | None = None) -> dict:
    key = candidate if candidate is not None else os.environ.get("MP_API_KEY", "")
    try:
        if candidate is None:
            await asyncio.wait_for(run_in_threadpool(_probe_mp_key), timeout=PROBE_TIMEOUT_SECONDS)
        else:
            await asyncio.wait_for(run_in_threadpool(_probe_mp_key, candidate), timeout=PROBE_TIMEOUT_SECONDS)
        return {"valid": True, "error": None}
    except asyncio.TimeoutError:
        return {"valid": None, "error": "The Materials Project did not answer within 15 seconds."}
    except Exception as exc:  # noqa: BLE001 - mapped to a status, never raised to the client
        return _classify(exc, key)


def _store_status_payload(key: str, outcome: dict) -> dict:
    payload = {
        "configured": True,
        "valid": outcome["valid"],
        "checked_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "error": outcome["error"],
        "key_hint": key_hint(),
    }
    digest = hashlib.sha256(key.encode("utf-8")).hexdigest()
    lifetime = CACHE_SECONDS if payload["valid"] is not None else FAILURE_CACHE_SECONDS
    _cache[digest] = (time.monotonic(), lifetime, payload)
    return payload


@router.get("/mp-key/status")
async def mp_key_status(refresh: bool = Query(False)):
    hint = key_hint()
    key = os.environ.get("MP_API_KEY", "")
    if not key:
        return _unconfigured_status()

    digest = hashlib.sha256(key.encode("utf-8")).hexdigest()
    cached = _cache.get(digest)
    if cached and not refresh and time.monotonic() - cached[0] < cached[1]:
        return {**cached[2], "key_hint": hint}

    outcome = await _probe_outcome()
    return _store_status_payload(key, outcome)


@router.post("/mp-key")
async def set_mp_key(payload: MpKeyRequest, request: Request = None):
    _require_loopback(request)
    candidate = payload.api_key.strip()
    if not _VALID_KEY.fullmatch(candidate):
        raise HTTPException(
            status_code=422,
            detail="Enter a valid API key (1–256 non-whitespace ASCII characters, no spaces).",
        )

    outcome = await _probe_outcome(candidate)
    if outcome["valid"] is False:
        raise HTTPException(status_code=400, detail="The Materials Project rejected this API key.")

    _persist_user_mp_key(candidate)
    os.environ["MP_API_KEY"] = candidate
    _cache.clear()
    return _store_status_payload(candidate, outcome)


@router.delete("/mp-key")
async def delete_mp_key(request: Request = None):
    _require_loopback(request)
    _remove_user_mp_key()
    os.environ.pop("MP_API_KEY", None)
    _cache.clear()
    return _unconfigured_status()
