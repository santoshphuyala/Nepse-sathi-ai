import io, os, re, threading, zipfile, time, hmac, logging, tempfile
from datetime import date
from urllib.parse import urlsplit
from pathlib import Path
import httpx, pandas as pd
from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse

ZIP_URL = "https://codeload.github.com/Aabishkar2/nepse-data/zip/refs/heads/main"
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
    up = price > s50.iloc[-1]
    add(20 if up else -20, f"Price is {'above' if up else 'below'} the 50-day average", f"मूल्य ५० दिने औसतभन्दा {'माथि' if up else 'तल'}")
    up = s20.iloc[-1] > s50.iloc[-1]
    add(20 if up else -20, f"Trend is {'rising' if up else 'falling'}", f"प्रवृत्ति {'बढ्दो' if up else 'घट्दो'}")
    add(20 if hist > 0 else -20, f"MACD momentum is {'positive' if hist>0 else 'negative'}", f"MACD गति {'सकारात्मक' if hist>0 else 'नकारात्मक'}")
    if rsi > 70: add(-25, f"RSI {rsi:.0f}: overbought", f"RSI {rsi:.0f}: धेरै किनिएको")
    elif rsi < 30: add(15, f"RSI {rsi:.0f}: oversold", f"RSI {rsi:.0f}: धेरै बेचिएको")
    elif 40 <= rsi <= 65: add(10, f"RSI {rsi:.0f}: healthy", f"RSI {rsi:.0f}: सन्तुलित")
    add(max(-15, min(15, mom)), f"20-day change {mom:+.1f}%", f"२० दिनको परिवर्तन {mom:+.1f}%")
    if vol > 1.3: add(10 if mom > 0 else -10, f"Volume {vol:.1f}x normal", f"कारोबार सामान्यको {vol:.1f} गुणा")
    score = round(float(score))
    tail = df.tail(120)
    history = [{"d": str(r.published_date), "c": r.close, "s": None if pd.isna(a) else round(a, 1), "l": None if pd.isna(b) else round(b, 1)}
               for r, a, b in zip(tail.itertuples(), s20.tail(120), s50.tail(120))]
    return {"price": float(price), "change": round(float((price/c.iloc[-2]-1)*100), 2), "rsi": round(float(rsi)),
            "score": score, "signal": "BUY" if score >= 40 else "SELL" if score <= -30 else "HOLD",
            "stop": round(float(price-2*atr), 1), "target": round(float(price+3*atr), 1), "why": why}, history

def load(blob):
    frames = {}
    required = ["published_date", "close", "high", "low", "traded_quantity", "traded_amount"]
    with zipfile.ZipFile(io.BytesIO(blob)) as z:
        for n in z.namelist():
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
        stale = (latest - pd.to_datetime(df.published_date.iloc[-1])).days > 10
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
    except Exception as e: print("Cache ignored:", e)

@app.get("/")
def home(): return FileResponse(BASE / "static" / "index.html", headers={"Cache-Control": "no-cache"})

@app.get("/charts")
@app.get("/charts.html")
def charts(): return FileResponse(BASE / "static" / "charts.html", headers={"Cache-Control": "no-cache"})

@app.get("/technical-analysis")
@app.get("/technical-analysis.html")
def technical_analysis(): return FileResponse(BASE / "static" / "technical-analysis.html", headers={"Cache-Control": "no-cache"})

@app.get("/extra.js")
def extra(): return FileResponse(BASE / "static" / "extra.js")

def authorize(request: Request, action: str):
    token = os.getenv("NEPSE_API_TOKEN", "")
    supplied = request.headers.get("X-API-Token", "")
    if not token:
        raise HTTPException(503, "Set NEPSE_API_TOKEN to enable sync and AI")
    if not hmac.compare_digest(token, supplied):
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
def price_history_script(): return FileResponse(BASE / "static" / "price-history.js")

@app.get("/excel-backup.js")
def excel_backup_script(): return FileResponse(BASE / "static" / "excel-backup.js")

@app.get("/exceljs.min.js")
def exceljs_script(): return FileResponse(BASE / "static" / "vendor" / "exceljs.min.js")

@app.get("/auto-backup.js")
def auto_backup_script(): return FileResponse(BASE / "static" / "auto-backup.js")

@app.get("/portfolio-tools.js")
def portfolio_tools(): return FileResponse(BASE / "static" / "portfolio-tools.js")

@app.get("/calendar.js")
def calendar(): return FileResponse(BASE / "static" / "calendar.js")

@app.get("/bs-calendar-data.js")
def calendar_data(): return FileResponse(BASE / "static" / "bs-calendar-data.js")

@app.post("/api/sync")
def sync(request: Request):
    global SNAPSHOT
    authorize(request, "sync")
    if not lock.acquire(blocking=False): raise HTTPException(409, "Sync already running")
    try:
        r = httpx.get(ZIP_URL, timeout=120, follow_redirects=True); r.raise_for_status()
        snapshot = load(r.content)
        with tempfile.NamedTemporaryFile(dir=BASE, delete=False) as tmp:
            tmp_path = Path(tmp.name)
            try:
                tmp.write(r.content)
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
    if sym not in snapshot.get("ohlcv", {}): raise HTTPException(404, "Unknown symbol")
    return {"symbol": sym, "sector": snapshot["stocks"][sym]["sector"], "bars": snapshot["ohlcv"][sym]}

@app.post("/api/ai/{sym}")
def ai(sym: str, request: Request, lang: str = "en"):
    authorize(request, "ai")
    s = stock(sym); key = os.getenv("ANTHROPIC_API_KEY")
    if not key: raise HTTPException(503, "Set ANTHROPIC_API_KEY to enable AI commentary")
    facts = {k: s[k] for k in ("symbol","sector","price","rsi","score","signal","stop","target")}
    facts["reasons"] = [w["en"] for w in s["why"]]
    facts["last_30_closes"] = [h["c"] for h in s["history"][-30:]]
    prompt = (f"Explain this NEPSE share to a retail investor in {'Nepali' if lang=='ne' else 'simple English'}, "
              f"under 150 words: outlook, main risk, what would change the signal. Use only these data, "
              f"invent no news or fundamentals, plain text: {facts}")
    try:
        r = httpx.post("https://api.anthropic.com/v1/messages", timeout=60,
            headers={"x-api-key": key, "anthropic-version": "2023-06-01"},
            json={"model": os.getenv("ANTHROPIC_MODEL", "claude-haiku-4-5"), "max_tokens": 1000, "messages": [{"role": "user", "content": prompt}]})
        r.raise_for_status()
        return {"text": "".join(b.get("text", "") for b in r.json()["content"])}
    except Exception:
        log.exception("AI request failed")
        raise HTTPException(502, "AI request failed; check server logs")
