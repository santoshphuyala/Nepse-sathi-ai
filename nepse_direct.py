"""Small, server-side adapter for NEPSE's own website API.

These routes are undocumented website endpoints, not an official supported API.
No trading account or broker credentials are used. The WASM file is the public
site asset distributed with the MIT-licensed nepse-data-api project.
"""
from __future__ import annotations

import logging
import threading
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import httpx
import pywasm

BASE_URL = "https://www.nepalstock.com.np"
ENDPOINTS = {
    "index": "/api/nots/nepse-index",
    "summary": "/api/nots/market-summary/",
    "indices": "/api/nots/index",
}
WASM_PATH = Path(__file__).parent / "static/vendor/nepse/css.wasm"
CACHE_SECONDS = 60
TIMEOUT_SECONDS = 12
log = logging.getLogger(__name__)
_lock = threading.Lock()
# Held only while a network fetch runs; cache readers never wait on it.
_fetch_lock = threading.Lock()
_cached: dict[str, Any] | None = None
_cached_at = 0.0
_runtime: Any = None
_module: Any = None


_runtime_lock = threading.Lock()

def _token_parser():
    global _runtime, _module
    with _runtime_lock:
        if _runtime is None:
            _runtime = pywasm.core.Runtime()
            _module = _runtime.instance_from_file(str(WASM_PATH))
        return _runtime, _module


def _decode_tokens(payload: dict[str, Any]) -> str:
    """Decode the website's short-lived scrambled public API token."""
    try:
        salts = [int(payload[f"salt{i}"]) for i in range(1, 6)]
        access = payload["accessToken"]
        refresh = payload["refreshToken"]
        runtime, module = _token_parser()
        indices = [
            runtime.invocate(module, "cdx", salts)[0],
            runtime.invocate(module, "rdx", [salts[0], salts[1], salts[3], salts[2], salts[4]])[0],
            runtime.invocate(module, "bdx", [salts[0], salts[1], salts[3], salts[2], salts[4]])[0],
            runtime.invocate(module, "ndx", [salts[0], salts[1], salts[3], salts[2], salts[4]])[0],
            runtime.invocate(module, "mdx", [salts[0], salts[1], salts[3], salts[2], salts[4]])[0],
        ]
        if not isinstance(access, str) or not access or len(set(indices)) != len(indices):
            raise ValueError("Malformed token response")
        if any(not isinstance(i, int) or i < 0 or i >= len(access) for i in indices):
            raise ValueError("Token salt indices are out of range")
        for i in sorted(indices, reverse=True):
            access = access[:i] + access[i + 1:]
        if not access or not isinstance(refresh, str):
            raise ValueError("Malformed decoded token")
        return access
    except (KeyError, TypeError, ValueError, IndexError) as exc:
        raise ValueError("Could not decode NEPSE public API token") from exc


def _fetch() -> dict[str, Any]:
    headers = {
        "User-Agent": "Mozilla/5.0 (compatible; NEPSE-Sathi/1.0)",
        "Referer": BASE_URL + "/",
        "Origin": BASE_URL,
        "Accept": "application/json",
        "Content-Type": "application/json",
    }
    # Keep certificate verification enabled. Do not follow redirects to arbitrary hosts.
    with httpx.Client(timeout=TIMEOUT_SECONDS, verify=True, follow_redirects=False, headers=headers) as client:
        auth = client.get(BASE_URL + "/api/authenticate/prove")
        auth.raise_for_status()
        token = _decode_tokens(auth.json())
        api_headers = {"Authorization": f"Salter {token}"}
        result: dict[str, Any] = {}
        for name, path in ENDPOINTS.items():
            response = client.get(BASE_URL + path, headers=api_headers)
            response.raise_for_status()
            if len(response.content) > 1_000_000:
                raise ValueError(f"NEPSE {name} response exceeded size limit")
            result[name] = response.json()
    return {
        "source": "NEPSE website API (undocumented; not a supported public API)",
        "baseUrl": BASE_URL,
        "authEndpoint": "/api/authenticate/prove",
        "endpoints": ENDPOINTS,
        "fetchedAt": datetime.now(timezone.utc).isoformat(),
        "stale": False,
        "data": result,
    }


def get_public_snapshot(force_refresh: bool = False) -> dict[str, Any]:
    """Return a cached public market snapshot, requesting at most once/minute.

    Cache reads take only the short `_lock`; the upstream request runs under a
    separate `_fetch_lock` so one slow refresh never blocks cached responses,
    and concurrent refreshes coalesce into a single request.
    """
    global _cached, _cached_at
    with _lock:
        seen = _cached_at
        now = time.monotonic()
        if not force_refresh and _cached is not None and now - _cached_at < CACHE_SECONDS:
            return {**_cached, "cached": True}
    with _fetch_lock:
        with _lock:
            # Another thread may have refreshed while this one waited.
            if _cached is not None and ((now - _cached_at < CACHE_SECONDS) if not force_refresh else _cached_at != seen):
                return {**_cached, "cached": True}
        try:
            snapshot = _fetch()
        except Exception as exc:
            log.warning("Direct NEPSE website API request failed: %s", exc)
            with _lock:
                if _cached is not None:
                    # Mark stale WITHOUT extending the freshness window: the next
                    # caller retries the upstream instead of being served stale
                    # data as if it were fresh for another minute.
                    return {**_cached, "stale": True, "cached": True,
                            "warning": "Refresh failed; showing last successful snapshot."}
            raise RuntimeError("NEPSE public website data is temporarily unavailable") from exc
        with _lock:
            _cached, _cached_at = snapshot, time.monotonic()
        return {**snapshot, "cached": False}


def reset_cache_for_tests() -> None:
    global _cached, _cached_at
    with _lock:
        _cached, _cached_at = None, 0.0
