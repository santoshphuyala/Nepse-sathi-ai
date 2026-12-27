import asyncio, io, json, os, re, threading, zipfile, time, hmac, logging, tempfile
from contextlib import asynccontextmanager
from urllib.parse import urlsplit
from pathlib import Path
import httpx, pandas as pd
from fastapi import FastAPI, HTTPException, Request
from nepse_direct import get_public_snapshot
from sharesansar_archive import get_archive
from latest_sources import get_latest_sources
from fastapi.responses import FileResponse
from pydantic import BaseModel

UPSTREAM_REPO = "Aabishkar2/nepse-data"
UPSTREAM_COMMIT_URL = f"https://api.github.com/repos/{UPSTREAM_REPO}/commits/main"
ZIP_URL = f"https://codeload.github.com/{UPSTREAM_REPO}/zip/refs/heads/main"
RATE_WINDOW_SECONDS = 60
AUTH_FAIL_LIMIT = 10
SYNC_RATE_LIMIT = 2
AI_RATE_LIMIT = 10
REFRESH_RATE_LIMIT = 6
MAX_ARCHIVE_BYTES = 100 * 1024 * 1024
MAX_ZIP_ENTRIES = 5_000
MAX_MEMBER_BYTES = 64 * 1024 * 1024
MAX_TOTAL_UNCOMPRESSED_BYTES = 512 * 1024 * 1024
BASE = Path(__file__).parent
CACHE = BASE / "nepse.zip"

# Edit to add or move companies
SECTORS = {
 "Commercial Banks": "ADBL CZBIL EBL GBIME HBL KBL LSL MBL NABIL NBL NICA NIMB NMB PCBL PRVU SANIMA SBI SBL SCB",
 "Development Banks": "CORBL EDBL GBBL GRDBL JBBL KSBBL LBBL MDB MLBL MNBBL SADBL SAPDBL SHINE SINDU",
 "Finance": "BFC CFCL GFCL GMFIL GUFL ICFC JFL MFIL MPFL NFS PFL PROFL RLFL SFCL SIFC",
 "Hydropower": "AHPC AKJCL AKPL API BARUN BPCL CHCL DHPL GHL GLH HDHPC HPPL HURJA KKHC KPCL LEC MBJC MEN MHNL NGPL NHDL NHPC NYADI PMHPL PPCL RADHI RHPL RURU SAHAS SHEL SHPC SJCL SPDL SSHL TPC UMHL UNHPL UPCL UPPER",
 "Life Insurance": "ALICL CLI HLI ILI LICN NLIC NLICL PMLI RNLI SJLIC SNLI SRLI",
 "Non-Life Insurance": "HEI IGI NICL NIL NLG NMIC PRIN SALICO SGIC SICL",
 "Microfinance": "ACLBSL ALBSL CBBL DDBL FMDBL FOWAD GBLBS GILB GMFBS ILBS JSLBB KMCDB LLBS MERO MLBBL MLBS MSLB NADEP NICLBSL NMBMF NUBL RSDC SKBBL SMFDB SWBBL SWMF VLBS",
 "Hotels & Tourism": "CGH OHL SHL TRH",
 "Manufacturing": "BNL GCIL HDL SARBTM SHIVM SONA UNL",
 "Investment & Others": "CHDC CIT HIDCL NIFRA NRN NRIC NTC STC NWCL",
}
SECTOR_OF = {s: k for k, v in SECTORS.items() for s in v.split()}
# Readers see one complete snapshot, never partially updated dictionaries.
SNAPSHOT = {"date": None, "stocks": {}, "history": {}, "ohlcv": {}, "open_estimated": {}, "source_commit": None}
lock = threading.Lock()
rate_lock = threading.Lock()
requests_seen = {}
log = logging.getLogger(__name__)
LAST_SYNC: dict = {"at": None, "ok": None, "error": None, "source_commit": None}

def _load_startup_cache():
    global SNAPSHOT
    if CACHE.exists():
        try:
            loaded = load(CACHE.read_bytes())
            SNAPSHOT = loaded
            log.info("Loaded cached snapshot as of %s (%s stocks)", loaded["date"], len(loaded["stocks"]))
        except Exception as e:
            log.warning("Cache ignored: %s", e)

