"""Read dated price CSV snapshots from the public Sharesansar scraper archive.

This consumes the repository's published CSV output only; it does not run the
upstream Selenium scraper or scrape Sharesansar pages itself.
"""
from __future__ import annotations

import base64
import csv
import io
import json
import math
import os
import re
import threading
import time
from datetime import date, datetime, timezone
from typing import Any

import httpx

OWNER = "sbmagar13"
REPO = "sharesansar_datascrape"
BRANCH = "main"
API_BASE = f"https://api.github.com/repos/{OWNER}/{REPO}/contents/data"
HTML_BASE = f"https://github.com/{OWNER}/{REPO}/blob/{BRANCH}/data"
CACHE_SECONDS = 6 * 60 * 60
MAX_API_BYTES = 2_000_000
MAX_CSV_BYTES = 1_000_000
MAX_ROWS = 2_000
_timeout = 15
_lock = threading.Lock()
# Held only while a network fetch runs; cache readers never wait on it.
_fetch_locks_guard = threading.Lock()
_fetch_locks: dict[str, threading.Lock] = {}
_fetch_slots = threading.Semaphore(4)  # at most four different dates fetch at once

def _date_lock(date: str) -> threading.Lock:
    with _fetch_locks_guard:
        return _fetch_locks.setdefault(date, threading.Lock())
_cache: dict[str, tuple[float, dict[str, Any]]] = {}
_SYMBOL = re.compile(r"^[A-Z0-9]{1,20}$")


def _num(value: str | None) -> float | None:
    if value is None:
        return None
    raw = str(value).strip().replace(",", "")
    if not raw:
        return None
    try:
        result = float(raw)
    except ValueError:
        return None
    return result if math.isfinite(result) else None


def parse_csv(text: str) -> list[dict[str, Any]]:
    reader = csv.DictReader(io.StringIO(text.lstrip("\ufeff")))
    if not reader.fieldnames or not {"Symbol", "Open", "High", "Low", "Close", "LTP", "Vol", "Prev. Close", "Turnover", "Trans."}.issubset(reader.fieldnames):
        raise ValueError("CSV columns do not match the expected Sharesansar archive format")
    rows: list[dict[str, Any]] = []
    for record in reader:
        symbol = (record.get("Symbol") or "").strip().upper()
        if not _SYMBOL.fullmatch(symbol):
            continue
        values = {key: _num(record.get(column)) for key, column in {
            "open": "Open", "high": "High", "low": "Low", "close": "Close",
            "ltp": "LTP", "vwap": "VWAP", "volume": "Vol", "previousClose": "Prev. Close",
            "turnover": "Turnover", "transactions": "Trans.", "pctChange": "Diff %",
        }.items()}
        if any(values[k] is None for k in ("open", "high", "low", "close", "ltp", "volume", "previousClose", "turnover", "transactions")):
            continue
        if values["close"] <= 0 or values["open"] <= 0 or values["high"] <= 0 or values["low"] <= 0 or values["ltp"] <= 0 or values["previousClose"] <= 0 or values["high"] < values["low"] or values["volume"] < 0 or values["turnover"] < 0 or values["transactions"] < 0:
            continue
        rows.append({"symbol": symbol, **values})
        if len(rows) > MAX_ROWS:
            raise ValueError("Sharesansar archive exceeds the row limit")
    if not rows:
        raise ValueError("Sharesansar archive contained no valid price rows")
    return rows


def get_archive(ad_date: str, force_refresh: bool = False) -> dict[str, Any]:
    try:
        parsed_date = date.fromisoformat(ad_date)
    except (TypeError, ValueError) as exc:
        raise ValueError("date must be a valid YYYY-MM-DD date") from exc
    if parsed_date.isoformat() != ad_date:
        raise ValueError("date must be a valid YYYY-MM-DD date")
    cache_key = ad_date
    filename = parsed_date.strftime("%m_%d_%Y") + ".csv"
    api_url = f"{API_BASE}/{filename}"
    headers = {"Accept": "application/vnd.github+json", "User-Agent": "NEPSE-Sathi-public-archive/1.0"}
    token = os.getenv("GITHUB_TOKEN") or os.getenv("GH_TOKEN")
    if token:
        headers["Authorization"] = f"Bearer {token}"
    with _lock:
        now = time.monotonic()
        seen_entry = _cache.get(cache_key)
        if not force_refresh and seen_entry and now - seen_entry[0] < CACHE_SECONDS:
            return {**seen_entry[1], "cached": True}
    # Fetch outside _lock so cached reads for other dates are never blocked;
    # a per-date lock coalesces concurrent refreshes of the same date into
    # one request while different dates proceed in parallel (bounded by a
    # semaphore so a burst still cannot fan out without limit).
    with _date_lock(cache_key):
     with _fetch_slots:
        with _lock:
            cached = _cache.get(cache_key)
            if cached and ((now - cached[0] < CACHE_SECONDS) if not force_refresh else cached[0] != (seen_entry[0] if seen_entry else None)):
                return {**cached[1], "cached": True}
        try:
            with httpx.Client(timeout=_timeout, verify=True, follow_redirects=False, headers=headers) as client:
                with client.stream("GET", api_url, params={"ref": BRANCH}) as response:
                    if response.status_code == 404:
                        raise FileNotFoundError("No archived price CSV was found for that date")
                    response.raise_for_status()
                    body = bytearray()
                    for chunk in response.iter_bytes():
                        body.extend(chunk)
                        if len(body) > MAX_API_BYTES:
                            raise ValueError("GitHub archive response exceeded the size limit")
            metadata = json.loads(body)
            if metadata.get("type") != "file" or metadata.get("path") != f"data/{filename}" or metadata.get("encoding") != "base64":
                raise ValueError("GitHub returned an unexpected archive response")
            encoded = re.sub(rb"\s+", b"", str(metadata.get("content", "")).encode("ascii"))
            raw = base64.b64decode(encoded, validate=True)
            if len(raw) > MAX_CSV_BYTES:
                raise ValueError("Archive CSV exceeded the size limit")
            rows = parse_csv(raw.decode("utf-8-sig"))
        except FileNotFoundError:
            raise
        except (httpx.HTTPError, ValueError, KeyError, TypeError, UnicodeError) as exc:
            raise RuntimeError("Could not load the Sharesansar archive right now") from exc
        result = {
            "source": "Sharesansar daily price CSV archive (community scraper; not live)",
            "repository": f"https://github.com/{OWNER}/{REPO}",
            "sourceUrl": f"{HTML_BASE}/{filename}",
            "date": ad_date,
            "fetchedAt": datetime.now(timezone.utc).isoformat(),
            "count": len(rows),
            "cached": False,
            "data": rows,
        }
        with _lock:
            _cache[cache_key] = (time.monotonic(), result)
            if len(_cache) > 50:
                oldest = min(_cache, key=lambda key: _cache[key][0])
                _cache.pop(oldest, None)
        return result


def reset_cache_for_tests() -> None:
    with _lock:
        _cache.clear()
