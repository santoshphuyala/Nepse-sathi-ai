# NEPSE Sathi

A technical-signal viewer for NEPSE prices. **Not investment advice.** Signals are heuristic, not validated predictions; prices are not adjusted for bonus or right shares. Confirm prices and notices with NEPSE before acting. The five-calendar-day stale-data warning is conservative and does not account for market holidays.

## Server setup

Python 3.10+ is required. Create a virtual environment and install dependencies:

```sh
python -m venv .venv
. .venv/bin/activate
pip install -r requirements.txt
export NEPSE_API_TOKEN="$(python -c 'import secrets; print(secrets.token_urlsafe(32))')"
uvicorn main:app --host 127.0.0.1 --port 8000
```

Open http://localhost:8000 and press **Sync prices**. Enter the token from the server environment when prompted; it is kept in the browser's session storage. Sync and AI require the `X-API-Token` header. Restarting with a different token requires a new prompt. For optional paid AI commentary, set `ANTHROPIC_API_KEY`; set `ANTHROPIC_MODEL` to override the default `claude-haiku-4-5` model.

The application is intended for a trusted single-user environment. Do not expose it publicly: reads are unauthenticated, the simple rate limit and sync lock are per process, and HTTP does not protect the token in transit. If using it on a phone or multiple workers, deploy behind a properly configured authenticated HTTPS proxy with shared rate limiting and synchronization; bind `0.0.0.0` only when that protection is in place.

## Data and storage

Sync downloads the [nepse-data archive](https://github.com/Aabishkar2/nepse-data) from GitHub. Eligible symbols need 60 valid rows, a recent row relative to the newest in the archive, and average traded amount of at least 500,000 over 20 rows. Invalid files or rows are skipped; check server logs for errors. `nepse.zip` in the repository directory is an untracked local cache, loaded at startup. A failed sync leaves the previous snapshot and cache in place. The UI date is the newest date in that archive, not proof that every symbol traded that day.

Notices are fetched directly by the browser from [yonepse](https://github.com/Shubhamnpk/yonepse); some categories may be incomplete if their feed fails. Holdings and paper trades live in browser local storage, not on the server, and clearing site data removes them. What-if fees and taxes are estimates, not a substitute for current broker rules.

`nepse-sathi-mobile.html` is a separate standalone browser implementation, not the page served by FastAPI. It fetches individual CSV files directly from GitHub and may be affected by browser CORS and GitHub rate limits. It uses unadjusted prices and does not provide AI commentary. Its separate calculations can differ slightly from the server. Do not rely on either version for actual trading decisions.

## Tests

```sh
pip install pytest
python -m pytest -q
```
Tests use generated price fixtures and mock network calls; they do not require a live data feed. Run `node tests/test_browser.js` `node tests/test_watchlist.js`, and `node tests/test_portfolio_tools.js` for calendar, notice, fee, watchlist, import and fundamentals regression tests, and `node --check static/extra.js` for a JavaScript syntax check.

## Calendar, language and watchlist

Use the AD/BS button to change displayed dates and notice-filter pickers. The supplied `static/bs-calendar-data.js` covers BS 2000–2199; dates outside that range remain labelled AD. Conversions use calendar dates, not local time. Verify important dates against an authoritative calendar. Language and calendar preferences are stored on the device. Third-party notice text and company-provided content remain in the language of the source.

Use **Watchlist** or the button in a share's details to follow symbols. The list is stored only in this browser. Share sends symbols as text using the device share sheet, clipboard, or a copy prompt; it does not include holdings or account information. The standalone HTML embeds its calendar data and works as a single file (live data still needs internet).

Portfolio supports importing Meroshare My Shares or My WACC CSV files, and exporting/restoring a local JSON backup. Current backups include the watchlist and preferences; older portfolio/paper backups remain supported. Company fundamentals are fetched from the yonepse feed in each share’s details and may be missing or outdated.