@asynccontextmanager
async def lifespan(_app):
    # Parsing the cache is CPU-bound; keep it off the event loop and out of import time.
    await asyncio.to_thread(_load_startup_cache)
    yield

_enable_docs = os.getenv("NEPSE_ENABLE_DOCS") == "1"
app = FastAPI(title="NEPSE Sathi", lifespan=lifespan,
              docs_url="/docs" if _enable_docs else None,
              redoc_url="/redoc" if _enable_docs else None,
              openapi_url="/openapi.json" if _enable_docs else None)

class Why(BaseModel):
    en: str
    ne: str
    good: bool

class StockInfo(BaseModel):
    symbol: str
    sector: str
    as_of: str
    price: float
    change: float
    rsi: int
    score: int
    signal: str
    stop: float
    target: float
    why: list[Why]
    # Scanner/insight fields (optional for backward compatibility with older snapshots)
    ma50: float | None = None
    open: float | None = None
    high: float | None = None
    low: float | None = None
    volume: int | None = None
    amount: float | None = None
    turnover20: float | None = None
    vol_ratio: float | None = None
    gap_pct: float | None = None
    circuit_streak: int = 0
    locked: bool = False
    high20: float | None = None
    high52: float | None = None
    low52: float | None = None
    weekly_trend: str = "flat"

class HistoryPoint(BaseModel):
    d: str
    c: float
    s: float | None = None
    l: float | None = None

class StockDetail(StockInfo):
    history: list[HistoryPoint]

class Bar(BaseModel):
    time: str
    open: float
    high: float
    low: float
    close: float
    volume: int

class LastSync(BaseModel):
    at: str | None = None
    ok: bool | None = None
    error: str | None = None
    source_commit: str | None = None

class MarketResponse(BaseModel):
    date: str | None = None
    stocks: list[StockInfo]
    source_commit: str | None = None
    last_sync: LastSync | None = None

class OhlcvResponse(BaseModel):
    symbol: str
    sector: str
    bars: list[Bar]
    open_estimated: bool = False

class AiResponse(BaseModel):
    text: str
    date: str | None = None
    model: str | None = None

SECURITY_HEADERS = {
    "Content-Security-Policy": (
        "default-src 'self'; script-src 'self' 'unsafe-inline'; "
        "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; "
        "connect-src 'self' https://api.github.com https://raw.githubusercontent.com http://localhost:* http://127.0.0.1:*; "
        "img-src 'self' data:; frame-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'"
    ),
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "SAMEORIGIN",
    "Referrer-Policy": "no-referrer",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
}

@app.middleware("http")
async def security_headers(request: Request, call_next):
    response = await call_next(request)
    for name, value in SECURITY_HEADERS.items():
        response.headers.setdefault(name, value)
    return response

