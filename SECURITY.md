# Security policy

NEPSE Sathi is a personal-finance aid, not a trading system. It never asks for
broker, TMS (MeroShare) or bank credentials, and there is no account system:
holdings, paper trades and backups live only in the browser/device storage of
the person running the app.

## Reporting a vulnerability

Please report suspected vulnerabilities privately to the repository owner
(Santos Phuyal) instead of opening a public issue — e.g. by using GitHub's
private vulnerability reporting on this repository
(**Security → Report a vulnerability**), if enabled, or by contacting the
maintainer through the profile linked from the repository. Include:

- what the issue is and where it lives (file/route),
- steps to reproduce it,
- the impact you believe it has.

Expect an acknowledgement as time allows; this is a small open-source project
with no formal response-time SLA. Please do not test exploits against any
third-party deployment you do not own.

## Scope notes for reviewers

Areas that historically needed care, and where fixes are expected:

- **Server (`main.py`)** — downloads are size-bounded (archive, ZIP entries,
  expanded size); sync validates the new snapshot (date regression and
  drastic symbol-count shrink are refused) before replacing the cache file
  and in-memory snapshot. `POST /api/sync` and the AI routes require
  `NEPSE_API_TOKEN` (`X-API-Token`, constant-time comparison) and are
  rate-limited per client; failed token attempts are throttled separately.
  Read endpoints are unauthenticated **by design** — do not expose this
  server to untrusted networks expecting authentication on reads. The
  interactive API docs (`/docs`, `/openapi.json`) are disabled unless
  `NEPSE_ENABLE_DOCS=1`.
- **Upstream adapters** (`nepse_direct.py`, `latest_sources.py`,
  `sharesansar_archive.py`) — fixed endpoints, TLS verification on, bounded
  response sizes, short caches. A failed refresh never extends the freshness
  window of stale data.
- **Browser pages** — the server sends a Content-Security-Policy and related
  headers. Third-party script dependencies are vendored (Lightweight Charts
  is served from `static/lightweight-charts.js`, pinned to the same build the
  desktop app bundles — keep the two copies identical). User-supplied CSV/JSON
  imports are validated and sanitized before being rendered; simulated demo
  prices on the charts/technical-analysis pages are labelled and cannot drive
  signals or paper trades.
- **Backups** — JSON/Excel backups are **unencrypted** and contain your full
  portfolio/paper-trading data. Treat them like financial documents: store
  them somewhere private. Restoring a full snapshot first downloads a safety
  backup of the current data, and restore payloads are size- and
  structure-capped.
- **Tokens in the browser** — the server token is kept in `sessionStorage`
  (tab-scoped). Avoid running the server build on a shared machine/browser
  profile with a valuable token.

## What is not a supported configuration

- Running the FastAPI server with AI endpoints enabled on a public host
  without additional access controls in front of it.
- Pointing the charts page's "NepseAPI URL" fetch at anything other than
  `https://` (or `http://` on localhost) — the page enforces this.
- Treating any price, signal or tax figure as investment advice. Always
  verify against NEPSE/SEBON/broker sources.
