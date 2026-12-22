import io, os, re, threading, zipfile, time, hmac, logging, tempfile
from urllib.parse import urlsplit
from pathlib import Path
import httpx, pandas as pd
from fastapi import FastAPI, HTTPException, Request
from nepse_direct import get_public_snapshot
from sharesansar_archive import get_archive
from latest_sources import get_latest_sources
from fastapi.responses import FileResponse

ZIP_URL = "https://codeload.github.com/Aabishkar2/nepse-data/zip/refs/heads/main"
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
SNAPSHOT = {"date": None, "stocks": {}, "history": {}, "ohlcv": {}}
lock = threading.Lock()
rate_lock = threading.Lock()
requests_seen = {}
log = logging.getLogger(__name__)
app = FastAPI(title="NEPSE Sathi")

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
            "stop": round(float(price-2*atr), 1), "target": round(float(price+3*atr), 1), "why": why}, history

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
            m = re.search(r"data/company-wise/([A-Z]+)\.csv$", n)  # digits = debentures etc.
            if not m: continue
            try:
                df = pd.read_csv(z.open(n), usecols=required)
                df["published_date"] = pd.to_datetime(df["published_date"], errors="coerce")
                for col in required[1:]:
                    df[col] = pd.to_numeric(df[col], errors="coerce")
                df = df.replace([float("inf"), float("-inf")], float("nan")).dropna(subset=required)
                df = df[(df[["close", "high", "low"]] > 0).all(axis=1) &
                        (df[["traded_quantity", "traded_amount"]] >= 0).all(axis=1) &
                        (df.high >= df.low)]
                df = df.drop_duplicates("published_date", keep="last").sort_values("published_date")
                if len(df) >= 60: frames[m[1]] = df
            except (ValueError, KeyError, pd.errors.ParserError) as exc:
                log.warning("Skipping invalid price file %s: %s", n, exc)
    if not frames: raise ValueError("No price files found in the download")
    latest = max(pd.to_datetime(f.published_date.iloc[-1]) for f in frames.values())
    stocks, history, ohlcv = {}, {}, {}
    for sym, df in frames.items():
        stale = (latest - pd.to_datetime(df.published_date.iloc[-1])).days > 5
        if stale or df.traded_amount.tail(20).mean() < 500_000: continue  # delisted or illiquid
        info, history[sym] = analyse(df)
        prev_c = df.close.shift(1).fillna(df.close)
        ohlcv[sym] = [
            {"time": r.published_date.strftime("%Y-%m-%d"), "open": round(float(op), 1), "high": round(float(r.high), 1),
             "low": round(float(r.low), 1), "close": round(float(r.close), 1), "volume": int(r.traded_quantity)}
            for r, op in zip(df.itertuples(), prev_c)
        ]
        stocks[sym] = {"symbol": sym, "sector": SECTOR_OF.get(sym, "Unclassified"), "as_of": str(df.published_date.iloc[-1].date()), **info}
    if not stocks:
        raise ValueError("No eligible stocks found in the download")
    return {"date": str(latest.date()), "stocks": stocks, "history": history, "ohlcv": ohlcv}

if CACHE.exists():
    try: SNAPSHOT = load(CACHE.read_bytes())
    except Exception as e: log.warning("Cache ignored: %s", e)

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

def authorize(request: Request, action: str):
    token = os.getenv("NEPSE_API_TOKEN", "")
    supplied = request.headers.get("X-API-Token", "")
    if not token:
        raise HTTPException(503, "Set NEPSE_API_TOKEN to enable sync and AI")
    # Compare as bytes: hmac.compare_digest rejects non-ASCII str inputs with TypeError.
    if not hmac.compare_digest(token.encode("utf-8"), supplied.encode("utf-8")):
        raise HTTPException(401, "Invalid API token")
    origin = request.headers.get("origin")
    if origin and urlsplit(origin).netloc != request.headers.get("host"):
        raise HTTPException(403, "Cross-origin request denied")
    now = time.monotonic()
    # Per-process safety limit; use a shared limiter behind a multi-worker deployment.
    with rate_lock:
        recent = [t for t in requests_seen.get(action, []) if now - t < 60]
        if len(recent) >= (2 if action == "sync" else 10):
            raise HTTPException(429, "Too many requests; try again later")
        requests_seen[action] = recent + [now]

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

@app.get("/calendar.js")
def calendar(): return FileResponse(BASE / "static" / "calendar.js", headers=ASSET_HEADERS)