def analyse(df):
    if len(df) < 60:
        raise ValueError("Analysis requires at least 60 price rows")
    c = df.close
    s20, s50 = c.rolling(20).mean(), c.rolling(50).mean()
    d = c.diff()
    gain = d.clip(lower=0).ewm(alpha=1/14, adjust=False).mean()
    loss = (-d.clip(upper=0)).ewm(alpha=1/14, adjust=False).mean()
    rsi = (100 * gain / (gain + loss)).fillna(50).iloc[-1]
    macd = c.ewm(span=12, adjust=False).mean() - c.ewm(span=26, adjust=False).mean()
    hist = (macd - macd.ewm(span=9, adjust=False).mean()).iloc[-1]
    prev = c.shift()
    tr = pd.concat([df.high-df.low, (df.high-prev).abs(), (df.low-prev).abs()], axis=1).max(axis=1)
    atr = tr.rolling(14).mean().iloc[-1]
    price, mom = c.iloc[-1], (c.iloc[-1]/c.iloc[-21]-1)*100
    vol = df.traded_quantity.tail(5).mean() / max(df.traded_quantity.tail(20).mean(), 1)
    score, why = 0, []
    def add(points, en, ne):
        nonlocal score
        score += points
        why.append({"en": en, "ne": ne, "good": bool(points > 0)})
    avg50 = s50.iloc[-1]
    if price > avg50:
        add(20, "Price is above the 50-day average", "मूल्य ५० दिने औसतभन्दा माथि")
    elif price < avg50:
        add(-20, "Price is below the 50-day average", "मूल्य ५० दिने औसतभन्दा तल")
    else:
        add(0, "Price is at the 50-day average", "मूल्य ५० दिने औसतमा छ")
    if s20.iloc[-1] > avg50:
        add(20, "Trend is rising", "प्रवृत्ति बढ्दो")
    elif s20.iloc[-1] < avg50:
        add(-20, "Trend is falling", "प्रवृत्ति घट्दो")
    else:
        add(0, "Trend is flat", "प्रवृत्ति स्थिर छ")
    if hist > 0:
        add(20, "MACD momentum is positive", "MACD गति सकारात्मक")
    elif hist < 0:
        add(-20, "MACD momentum is negative", "MACD गति नकारात्मक")
    else:
        add(0, "MACD momentum is neutral", "MACD गति तटस्थ")
    if rsi > 70: add(-25, f"RSI {rsi:.0f}: overbought", f"RSI {rsi:.0f}: धेरै किनिएको")
    elif rsi < 30: add(15, f"RSI {rsi:.0f}: oversold", f"RSI {rsi:.0f}: धेरै बेचिएको")
    elif 40 <= rsi <= 65: add(10, f"RSI {rsi:.0f}: healthy", f"RSI {rsi:.0f}: सन्तुलित")
    add(max(-15, min(15, mom)), f"20-day change {mom:+.1f}%", f"२० दिनको परिवर्तन {mom:+.1f}%")
    if vol > 1.3: add(10 if mom > 0 else -10, f"Volume {vol:.1f}x normal", f"कारोबार सामान्यको {vol:.1f} गुणा")
    score = round(float(score))
    tail = df.tail(120)
    history = [{"d": str(r.published_date)[:10], "c": r.close, "s": None if pd.isna(a) else round(a, 1), "l": None if pd.isna(b) else round(b, 1)}
               for r, a, b in zip(tail.itertuples(), s20.tail(120), s50.tail(120))]
    return {"price": float(price), "change": round(float((price/c.iloc[-2]-1)*100), 2), "rsi": round(float(rsi)),
            "score": score, "signal": "BUY" if score >= 40 else "SELL" if score <= -30 else "HOLD",
            "stop": round(float(max(price-2*atr, 0.1)), 1), "target": round(float(price+3*atr), 1), "why": why}, history

def _market_extras(df):
    """Scanner fields derived from the tail of a symbol's daily bars.

    Circuit = close at >= +9.95% / <= -9.95% vs previous close (NEPSE trades
    1-decimal ticks, so 10.0% exactly can round to 9.9x). Streak counts
    consecutive circuit closes ending today (signed: +upper, -lower).
    Weekly trend groups bars into Sun-Thu weeks (week ending Thursday).
    """
    close = df["close"]
    last = df.iloc[-1]
    prev_close = float(close.iloc[-2]) if len(close) > 1 else float(last["close"])
    streak = 0
    closes = close.to_numpy(dtype=float)
    for i in range(len(closes) - 1, 0, -1):
        if closes[i - 1] <= 0:
            break
        pct = (closes[i] / closes[i - 1] - 1) * 100
        step = 1 if pct >= 9.95 else -1 if pct <= -9.95 else 0
        if step == 0 or (streak and (streak > 0) != (step > 0)):
            break
        streak += step
    weekly = df.resample("W-THU", on="published_date")["close"].last().dropna()
    if len(weekly) >= 10:
        wlast, wavg = float(weekly.iloc[-1]), float(weekly.tail(10).mean())
        weekly_trend = "up" if wlast > wavg * 1.001 else "down" if wlast < wavg * 0.999 else "flat"
    else:
        weekly_trend = "flat"
    r1 = [round(float(last[c]), 1) for c in ("open", "high", "low", "close")]
    vol20 = float(df["traded_quantity"].tail(20).mean())
    return {
        "ma50": round(float(close.rolling(50).mean().iloc[-1]), 1),
        "open": r1[0], "high": r1[1], "low": r1[2],
        "volume": int(last["traded_quantity"]),
        "amount": round(float(last["traded_amount"]), 0),
        "turnover20": round(float(df["traded_amount"].tail(20).mean()), 0),
        "vol_ratio": round(float(df["traded_quantity"].tail(5).mean() / max(vol20, 1)), 2),
        "gap_pct": round(float((float(last["open"]) / prev_close - 1) * 100), 2) if prev_close else None,
        "circuit_streak": int(streak),
        "locked": len(set(r1)) == 1,
        "high20": round(float(df["high"].tail(20).max()), 1),
        "high52": round(float(df["high"].tail(250).max()), 1),
        "low52": round(float(df["low"].tail(250).min()), 1),
        "weekly_trend": weekly_trend,
    }

