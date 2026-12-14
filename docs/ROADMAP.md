# MarketView — Future Update Roadmap & Investor Toolkit Guide

> **Philosophy**: Keep MarketView **calm, fast, and minimalist** — one high-signal concept at a time. Every future milestone must earn its screen space, preserve the strict headless `src/core/` architecture, and stay intelligible without requiring a finance degree.

---

## How to Use This Roadmap

If you are still learning how experienced investors and traders read the market, **you do not need all of these at once**. Each item below explains:
1. **What it is** in plain language,
2. **Why pros actually look at it**, and
3. **How cleanly it fits MarketView's architecture** (so you can invoke `/spec-slice` on whichever one excites you next).

---

## Tier 1 — High-Signal Market Literacy & Pro Context (Highest Learning Value)

These are the tools experienced investors and swing traders actually check every day to answer: *"Where is price relative to everyone else, is this stock beating the market, and what event could move it next?"*

### 1. Cost-Basis Profit Ratio ("Holders in Profit" / Volume-by-Price)
> *Directly inspired by the "% of buyers currently in profit" feature seen in pro platforms like Moomoo/Futu, Webull, and TradingView Volume Profile.*

- **Plain-English Meaning**: Estimates **what percentage of recent buyers are currently sitting on a gain vs. a loss** at today's price (e.g., `"74% of volume in profit · Avg Cost ~$212"`), along with where the biggest clusters of buying happened.
- **Why Pros Use It**:
  - **High profit ratio (e.g., 85–95%)**: Almost everyone who bought recently is happy → very little "overhead resistance" from trapped sellers waiting to break even, though short-term profit-taking can occur.
  - **Low profit ratio (e.g., 10–25%)**: Most recent buyers are underwater → rallies often stall at heavy cost-basis clusters where people sell to get their money back ("overhead supply"), while extreme lows can signal capitulation.
  - **Average Cost Basis / Point of Control (POC)**: The single price level with the most traded volume often acts as a natural magnet or support/resistance shelf.
- **How It Fits MarketView (Zero Paid APIs Needed)**:
  - Computed **100% client-side in `src/core/analytics/`** from the daily OHLCV candles + volume we already fetch (using a volume-weighted price histogram / exponential turnover decay model — classic CYQ / Visible Range Volume Profile).
  - Minimalist presentation: **One quiet summary bar inside the Info split panel** (`74% in profit · Avg Cost $212.40`) + an optional toggleable translucent volume-by-price profile along the right edge of the chart.

### 2. Historical Forward Win-Rate ("Buy-Here Base Rate")
> *The statistical companion to Cost-Basis Profit Ratio.*

