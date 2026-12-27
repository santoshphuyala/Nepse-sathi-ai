# NEPSE Sathi

A technical-signal viewer for NEPSE prices. **Not investment advice.** Signals are heuristic, not validated predictions; prices are not adjusted for bonus or right shares. Confirm prices and notices with NEPSE before acting. The server excludes symbols whose latest row is more than five calendar days older than the newest date in the archive; the home screen also shows a five-calendar-day warning for the overall feed. These conservative checks do not account for market holidays.

## Server setup

Python 3.11 or newer is required (Python 3.10 reached end-of-life in October 2026, and the pinned dependencies require 3.11+). Create a virtual environment and install dependencies:

```sh
python -m venv .venv
. .venv/bin/activate
pip install -r requirements.txt
export NEPSE_API_TOKEN="$(python -c 'import secrets; print(secrets.token_urlsafe(32))')"
uvicorn main:app --host 127.0.0.1 --port 8000
```

Open http://localhost:8000 and press **Sync prices**. Enter the token from the server environment when prompted; it is kept in the browser's session storage. Sync and AI require the `X-API-Token` header. Restarting with a different token requires a new prompt. The separate **AI → AI Market Brief** section summarizes market breadth, sector averages and top movers from the last synced snapshot. It does not send portfolio, watchlist or other local browser data. For optional paid AI commentary, set `ANTHROPIC_API_KEY`; set `ANTHROPIC_MODEL` to override the default `claude-haiku-4-5` model. The AI brief is generated from unadjusted technical market data and is not a forecast or investment advice.

The application is intended for a trusted single-user environment. Do not expose it publicly: reads are unauthenticated, the simple rate limit and sync lock are per process, and HTTP does not protect the token in transit. If using it on a phone or multiple workers, deploy behind a properly configured authenticated HTTPS proxy with shared rate limiting and synchronization; bind `0.0.0.0` only when that protection is in place.

Optionally set `GITHUB_TOKEN` (or `GH_TOKEN`) so the community-snapshot and Sharesansar-archive readers authenticate to the GitHub API; without it they use the shared unauthenticated rate limit of 60 requests per hour per IP.

## API reference

Server routes as defined in `main.py`. Reads are unauthenticated; `X-API-Token` (the `NEPSE_API_TOKEN` value) is required only where noted. Upstream-facing routes accept `refresh=true` to bypass their in-process cache.

| Method | Path | Auth | Purpose |
| --- | --- | --- | --- |
| GET | `/` | — | Main browser app (`static/index.html`) |
| GET | `/charts`, `/technical-analysis` | — | Chart and technical-analysis pages (also served as `.html`) |
| GET | `/extra.js`, `/calendar.js`, `/bs-calendar-data.js`, `/portfolio-tools.js`, `/price-history.js`, `/excel-backup.js`, `/auto-backup.js`, `/exceljs.min.js` | — | App scripts (sent with `Cache-Control: no-cache`) |
| GET | `/api/market` | — | Latest synced snapshot: market date and stock list |
| GET | `/api/stock/{sym}` | — | One stock with score, signal and history (404 if unknown) |
| GET | `/api/ohlcv/{sym}` | — | Daily OHLCV bars for charting (404 if unknown) |
| POST | `/api/sync` | `X-API-Token` | Download and load the price archive (409 if a sync is running, 429 rate limit) |
| POST | `/api/ai/market` | `X-API-Token` | AI market brief; `?lang=en` or `?lang=ne` |
| POST | `/api/ai/{sym}` | `X-API-Token` | AI commentary for one stock; `?lang=en` or `?lang=ne` |
| GET | `/api/nepse/public-market` | — | Read-only NEPSE website snapshot (502 if upstream fails) |
| GET | `/api/market/community-latest` | — | Latest published rows from three community repositories (502 if upstream fails) |
| GET | `/api/sharesansar/archive?date=YYYY-MM-DD` | — | One dated CSV from the public archive (422 invalid or missing date, 404 not published, 502 upstream) |

## Data and storage