def load(blob):
    frames = {}
    required = ["published_date", "close", "high", "low", "traded_quantity", "traded_amount"]
    if len(blob) > MAX_ARCHIVE_BYTES:
        raise ValueError("Price archive exceeds the download size limit")
    with zipfile.ZipFile(io.BytesIO(blob)) as z:
        entries = z.infolist()
        if len(entries) > MAX_ZIP_ENTRIES:
            raise ValueError("Price archive contains too many entries")
        total_size = sum(item.file_size for item in entries)
        if total_size > MAX_TOTAL_UNCOMPRESSED_BYTES or any(item.file_size > MAX_MEMBER_BYTES for item in entries):
            raise ValueError("Price archive exceeds the expanded size limit")
        for item in entries:
            n = item.filename
            m = re.search(r"data/company-wise/([A-Z0-9]+)\.csv$", n)
            if not m: continue
            try:
                # Prefer the source's real `open` column; fall back to close per-row
                # (and flag it) only where open is missing or unusable. Never silently
                # present the previous close as today's open.
                columns = [str(c).strip().lower() for c in pd.read_csv(z.open(n), nrows=0).columns]
                open_col = next((c for c in columns if c in ("open", "open_price", "opening_price")), None)
                cols = required + ([open_col] if open_col else [])
                df = pd.read_csv(z.open(n), usecols=cols)
                if open_col and open_col != "open":
                    df = df.rename(columns={open_col: "open"})
                df["published_date"] = pd.to_datetime(df["published_date"], errors="coerce")
                for col in required[1:] + (["open"] if open_col else []):
                    df[col] = pd.to_numeric(df[col], errors="coerce")
                df = df.replace([float("inf"), float("-inf")], float("nan")).dropna(subset=required)
                df = df[(df[["close", "high", "low"]] > 0).all(axis=1) &
                        (df[["traded_quantity", "traded_amount"]] >= 0).all(axis=1) &
                        (df.high >= df.low)]
                if open_col:
                    df["open_estimated"] = df["open"].isna() | (df["open"] <= 0)
                    df["open"] = df["open"].where(df["open"] > 0, df["close"])
                else:
                    df["open"] = df["close"]
                    df["open_estimated"] = True
                df = df.drop_duplicates("published_date", keep="last").sort_values("published_date")
                if len(df) >= 60: frames[m[1]] = df
            except (ValueError, KeyError, pd.errors.ParserError) as exc:
                log.warning("Skipping invalid price file %s: %s", n, exc)
    if not frames: raise ValueError("No price files found in the download")
    latest = max(pd.to_datetime(f.published_date.iloc[-1]) for f in frames.values())
    stocks, history, ohlcv, open_estimated = {}, {}, {}, {}
    for sym in list(frames):
        df = frames.pop(sym)  # free each parsed frame as soon as its bars are built
        stale = (latest - pd.to_datetime(df.published_date.iloc[-1])).days > 5
        if stale or df.traded_amount.tail(20).mean() < 500_000: continue  # delisted or illiquid
        info, history[sym] = analyse(df)
        open_estimated[sym] = bool(df["open_estimated"].any())
        ohlcv[sym] = [
            {"time": r.published_date.strftime("%Y-%m-%d"), "open": round(float(op), 1), "high": round(float(r.high), 1),
             "low": round(float(r.low), 1), "close": round(float(r.close), 1), "volume": int(r.traded_quantity)}
            for r, op in zip(df.itertuples(), df["open"])
        ]
        stocks[sym] = {"symbol": sym, "sector": SECTOR_OF.get(sym, "Unclassified"), "as_of": str(df.published_date.iloc[-1].date()), **info, **_market_extras(df)}
    if not stocks:
        raise ValueError("No eligible stocks found in the download")
    return {"date": str(latest.date()), "stocks": stocks, "history": history, "ohlcv": ohlcv,
            "open_estimated": open_estimated, "source_commit": None}

