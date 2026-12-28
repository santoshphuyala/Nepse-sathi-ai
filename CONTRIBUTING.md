# Contributing

Thanks for helping improve NEPSE Sathi. Please keep changes small, focused,
and covered by a test where behaviour changes.

## Setup

```sh
# Python (server + tests)
python3 -m venv .venv
. .venv/bin/activate
pip install -r requirements-dev.txt
python -m pytest -q
ruff check .

# JavaScript tests (Node 22)
npm ci
npm test
```

Python 3.11+ is required. The desktop app needs Rust (pinned in
`desktop/src-tauri/rust-toolchain.toml`); Android needs a JDK and the Android
SDK — neither is needed for the web changes below.

## Canonical files — read this before editing HTML

Several files are generated mirrors of each other. Editing the wrong copy is
the most common mistake in this repo.

| Canonical (edit this) | Generated mirrors (do not hand-edit) |
| --- | --- |
| `static/index.html`, `static/charts.html`, `static/technical-analysis.html` | root `charts.html`, `nepse-sathi-charts-all-in-one.html`, `technical-analysis.html` |
| `static/*.js` | the embedded copies inside `nepse-sathi-mobile.html` |
| `nepse-sathi-mobile.html` (main inline script only) | root `index.html` |

After changing anything under `static/`, run:

```sh
npm run sync:standalone          # refresh embeds + mirrors
node scripts/sync-standalone.cjs --check   # verify, writes nothing
```

`npm test` includes a source-sync check, so drift fails CI. If you edited a
mirror by mistake, copy the change back to the canonical file and re-run the
sync instead of patching both copies independently.

Notes:

- The mobile page's inline script intentionally differs from
  `static/index.html` (its `api()` shim reads per-symbol CSVs from GitHub
  instead of the FastAPI server). Keep the scoring logic (`analyse()`)
  behaviourally identical to the server's `analyse()` in `main.py` —
  equality cases included — and make server-only routes fail with a clear
  message from the shim.
- `static/lightweight-charts.js` and `desktop/lightweight-charts.js` are the
  same vendored build (Lightweight Charts 4.1.3). Update both together and
  keep their SHA-256 identical.
- `static/bs-calendar-data.js` (BS 2000–2199) is the single calendar table.
  Pages must convert through it when served; small local fallbacks are
  display-only.

## Ground rules that keep the app safe

- Never weaken the existing bounds: archive/ZIP/response size caps, CSV row
  validation, provider timeouts, and the restore payload caps all exist
  because inputs come from third parties or user files.
- Escape anything rendered into `innerHTML` that is not a trusted constant
  (use the page's `esc` helper). Symbols must match `^[A-Z0-9]{1,20}$`
  after upper-casing — digit symbols (funds, debentures) are real.
- Simulated/demo prices must stay labelled as such and must not drive
  signals, alerts or paper trades.
- Do not add broker/TMS login, credential storage, or real-order placement.
  This app is read-only by design.
- New server environment variables must be added to the README table and to
  `SECURITY.md` scope notes if they affect the security posture.
- Prices are **unadjusted**; say so wherever a new surface shows them.

## Tests

- Python: `tests/test_*.py` (pytest). Fixtures are generated; mock all
  network calls — tests must pass offline.
- JavaScript: `tests/test_*.js` run with Node's built-in runner via
  `npm test`. Add a suite there for new browser logic instead of manual
  browser testing alone.
- CI (`.github/workflows/tests.yml`) runs ruff, pytest on 3.11/3.12 with a
  coverage floor, the JS suites, and `cargo test` for the desktop backup
  store. The Windows workflow builds the Tauri installer; the Android
  **Build signed release** workflow builds the secret-signed release APK
  after merges to `main` that touch the app files (or via its manual
  Run workflow button) — there is no automatic debug APK build.

## Releases

Version numbers currently live in `android/app/build.gradle`
(`versionName`/`versionCode`), `desktop/src-tauri/Cargo.toml` and
`desktop/src-tauri/tauri.conf.json` (all `1.0.0`), and `desktop/package.json`.
Bump them together in the release commit. The Windows setup can also be
Authenticode-signed only: it builds automatically after merges to
`main` that touch the desktop/app paths (and via the **Windows setup**
workflow's Run workflow button), using the `WINDOWS_CERTIFICATE_BASE64`
(base64-encoded `.pfx`) and `WINDOWS_CERTIFICATE_PASSWORD` repo secrets.
Signing runs through `desktop/src-tauri/sign.cmd` (osslsigncode) injected
as Tauri's `signCommand` for the build; there are no unsigned CI builds. Rust dependencies are tracked by
Dependabot (cargo ecosystem, `desktop/src-tauri`); committing the generated
`Cargo.lock` on the next Rust-touching change is welcome.
