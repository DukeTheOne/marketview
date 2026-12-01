# Vertical Slice Specification: Milestone 20 — Minimalist Polish, Lazy Intraday Loading & Logic Hardening (`milestone-20-minimalist-polish-and-logic-hardening`)

## 1. Slice Scope & Architectural Invariants Check

### 1.1 Problem Statement & Goals

This vertical slice resolves two sets of improvements—**(1) Core Logic & Performance Fixes** and **(2) UI/UX Minimalist Reductions**—to make MarketView faster, cleaner, and ready for the upcoming Macro Economy & News expansion.

#### Part 1: Concrete Logic & Performance Fixes
1. **Lazy-Load `15m` Intraday Candles Instead of Eagerly Fetching 600 Bars on Every Ticker Click**:
   - **Current Bug**: In [`marketStore.ts`](file:///home/duke/Project/marketview/src/core/stores/marketStore.ts#L128-L162), `refreshActiveCandles()` fires **two** `provider.getCandles()` requests on every ticker switch and every background poll: daily candles AND 600 bars of `15m` intraday candles. When the user is browsing historical timeframes (`1W`, `1M`, `3M`, `6M`, `1Y`) in default `CANDLES` mode, those 600 intraday bars are never rendered, doubling API traffic and latency.
   - **Fix**:
     - Update `refreshActiveCandles(options?: { includeIntraday?: boolean })` in `marketStore.ts` so `15m` intraday candles are fetched automatically only when `options?.includeIntraday === true`, `activeTimeframe === '15m'`, or `activeTimeframe === '1D'`.
     - Add `ensureIntradayCandles(ticker?: string): Promise<OHLCVCandle[]>` to `MarketState` in `marketStore.ts`. If `intradayCandlesByTicker[targetTicker]` already has bars, it returns them immediately from memory; otherwise it fetches `15m` candles (`limit: 600`) on demand and caches them under `intradayCandlesByTicker[targetTicker]` and `candlesByKey['<TICKER>:15m']`.
     - Trigger `ensureIntradayCandles(activeTicker)` from `App.tsx` whenever `activeViewMode === 'daily_1d'` or `savedPreferences.activeIndicators.includes('PRICE_15M')`.
2. **Eliminate Duplicate Startup Quote Fetch**:
   - **Current Bug**: In [`App.tsx`](file:///home/duke/Project/marketview/src/App.tsx#L223-L236), initial hydration calls `await marketStore.getState().setActiveTicker(hydratedPrefs.activeTicker)` (which fetches `getQuote(activeTicker)`) and immediately calls `await marketStore.getState().refreshQuotes(initialTickers)` (which fetches `getQuote(activeTicker)` a second time).
   - **Fix**: Add an optional `options?: { skipQuoteRefresh?: boolean; includeIntraday?: boolean }` parameter to `setActiveTicker` in `marketStore.ts`. During initial hydration in `App.tsx`, pass `{ skipQuoteRefresh: true }` to `setActiveTicker` so `refreshQuotes(initialTickers)` fetches all watchlist quotes once in a single batch.
3. **Persist & Hydrate Indicator Toggles with `preferencesStore`**:
   - **Current Bug**: [`ChartContainer.tsx`](file:///home/duke/Project/marketview/src/features/chart/ChartContainer.tsx#L90-L92) initializes `activeIndicators` into local `useState(defaultIndicators)` on initial mount (before IndexedDB finishes hydrating) and `handleToggleIndicator` never notifies `preferencesStore`. Toggling `VOLUME`, `PRICE_15M`, or `SMA_20` is lost on page reload and never synced across devices.
   - **Fix**:
     - Add `onActiveIndicatorsChange?: (indicators: IndicatorId[]) => void` to `ChartContainerProps`.
     - Sync `ChartContainer`'s internal `activeIndicators` state whenever the `defaultIndicators` prop array changes after hydration/cloud-sync, and invoke `onActiveIndicatorsChange(next)` inside `handleToggleIndicator`.
     - Wire `onActiveIndicatorsChange` in `App.tsx` to persist `{ activeIndicators: next }` via `preferencesStore.getState().updatePreferences({ activeIndicators: next })` and trigger `ensureIntradayCandles` if `PRICE_15M` is activated.
4. **Highlight `1D` Mode in `TopHeaderBar` When `activeViewMode === 'daily_1d'`**:
   - **Current Bug**: [`TopHeaderBar.tsx`](file:///home/duke/Project/marketview/src/ui/layout/TopHeaderBar.tsx#L124) ignores `activeTimeframe` and treats `1D` identically to historical zoom presets (`1W`–`1Y`), even though `1D` switches the entire workspace into the dedicated `DailySessionSplitView` (`activeViewMode === 'daily_1d'`).
   - **Fix**: Pass `activeViewMode?: WorkspaceViewMode` to `TopHeaderBar`. When `activeViewMode === 'daily_1d'`, apply a subtle persistent active state (`data-active-view="true"`, `bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/40`) to the `1D` button so the user always knows when they are in the dedicated `1D` session view versus the historical chart.

---

#### Part 2: Design & UI Reductions Toward True Minimalism
1. **Declutter the Chart Canvas (`ChartContainer`, `IndicatorToolbar`, `ChartToolbar`)**:
   - **Hide Duplicate Top-Left Ticker Watermark in Main App**:
     - `TopHeaderBar` already displays the active ticker symbol and live quote (`AAPL $192.45 +2.15`) directly above the chart. Rendering a second floating `AAPL 365 bars` box at `top-4 left-4` inside `ChartContainer` duplicates information and pushes `IndicatorToolbar` down to `top-14`.
     - Add `showWatermark?: boolean` (default `true` for standalone unit test backward compatibility) to `ChartContainerProps`, and pass `showWatermark={false}` from `App.tsx`. When `showWatermark={false}`, position `IndicatorToolbar` cleanly at `top-3 left-3` (aligned horizontally with `ChartToolbar` at `top-3 right-28`).
   - **Collapse Inactive Secondary Technical Indicators Behind a Compact `+ Overlays` Toggle**:
     - Showing 7 floating badges (`CANDLE/PRICE`, `VOL`, `SMA 20`, `EMA 50`, `BB 20`, `VWAP`, `RSI(14)`) permanently across the chart canvas creates visual clutter.
     - Add `collapsibleSecondary?: boolean` (default `false` for legacy unit test compatibility; passed as `true` from `App.tsx` via `ChartContainer`'s `minimalistIndicators?: boolean` prop) to `IndicatorToolbarProps`.
     - When `collapsibleSecondary={true}`:
       - Always display **`CANDLE / PRICE`** (`data-testid="indicator-toggle-CANDLES"`), **`VOL`** (`data-testid="indicator-toggle-VOLUME"`), and any **currently active** secondary overlay (`SMA_20`, `EMA_50`, `BB_20`, `VWAP`).
       - Tuck inactive secondary indicators (`SMA 20`, `EMA 50`, `BB 20`, `VWAP`, `RSI(14)`) behind a single compact **`+ Overlays`** / **`Hide`** toggle pill (`data-testid="indicator-more-toggle"`).
2. **Simplify Watchlist Rows & Single-Watchlist Header (`WatchlistSidebar.tsx`)**:
   - **Remove Redundant `O ... · PC ...` Sub-Line from Watchlist Rows**:
     - Every ticker row in `WatchlistSidebar` currently prints `O 220.10 · PC 218.50` below the symbol. Open and Previous Close are already displayed in the `Info` split panel. Removing this line makes each watchlist row cleaner, tighter, and faster to scan.
   - **Single-Line Watchlist Header When Only 1 Watchlist Exists**:
     - When `watchlists.length <= 1`, omit the redundant `<select>` dropdown (`Watchlists (1)` + `<select>`) and display the active watchlist's name and ticker count (`{activeWatchlist.name} ({activeWatchlist.tickers.length})`) directly in the header bar alongside the subtle rename and create-list icon buttons. Render the `<select aria-label="Select Watchlist">` dropdown only when `watchlists.length > 1`.
3. **Quiet Down Header Utility Controls (`TopHeaderBar.tsx`)**:
   - Remove the secondary `Add Free API Key` warning button from `TopHeaderBar` (the `DEMO` badge on `data-testid="provider-settings-btn"` and the settings popover already communicate demo mode without adding a second yellow CTA button to the header).
   - Compact the right-side utility controls (`Provider Settings`, `Refresh`, `Cloud Sync`, `Keyboard Shortcuts ?`) so visual hierarchy stays focused on **Ticker Quote**, **Timeframe (`1D–1Y`)**, and **`Info`**.

---

### 1.2 Architectural Invariants Check
- [x] **Zero DOM/UI imports in `src/core/`**: Confirmed. Changes in `src/core/stores/marketStore.ts` use only pure TypeScript, Zustand vanilla store, and Zod schemas from `src/core/schemas/market.ts`.
- [x] **All external market data flows through `MarketDataProvider`**: Confirmed. `ensureIntradayCandles` and `refreshActiveCandles` route exclusively through the injected `MarketDataProvider` (`CachedMarketDataProvider`).
- [x] **All chart overlays use logical `{ timestamp, price }` coordinates and register via `ChartOverlayPlugin`**: Confirmed. All overlay plugins and coordinate projections in `ChartContainer.tsx` remain 100% logical-coordinate based.

---

## 2. Headless Core Contracts (`src/core/`)

### 2.1 Market Store Lazy Intraday & Hydration Options (`src/core/stores/marketStore.ts`)

Update `MarketState` in [`src/core/stores/marketStore.ts`](file:///home/duke/Project/marketview/src/core/stores/marketStore.ts):

```typescript
export interface SetActiveTickerOptions {
  /** When true, skips calling refreshQuotes([ticker]) (used during batch startup hydration). */
  skipQuoteRefresh?: boolean;
  /** When true, forces fetching 15m intraday candles alongside primary candles. */
  includeIntraday?: boolean;
}

export interface RefreshActiveCandlesOptions {
  /** When true, forces fetching 15m intraday candles even on historical timeframes (1W..1Y). */
  includeIntraday?: boolean;
}

export interface MarketState {
  providerId: string;
  activeTicker: string;
  activeTimeframe: Timeframe;
  quotesByTicker: Record<string, TickerQuote>;
  candlesByKey: Record<string, OHLCVCandle[]>;
  intradayCandlesByTicker: Record<string, OHLCVCandle[]>;
  searchResults: TickerSearchResult[];
  isLoadingCandles: boolean;
  isLoadingQuotes: boolean;
  error: string | null;

  setProvider: (newProvider: MarketDataProvider) => Promise<void>;
  setActiveTicker: (
    ticker: string,
    options?: SetActiveTickerOptions
  ) => Promise<void>;
  setActiveTimeframe: (timeframe: Timeframe) => Promise<void>;
  refreshActiveCandles: (
    options?: RefreshActiveCandlesOptions
  ) => Promise<OHLCVCandle[]>;
  ensureIntradayCandles: (ticker?: string) => Promise<OHLCVCandle[]>;
  refreshQuotes: (tickers: string[]) => Promise<void>;
  searchTickers: (query: string) => Promise<TickerSearchResult[]>;
}
```

#### Behavioral Contract for `refreshActiveCandles` & `ensureIntradayCandles`:
1. **`refreshActiveCandles(options?: RefreshActiveCandlesOptions)`**:
   - Always fetches `provider.getCandles({ ticker: activeTicker, timeframe: activeTimeframe, limit: candleLimit })`.
   - Determines whether to also fetch `15m` intraday candles in parallel:
     ```typescript
     const shouldFetchIntraday =
       Boolean(options?.includeIntraday) ||
       activeTimeframe === '1D';
     ```
     *(Note: when `activeTimeframe === '15m'`, the primary fetch itself is `15m` and populates `intradayCandlesByTicker[activeTicker]`).*
   - When `shouldFetchIntraday` is `false` (e.g., on `1W`, `1M`, `3M`, `6M`, `1Y` without `includeIntraday: true`), `intradayPromise` resolves immediately to `[]` **without** calling `provider.getCandles({ timeframe: '15m' })`. Existing cached `intradayCandlesByTicker[activeTicker]` entries are preserved in state.
2. **`ensureIntradayCandles(rawTicker?: string)`**:
   - Resolves `targetTicker = rawTicker ? TickerSymbolSchema.parse(rawTicker) : get().activeTicker`.
   - Checks if `get().intradayCandlesByTicker[targetTicker]` already exists and has `length > 0`. If so, returns it immediately without network/provider I/O.
   - Otherwise calls `provider.getCandles({ ticker: targetTicker, timeframe: '15m', limit: 600 })` (catching non-blocking errors and returning `[]`), and stores non-empty results in `intradayCandlesByTicker[targetTicker]` and `candlesByKey[getCandleSeriesKey(targetTicker, '15m')]`.
3. **`setActiveTicker(rawTicker: string, options?: SetActiveTickerOptions)`**:
   - Normalizes `ticker = TickerSymbolSchema.parse(rawTicker)`, increments `activeCandleRequestId`, and sets `{ activeTicker: ticker, error: null }`.
   - Runs `get().refreshActiveCandles({ includeIntraday: options?.includeIntraday })` and, only when `!options?.skipQuoteRefresh`, runs `get().refreshQuotes([ticker])` in parallel.

---

## 3. UI & Chart Plugin Layer (`src/features/` & `src/ui/`)

### 3.1 Minimalist Indicator Toolbar (`src/features/chart/IndicatorToolbar.tsx`)

1. **Extend `IndicatorToolbarProps`**:
   ```typescript
   export interface IndicatorToolbarProps {
     activeIndicators: IndicatorId[];
     onToggleIndicator: (id: IndicatorId) => void;
     summary: ChartIndicatorsSummary;
     /**
      * When true (minimalist mode in App.tsx), only CANDLE/PRICE, VOL, and currently active
      * secondary overlays are shown by default, with inactive overlays tucked behind a "+ Overlays" toggle.
      * Defaults to false so existing standalone unit tests render all buttons by default.
      */
     collapsibleSecondary?: boolean;
     /**
      * When true (when chart watermark is hidden), positions toolbar at top-3 left-3 instead of top-14 left-4.
      */
     compactTopPosition?: boolean;
   }
   ```
2. **Rendering Behavior**:
   - **Primary Controls (Always Visible)**:
     - `CANDLE / PRICE` button (`data-testid="indicator-toggle-CANDLES"`)
     - `VOL` button (`data-testid="indicator-toggle-VOLUME"`)
   - **Secondary Technical Overlays (`SMA_20`, `EMA_50`, `BB_20`, `VWAP`) & `RSI(14)` Badge**:
     - When `collapsibleSecondary` is `false` (default) OR local state `isSecondaryExpanded` is `true`:
       - Render all secondary overlay toggle buttons and the `RSI(14)` badge (`data-testid="indicator-rsi-badge"`).
     - When `collapsibleSecondary` is `true` and `isSecondaryExpanded` is `false`:
       - Render **only** the secondary overlay buttons that are currently active (`activeIndicators.includes(item.id)`).
       - Hide inactive secondary buttons and the `RSI(14)` badge.
     - When `collapsibleSecondary` is `true`, render a compact disclosure pill at the end of the bar:
       ```tsx
       <button
         type="button"
         data-testid="indicator-more-toggle"
         aria-expanded={isSecondaryExpanded}
         onClick={() => setIsSecondaryExpanded((prev) => !prev)}
         className="flex items-center gap-1 rounded border border-slate-800/80 bg-slate-900/70 px-2 py-1 font-mono text-[11px] text-slate-400 transition-colors backdrop-blur-sm hover:border-slate-700 hover:text-slate-200"
       >
         <span>{isSecondaryExpanded ? 'Hide Overlays' : '+ Overlays'}</span>
       </button>
       ```

### 3.2 ChartContainer Watermark & Indicator Sync (`src/features/chart/ChartContainer.tsx`)

> [!IMPORTANT]
> **Hook Order Preservation Invariant (`ChartContainer.tsx`)**:
> Existing stress tests (`challenger-m2-2-stress.test.ts`, `challenger-m2-verif-2-stress.test.ts`, `challenger-m2-return-2-adversarial.test.ts`) inspect `ChartContainer` using a custom React dispatcher that indexes `refs[0..11]` and `stateSpies[0..3]`.
> **DO NOT** insert or remove any `useRef` or `useState` calls before line 103 (`isDraggingChart`). Place any new `useEffect` hooks after existing hooks.

1. **Extend `ChartContainerProps`**:
   ```typescript
   export interface ChartContainerProps {
     ticker: string;
     timeframe: Timeframe;
     candles: OHLCVCandle[];
     intradayCandles?: OHLCVCandle[];
     isLoading?: boolean;
     defaultIndicators?: IndicatorId[];
     onActiveIndicatorsChange?: (indicators: IndicatorId[]) => void;
     showWatermark?: boolean;
     minimalistIndicators?: boolean;
     focusRevision?: number;
     renderOverlayLayer?: (ctx: ChartOverlayHostContext) => ReactNode;
   }
   ```
   - `showWatermark` defaults to `true` (so existing unit tests checking the watermark continue to pass), while `App.tsx` passes `showWatermark={false}`.
   - `minimalistIndicators` defaults to `false` (so existing unit tests checking all indicator pills continue to pass), while `App.tsx` passes `minimalistIndicators={true}`.
2. **Sync `defaultIndicators` & Persist Indicator Toggles**:
   - In `handleToggleIndicator(id: IndicatorId)`:
     ```typescript
     const handleToggleIndicator = (id: IndicatorId) => {
       setActiveIndicators((prev) => {
         const next =
           id === 'CANDLES' || id === 'PRICE_15M'
             ? toggleExclusiveChartStyle(prev)
             : prev.includes(id)
               ? prev.filter((item) => item !== id)
               : [...prev, id];
         onActiveIndicatorsChange?.(next);
         return next;
       });
     };
     ```
   - Add a `useEffect` (after existing effects) that synchronizes `activeIndicators` when `defaultIndicators` changes from external hydration / cloud sync:
     ```typescript
     useEffect(() => {
       const normalized = normalizeExclusiveChartStyle(defaultIndicators);
       setActiveIndicators((prev) => {
         if (
           prev.length === normalized.length &&
           prev.every((val, idx) => val === normalized[idx])
         ) {
           return prev;
         }
         return normalized;
       });
     }, [defaultIndicators]);
     ```

### 3.3 Minimalist Watchlist Sidebar (`src/ui/watchlist/WatchlistSidebar.tsx`)

1. **Single-Watchlist Compact Header**:
   - When `watchlists.length <= 1`:
     - Instead of rendering `Watchlists (1)` + a full-width `<select>` box below it, render the active watchlist name and count directly in the header title (`{activeWatchlist ? `${activeWatchlist.name} (${activeWatchlist.tickers.length})` : 'Watchlist'}`).
   - When `watchlists.length > 1`:
     - Render the `<select aria-label="Select Watchlist">` dropdown so the user can switch between multiple watchlists.
2. **Cleaner Ticker Rows (No Redundant `O · PC` Line)**:
   - Remove the `O {quote.open.toFixed(2)} · PC {quote.previousClose.toFixed(2)}` sub-line from each watchlist ticker row.
   - Show only a subtle `'Loading...'` subtitle when `!quote`, keeping loaded ticker rows as a clean, compact single-level row (`Ticker + optional drawing count badge` on the left; `$Price + Change%` on the right).

### 3.4 TopHeaderBar `1D` Active Mode Indicator & Quiet Utilities (`src/ui/layout/TopHeaderBar.tsx`)

> [!IMPORTANT]
> **Hook Order Preservation Invariant (`TopHeaderBar.tsx`)**:
> `mooers-law-ux.test.ts` tests `TopHeaderBar` with a custom `useState` mock expecting hook indices `1` (`isAlertsOpen`), `2` (`isProviderSettingsOpen`), and `3` (`isShortcutsOpen`). **DO NOT** alter the order of existing `useState`, `useRef`, or `useEffect` hooks at the top of `TopHeaderBar`.

1. **Add `activeViewMode?: WorkspaceViewMode` to `TopHeaderBarProps`**:
   - Import `type WorkspaceViewMode` from `../../core/schemas/market`.
   - For each timeframe button `tf` in `TIMEFRAMES`:
     - Compute `const is1DActiveView = tf === '1D' && activeViewMode === 'daily_1d';`
     - Add `data-active-view={is1DActiveView ? 'true' : undefined}` to the button.
     - Style when `is1DActiveView` is true (and not currently mid-pulse):
       `'bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/40'` (note: avoid `'bg-emerald-500 text-slate-950'` which is forbidden by `chart-autoscale-and-toolbar.test.ts` line 296).
2. **Remove Duplicate `Add Free API Key` CTA Button**:
   - Remove the secondary `<button>Add Free API Key</button>` block (`lines 492–507` of `TopHeaderBar.tsx`). The `DEMO` badge inside `data-testid="provider-settings-btn"` already signals demo mode and opens `ProviderSettingsPopover` when clicked.

### 3.5 App Startup & Lazy Intraday Wiring (`src/App.tsx`)

1. **Deduplicated Startup Hydration**:
   - In `App.tsx`'s hydration `useEffect`:
     ```typescript
     await marketStore
       .getState()
       .setActiveTicker(hydratedPrefs.activeTicker, { skipQuoteRefresh: true });
     await marketStore
       .getState()
       .setActiveTimeframe(DEFAULT_INITIAL_TIMEFRAME);

     const selectedList =
       hydratedWatchlists.find((w) => w.id === hydratedPrefs.activeWatchlistId) ??
       hydratedWatchlists[0];
     const initialTickers = Array.from(
       new Set([
         ...(selectedList?.tickers ?? []),
         hydratedPrefs.activeTicker,
       ])
     );
     await marketStore.getState().refreshQuotes(initialTickers);
     ```
2. **On-Demand Intraday Candles (`ensureIntradayCandles`)**:
   - Add a `useEffect` in `App.tsx` that lazily ensures `15m` intraday candles are loaded whenever `activeViewMode === 'daily_1d'` or `savedPreferences.activeIndicators.includes('PRICE_15M')`:
     ```typescript
     useEffect(() => {
       if (!isHydrated) return;
       const needsIntraday =
         activeViewMode === 'daily_1d' ||
         savedPreferences.activeIndicators.includes('PRICE_15M');
       if (needsIntraday) {
         void marketStore.getState().ensureIntradayCandles(activeTicker);
       }
     }, [
       isHydrated,
       activeTicker,
       activeViewMode,
       savedPreferences.activeIndicators,
       marketStore,
     ]);
     ```
3. **Pass New Minimalist Props to `TopHeaderBar` and `ChartContainer`**:
   - Pass `activeViewMode={activeViewMode}` to `<TopHeaderBar />`.
   - Pass `showWatermark={false}`, `minimalistIndicators={true}`, and `onActiveIndicatorsChange={(next) => void preferencesStore.getState().updatePreferences({ activeIndicators: next })}` to `<ChartContainer />`.

---

## 4. Ordered File Manifest

1. `[MODIFY]` [marketStore.ts](file:///home/duke/Project/marketview/src/core/stores/marketStore.ts)
   - Add `SetActiveTickerOptions`, `RefreshActiveCandlesOptions`, and `ensureIntradayCandles` to `MarketState`.
   - Make `refreshActiveCandles` lazy for `15m` intraday candles on historical timeframes (`1W`, `1M`, `3M`, `6M`, `1Y`) unless `options?.includeIntraday` is `true` or `activeTimeframe` is `'1D'` / `'15m'`.
   - Support `{ skipQuoteRefresh?: boolean }` in `setActiveTicker`.
2. `[MODIFY]` [IndicatorToolbar.tsx](file:///home/duke/Project/marketview/src/features/chart/IndicatorToolbar.tsx)
   - Add `collapsibleSecondary?: boolean` and `compactTopPosition?: boolean` props.
   - Render `data-testid="indicator-more-toggle"` (`+ Overlays` / `Hide Overlays`) when `collapsibleSecondary={true}`, hiding inactive secondary indicators (`SMA_20`, `EMA_50`, `BB_20`, `VWAP`, `RSI(14)`) until expanded.
3. `[MODIFY]` [ChartContainer.tsx](file:///home/duke/Project/marketview/src/features/chart/ChartContainer.tsx)
   - Add `showWatermark?: boolean`, `minimalistIndicators?: boolean`, and `onActiveIndicatorsChange?: (indicators: IndicatorId[]) => void` props (strictly preserving hook indices for existing `useRef` and `useState` hooks).
   - Sync `activeIndicators` when `defaultIndicators` changes and invoke `onActiveIndicatorsChange` on toggle.
4. `[MODIFY]` [ChartToolbar.tsx](file:///home/duke/Project/marketview/src/features/chart/overlays/ChartToolbar.tsx)
   - Align top position (`top-3 right-28`) with the compact `IndicatorToolbar`.
5. `[MODIFY]` [WatchlistSidebar.tsx](file:///home/duke/Project/marketview/src/ui/watchlist/WatchlistSidebar.tsx)
   - Collapse the `<select>` dropdown into a clean inline title when `watchlists.length <= 1`.
   - Remove the redundant `O ... · PC ...` sub-line from loaded ticker rows.
6. `[MODIFY]` [TopHeaderBar.tsx](file:///home/duke/Project/marketview/src/ui/layout/TopHeaderBar.tsx)
   - Add `activeViewMode?: WorkspaceViewMode` prop and highlight the `1D` button (`data-active-view="true"`) when `activeViewMode === 'daily_1d'`.
   - Remove the duplicate `Add Free API Key` header CTA button.
7. `[MODIFY]` [App.tsx](file:///home/duke/Project/marketview/src/App.tsx)
   - Use `setActiveTicker(hydratedPrefs.activeTicker, { skipQuoteRefresh: true })` during initial hydration to prevent duplicate startup `getQuote` calls.
   - Add the `useEffect` calling `marketStore.getState().ensureIntradayCandles(activeTicker)` when `activeViewMode === 'daily_1d'` or `PRICE_15M` is active.
   - Wire `activeViewMode`, `showWatermark={false}`, `minimalistIndicators={true}`, and `onActiveIndicatorsChange` to `TopHeaderBar` and `ChartContainer`.
8. `[NEW]` [minimalist-polish-and-lazy-intraday.test.ts](file:///home/duke/Project/marketview/src/features/chart/__tests__/minimalist-polish-and-lazy-intraday.test.ts)
   - Unit and integration tests covering all 4 logic fixes and all 4 minimalist UI reductions.

---

## 5. Verification & Test Matrix

1. **Lazy Intraday & Deduplicated Quote Fetch Tests (`src/features/chart/__tests__/minimalist-polish-and-lazy-intraday.test.ts`)**:
   - Verify `createMarketStore(provider, 'AAPL', '3M', 365).getState().refreshActiveCandles()` calls `provider.getCandles` **only once** (for `'3M'`) and does **not** fetch `'15m'` intraday bars when browsing historical timeframes.
   - Verify `marketStore.getState().ensureIntradayCandles('AAPL')` fetches `'15m'` bars on demand on the first call, populates `intradayCandlesByTicker['AAPL']`, and returns cached bars with **zero** provider calls on subsequent invocations.
   - Verify `marketStore.getState().setActiveTicker('NVDA', { skipQuoteRefresh: true })` fetches candles for `'NVDA'` without calling `provider.getQuote('NVDA')`.
   - Verify backward compatibility: `createMarketStore(provider, 'AAPL', '1D', 60).getState().refreshActiveCandles()` still populates both `candlesByKey['AAPL:1D']` and `intradayCandlesByTicker['AAPL']` (`intradayPriceLine.test.ts`).
2. **Minimalist UI & Indicator Persistence Tests (`src/features/chart/__tests__/minimalist-polish-and-lazy-intraday.test.ts`)**:
   - Verify `IndicatorToolbar` with `collapsibleSecondary={true}` renders `CANDLES`, `VOLUME`, any active secondary overlay, and `data-testid="indicator-more-toggle"`, while hiding inactive secondary indicators (`SMA_20`, `EMA_50`, `BB_20`, `VWAP`, `RSI(14)`) until expanded.
   - Verify `ChartContainer` with `showWatermark={false}` omits the duplicate `{ticker} {candles.length} bars` box while `showWatermark={true}` (default) renders it.
   - Verify `WatchlistSidebar` omits `O ... · PC ...` on loaded quote rows and hides `<select aria-label="Select Watchlist">` when `watchlists.length === 1` while rendering `<select>` when `watchlists.length > 1`.
   - Verify `TopHeaderBar` with `activeViewMode="daily_1d"` marks `data-testid="timeframe-btn-1D"` with `data-active-view="true"` and omits the `Add Free API Key` button.
3. **Full Typecheck & Regression Suite**:
   - `npm run typecheck` (`tsc --noEmit`) passes with zero errors.
   - `npm run test` (`vitest run`) passes all existing and new test suites with zero regressions.