@app.get("/")
def home(): return FileResponse(BASE / "static" / "index.html", headers={"Cache-Control": "no-cache"})

@app.get("/charts")
@app.get("/charts.html")
def charts(): return FileResponse(BASE / "static" / "charts.html", headers={"Cache-Control": "no-cache"})

@app.get("/technical-analysis")
@app.get("/technical-analysis.html")
def technical_analysis(): return FileResponse(BASE / "static" / "technical-analysis.html", headers={"Cache-Control": "no-cache"})

# Assets are revalidated on each load (Starlette sends ETags), so stale
# cache-busted bundles cannot outlive an updated file.
ASSET_HEADERS = {"Cache-Control": "no-cache"}

@app.get("/extra.js")
def extra(): return FileResponse(BASE / "static" / "extra.js", headers=ASSET_HEADERS)

def _client_key(request: Request) -> str:
    client = getattr(request, "client", None)
    return client.host if client else "unknown"

def _hit_rate_limit(key: str, limit: int):
    """Record one attempt under `key`; raise 429 (with Retry-After) past `limit`/window.

    Per-process safety limit keyed by client address; use a shared limiter
    behind a multi-worker deployment. Forwarded headers are not trusted.
    """
    now = time.monotonic()
    with rate_lock:
        recent = [t for t in requests_seen.get(key, []) if now - t < RATE_WINDOW_SECONDS]
        if len(recent) >= limit:
            requests_seen[key] = recent
            raise HTTPException(429, "Too many requests; try again later", headers={"Retry-After": str(RATE_WINDOW_SECONDS)})
        requests_seen[key] = recent + [now]

def authorize(request: Request, action: str):
    token = os.getenv("NEPSE_API_TOKEN", "")
    supplied = request.headers.get("X-API-Token", "")
    if not token:
        raise HTTPException(503, "Set NEPSE_API_TOKEN to enable sync and AI")
    # Compare as bytes: hmac.compare_digest rejects non-ASCII str inputs with TypeError.
    if not hmac.compare_digest(token.encode("utf-8"), supplied.encode("utf-8")):
        # Failed attempts get their own bucket so guessing the token is throttled
        # without eating the legitimate caller's success budget.
        _hit_rate_limit(f"{action}-failed:{_client_key(request)}", AUTH_FAIL_LIMIT)
        raise HTTPException(401, "Invalid API token")
    origin = request.headers.get("origin")
    if origin and urlsplit(origin).netloc != request.headers.get("host"):
        raise HTTPException(403, "Cross-origin request denied")
    _hit_rate_limit(f"{action}:{_client_key(request)}", SYNC_RATE_LIMIT if action == "sync" else AI_RATE_LIMIT)

def limit_refresh(request: Request, refresh: bool):
    """Force-refreshing a proxy route triggers upstream requests; throttle those."""
    if refresh:
        _hit_rate_limit(f"refresh:{_client_key(request)}", REFRESH_RATE_LIMIT)

@app.get("/price-history.js")
def price_history_script(): return FileResponse(BASE / "static" / "price-history.js", headers=ASSET_HEADERS)

@app.get("/excel-backup.js")
def excel_backup_script(): return FileResponse(BASE / "static" / "excel-backup.js", headers=ASSET_HEADERS)

