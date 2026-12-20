"""Bounded readers for latest community-published NEPSE price snapshots.

Only fixed published data files are read; community scraper programs are never run.
"""
from __future__ import annotations

import base64
import json
import math
import re
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from typing import Any

import httpx

API_ROOT = "https://api.github.com/repos"
CACHE_SECONDS = 3600
MAX_BODY_BYTES = 3_000_000
MAX_DATA_BYTES = 1_000_000
MAX_ROWS = 2_000
TIMEOUT_SECONDS = 12
_HEADERS = {"Accept": "application/vnd.github+json", "User-Agent": "NEPSE-Sathi-community-data/1.0"}
_cache_lock = threading.Lock()
_cache: dict[str, Any] | None = None
_cache_at = 0.0
_SYMBOL = re.compile(r"^[A-Z0-9]{1,20}$")
_SHA = re.compile(r"^[0-9a-f]{40}$")
_PRICE_FILE = re.compile(r"^data/prices/prices_(\d{4}-\d{2}-\d{2})\.json$")
_FUU_FILE = re.compile(r"^Data/(\d{4})_(\d{2})_(\d{2})\.csv$")


def _bounded_json(client: httpx.Client, url: str, params: dict[str, str] | None = None) -> Any:
    response = client.get(url, params=params)
    response.raise_for_status()
    if len(response.content) > MAX_BODY_BYTES:
        raise ValueError("GitHub API response exceeded the size limit")
    return response.json()


def _contents(client: httpx.Client, owner: str, repo: str, path: str, ref: str) -> tuple[bytes, str]:
    meta = _bounded_json(client, f"{API_ROOT}/{owner}/{repo}/contents/{path}", {"ref": ref})
    if not isinstance(meta, dict) or meta.get("type") != "file" or meta.get("path") != path or meta.get("encoding") != "base64":
        raise ValueError("Unexpected GitHub file response")
    try:
        raw = base64.b64decode(re.sub(r"\s+", "", str(meta.get("content", ""))).encode("ascii"), validate=True)
    except (ValueError, UnicodeError) as exc:
        raise ValueError("Invalid source file encoding") from exc
    if len(raw) > MAX_DATA_BYTES:
        raise ValueError("Source data exceeded the size limit")
    url = meta.get("html_url")
    if not isinstance(url, str) or not url.startswith(f"https://github.com/{owner}/{repo}/blob/"):
        raise ValueError("Unexpected GitHub source link")
    return raw, url


def _number(value: Any) -> float | None:
    try:
        number = float(str(value).replace(",", "").replace("%", "").strip())
    except (TypeError, ValueError):
        return None
    return number if math.isfinite(number) else None


def _pick(item: dict[str, Any], *keys: str) -> Any:
    for key in keys:
        value = item.get(key)
        if value is not None and value != "":
            return value
    return None


def normalize_rows(items: Any, default_date: str | None = None, mapping: dict[str, str] | None = None) -> list[dict[str, Any]]:
    if isinstance(items, dict):
        records = [{"symbol": key, **(value if isinstance(value, dict) else {})} for key, value in items.items()]
    elif isinstance(items, list):
        records = items
    else:
        raise ValueError("Unexpected price rows")
    if len(records) > MAX_ROWS:
        raise ValueError("Source returned too many symbols")
    mapping = mapping or {}
    rows = []
    for item in records:
        if not isinstance(item, dict):
            continue
        symbol = str(_pick(item, "symbol", "Symbol") or "").strip().upper()
        row_date = str(item.get("date") or default_date or "")[:10]
        ltp = _number(_pick(item, mapping.get("ltp", "ltp"), "LTP", "close", "Close"))
        if ltp is not None and ltp <= 0:
            ltp = _number(_pick(item, "close", "Close"))
        try:
            valid_date = datetime.strptime(row_date, "%Y-%m-%d").date().isoformat() == row_date
        except ValueError:
            valid_date = False
        if not _SYMBOL.fullmatch(symbol) or not valid_date or ltp is None or ltp <= 0:
            continue
        open_, high, low = (_number(_pick(item, mapping.get(k, k), title)) for k, title in (("open", "Open"), ("high", "High"), ("low", "Low")))
        if any(value is not None and value <= 0 for value in (open_, high, low)) or (high is not None and low is not None and high < low):
            continue
        rows.append({
            "symbol": symbol, "date": row_date, "open": open_, "high": high, "low": low, "ltp": ltp,
            "pctChange": _number(_pick(item, mapping.get("pct", "percent_change"), "Diff %", "pct_change")),
            "volume": _number(_pick(item, mapping.get("volume", "qty"), "Vol", "volume")),
            "turnover": _number(_pick(item, mapping.get("turnover", "turnover"), "Turnover")),
        })
    if not rows:
        raise ValueError("Source returned no valid quote rows")
    return sorted(rows, key=lambda row: row["symbol"])


def _contents_json(client: httpx.Client, owner: str, repo: str, path: str, ref: str) -> tuple[Any, str]:
    raw, url = _contents(client, owner, repo, path, ref)
    return json.loads(raw), url


