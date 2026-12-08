# MarketView — Minimalist UI & App-Logic Tweaks (For Discussion)

> **Purpose:** Per Scope #3 of the audit, this document collects product-level UI and app-logic refinements aimed at making MarketView feel calmer, clearer, and truer to its **minimalist principle**. None of these changes have been applied; each item is structured for quick confirmation or rejection before any implementation.

---

## 1. Persistent Active Highlight on Historical Timeframe Pills (`1W`–`1Y`)
- **Where:** `src/ui/layout/TopHeaderBar.tsx` (`_activeTimeframe`, lines 137, 400–423)
- **Current Behavior:** `activeTimeframe` is currently unused (`_activeTimeframe`). Only `1D` (`activeViewMode === 'daily_1d'`) keeps an active emerald highlight, whereas clicking `1W`, `1M`, `3M`, `6M`, or `1Y` flashes for 380ms (`pulsingTf`) and then reverts to plain muted gray—leaving zero visual indication of which timeframe window is currently active.
- **Minimalist Proposal:** Highlight the active historical timeframe pill (`activeViewMode === 'historical' && _activeTimeframe === tf`) with a subtle high-contrast surface (`bg-slate-800 text-slate-100`) while keeping the transient pulse only if the user manually pans/zooms away from the preset window.
- **Why It Fits Minimalism:** Eliminates guesswork without adding a single pixel of new UI chrome.
- **Decision Question:** Should the selected `1W`–`1Y` pill stay highlighted until another timeframe is chosen (or optionally dim once the user manually pans/zooms the chart)?

---

## 2. Clean Up Technical Provider String in the Top Header Bar
- **Where:** `src/ui/layout/TopHeaderBar.tsx` (lines 600–621)
- **Current Behavior:** The main 56px header displays raw internal decorator chain IDs such as `cached:yahoo-finance+deterministic-demo` directly next to the Macro, News, and Cloud Sync buttons.
- **Minimalist Proposal:** Replace the raw technical ID in the top bar with a compact human-readable pill: status dot + **`Yahoo`**, **`Finnhub`**, or **`Demo`** (or dot-only on smaller viewports), keeping the full diagnostic decorator chain ID inside `ProviderSettingsPopover` (where it is already shown in the popover footer on line 277).
- **Why It Fits Minimalism:** Removes developer-facing plumbing noise from the primary workspace header and frees ~180px of horizontal breathing room.
- **Decision Question:** Do you prefer a short label (`● Yahoo` / `● Finnhub` / `● Demo`) or an ultra-minimal status dot + icon button in the header?

---

## 3. Streamline the `1D` Session View Transition & Redundant Inner Sub-Header
- **Where:** `src/features/chart/DailySessionSplitView.tsx` (lines 285–325) & `src/App.tsx` (lines 598–604)
- **Current Behavior:** Selecting `1D` replaces the interactive Lightweight Charts workspace (losing crosshair zoom, indicators, and annotations) with a separate static SVG card (`DailySessionSplitView`) that renders its own inner header bar containing a `"← Historical Chart"` back button—directly beneath the main header's `1D | 1W | 1M | 3M | 6M | 1Y` selector.
- **Minimalist Proposal (Two Options):**
  - **Option A (Low-touch cleanup):** Keep the clean Apple Stocks-style `1D` SVG session curve + right-hand session stats rail, but remove the redundant inner `"← Historical Chart"` sub-header bar since clicking `1W`–`1Y` (or pressing `2`–`6`) right above it already switches back naturally.
  - **Option B (Unified canvas):** Render `1D` directly inside the primary chart canvas (using 15m/5m intraday bars + previous-close dotted reference line) and move the session stats (`Open`, `High`, `Low`, `Prev Close`, `Volume`, `Range`) into the existing collapsible `Info` split panel (`i`).
- **Why It Fits Minimalism:** One consistent mental model for time horizons instead of `1D` feeling like a separate sub-page with a back button.
- **Decision Question:** Would you rather keep the dedicated Apple Stocks-style `1D` view (just trimming the redundant inner back-bar) or unify `1D` into the main chart canvas?

---