@app.get("/exceljs.min.js")
def exceljs_script(): return FileResponse(BASE / "static" / "vendor" / "exceljs.min.js", headers=ASSET_HEADERS)

@app.get("/auto-backup.js")
def auto_backup_script(): return FileResponse(BASE / "static" / "auto-backup.js", headers=ASSET_HEADERS)

@app.get("/portfolio-tools.js")
def portfolio_tools(): return FileResponse(BASE / "static" / "portfolio-tools.js", headers=ASSET_HEADERS)

@app.get("/lightweight-charts.js")
def lightweight_charts_script(): return FileResponse(BASE / "static" / "lightweight-charts.js", headers=ASSET_HEADERS)

@app.get("/calendar.js")
def calendar(): return FileResponse(BASE / "static" / "calendar.js", headers=ASSET_HEADERS)

@app.get("/bs-calendar-data.js")
def calendar_data(): return FileResponse(BASE / "static" / "bs-calendar-data.js", headers=ASSET_HEADERS)

def _upstream_zip_target():
    """Resolve the archive to download to an immutable commit where possible.

    Returns (url, commit_sha_or_None). Resolution failures fall back to the
    branch head (logged) so sync still works without GitHub API access;
    NEPSE_DATA_COMMIT pins a specific commit, NEPSE_DATA_ZIP_URL overrides all.
    """
    commit = os.getenv("NEPSE_DATA_COMMIT", "").strip()
    if re.fullmatch(r"[0-9a-fA-F]{40}", commit):
        return (f"https://codeload.github.com/{UPSTREAM_REPO}/zip/{commit.lower()}", commit.lower())
    custom = os.getenv("NEPSE_DATA_ZIP_URL", "").strip()
    if custom:
        return (custom, None)
    headers = {"Accept": "application/vnd.github+json", "User-Agent": "NEPSE-Sathi/1.0"}
    gh_token = os.getenv("GITHUB_TOKEN") or os.getenv("GH_TOKEN")
    if gh_token:
        headers["Authorization"] = f"Bearer {gh_token}"
    try:
        with httpx.stream("GET", UPSTREAM_COMMIT_URL, timeout=15, headers=headers, follow_redirects=False) as response:
            response.raise_for_status()
            payload = json.loads(response.read())
        sha = str(payload.get("sha", "")) if isinstance(payload, dict) else ""
        if re.fullmatch(r"[0-9a-fA-F]{40}", sha):
            return (f"https://codeload.github.com/{UPSTREAM_REPO}/zip/{sha.lower()}", sha.lower())
        log.warning("Unexpected upstream commit response; downloading branch head")
    except Exception as exc:
        log.warning("Could not resolve upstream commit (%s); downloading branch head", exc)
    return (ZIP_URL, None)

def _validate_snapshot_regression(new):
    """Refuse to replace a good snapshot with an older or drastically smaller one."""
    old = SNAPSHOT
    if not old.get("stocks"):
        return
    new_date, old_date = str(new.get("date")), str(old.get("date"))
    if new_date < old_date:
        raise ValueError(f"Refusing older snapshot {new_date} (current {old_date})")
    try:
        shrink = float(os.getenv("NEPSE_MAX_SNAPSHOT_SHRINK_FRACTION", "0.5"))
    except (TypeError, ValueError):
        shrink = 0.5
    shrink = min(1.0, max(0.0, shrink))
    if shrink > 0 and len(new["stocks"]) < len(old["stocks"]) * shrink:
        raise ValueError(
            f"Refusing snapshot with only {len(new['stocks'])} stocks (current {len(old['stocks'])}); "
            "set NEPSE_MAX_SNAPSHOT_SHRINK_FRACTION=0 to override")

