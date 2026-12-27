# Feature ideas & trader/investor techniques for NEPSE Sathi

Suggestions only — nothing here is implemented yet. Pick items and they can be
built incrementally. Everything below is designed around data the app can
actually get today (daily unadjusted OHLCV, traded amount/quantity, the
yonepse notice/dividend/fundamentals feeds, and the user's own ledger), so no
new paid data source is assumed.

*Educational information, not investment advice. Verify against NEPSE/SEBON
and your broker before acting.*

## Already in the app (not re-suggested)

Price sync + AI briefs, watchlist, price alerts, holdings/WACC, owner-wise
ledger (buys/sales/bonus/rights/dividends), sales-tax estimator, paper
trading with broker slabs (Sewa/Naasa/custom), charts with drawings + replay,
technical-analysis page (Supertrend, Ichimoku, ADX, pivots, …), MA-crossover
backtest, daily price history, Excel/JSON backups, BS/AD calendar, notices
(dividend/AGM/rights/IPO) and fundamentals (EPS, book value, P/E, P/BV).

---

## Part A — New features for traders (short-term)

| # | Feature | What it does | Why it helps | Data needed | Effort |
|---|---------|--------------|--------------|-------------|--------|
| A1 | **Circuit & streak scanner** | Lists stocks that hit the ±10% circuit today, consecutive upper/lower-circuit streaks, and "locked" bars (open = high = low = close) | Circuit hits are the strongest momentum/liquidity signal in NEPSE; streaks flag climax vs continuation | Have it (daily OHLCV) | S |
| A2 | **Turnover leaders** | Top-10 table by traded amount (₹ crore/lakh), % change, volume ratio — sortable | Money flow concentrates in few counters; traders follow volume, not just % gainers | Have it (server stores `traded_amount`) | S |
| A3 | **Gap list (morning map)** | Gap-up/gap-down vs previous close, sorted by gap % and volume | Plan the day before open: gap-and-go, gap-fill candidates | Have it (real `open` is now served; respect `open_estimated`) | S |
| A4 | **Market breadth widget** | Advancers/decliners, % of stocks above 50-DMA, 52-week highs/lows count, index vs breadth divergence | Tells you if a rally is broad-based or narrow/fragile before taking trades | Have it (computed server-side already for the AI brief) | S |
| A5 | **Screener builder** | User-defined filters: RSI range, price vs SMA 20/50/200, volume ratio, turnover rank, % change, sector — save named screens | One place to hunt your exact setup daily instead of scanning 250 charts | Have it | M |
| A6 | **Relative-strength line on charts** | Plot stock ÷ NEPSE index ratio (or RS rating badge) under the price chart | Best stocks often lead the index; RS breaks frequently precede price breakouts | Have it (index series from yonepse feed) | M |
| A7 | **Multi-timeframe badge** | On the stock dialog: Daily/Weekly trend arrows (price vs 50-DMA on each timeframe) | Avoids fighting the weekly trend with daily noise | Have it (aggregate daily→weekly) | S |
| A8 | **Pivot levels on charts** | Previous-day classic pivots (PP/R1/R2/S1/S2) drawn on the charts page (already on the TA page) | Intraday/positional reference points traders actually use for entries/exits | Have it | S |
| A9 | **Alert types v2** | Beyond price: RSI crossing 70/30, volume > 3× average, close above N-day high, circuit hit | Catches *behavior* changes, not just levels you remembered to set | Have it | M |
| A10 | **T+2 settlement helper** | In the ledger/paper trade entry: shows settlement date (trade date + 2 working days, Sun–Thu trading week), funds-blocked-until date, expected DP/SEBON/commission taken | Prevents cash-planning mistakes (selling before payout, over-buying) | Have it (custom calendar logic) | S |
| A11 | **"Why did it move?" matcher** | On stocks with \|change\| ≥ 5%, show same-day notices/announcements for that symbol from the notice feeds | Separates news-driven moves from speculation — crucial before chasing | Have it (notice feeds already fetched) | M |

## Part B — New features for investors (long-term)

| # | Feature | What it does | Why it helps | Data needed | Effort |
|---|---------|--------------|--------------|-------------|--------|
| B1 | **Holdings action inbox** | Book-close countdowns and bonus/rights/dividend notices filtered to *your* holdings + watchlist, sorted by urgency ("book close in 3 days — rights cash needed") | Corporate actions are where retail investors lose money by inattention (missed rights, cash not ready) | Have it (notice feeds) | S |
| B2 | **Dividend calendar & income view** | Expected dividend cash-ins by date for holdings: units × announced %, yield on cost, payout history per stock | Turns dividends into plannable income; shows yield vs price growth honestly | Have it (yonepse dividend feed) | M |
| B3 | **Portfolio health page** | Sector allocation vs NEPSE index weight, top-holding concentration %, unrealized gain by sector and by fiscal year | Concentration/sector-bet risk is invisible until it's too late | Have it (ledger + sector map) | M |
| B4 | **Tax-year planner (BS fiscal year)** | Realized gains grouped by Nepali fiscal year (Shrawan–Ashadh), tagged by holding period (<365d vs ≥365d), with the app's CGT estimate per sale | Year-end tax surprises are common; plan disposals before Ashadh end | Have it (ledger + BS calendar) | M |
| B5 | **Fundamentals history & sector-relative P/E** | EPS/book-value trend over reported quarters (data already in the `reports` arrays), P/E and P/BV vs sector median badge | One quarter's EPS misleads; trend + sector comparison doesn't | Have it (yonepse financials) | M |
| B6 | **SIP simulator** | "₹5,000/month into stock X / NEPSE index from date Y" — units accumulated, average cost, vs lump-sum comparison | The most common long-term question retail investors ask; builds the savings habit | Have it (daily closes) | M |
| B7 | **Adjusted-price view (approximate)** | Toggle on charts: back-adjust historical prices for bonus/rights using notice data, clearly labelled approximate | Unadjusted charts make bonus adjustments look like crashes and corrupt long-term signals/returns | New (corporate-action factors from notices; must label approximate) | L |
| B8 | **Goal tracker** | Corpus goal + target date → required monthly SIP at assumed return, progress bar from ledger | Converts vague "invest for future" into a number you can review monthly | Have it (own ledger) | S |

## Part C — Techniques traders/investors can use with the app today

1. **Trend checklist before any buy** (matches the app's own scoring): price above the 50-day average, 20-DMA above 50-DMA, RSI in the 40–65 "healthy" zone, volume above average on up-days. If the checklist fails, it's speculation, not a trend trade — size accordingly.
2. **Circuit discipline**: a stock locked in upper circuit is easy to enter and hard to exit; plan exits *before* entry, and never average down into a lower-circuit lock — liquidity may not return for days.
3. **Position sizing with the ATR stop**: the app prints stop = price − 2×ATR, target = price + 3×ATR. Risk ~1–2% of capital per trade (position size = risk amount ÷ distance to stop). The stop only works if you size by it.
4. **Breakout rules**: prefer breakouts confirmed by volume (the app flags volume > 1.3× normal) and by a *close* above the level, not a wick. False breakouts are common in thin counters.
5. **Oversold ≠ buy**: RSI < 30 in a downtrend usually means "weak", not "cheap". The app's oversold points only help inside an otherwise intact trend.
6. **Trade with the sector**: check sector breadth/averages (AI brief and dashboard) before stock-picking. In NEPSE, sector waves (banking, hydropower) drive most individual moves.
7. **Liquidity first**: prefer counters with healthy traded amount (the sync already drops stocks averaging < ₹5 lakh/day). Illiquid shares trap exits precisely when you need them.
8. **Book-close mechanics**: on a bonus/rights announcement the price adjusts on the ex-date — buying "for the bonus" is not free money. For rights, keep cash ready *before* book close if you intend to subscribe.
9. **Mind fixed costs**: DP charge (₹25/trade estimate), SEBON fee and commission slabs eat small trades alive. Batch decisions; avoid intraday-style churning with tiny quantities.
10. **Respect T+2**: sale proceeds and share credit settle on working days (Sun–Thu). Don't plan purchases assuming same-day payout.
11. **WACC is not safety**: averaging down lowers average cost but increases exposure to a falling stock. Decide your invalidation level *before* averaging, in writing (the ledger is your writing).
12. **Journal & review weekly**: record the plan at entry (alerts/notes), review against outcome in the ledger every week. The backtest tool is for checking a rule's *logic*, not for predicting — and remember its prices are unadjusted, so old signals around bonuses are distorted.
13. **Verify news officially**: use the app's official-sources links (NEPSE/SEBON/broker) before acting on any tip, rumor group, or social-media claim.
14. **Practice exits in Replay**: the charts Replay mode exists to rehearse stop/target exits on simulated replays — but heed the on-screen simulated-data warning; use it for habits, not for price expectations.

## Suggested build order (if implementing)

- **Quick wins (data already available, small surface):** A1 circuit scanner, A2 turnover leaders, A4 breadth widget, B1 holdings action inbox, A10 T+2 helper, B8 goal tracker.
- **Medium, high value:** A5 screener, A9 alert types v2, B3 portfolio health, B4 tax-year planner, A6 relative-strength overlay, A11 "why did it move?", B2 dividend calendar, B6 SIP simulator.
- **Bigger bets (needs care/labels):** B7 approximate adjusted prices, B5 fundamentals-history screener, A-block backtest v2 with costs and more strategy templates.

Tell me which items to build (or a combination), and I'll implement them one at a time with tests, per the project guidelines.

---

## Implementation status (2026-12-27)

All items above have been implemented using existing data only (daily OHLCV,
turnover, yonepse notices/fundamentals, user ledger):

- **Server/mobile data**: per-stock `open/high/low`, volume, amount,
  `turnover20`, `vol_ratio`, `gap_pct`, `circuit_streak`, `locked`, `ma50`,
  20/52-week ranges, `weekly_trend` (main.py `_market_extras` + mobile parity).
- **A1–A5** dashboard Market pulse (breadth, circuits, turnover leaders,
  gainers/losers, gap movers) and Screener presets on the Overview tab.
- **A6** 63-session relative-strength line in the stock dialog + normalized
  Compare series on the charts page. **A7** weekly-trend badge (▲W/▼W).
  **A8** pivot price lines + legend on charts (classic pivots already on TA).
- **A9** one-tap 🔔 alerts from pulse rows; clear-triggered-history button.
  **A10** T+2 settlement date (Sun–Thu trading days) in the alerts panel.
  **A11** recent notices for the dialog symbol.
- **B1** holdings corporate-action inbox on Portfolio. **B2** dividend/bonus
  calendar in Notices. **B3** portfolio health summary. **B4** FIFO
  BS-fiscal-year tax planner in the ledger (per-lot 5% >1y / 7.5% ≤1y CGT).
- **B5** dialog EPS history (latest 4 quarters) + sector median P/E from the
  existing fundamentals feed. **B6/B8** SIP simulator with goal tracker.
  **B7** approximate adjusted-price toggle on charts + technical analysis
  (overnight gaps ≥12% treated as corporate actions — verify with notices).
- **Part C** techniques added to the in-app glossary.

Tests: `tests/test_features.js` (pure helpers, dashboard flows in both
builds, charts pivot/adjust math) and a server extras test in
`tests/test_app.py`.