def _latest_commit_files(client: httpx.Client, owner: str, repo: str, path: str) -> tuple[str, list[dict[str, Any]]]:
    commits = _bounded_json(client, f"{API_ROOT}/{owner}/{repo}/commits", {"path": path, "per_page": "1"})
    if not isinstance(commits, list) or not commits or not isinstance(commits[0], dict):
        raise ValueError("No source update commit found")
    sha = str(commits[0].get("sha", ""))
    if not _SHA.fullmatch(sha):
        raise ValueError("Invalid source revision")
    detail = _bounded_json(client, f"{API_ROOT}/{owner}/{repo}/commits/{sha}")
    files = detail.get("files") if isinstance(detail, dict) else None
    if not isinstance(files, list) or len(files) > 1000:
        raise ValueError("Invalid source commit files")
    return sha, files


def _finish_source(source_id: str, name: str, owner: str, repo: str, url: str, rows: list[dict[str, Any]]) -> dict[str, Any]:
    return {"id": source_id, "name": name, "repository": f"https://github.com/{owner}/{repo}", "sourceUrl": url,
            "date": max(row["date"] for row in rows), "count": len(rows), "data": rows}


def _source_samir() -> dict[str, Any]:
    owner, repo = "SamirWagle", "Nepse-All-Scraper"
    with httpx.Client(timeout=TIMEOUT_SECONDS, verify=True, follow_redirects=False, headers=_HEADERS) as client:
        data, url = _contents_json(client, owner, repo, "docs/api/latest.json", "main")
    rows = normalize_rows(data, mapping={"pct": "percent_change", "volume": "qty"})
    return _finish_source("samir", repo, owner, repo, url, rows)


def _source_zeutonx() -> dict[str, Any]:
    owner, repo = "zeutonx", "NEPSE-Data"
    with httpx.Client(timeout=TIMEOUT_SECONDS, verify=True, follow_redirects=False, headers=_HEADERS) as client:
        sha, files = _latest_commit_files(client, owner, repo, "data/prices")
        matches = [(m.group(1), f["filename"]) for f in files if isinstance(f, dict) and isinstance(f.get("filename"), str) if (m := _PRICE_FILE.fullmatch(f["filename"]))]
        if not matches:
            raise ValueError("Latest repository update had no daily price JSON")
        date, path = max(matches)
        raw, url = _contents(client, owner, repo, path, sha)
    rows = normalize_rows(json.loads(raw), default_date=date, mapping={"pct": "pct_change", "volume": "volume"})
    return _finish_source("zeutonx", repo, owner, repo, url, rows)


def _source_fuunshi() -> dict[str, Any]:
    owner, repo = "fuunshi", "ShareSansarDataScrape"
    with httpx.Client(timeout=TIMEOUT_SECONDS, verify=True, follow_redirects=False, headers=_HEADERS) as client:
        sha, files = _latest_commit_files(client, owner, repo, "Data")
        matches = []
        for file in files:
            if isinstance(file, dict) and isinstance(file.get("filename"), str):
                match = _FUU_FILE.fullmatch(file["filename"])
                if match:
                    matches.append(("-".join(match.groups()), file["filename"]))
        if not matches:
            raise ValueError("Latest repository update had no dated price CSV")
        date, path = max(matches)
        raw, url = _contents(client, owner, repo, path, sha)
    from sharesansar_archive import parse_csv
    rows = normalize_rows(parse_csv(raw.decode("utf-8-sig")), default_date=date, mapping={"pct": "pctChange", "volume": "volume"})
    return _finish_source("fuunshi", repo, owner, repo, url, rows)


_PROVIDERS = (_source_samir, _source_zeutonx, _source_fuunshi)
_LABELS = {"_source_samir": ("samir", "Nepse-All-Scraper"), "_source_zeutonx": ("zeutonx", "NEPSE-Data"), "_source_fuunshi": ("fuunshi", "ShareSansarDataScrape")}


def _build_latest() -> dict[str, Any]:
    results = []
    with ThreadPoolExecutor(max_workers=3) as pool:
        futures = [pool.submit(provider) for provider in _PROVIDERS]
        for index, (provider, future) in enumerate(zip(_PROVIDERS, futures)):
            try:
                results.append(future.result())
            except Exception:
                source_id, label = _LABELS.get(provider.__name__, (f"source-{index}", "Community source"))
                results.append({"id": source_id, "name": label, "repository": "",
                                "sourceUrl": "", "date": None, "count": 0, "data": [],
                                "error": "Latest data could not be loaded from this repository."})
    return {"fetchedAt": datetime.now(timezone.utc).isoformat(), "sources": results,
            "available": sum(1 for source in results if not source.get("error"))}


def get_latest_sources(force_refresh: bool = False) -> dict[str, Any]:
    global _cache, _cache_at
    with _cache_lock:
        now = time.monotonic()
        if not force_refresh and _cache is not None and now - _cache_at < CACHE_SECONDS:
            return {**_cache, "cached": True}
        try:
            result = _build_latest()
        except Exception:
            if _cache is not None:
                _cache_at = time.monotonic()
                return {**_cache, "cached": True, "stale": True, "warning": "Refresh failed; showing cached results."}
            raise RuntimeError("Could not load current community market sources")
        if result["available"]:
            _cache, _cache_at = result, time.monotonic()
            return {**result, "cached": False}
        if _cache is not None:
            _cache_at = time.monotonic()
            return {**_cache, "cached": True, "stale": True, "warning": "All source refreshes failed; showing cached results."}
        return {**result, "cached": False}


def reset_cache_for_tests() -> None:
    global _cache, _cache_at
    with _cache_lock:
        _cache, _cache_at = None, 0.0