@app.post("/api/sync")
def sync(request: Request):
    global SNAPSHOT
    authorize(request, "sync")
    if not lock.acquire(blocking=False): raise HTTPException(409, "Sync already running")
    try:
        zip_url, commit = _upstream_zip_target()
        with httpx.stream("GET", zip_url, timeout=120, follow_redirects=True) as response:
            response.raise_for_status()
            length = response.headers.get("content-length")
            if length and int(length) > MAX_ARCHIVE_BYTES:
                raise ValueError("Price archive exceeds the download size limit")
            data = bytearray()
            for chunk in response.iter_bytes():
                data.extend(chunk)
                if len(data) > MAX_ARCHIVE_BYTES:
                    raise ValueError("Price archive exceeds the download size limit")
        snapshot = load(data)
        _validate_snapshot_regression(snapshot)
        snapshot["source_commit"] = commit
        with tempfile.NamedTemporaryFile(dir=BASE, delete=False) as tmp:
            tmp_path = Path(tmp.name)
            try:
                tmp.write(data)
                tmp.flush()
                os.fsync(tmp.fileno())
                os.replace(tmp_path, CACHE)
            finally:
                tmp_path.unlink(missing_ok=True)
        SNAPSHOT = snapshot
        LAST_SYNC.update(at=time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), ok=True, error=None, source_commit=commit)
    except Exception:
        log.exception("Sync failed")
        LAST_SYNC.update(at=time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), ok=False, error="Sync failed; see server logs")
        raise HTTPException(502, "Sync failed; check server logs")
    finally: lock.release()
    return {"date": SNAPSHOT["date"], "count": len(SNAPSHOT["stocks"]), "source_commit": SNAPSHOT.get("source_commit")}

@app.get("/api/market", response_model=MarketResponse)
def market():
    snapshot = SNAPSHOT
    return {"date": snapshot["date"], "stocks": list(snapshot["stocks"].values()),
            "source_commit": snapshot.get("source_commit"), "last_sync": dict(LAST_SYNC)}

@app.get("/api/nepse/public-market")
def nepse_public_market(request: Request, refresh: bool = False):
    """Proxy a small read-only snapshot; refresh bypasses the short cache."""
    limit_refresh(request, refresh)
    try:
        return get_public_snapshot(force_refresh=refresh)
    except RuntimeError as exc:
        raise HTTPException(502, str(exc)) from exc

@app.get("/api/market/community-latest")
def community_latest(request: Request, refresh: bool = False):
    """Aggregate normalized latest rows from the three disclosed public repositories."""
    limit_refresh(request, refresh)
    try:
        return get_latest_sources(force_refresh=refresh)
    except RuntimeError as exc:
        raise HTTPException(502, str(exc)) from exc