- **Plain-English Meaning**: Answers *"Historically for this stock, if someone bought on a day like today (e.g., similar RSI zone, drawdown from 52-week high, or calendar month), what % of the time was the price higher 1M / 3M / 6M later, and what was the median return?"*
- **Why Pros Use It**: Replaces gut feeling with **base rates** — helping you see whether a dip has historically been a high-probability opportunity or a falling knife, with explicit sample-size transparency (e.g., `"14 of 18 times (78%) · Median +6.4%"` and a clear disclaimer that past returns don't guarantee future results).
- **How It Fits MarketView**: Pure math in `src/core/analytics/` over historical daily candles (can fetch 5Y daily bars on demand through `MarketDataProvider`), shown as a compact card in `StockDetailSplitPanel`.

### 3. Horizontal Price Level Tool (Support & Resistance)
- **Plain-English Meaning**: A single-click horizontal line across the chart at a key price (e.g., `"$200 Support"` or `"$245 52W High"`).
- **Why Pros Use It**: Ask almost any chartist what single drawing tool they use most — **horizontal price levels** beat almost everything else (including Fibonacci). Markets remember round numbers, prior highs/lows, and breakout levels.
- **How It Fits MarketView**: Registers as a clean `ChartOverlayPlugin` (`type: 'horizontal_line'`, single logical anchor `{ timestamp, price }`, optional short text label). Pairs naturally with `Sticker` and `Trendline` without adding clutter.

### 4. Benchmark Relative Strength Overlay (`%` vs `SPY` / `QQQ`)
- **Plain-English Meaning**: One-click toggle that switches the chart to normalized `% change` and overlays the S&P 500 (`SPY`) or Nasdaq 100 (`QQQ`) behind the active stock.
- **Why Pros Use It**: A stock being up `+8%` means very different things depending on whether `SPY` is up `+12%` (the stock is actually lagging!) or down `-3%` (the stock is a true leader with strong institutional demand).
- **How It Fits MarketView**: Reuses `CachedMarketDataProvider` to fetch `SPY`/`QQQ` candles and renders a subtle muted comparison line in `ChartContainer`.

### 5. Watchlist-Scoped Daily Digest & Catalyst Calendar
- **Plain-English Meaning**: Two calm answers to *"What should I actually pay attention to this week?"*:
  1. **My Watchlist Brief**: Filters daily news briefs to *only the tickers in your active watchlist*.
  2. **Catalyst Calendar**: A simple upcoming timeline showing **next earnings dates** for your watchlist tickers alongside **upcoming US Macro release dates** (CPI, FOMC rate decision, Jobs/NFP).
- **Why Pros Use It**: Most sudden 5–15% moves happen on scheduled events (earnings & Fed/inflation prints). Knowing *when* a catalyst is coming prevents surprises.
- **How It Fits MarketView**: Builds directly on `newsStore` (which already fetches per-ticker earnings) and `macroStore` inside `News` / `Macro` views.

---

## Tier 2 — Calm Personal Workflow & Multi-Device Polish

### 6. Minimalist Per-Ticker Thesis Note & Cost Basis Line
- **Plain-English Meaning**: One short markdown "Why I watch / own this" memo per ticker inside the Info panel, plus an optional **My Avg Cost** price that draws a single quiet dashed line on the chart showing your unrealized `%` gain/loss.
- **Why Pros Use It**: Prevents emotional buying/selling by keeping your original thesis visible right next to the chart — **a 10× lighter, minimalist alternative to a full Trade Journal**.
- **How It Fits MarketView**: Small Zod-validated entity persisted via `StorageRepository` + synced automatically in Cloud Sync.

### 7. Quiet Price Alerts Revival (Level-Native)
- **Plain-English Meaning**: Right-click (or click a bell icon on a Horizontal Price Level) to get notified if a stock crosses your target price — without cluttering the top header with heavy alert toolbars.
- **Why Pros Use It**: Lets you close the app and stop staring at candles all day.
- **How It Fits MarketView**: `PriceAlertSchema` and `alertStore` already exist and are battle-tested in `src/core/`! Only needs a whisper-quiet minimalist UI entry point (and optional browser Notification API opt-in).

### 8. PWA Offline Shell & Mobile Companion
- **Plain-English Meaning**: Add a Service Worker so MarketView opens instantaneously as an installable home-screen app on iOS/Android with cached last-known quotes/charts, swipeable watchlist gestures, and mobile-native polish — or build a native React Native / Expo companion reusing `src/core/` directly.
- **How It Fits MarketView**: `public/manifest.webmanifest`, `public/icon.svg`, and `src/mobile/mobileRunner.ts` already prove `src/core/` is 100% portable.

---

## Tier 3 — Optional Ergonomics & Craft

- [ ] **Command Palette (`Cmd/Ctrl+K`)**: Instant zero-chrome modal to search any ticker, switch watchlists, or jump straight to `Macro`, `News`, `Info`, or `1D` from anywhere.
- [ ] **Light / System Theme Mode**: Clean warm-white / zinc light palette alongside the current dark slate theme (persisted in `preferencesStore`).
- [ ] **Fundamental Snapshot Card (P/E, Market Cap, 52W Range, Revenue Growth)**: Minimalist 4-stat valuation card in the Info split panel for longer-term investors (requires checking free Yahoo/Finnhub summary endpoint availability cleanly through `MarketDataProvider`).
- [ ] **Legacy Non-Minimalist Code Pruning**: Once you are certain you won't revive the old heavy Trade Journal / Fibonacci / Alerts wrappers, archive or remove unused legacy wrappers (`TopHeaderBar.tsx`, `OverlayCanvas.tsx`, `TradeJournalDrawer.tsx`, `FibonacciPlugin.tsx`, `TradeMarkerPlugin.tsx`) to keep the repository ultra-lean.

---

## Explicitly Out of Scope (Protecting Minimalist Design)

To keep MarketView calm and distinct from noisy brokerage terminals, avoid adding:
- ❌ **Social feeds, chatrooms, or hype sentiment gauges** (high noise, low signal).
- ❌ **Multi-chart 4×4 grid layouts or 30+ exotic oscillators** (clutters decision-making; stick to price, volume, 2–3 core moving averages, and clear structure).
- ❌ **Live brokerage order execution / one-click trading** (security/regulatory risk and encourages impulsive overtrading).
- ❌ **Intrusive popups, gamified streaks, or flashing red/green tickers everywhere**.