## 4. Allow Trendlines & Thesis Stickers in Future Right-Margin Whitespace
- **Where:** `src/features/chart/ChartContainer.tsx` (`screenToLogical`, lines 812–831; `rightOffset: 5`, line 273)
- **Current Behavior:** `ChartContainer` renders a 5-bar right margin (`rightOffset: 5`), but `screenToLogical` relies strictly on `timeScale.coordinateToTime(point.x)`, which returns `null` in empty whitespace to the right of the latest daily candle. Trying to place the second point of a trendline or a target-price sticker slightly ahead into next week silently drops the click.
- **Minimalist Proposal:** When `coordinateToTime(point.x)` returns `null` but `coordinateToLogical(point.x)` returns a logical bar index beyond the last candle, extrapolate `timestamp = lastCandle.timestamp + Math.round((logicalIndex - (candles.length - 1)) * 86400)`. (And reverse-map future timestamps via `logicalToCoordinate` in `logicalToScreen`.)
- **Why It Fits Minimalism:** Forward thesis sketching works intuitively on the first click without needing extra ray-extension toggles or tool modes.
- **Decision Question:** Should clicking in the right-hand future margin extrapolate logical timestamps so users can sketch forward targets naturally?

---

## 5. Inline Story Summary Inside the Stock Info Panel (`StockNewsSection`)
- **Where:** `src/features/news/StockNewsSection.tsx` vs `src/features/news/NewsStoryInspector.tsx`
- **Current Behavior:** In the full `News` view (`n`), clicking a story opens an in-app 3–5 sentence extractive/AI summary (`NewsStoryInspector`) so the user doesn't have to leave MarketView. In the Stock `Info` split panel (`i`), clicking a stock news card immediately opens an external browser tab with no way to read the in-app summary.
- **Minimalist Proposal:** Let clicking a card in `StockNewsSection` expand a compact inline summary accordion (reusing the existing `loadStorySummary` pipeline) with a small `Read source ↗` link for jumping out when desired.
- **Why It Fits Minimalism:** Keeps research calm, self-contained, and consistent across the app instead of unexpectedly bouncing the user out to noisy ad-heavy news sites.
- **Decision Question:** Should `StockNewsSection` cards expand an inline summary on click (matching the News view) with an explicit `↗` external link?

---

## 6. Responsive Watchlist Sidebar Overlay on Narrow Windows
- **Where:** `src/ui/watchlist/WatchlistSidebar.tsx` (line 216) vs `src/features/info/InfoHubView.tsx` (`StockDetailSplitPanel`)
- **Current Behavior:** `StockDetailSplitPanel` smartly switches to a slide-over overlay below `lg` (`1024px`) so it doesn't crush the chart, whereas `WatchlistSidebar` (`w-56 shrink-0`) permanently consumes 224px in the flex row at all widths—leaving very little horizontal space for candles on half-screen laptop windows or tablets when expanded.
- **Minimalist Proposal:** Below `md`/`lg` (`< 768px` or `< 1024px`), render the expanded `WatchlistSidebar` as an absolute slide-over sheet with a subtle click-away backdrop (auto-closing after selecting a ticker), while keeping the persistent docked rail on desktop widths.
- **Why It Fits Minimalism:** Preserves maximum chart canvas area on split-screen desktop layouts and small screens without adding new controls.
- **Decision Question:** At narrow window widths (e.g., `< 768px`), should the watchlist act as a slide-over drawer that auto-closes on ticker selection?

---

## 7. Decide Fate of Dormant Non-Minimalist Modules (`Journal`, `Alerts`, `Fibonacci`)
- **Where:** `src/App.tsx` (`showJournal={false}`, `showAlerts={false}`, `showLivePollToggle={false}`, `minimalistMode={true}`, lines 559–563; `showAdvancedTools={false}` in `ChartContainer.tsx`)
- **Current Behavior:** Trade Journaling (`TradeJournalDrawer`), Price Alerts (`PriceAlertsPopover`), Live Poll interval selector, `FibonacciPlugin`, and `TradeMarkerPlugin` are fully built and bundled into the client JS payload, but permanently hidden behind hardcoded `false` props in `App.tsx`.
- **Minimalist Proposal (Three Choices):**
  1. **Keep minimalist-only & lazy-load / prune dormant UI:** If Journal, Alerts, and Fibonacci are permanently retired from the product vision, lazy-load or archive their UI bundles so the main app stays lean.
  2. **Lightweight Price-Axis Alert Only:** Keep Journal & Fibonacci hidden, but expose horizontal **Price Alerts** directly via a minimalist `+` hover action on the chart's right price scale (zero header clutter, very high utility for a watchlist app).
  3. **Single `"Pro Tools"` preference toggle:** Keep the default surface 100% minimalist as today, with a single opt-in toggle inside `ProviderSettingsPopover` for users who want Alerts / Fib / Journal.
- **Why It Fits Minimalism:** Aligns the shipped code and interaction surface cleanly with MarketView's core identity instead of carrying permanently unreachable UI code.
- **Decision Question:** Which of the three directions (retire/archive, ultra-minimal price-axis alerts only, or opt-in Pro toggle) best matches your vision for MarketView?