@app.get("/api/sharesansar/archive")
def sharesansar_archive(request: Request, date: str, refresh: bool = False):
    """Fetch one exact-date CSV from the public GitHub archive; no scraping."""
    limit_refresh(request, refresh)
    try:
        return get_archive(date, force_refresh=refresh)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    except FileNotFoundError as exc:
        raise HTTPException(404, str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(502, str(exc)) from exc

@app.get("/api/stock/{sym}", response_model=StockDetail)
def stock(sym: str):
    sym = sym.upper()
    snapshot = SNAPSHOT
    if sym not in snapshot["stocks"]: raise HTTPException(404, "Unknown symbol")
    return {**snapshot["stocks"][sym], "history": snapshot["history"][sym]}

@app.get("/api/ohlcv/{sym}", response_model=OhlcvResponse)
def stock_ohlcv(sym: str):
    sym = sym.upper()
    snapshot = SNAPSHOT
    bars = snapshot.get("ohlcv", {}).get(sym)
    info = snapshot.get("stocks", {}).get(sym)
    if bars is None or info is None: raise HTTPException(404, "Unknown symbol")
    return {"symbol": sym, "sector": info["sector"], "bars": bars,
            "open_estimated": bool(snapshot.get("open_estimated", {}).get(sym, False))}

def _ai_model() -> str:
    return os.getenv("ANTHROPIC_MODEL", "claude-haiku-4-5")

def ai_commentary(prompt: str) -> str:
    key = os.getenv("ANTHROPIC_API_KEY")
    if not key: raise HTTPException(503, "Set ANTHROPIC_API_KEY to enable AI commentary")
    try:
        r = httpx.post("https://api.anthropic.com/v1/messages", timeout=60,
            headers={"x-api-key": key, "anthropic-version": "2023-06-01"},
            json={"model": _ai_model(), "max_tokens": 1000, "messages": [{"role": "user", "content": prompt}]})
        r.raise_for_status()
        payload = r.json()
        content = payload.get("content") if isinstance(payload, dict) else None
        if not isinstance(content, list):
            raise ValueError("Unexpected AI response shape")
        text = "".join(b.get("text", "") for b in content
                       if isinstance(b, dict) and b.get("type") in (None, "text") and isinstance(b.get("text", ""), str))
        if not text.strip():
            raise ValueError("AI response contained no text")
        return text.strip()
    except Exception:
        log.exception("AI request failed")
        raise HTTPException(502, "AI request failed; check server logs")

@app.post("/api/ai/market", response_model=AiResponse)
def ai_market(request: Request, lang: str = "en"):
    authorize(request, "ai")
    if lang not in ("en", "ne"):
        raise HTTPException(422, "lang must be en or ne")
    snapshot = SNAPSHOT
    stocks = list(snapshot["stocks"].values())
    if not stocks:
        raise HTTPException(503, "Sync market prices before requesting an AI brief")
    movers = sorted(stocks, key=lambda s: s.get("change", 0))
    sectors = {}
    for stock in stocks:
        sector = sectors.setdefault(stock.get("sector", "Unclassified"), {"count": 0, "change": 0, "buy": 0, "sell": 0})
        sector["count"] += 1
        sector["change"] += stock.get("change", 0)
        sector["buy"] += stock.get("signal") == "BUY"
        sector["sell"] += stock.get("signal") == "SELL"
    for sector in sectors.values():
        sector["average_change_pct"] = round(sector.pop("change") / sector["count"], 2)
    facts = {
        "market_date": snapshot["date"], "active_symbols": len(stocks),
        "advancers": sum(s.get("change", 0) > 0 for s in stocks),
        "decliners": sum(s.get("change", 0) < 0 for s in stocks),
        "unchanged": sum(s.get("change", 0) == 0 for s in stocks),
        "buy_signals": sum(s.get("signal") == "BUY" for s in stocks),
        "sell_signals": sum(s.get("signal") == "SELL" for s in stocks),
        "top_gainers": [{"symbol": s["symbol"], "change_pct": s["change"]} for s in reversed([s for s in movers if s.get("change", 0) > 0][-5:])],
        "top_losers": [{"symbol": s["symbol"], "change_pct": s["change"]} for s in [s for s in movers if s.get("change", 0) < 0][:5]],
        "sectors": sectors,
    }
    prompt = (f"Write a concise NEPSE market brief in {'Nepali' if lang == 'ne' else 'simple English'}, up to 180 words. "
              "Summarize breadth, notable sector patterns and the strongest/weakest movers. State the market date, "
              "avoid predictions and investment recommendations, mention that signals are heuristic and prices unadjusted, "
              f"and use only these supplied facts; invent no news or fundamentals: {facts}")
    return {"text": ai_commentary(prompt), "date": snapshot["date"], "model": _ai_model()}

@app.post("/api/ai/{sym}", response_model=AiResponse)
def ai(sym: str, request: Request, lang: str = "en"):
    authorize(request, "ai")
    if lang not in ("en", "ne"):
        raise HTTPException(422, "lang must be en or ne")
    s = stock(sym)
    facts = {k: s[k] for k in ("symbol","sector","price","rsi","score","signal","stop","target")}
    facts["reasons"] = [w["en"] for w in s["why"]]
    facts["last_30_closes"] = [h["c"] for h in s["history"][-30:]]
    prompt = (f"Explain this NEPSE share to a retail investor in {'Nepali' if lang=='ne' else 'simple English'}, "
              f"under 150 words: outlook, main risk, what would change the signal. Use only these data, "
              f"invent no news or fundamentals, plain text: {facts}")
    return {"text": ai_commentary(prompt), "date": s.get("as_of") or SNAPSHOT.get("date"), "model": _ai_model()}