Sync downloads the [nepse-data archive](https://github.com/Aabishkar2/nepse-data) from GitHub. Eligible symbols need 60 valid rows, a recent row relative to the newest in the archive, and average traded amount of at least 500,000 over 20 rows. Invalid files or rows are skipped; check server logs for errors. `nepse.zip` in the repository directory is an untracked local cache, loaded at startup. A failed sync leaves the previous snapshot and cache in place. The UI date is the newest date in that archive, not proof that every symbol traded that day.

Notices are fetched directly by the browser from [yonepse](https://github.com/Shubhamnpk/yonepse); some categories may be incomplete if their feed fails. Holdings and paper trades live in browser local storage, not on the server, and clearing site data removes them. What-if fees and taxes are estimates, not a substitute for current broker rules.

The separate **Broker info** page includes public profile/contact details and official service links for Sewa Securities (#54) and Naasa Securities (#58). It also shows the brokerage commission schedule published on [Sewa Securities’ website](https://sewasecurities.com.np/) and links to Naasa’s official [charges calculator](https://www.naasasecurities.com.np/stock-calculation). The **More → Paper trading** and **More → What-if** tools can apply either broker’s published brokerage bands (or a custom rate) per transaction. The calculator adds the 0.015% SEBON fee and retains the app’s Rs 25 flat DP estimate per transaction; this does not cover every possible fee/tax, and Naasa’s published minimum commission is Rs 10. Verify current rates with the brokers. The app does not log in to broker portals, access account data or store broker credentials.

`nepse-sathi-mobile.html` is a separate standalone browser implementation, not the page served by FastAPI. It fetches individual CSV files directly from GitHub and may be affected by browser CORS and GitHub rate limits. It uses unadjusted prices. Its scoring mirrors the server's `analyse()` (including flat/equality cases scoring 0). Server-only features are intentionally unavailable there: the AI tab explains that briefs need the server-backed app, data-settings refresh buttons are disabled with a banner, the dated-archive viewer explains the limitation, and any stray server route call fails with a clear message from the mobile shim rather than a raw error. Do not rely on either version for actual trading decisions. Prices are unadjusted in every build: corporate actions can make long-range comparisons misleading.

## Tests

```sh
pip install -r requirements-dev.txt
python -m pytest -q
ruff check .
npm ci
npm test
```
Python tests use generated price fixtures and mock network calls; they do not require a live data feed. `npm test` runs every `tests/test_*.js` file with Node's built-in test runner: browser, backup, portfolio, desktop/Android packaging and standalone-source synchronization suites. The same lint, Python (3.11 and 3.12, with coverage) and JavaScript jobs run in GitHub Actions. Use `node --check static/extra.js` for a focused JavaScript syntax check.

The FastAPI server serves the maintained browser application from `static/index.html` and its chart/technical-analysis pages from `static/`. The root `index.html` is a byte-for-byte standalone copy of `nepse-sathi-mobile.html`, used by the Android and desktop wrappers; root chart and technical-analysis HTML files are mirrored standalone distributions. When updating the canonical `static/*.js` files or the mobile source, run `npm run sync:standalone`: it refreshes the files embedded between `/* BEGIN sync:… */` markers inside `nepse-sathi-mobile.html` and mirrors the page to `index.html`. `node scripts/sync-standalone.cjs --check` reports drift without writing, and `npm test` checks the expected mirrors and packaging embeds.

## Calendar, language and watchlist

Use the AD/BS button to change displayed dates and notice-filter pickers. The supplied `static/bs-calendar-data.js` covers BS 2000–2199; dates outside that range remain labelled AD. Conversions use calendar dates, not local time. Verify important dates against an authoritative calendar. Language and calendar preferences are stored on the device. Third-party notice text and company-provided content remain in the language of the source.

Use **Watchlist** or the button in a share's details to follow symbols. The list is stored only in this browser. Share sends symbols as text using the device share sheet, clipboard, or a copy prompt; it does not include holdings or account information. The standalone HTML embeds its calendar data and works as a single file (live data still needs internet).

Portfolio supports importing Meroshare My Shares or My WACC CSV files, and exporting/restoring a local JSON backup. Current backups include the watchlist and preferences; older portfolio/paper backups remain supported. Company fundamentals are fetched from the yonepse feed in each share’s details and may be missing or outdated.

## Android debug build

The `android/` project packages the standalone mobile page in a WebView; it does not use the FastAPI server or require `NEPSE_API_TOKEN`. Internet and an up-to-date Android System WebView are required for live prices, notices, and fundamentals. The page and calendar remain bundled locally, while prices can be cached on the device. The app uses its own local storage, separate from the phone browser. AI commentary is not available in this standalone build. Import/restore uses Android's document picker, backup uses the Android save dialog, and watchlist sharing uses the system share sheet. Financial data is third-party and must be independently verified.

For a local **debug-only** APK, install JDK 17, Android SDK Platform 35 and Build Tools 35.0.0, then set `ANDROID_HOME` (or `ANDROID_SDK_ROOT`) and run:

```sh
cd android
./gradlew assembleDebug
# Windows: gradlew.bat assembleDebug
```

The debug-signed APK is `android/app/build/outputs/apk/debug/app-debug.apk`. Install it on a test device with `adb install -r app/build/outputs/apk/debug/app-debug.apk` or transfer it to the device and allow installation from that source. Debug keys are not suitable for a production release. CI does not build debug APKs. The **Build signed release** GitHub Actions workflow builds a release APK signed with the keystore from GitHub secrets (`ANDROID_KEYSTORE_*`): automatically after merges to `main` that touch `android/**`, `nepse-sathi-mobile.html`, `index.html` or `static/charts.html`, or on demand via the workflow's **Run workflow** button in the Actions tab. The signed artifact (`nepse-sathi-signed-release-apk`) is retained for 90 days and updates an existing signed install in place, preserving app data; a debug build cannot update a signed install. Do not use a debug build for production or enter sensitive account credentials. Upstream GitHub feeds may impose rate limits or be unavailable; there is no guarantee of offline market updates.

## Optional automatic backups

In **Portfolio → Automatic backup**, enable the feature and choose 30 minutes, hourly, six hours or daily. The scheduler runs only while the app is open; after reopening, an overdue backup is attempted. Each scheduled run produces a JSON snapshot and a matching Excel workbook; a SHA-256 fingerprint skips unchanged snapshots. A snapshot includes all localStorage entries (except backup runtime metadata) and enumerable IndexedDB databases, stores, indexes and values; the app does not maintain separate user files. The folder handle and retention metadata are intentionally excluded. Session-only credentials are not included. If a browser cannot enumerate IndexedDB, backup fails rather than silently excluding databases.

Choose **Sync folder** on a supported Chromium desktop browser in a secure context and select the local folder managed by Dropbox or Drive for desktop. Folder permission may need to be renewed after a restart. On Android choose **Android folder** and select or create `Documents/Backups` with the system document picker; Android grants the app access only after you select the folder. This project uses a native WebView wrapper, not Capacitor. **Browser download** is the fallback; browser security may require download confirmation and downloaded files cannot be pruned automatically. Folder destinations retain up to 45 app-created, unmodified automatic backups per format; manually created or edited files are never intentionally removed. The folder must remain writable. No cloud credentials are used.

If a snapshot exceeds roughly 32 MB, large strings, binary values and blobs are omitted and the status reports that fact; the reduced snapshot still contains fingerprints for omitted items. A snapshot that is still too large fails without writing. Restore an automatic JSON backup through **Portfolio → Restore backup**. A full restore replaces the IndexedDB databases named in the snapshot and restores captured localStorage keys; omitted data cannot be recovered. Close other tabs and export a current manual backup first: restore is not transactional, and automatic backups are disabled on restore. Store these files privately; they contain portfolio data and any other persistent app data.

For JavaScript backup tests, run `npm ci` followed by `npm run test:backup`, `npm run test:excel` and `npm run test:ui`.

## Excel backup and daily prices

Use the **Backup** button in the header (or open **Portfolio**) to find **Excel backup (.xlsx)** and **Restore Excel (.xlsx)**. Scheduled backups create both `.json` and `.xlsx` files, and a browser may ask for permission to download multiple files. The `Daily Prices` worksheet records one row per symbol and its actual market date. Prices are recorded locally **when this installation loads or syncs market data**; days when it was not open are not backfilled. Refreshes for the same symbol and date replace that day's value. The workbook also has Portfolio, Watchlist, Paper Account, About and Snapshot sheets. The Snapshot sheet contains the canonical full backup used for restore; editing the visible report sheets does not change restored data.

Only restore workbooks you trust. Compressed files are limited to 32 MB and the app checks ZIP directory expansion limits before reading. Excel export includes third-party ExcelJS (MIT; see `static/vendor/EXCELJS-LICENSE.txt`). The mobile page embeds the Excel library for offline workbook generation, although live prices still need internet. Android uses the existing native wrapper and document picker, not Capacitor.

## Windows setup (debug/testing)

The `desktop/` project packages the same standalone mobile app with Tauri and the Windows WebView2 runtime. The **Windows setup** GitHub Actions workflow builds a 64-bit NSIS installer and uploads `NEPSE-Sathi-Setup-*.exe` for 14 days. To build on Windows with Node.js 22, Rust and the Visual Studio C++ build tools installed, run `cd desktop`, `npm ci`, and `npm run build:win`; the installer is written under `desktop/src-tauri/target/release/bundle/nsis/`.

Tauri uses a separate WebView2 profile; export and restore a backup to migrate data from an earlier Electron install. WebView2 may need downloading on older Windows installations. This test installer is unsigned, so Windows SmartScreen may warn before installation. Install only builds you trust. It uses its own local storage, not the browser's or Android app's, and requires internet for live data. For scheduled folder backups, select **Desktop sync folder** and choose a folder managed by your desktop sync client. Scheduling runs only while the app is open. Backup files contain private app data. The installer is not an auto-updating or production-signed release.

### Home index and sectors

The home screen shows NEPSE and sector **daily closing indices** from the third-party [YoNEPSE historical indices feed](https://github.com/Shubhamnpk/yonepse), independent of the app's stock-price feed. The chart uses up to three available monthly files, and each index displays its own latest available date and change from its previous available close. These are not live quotes and their dates can differ from the stock prices. The app refreshes them when opened or when Sync is pressed and keeps a local cache for offline use; an unavailable feed or potentially stale data is indicated. Availability and update timing depend on the third-party feed.

The server app also provides an experimental read-only snapshot in **More tools → Official sources → Direct NEPSE website data**. It calls NEPSE's current website endpoints through a server-side adapter: `https://www.nepalstock.com.np/api/authenticate/prove` (short-lived public website token handshake), `/api/nots/nepse-index`, `/api/nots/market-summary/`, and `/api/nots/index`. These are undocumented website endpoints, not an endorsed or supported public API; NEPSE may change, rate-limit, or block them at any time. Requests use TLS certificate verification, a 12-second timeout, a 1 MB response limit, and a 60-second server cache. The UI exposes source paths, retrieval time, and stale-cache state. No broker/TMS accounts or user trading credentials are used. The standalone mobile app has no server-side proxy, so this experimental fetch requires the server-backed web app. Data belongs to NEPSE; verify it on [NEPSE's official site](https://nepalstock.com.np/) before relying on it. The token-decoding WebAssembly asset at `static/vendor/nepse/css.wasm` is included from `nepse-data-api` v1.0.0.5 (MIT; license at `static/vendor/nepse/LICENSE`), SHA-256 `b4fcbf19e5ca67989d1ec45d59793dd6222b2e54a49915a7278f4c40bfedd4ec`; it is used only to decode NEPSE's short-lived public website token, not user credentials.

The **Data settings** page lists all configured market-data publishers and official investor-information links, shows the available manual-update actions, and lets a user refresh the main app price archive, request an uncached direct-NEPSE snapshot, refresh all community latest feeds, or fetch a selected historical archive date. The direct-NEPSE, community, and date-specific archive routes accept `refresh=true` to bypass their normal in-process cache. The main app price update uses the existing authenticated `/api/sync` operation and still requires the server token; it does not use broker/TMS credentials. The settings are session-local UI only and do not change or persist source configuration.

The official-sources panel also offers a community-latest comparison backed by `/api/market/community-latest`. It reads published price files only (does not execute community scraper code) from [SamirWagle/Nepse-All-Scraper](https://github.com/SamirWagle/Nepse-All-Scraper), [zeutonx/NEPSE-Data](https://github.com/zeutonx/NEPSE-Data), and [fuunshi/ShareSansarDataScrape](https://github.com/fuunshi/ShareSansarDataScrape). The newest dated price file in the zeutonx and fuunshi repositories is selected from the branch's directory listing rather than a commit's file list, which GitHub truncates for large commits. Both this reader and the dated archive reader send `GITHUB_TOKEN` (or `GH_TOKEN`) when it is set in the server environment, raising the otherwise shared unauthenticated GitHub rate limit of 60 requests per hour per IP. Per-source market date, repository/file link, unavailable state, and row counts are shown independently; repository commit timestamps are not treated as quote freshness. The values are third-party, may differ in date or coverage, and are neither official nor live NEPSE data. Responses and rows are bounded, data is normalized and validated, successful aggregate results are cached for one hour, and refresh failures fall back safely to cached data or show source unavailability. Verify each repository's license and attribution terms before redistribution; links identify the respective publisher. The page also offers an exact-date reader for CSV files in [sbmagar13/sharesansar_datascrape](https://github.com/sbmagar13/sharesansar_datascrape), using GitHub's public Contents API (`api.github.com/repos/sbmagar13/sharesansar_datascrape/contents/data/{MM_DD_YYYY}.csv?ref=main`). The reader parses and validates per-security daily OHLC, LTP, volume, turnover and transaction-count fields. This is a community-maintained historical archive, not a live feed, raw floorsheet transactions, or an official NEPSE/Sharesansar API; missing dates or incorrect data are possible. The endpoint is fixed to this repository, response/CSV sizes and row counts are bounded, successful files are cached for six hours, and users can open the original dated CSV. The repository is MIT-licensed; its scraper code is not run by this app.

### Price alerts, WACC and tax estimates

Open **More** to add price thresholds, use the WACC calculator and record sales. Alerts are evaluated against the last downloaded stock prices when the app opens or syncs (and when an alert is added); they do not monitor prices in the background or while the app is closed. A triggered alert is shown on the home screen with the market date. Optional device notifications require browser permission and platform support; they are not guaranteed and are limited to once per rule and market date per app session. Prices may be stale.

For WACC, enter `units price` per line, optionally followed by the total acquisition fees for that purchase; use zero price for bonus shares. The sale estimator takes WACC per unit, selling fees, sale date and an editable tax rate. It groups results by Nepali fiscal year where the bundled calendar supports the date. It estimates tax separately on each positive gain and does not offset losses. The displayed 7.5% and 5% examples are not a determination of the applicable rate: verify current rules, fees, holding periods, eligibility and calculations with a tax professional. Sale records and alert rules are stored locally and included in JSON and full Excel/automatic backup snapshots. Older JSON backups without these records leave the current records unchanged.

### Ledger, corporate actions and performance

The **Ledger** tab is a separate, manually entered record with owner filters. Existing portfolio holdings are not imported or changed: enter an opening buy for each owner and symbol before recording sales. Buys and rights include entered fees in average cost; bonus shares increase units at zero cost. Sales reduce average cost and show realized gain before tax. Dividend entries are manual cash totals; book-close entries are manual dates and upcoming ones are marked. Verify corporate actions independently against official notices. Deletions or backdated entries that would leave a later sale without units are rejected. The dashboard only values positions with available prices, and allocation warnings are illustrative, not advice. The tax calculation uses one user-entered rate on positive realized gains without loss offsets; it is not a tax return.

Alert rules can be paused, resumed and rearmed. The most recent 500 triggers are retained locally (30 displayed); the history records the observed market date and time the app checked it, not the time the threshold was crossed. Alerts are not monitored in the background. Manual JSON and full backups include ledger entries and alert history; restoring a legacy JSON without these fields leaves existing records unchanged.

The **More** tab also includes an experimental single-symbol moving-average backtest. It is **not** a test of the app's recommendation signals. It uses available unadjusted closing prices, assumes hypothetical same-close fills, applies a user-entered cost per trade and liquidates at the end. Corporate actions, dividends, slippage, taxes and delisted shares are excluded. Results are not predictive.

## Configuration (environment variables, server)

| Variable | Required | Purpose |
| --- | --- | --- |
| `NEPSE_API_TOKEN` | for sync/AI | Shared secret sent as `X-API-Token`. Unset → sync/AI return 503. Failed attempts are throttled per client. |
| `ANTHROPIC_API_KEY` | for AI | Enables `/api/ai/*`. Unset → AI routes return 503. |
| `ANTHROPIC_MODEL` | no | Overrides the default `claude-haiku-4-5` model; echoed back in AI responses. |
| `GITHUB_TOKEN` / `GH_TOKEN` | no | Authenticates upstream commit resolution and the community/archive readers; raises GitHub rate limits. |
| `NEPSE_DATA_COMMIT` | no | Pin sync to an exact 40-hex upstream commit of `Aabishkar2/nepse-data` instead of resolving the branch head. |
| `NEPSE_DATA_ZIP_URL` | no | Download the price archive from a custom URL instead of GitHub. |
| `NEPSE_MAX_SNAPSHOT_SHRINK_FRACTION` | no | Refuse a sync whose symbol count drops below this fraction of the current snapshot (default `0.5`; `0` disables). |
| `NEPSE_ENABLE_DOCS` | no | Set to `1` to expose `/docs`, `/redoc` and `/openapi.json` (disabled by default). |

Rate limits are per client address and per process: sync 2/min, AI 10/min,
forced `refresh=true` on proxy routes 6/min, failed-token attempts 10/min.
Behind multiple workers use a shared limiter. Read endpoints are
unauthenticated by design — front the server with your own access control if
you expose it beyond your own machine. See [SECURITY.md](SECURITY.md).

Sync resolves the upstream branch head to an immutable commit SHA (falling
back to the branch with a log warning), validates the parsed snapshot — a
data date older than the current one, or a drastic symbol-count drop, is
refused — and only then replaces the `nepse.zip` cache and the in-memory
snapshot. The resolved commit and the last sync outcome (`last_sync`) are
reported by `GET /api/market`. Sync itself is a single synchronous request
(the archive is ~10 MB); there is no background job queue.

On the charts and technical-analysis pages, built-in demo series are
**simulated**: they are badged in the symbol list, signals are disabled or
explicitly marked “SIMULATED”, and paper trading refuses simulated prices.
Real bars arrive via the server (`/api/ohlcv`), the per-symbol GitHub CSVs,
your own CSV/JSON import, or the optional NepseAPI URL fetch (https, or
http on localhost only). Where a source has no usable `open`, the bar falls
back to that bar's close and `/api/ohlcv` flags it with `open_estimated`.

Canonical sources are `static/index.html`, `static/charts.html`,
`static/technical-analysis.html` and `static/*.js`; the root HTML files and
the scripts embedded in `nepse-sathi-mobile.html` are generated mirrors —
see [CONTRIBUTING.md](CONTRIBUTING.md) before editing them.

## License

This project is licensed under the MIT License — see [LICENSE](LICENSE). Third-party components remain under their own licenses: ExcelJS (`static/vendor/EXCELJS-LICENSE.txt`), the `nepse-data-api` token-decoding WASM (`static/vendor/nepse/LICENSE`), and TradingView Lightweight Charts 4.1.3, vendored identically at `static/lightweight-charts.js` and `desktop/lightweight-charts.js`.