@app.get("/bs-calendar-data.js")
def calendar_data(): return FileResponse(BASE / "static" / "bs-calendar-data.js", headers=ASSET_HEADERS)

@app.post("/api/sync")
def sync(request: Request):
    global SNAPSHOT
    authorize(request, "sync")
    if not lock.acquire(blocking=False): raise HTTPException(409, "Sync already running")
    try:
        with httpx.stream("GET", ZIP_URL, timeout=120, follow_redirects=True) as response:
            response.raise_for_status()
            length = response.headers.get("content-length")
            if length and int(length) > MAX_ARCHIVE_BYTES:
                raise ValueError("Price archive exceeds the download size limit")
            chunks = []
            size = 0
            for chunk in response.iter_bytes():
                size += len(chunk)
                if size > MAX_ARCHIVE_BYTES:
                    raise ValueError("Price archive exceeds the download size limit")
                chunks.append(chunk)
        blob = b"".join(chunks)
        snapshot = load(blob)
        with tempfile.NamedTemporaryFile(dir=BASE, delete=False) as tmp:
            tmp_path = Path(tmp.name)
            try:
                tmp.write(blob)
                tmp.flush()
                os.fsync(tmp.fileno())
                os.replace(tmp_path, CACHE)
            finally:
                tmp_path.unlink(missing_ok=True)
        SNAPSHOT = snapshot
    except Exception:
        log.exception("Sync failed")
        raise HTTPException(502, "Sync failed; check server logs")
    finally: lock.release()
    return {"date": SNAPSHOT["date"], "count": len(SNAPSHOT["stocks"])}

@app.get("/api/market")
def market():
    snapshot = SNAPSHOT
    return {"date": snapshot["date"], "stocks": list(snapshot["stocks"].values())}

@app.get("/api/nepse/public-market")
def nepse_public_market(refresh: bool = False):
    """Proxy a small read-only snapshot; refresh bypasses the short cache."""
    try:
        return get_public_snapshot(force_refresh=refresh)
    except RuntimeError as exc:
        raise HTTPException(502, str(exc)) from exc

@app.get("/api/market/community-latest")
def community_latest(refresh: bool = False):
    """Aggregate normalized latest rows from the three disclosed public repositories."""
    try:
        return get_latest_sources(force_refresh=refresh)
    except RuntimeError as exc:
        raise HTTPException(502, str(exc)) from exc

@app.get("/api/sharesansar/archive")
def sharesansar_archive(date: str, refresh: bool = False):
    """Fetch one exact-date CSV from the public GitHub archive; no scraping."""
    try:
        return get_archive(date, force_refresh=refresh)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    except FileNotFoundError as exc:
        raise HTTPException(404, str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(502, str(exc)) from exc

@app.get("/api/stock/{sym}")
def stock(sym: str):
    sym = sym.upper()
    snapshot = SNAPSHOT
    if sym not in snapshot["stocks"]: raise HTTPException(404, "Unknown symbol")
    return {**snapshot["stocks"][sym], "history": snapshot["history"][sym]}

@app.get("/api/ohlcv/{sym}")
def stock_ohlcv(sym: str):
    sym = sym.upper()
    snapshot = SNAPSHOT
    bars = snapshot.get("ohlcv", {}).get(sym)
    info = snapshot.get("stocks", {}).get(sym)
    if bars is None or info is None: raise HTTPException(404, "Unknown symbol")
    return {"symbol": sym, "sector": info["sector"], "bars": bars}

def ai_commentary(prompt: str) -> str:
    key = os.getenv("ANTHROPIC_API_KEY")
    if not key: raise HTTPException(503, "Set ANTHROPIC_API_KEY to enable AI commentary")
    try:
        r = httpx.post("https://api.anthropic.com/v1/messages", timeout=60,
            headers={"x-api-key": key, "anthropic-version": "2023-06-01"},
            json={"model": os.getenv("ANTHROPIC_MODEL", "claude-haiku-4-5"), "max_tokens": 1000, "messages": [{"role": "user", "content": prompt}]})
        r.raise_for_status()
        return "".join(b.get("text", "") for b in r.json()["content"])
    except Exception:
        log.exception("AI request failed")
        raise HTTPException(502, "AI request failed; check server logs")

@app.post("/api/ai/market")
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
    return {"text": ai_commentary(prompt), "date": snapshot["date"]}

@app.post("/api/ai/{sym}")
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
    return {"text": ai_commentary(prompt)}
