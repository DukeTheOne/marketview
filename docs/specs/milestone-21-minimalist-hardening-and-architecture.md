# Vertical Slice Specification: Milestone 21 — Minimalist Hardening, Performance & Info-Ready Architecture (`milestone-21-minimalist-hardening-and-architecture`)

## 1. Slice Scope & Architectural Invariants Check

### 1.1 North Star Principle: MINIMALIST (UI & Feature)

Every change in this slice is filtered through a single primary rule: **Minimalism first — less chrome, zero fake data, zero dead controls, faster feedback, cleaner seams.**

Rather than adding new toolbars, widgets, or settings, this slice removes visual clutter, fixes silent data/reliability bugs, eliminates unnecessary re-renders and allocations, and modularizes `src/core/` and `src/App.tsx` so upcoming **Info features** (News, Earnings, Fundamentals, Macro) plug in cleanly without bloating the UI or codebase.

#### Part A — Minimalist UI & Data Integrity
1. **Honest & Minimalist Stock Info Split Panel (`StockDetailSplitPanel` & `buildTickerDetailedReport`)**:
   - **Ergonomic Clamped Column Width (Zero Toolbar Overlap)**: Replace `w-full lg:w-1/2` (which squeezes the chart to `320px` on `1280px` laptops when the `320px` sidebar is open and `0px` below `1024px`) with a clean, fixed reading column on desktop (`lg:w-[400px] xl:w-[440px] shrink-0`) and a non-crushing slide-over panel below `lg` (`fixed inset-y-14 right-0 z-30 w-full max-w-md shadow-2xl lg:static lg:inset-auto lg:z-auto lg:max-w-none lg:shadow-none`). This guarantees `IndicatorToolbar` and `ChartToolbar` never collide and the chart always stays the visual hero.
   - **Eliminate Silently Fabricated ETF Numbers**: Add `isEstimated: z.boolean().default(false)` to `EtfBreadthSummarySchema` and `EtfConstituentDriverSchema`. Fix the `BRK_B` → `'BRK.B'` catalog typo. In `StockDetailSplitPanel` when `minimalistMode={true}` (passed from `App.tsx`):
     - Badge synthetic ETF breadth explicitly as `Est.` in muted slate (never bright live-data cyan).
     - For ETF top holdings without a live quote in `quotesByTicker` (`isEstimated: true`), render a quiet `—` instead of a fake green/red `%` change pill.
   - **Remove Duplicate 3rd Range Bar in Minimalist Mode**: Because `marketStore` loads 365 daily bars (~1.45Y), showing both `52-Week Range` and `Historical Range` repeats nearly identical ranges. When `minimalistMode={true}` and `dailyCandles.length <= 400`, render only **Today's Session Range** and **52-Week Range**, leaving cleaner vertical breathing room for upcoming News/Earnings content.
2. **Crisp, Non-Distorted 1D Session Chart (`DailySessionSplitView.tsx`)**:
   - Remove `preserveAspectRatio="none"` from the `<svg>` chart (which currently warps circles into ovals and stretches labels/strokes). Measure the container via `ResizeObserver` (defaulting to `900×420` in Node/SSR tests) so the `viewBox` matches physical pixels 1:1.
   - Add minimal top/bottom Y-axis price labels (`$High` / `$Low`) aligned to the gridlines and format hover timestamps in readable local time (`HH:MM` via `toLocaleTimeString` with deterministic UTC fallback in Node/non-browser environments).
3. **Quiet Cloud Sync Popover & Invisible Keyboard Polish**:
   - In `CloudSyncPopover`, add `minimalistMode?: boolean` (default `false`; `true` in `App.tsx`): hide dead `Trades: 0/500` and `Alerts: 0/100` quota rows so only active minimalist entities (`Watchlists`, `Annotations`) are shown.
   - Complete promised keyboard ergonomics with zero added buttons:
     - Wire `?` in `TopHeaderBar` to toggle `KeyboardShortcutsPopover` (already advertised in `title="Keyboard Shortcuts (?)"`).
     - Wire `Escape` in `TopHeaderBar` to close any open popover (`Alerts`, `Provider Settings`, `Sync`, `Shortcuts`).
     - Guard `s` and `t` drawing hotkeys while `activeViewMode === 'daily_1d'` so users cannot silently arm invisible drawing tools.
     - Add `ArrowDown` / `ArrowUp` / `Enter` autocomplete navigation, click-outside dismissal, and `searchDebounceRef` unmount cleanup in `WatchlistSidebar`.

#### Part B — Reliability & Logic Hardening
1. **Fix `YahooFinanceProvider` Permanent Session Lockout (`src/core/providers/YahooFinanceProvider.ts`)**:
   - Currently, a single transient `502` or aggressive `2000ms` timeout permanently latches `localProxyDisabled = true` for the entire browser session.
   - Distinguish **permanent static-host absence** (`HTTP 404` or `text/html` SPA fallback) from **transient upstream/network blips** (`5xx`, timeout, fetch error): increase timeout to `5000ms`, only permanently disable `/api/yahoo/*` on `404` or `text/html`, and expose `resetYahooProxyState()` for deterministic testing.
2. **Fix Production Proxy Quote Cache TTL (`scripts/prod-server.mjs`)**:
   - Update `getYahooCacheTtlMs` to recognize `YahooFinanceProvider`'s actual quote query (`range=5d` & `interval=1d`) as `QUOTE_TTL_MS` (10s) instead of falling through to `CANDLE_TTL_MS` (45s), aligning with `vite.config.ts`.
3. **Fix Cloud Sync Client Persistence, Concurrency Mutex & Stale Closures (`src/features/workspace/useCloudSync.ts`)**:
   - Persist a single `FirebaseSyncClient` instance in a `useRef` keyed by `apiKey:projectId` (preserving its `lastPushTimeMs` cooldown & `lastPushedHash` deduplication across calls).
   - Add an `isSyncingRef` mutex to prevent overlapping auto-sync, visibility-pull, and manual sync races.
   - Always read fresh state via `preferencesStore.getState().preferences` inside async sync handlers rather than stale React render closures.
4. **Fix React State-Updater Side Effect & Overlay Drag Listener Cleanup**:
   - Move `onActiveIndicatorsChange?.(next)` outside `setActiveIndicators` in `ChartContainer.tsx` (eliminating React StrictMode warnings and duplicate invocations).
   - Ensure `TrendlinePlugin.tsx` and `StickerPlugin.tsx` remove active `window` `mousemove`/`mouseup` listeners on component unmount.

#### Part C — Performance & Info-Ready Architecture
1. **Chart Frame-Rate & CPU Efficiency (`ChartContainer.tsx`, `technicalIndicators.ts`)**:
   - Coalesce `setViewportRevision` updates (both TimeScale callbacks and vertical drag) via `requestAnimationFrame` (1 React commit per frame max, with synchronous fallback when `requestAnimationFrame` is unavailable in Node unit tests).
   - Memoize `projector` via `useMemo` so `OverlayCanvas` does not detach/re-attach drag listeners on every render.
   - Skip `buildIntradayPricePoints(sortedCandles, intradayCandles)` entirely when `!activeIndicators.includes('PRICE_15M')` (eliminating ~1,460 redundant Zod `.parse()` calls per ticker switch in default `CANDLES` mode).
   - Upgrade `findNearestHoverPoint` in `src/core/indicators/technicalIndicators.ts` to `O(log N)` binary search when points are monotonic in `x`, with automatic linear fallback for unsorted inputs.
2. **Lazy Workspace Byte Computation (`App.tsx`, `TopHeaderBar.tsx`, `CloudSyncPopover.tsx`)**:
   - Stop running full Zod validation + pretty `JSON.stringify` (`serializeWorkspaceBackup`) on every ticker click or sidebar toggle. Pass a lazy `getWorkspaceBytes?: () => number` getter that executes **only** when `CloudSyncPopover` is open (`isOpen === true`).
3. **Modularize Before Info Expansion**:
   - Extract report/session builders and instrument catalogs out of `src/core/schemas/market.ts` (1,052 lines) into `src/core/analytics/tickerReport.ts`, keeping backward-compatible re-exports in `src/core/schemas/market.ts` and `src/core/index.ts`.
   - Decompose `src/App.tsx` (1,084 lines) by extracting `src/features/workspace/useCloudSync.ts` and `src/features/workspace/useWorkspaceShortcuts.ts`.
   - Remove the unused `@tanstack/react-query` dependency from `package.json` (0 imports in `src/`) to keep the dependency footprint minimalist.

---

### 1.2 Architectural Invariants Check
- [x] **Zero DOM/UI imports in `src/core/`**: Confirmed. `src/core/analytics/tickerReport.ts`, `src/core/schemas/market.ts`, `src/core/providers/YahooFinanceProvider.ts`, and `src/core/indicators/technicalIndicators.ts` contain zero React, `lightweight-charts`, or browser DOM global references (`architecture-boundaries.test.ts` passes).
- [x] **All external market data flows through `MarketDataProvider`**: Confirmed. No `fetch()` calls are introduced in `src/ui/` or `src/features/`. `YahooFinanceProvider` remains wrapped by `ResilientMarketDataProvider` and `CachedMarketDataProvider`.
- [x] **All chart overlays use logical `{ timestamp, price }` coordinates and register via `ChartOverlayPlugin`**: Confirmed. `OverlayCanvas`, `StickerPlugin`, and `TrendlinePlugin` remain 100% logical-coordinate based; only memoized projector stability and unmount listener cleanup are hardened.

---

## 2. Headless Core Contracts (`src/core/`)

### 2.1 Honest Estimation Metadata & Modular Analytics Split

#### `src/core/schemas/market.ts`
Extend the existing ETF report schemas with backward-compatible defaults (`default(false)`):

```typescript
export const EtfConstituentDriverSchema = z.object({
  ticker: TickerSymbolSchema,
  name: z.string().min(1),
  weightPercent: z.number().finite().positive(),
  changePercent: z.number().finite(),
  /** True when changePercent was deterministically estimated due to missing live quote */
  isEstimated: z.boolean().default(false),
});
export type EtfConstituentDriver = z.infer<typeof EtfConstituentDriverSchema>;

export const EtfBreadthSummarySchema = z.object({
  indexLabel: z.string().min(1),
  totalCount: z.number().int().positive(),
  advancingCount: z.number().int().nonnegative(),
  decliningCount: z.number().int().nonnegative(),
  unchangedCount: z.number().int().nonnegative(),
  advancingPercent: z.number().finite().min(0).max(100),
  decliningPercent: z.number().finite().min(0).max(100),
  unchangedPercent: z.number().finite().min(0).max(100),
  /** True when advancing/declining counts are modeled from index return rather than exchange breadth feed */
  isEstimated: z.boolean().default(true),
  topHoldings: z.array(EtfConstituentDriverSchema),
});
export type EtfBreadthSummary = z.infer<typeof EtfBreadthSummarySchema>;
```

Retain all Zod schemas, types, `DEFAULT_INITIAL_TIMEFRAME`, `PRIMARY_TIMEFRAMES`, `TIMEFRAME_FOCUS_DAYS`, `computeCarryOverLogicalRange`, and `computeTimeframeFocusWindow` in `src/core/schemas/market.ts`. Re-export session extraction and report builders from `../analytics/tickerReport`:

```typescript
export {
  extractLatestTradingDaySession,
  buildTickerDetailedReport,
} from '../analytics/tickerReport';
```

#### `src/core/analytics/tickerReport.ts` (`[NEW]`)
Move `extractLatestTradingDaySession`, `buildTickerDetailedReport`, `ETF_CATALOG`, `STOCK_CATALOG`, `buildRangeSummary`, and `internalHash` into `src/core/analytics/tickerReport.ts`:
- Fix `STOCK_CATALOG` key: `'BRK.B': { name: 'Berkshire Hathaway Inc.', exchange: 'NYSE' }` (replacing `BRK_B`).
- In `buildTickerDetailedReport`:
  - Set `etfBreadth.isEstimated = true`.
  - For each holding `h` in `etfMeta.topHoldings`:
    - When `quotesByTicker?.[h.ticker]` exists: set `changePercent = quotesByTicker[h.ticker]!.changePercent` and `isEstimated = false`.
    - Otherwise: preserve deterministic fallback `changePercent` and set `isEstimated = true`.
- Export `src/core/analytics/tickerReport.ts` from `src/core/index.ts`.

### 2.2 Resilient Yahoo Proxy Error Classification (`src/core/providers/YahooFinanceProvider.ts`)

Replace the unconditional `localProxyDisabled = true` latch with status-aware handling:

```typescript
export const YAHOO_PROXY_TIMEOUT_MS = 5000;

/**
 * Resets module-level static-host proxy detection state (for unit tests and manual retry).
 */
export function resetYahooProxyState(): void;
```

Behavioral contract for `defaultStaticAwareYahooFetcher(url: string)`:
1. Timeout is `YAHOO_PROXY_TIMEOUT_MS` (`5000ms`), preventing false timeouts on serverless cold starts.
2. **Permanent static-host lockout (`localProxyDisabled = true`) ONLY triggers when** `url.startsWith('/api/yahoo/')` AND either:
   - `res.status === 404`, OR
   - `contentType.includes('text/html')` (SPA static fallback serving `index.html`).
3. **Transient failures DO NOT latch `localProxyDisabled`**:
   - HTTP `500`, `502`, `503`, `504`, `429`, `AbortError` (timeout), or network errors throw so `ResilientMarketDataProvider` can retry / serve `lastGoodQuotes` / fallback cleanly — while keeping `/api/yahoo/` eligible on subsequent refreshes once connectivity recovers.

### 2.3 Binary-Search Hover Point Lookup (`src/core/indicators/technicalIndicators.ts`)

Optimize `findNearestHoverPoint(cursorX, points, maxSnapDistancePx = 120)`:
- Fast-path check: `points` projected from chronological candles are sorted ascending by `x`. Check monotonicity lazily or via binary search when `points.length > 16` and `points[0]!.x <= points[points.length - 1]!.x`:
  - Verify local monotonicity (or single `isAscendingX` check only if needed — note: `O(log N)` binary search assumes ascending `x`; to remain 100% safe for arbitrary unsorted test arrays in `challenger-m2-2-stress.test.ts`, add an optional 4th parameter `isSortedByX = false` that `ChartContainer` passes as `true`, OR check if `points` is sorted).
  - Exact contract:
    ```typescript
    export function findNearestHoverPoint(
      cursorX: number,
      points: ReadonlyArray<ProjectedHoverPoint>,
      maxSnapDistancePx = 120,
      isSortedByX = false
    ): ProjectedHoverPoint | null
    ```
  - When `isSortedByX` is `true` and `points.length > 1`: run binary search to locate the insertion index in `O(log N)`, compare `points[idx - 1]` and `points[idx]` (skipping any non-finite coordinates by stepping outward if needed), and return the closest within `maxSnapDistancePx`.
  - When `isSortedByX` is `false` (default): preserve exact existing linear scan behavior for unsorted inputs.
  - In `ChartContainer.tsx`, `candidates` are generated strictly in ascending timestamp/offset order, so pass `isSortedByX = true` only when all `x` are monotonic (which is always true for timeScale coordinates).

### 2.4 Production Server Quote Cache TTL Alignment (`scripts/prod-server.mjs`)

Update `getYahooCacheTtlMs(upstreamPath)`:
```javascript
export function getYahooCacheTtlMs(upstreamPath) {
  if (
    upstreamPath.includes('/v7/finance/quote') ||
    (upstreamPath.includes('range=1d') && upstreamPath.includes('interval=1m')) ||
    (upstreamPath.includes('range=5d') && upstreamPath.includes('interval=1d'))
  ) {
    return QUOTE_TTL_MS;
  }
  if (upstreamPath.includes('/v8/finance/chart/')) {
    return CANDLE_TTL_MS;
  }
  return QUOTE_TTL_MS;
}
```

---

## 3. UI & Chart Plugin Layer (`src/features/` & `src/ui/`)

### 3.1 Minimalist Workspace Hooks (`src/features/workspace/`)

#### `src/features/workspace/useCloudSync.ts` (`[NEW]`)
Extracts all Cloud Sync state, auth session storage, Firestore pull/merge/push, auto-sync debounce, `beforeunload` dirty guard, visibility-change auto-pull, and offline JSON export/import out of `App.tsx`.

```typescript
export interface UseCloudSyncParams {
  repo: StorageRepository;
  marketStore: MarketStore;
  watchlistStore: WatchlistStore;
  annotationStore: AnnotationStore;
  preferencesStore: PreferencesStore;
  isHydrated: boolean;
  createProvider: (mode: ProviderMode, finnhubKey: string) => MarketDataProvider;
  onProviderAdopted: () => void;
}

export interface UseCloudSyncResult {
  authSession: CloudAuthSession | null;
  isSyncing: boolean;
  cloudSyncError: string | null;
  isDirty: boolean;
  syncStatus: CloudSyncStatus;
  entityCounts: EntityCounts;
  getWorkspaceBytes: () => number;
  setLastSyncedHash: (hash: string | null) => void;
  handleSyncNow: (
    sessionOverride?: CloudAuthSession,
    configOverride?: FirebaseConfig
  ) => Promise<void>;
  handleSignInCloud: (email: string, pass: string, config: FirebaseConfig) => Promise<void>;
  handleSignUpCloud: (email: string, pass: string, config: FirebaseConfig) => Promise<void>;
  handleSignInWithGoogle: (config: FirebaseConfig) => Promise<void>;
  handleSignOutCloud: () => void;
  handleDeleteCloudVault: () => Promise<void>;
  handleExportLocalJson: () => void;
  handleImportLocalJson: (file: File) => Promise<void>;
}
```

Key correctness invariants inside `useCloudSync`:
1. **Persistent `FirebaseSyncClient` Ref**: Keep `syncClientRef = useRef<{ key: string; client: FirebaseSyncClient } | null>(null)`. Reuse the same `FirebaseSyncClient` instance as long as `${effectiveApiKey}:${effectiveProjectId}` matches so cooldown and `lastPushedHash` deduplication actually function.
2. **In-Flight Concurrency Mutex**: Maintain `isSyncingRef = useRef(false)`. At the top of `handleSyncNow`, if `isSyncingRef.current` is `true`, return immediately (preventing overlapping pull/merge/push races); clear `isSyncingRef.current = false` in `finally`.
3. **Zero Stale Closures**: Inside `handleSyncNow`, always read `preferencesStore.getState().preferences`, `marketStore.getState().activeTicker`, and `authSessionRef.current` rather than closed-over React render variables.
4. **Lazy Byte Calculation (`getWorkspaceBytes`)**: Computes `serializeWorkspaceBackup(...)` byte length strictly on demand when invoked by `CloudSyncPopover` while open — never during background render cycles.

#### `src/features/workspace/useWorkspaceShortcuts.ts` (`[NEW]`)
Extracts global keyboard shortcuts from `App.tsx`:
- Accepts `{ activeViewMode, annotationStore, marketStore, preferencesStore, onToggleSplitPanel, onSelectHistoricalTimeframe, onSelectDaily1D }`.
- Preserves `/`, `b`, `i`, `1`–`6`, `Delete`/`Backspace`, `Esc`.
- **Minimalist Guard**: Ignore `s` (Sticker) and `t` (Trendline) when `activeViewMode === 'daily_1d'` because drawing overlays are only active on the historical chart.

### 3.2 Minimalist Right Split Panel & Crisp 1D Chart (`src/features/chart/DailySessionSplitView.tsx`)

1. **`StockDetailSplitPanelProps` Extensions**:
   ```typescript
   export interface StockDetailSplitPanelProps {
     ticker: string;
     dailyCandles: OHLCVCandle[];
     intradayCandles?: OHLCVCandle[];
     quote?: TickerQuote;
     quotesByTicker?: Record<string, TickerQuote>;
     onClose?: () => void;
     /**
      * Minimalist mode (true in App.tsx, false by default for legacy tests):
      * - Uses clamped desktop inspector width (lg:w-[400px] xl:w-[440px]) & mobile slide-over
      * - Omits redundant 3rd Historical Range bar when <= 400 daily bars are loaded
      * - Tags synthetic ETF breadth as "Est." and renders "—" for unquoted holdings
      */
     minimalistMode?: boolean;
   }
   ```
   - **Layout Width**:
     - When `minimalistMode` is `true`:
       `className="fixed inset-y-14 right-0 z-30 flex w-full max-w-md flex-col border-l border-slate-800/80 bg-slate-950 p-4 shadow-2xl overflow-y-auto space-y-4 lg:static lg:inset-auto lg:z-auto lg:h-full lg:w-[400px] xl:w-[440px] lg:max-w-none lg:shrink-0 lg:shadow-none sm:p-5"`
     - When `minimalistMode` is `false` (default, e.g. standalone inside `DailySessionSplitView` tests): keep existing `w-full lg:w-1/2`.
   - **Honest ETF Section**:
     - Show `Est.` badge (`data-testid="daily-1d-etf-estimated-badge"`) when `report.etfBreadth.isEstimated` is `true`.
     - For each holding `h` in `report.etfBreadth.topHoldings`: when `minimalistMode && h.isEstimated`, render `<span data-testid={`etf-holding-unquoted-${h.ticker}`} className="text-[10px] text-slate-500">—</span>` instead of a synthetic green/red percentage badge.
   - **Range De-Duplication**:
     - Render `Historical Range` (`data-testid="daily-1d-report-history-high-card"`) only when `!minimalistMode || dailyCandles.length > 400`.
   - **Clean Reserved Lower Space**:
     - Keep `data-testid="split-panel-lower-reserved"` compact (`min-h-[120px]`) without decorative nested SVG boxes when `minimalistMode={true}`, ready to host upcoming News & Earnings modules.

2. **`DailySessionSplitView` Crisp 1:1 SVG Chart**:
   - Add a `chartContainerRef` + `svgSize` state (`{ width: 900, height: 420 }`) updated via `ResizeObserver` in a `useEffect` (no-op in SSR/Node where `ResizeObserver` is absent, keeping `900×420` deterministic for tests).
   - Remove `preserveAspectRatio="none"` from `<svg viewBox={`0 0 ${svgSize.width} ${svgSize.height}`}>`.
   - Render subtle top/bottom grid price ticks (`$${domainMax.toFixed(2)}` and `$${domainMin.toFixed(2)}`) in `10px` muted monospace at `x = svgSize.width - padRight + 4` (expanding `padRight` to `56`).
   - Add `formatTimeLocal(timestampSec: number)` for the hover tooltip: uses `toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })` in browsers (falling back cleanly to `formatTimeUtc` when non-browser or Intl unavailable).

### 3.3 High-Frame-Rate `ChartContainer` & Safe Overlay Cleanup

> [!IMPORTANT]
> **Hook Order Preservation Invariant (`ChartContainer.tsx`)**:
> Existing stress tests (`challenger-m2-2-stress.test.ts`, `challenger-m2-verif-2-stress.test.ts`, `challenger-m2-return-2-adversarial.test.ts`) inspect `ChartContainer` with a custom dispatcher indexing `refs[0..11]` and `stateSpies[0..4]`.
> **DO NOT** insert, reorder, or remove any `useRef` or `useState` before `isDraggingChart` (line 107). Any new `useRef` (e.g. `rafViewportIdRef`) MUST be placed **after** `isDraggingChart`. `useMemo` and `useEffect` calls do not affect `refs` or `stateSpies` indices.

1. **`ChartContainer.tsx`**:
   - **Fix `handleToggleIndicator` Updater Side Effect**:
     Compute `next` outside `setActiveIndicators` using `activeIndicators` (or a ref synced to `activeIndicators` placed after `isDraggingChart`), call `setActiveIndicators(next)`, and then call `onActiveIndicatorsChange?.(next)`.
   - **Coalesce Viewport Revisions via `requestAnimationFrame`**:
     Add `rafViewportIdRef = useRef<number | null>(null)` **after** `isDraggingChart` (`ref` index `18`). Define `scheduleViewportRevision()`:
     - If `typeof requestAnimationFrame === 'function'`: skip if `rafViewportIdRef.current !== null`; otherwise schedule `rafViewportIdRef.current = requestAnimationFrame(() => { rafViewportIdRef.current = null; setViewportRevision((rev) => rev + 1); })`.
     - Else (Node tests): call `setViewportRevision((rev) => rev + 1)` immediately.
     - Cancel any pending `rafViewportIdRef.current` in the mount `useEffect` cleanup.
     - Route both `bumpRevision` (TimeScale subscriptions) and `handleWindowMouseMove` (vertical drag) through `scheduleViewportRevision()`.
   - **Lazy `intradayPricePoints`**:
     In the `intradayPricePoints` `useMemo`, check `if (!activeIndicators.includes('PRICE_15M')) return [];` (adding `activeIndicators` or a derived boolean `showPrice15m` to its deps) so `buildIntradayPricePoints` never runs ~1,460 Zod parses when viewing default candlesticks.
   - **Memoize `projector`**:
     Wrap `projector` in `useMemo(() => ({ logicalToScreen, screenToLogical, priceToCoordinate }), [sortedCandles])` so `OverlayCanvas` receives a stable `projector` identity across hover/pan frames.
   - **Binary-Search Hover Snap**:
     Pass `true` for `isSortedByX` in `findNearestHoverPoint(cursorX, hoverCandidatesRef.current, 120, true)` ONLY if `hoverCandidatesRef.current` is confirmed ascending — wait: stress tests inject unsorted/arbitrary arrays directly into `refs[11].current` (`hoverCandidatesRef`), so check `isMonotonicX(points)` or only rely on `O(log N)` inside `findNearestHoverPoint` by validating `isSortedByX` safely (or storing a separate boolean flag updated inside the `pricePolylinePoints` memo!).
     **Safest invariant:** Keep `findNearestHoverPoint` taking `isSortedByX = false`, and set a new ref `areHoverCandidatesSortedRef` (placed after `rafViewportIdRef`) to `true` when populated by `ChartContainer`'s `useMemo`; in `challenger-m2-2-stress.test.ts` where `refs[11]` is mutated directly without running `useMemo`, `areHoverCandidatesSortedRef.current` stays `false` and uses the exact linear scan!

2. **Overlay Plugin Drag-Listener Unmount Safety (`StickerPlugin.tsx`, `TrendlinePlugin.tsx`)**:
   - Store an `activeDragCleanupRef = useRef<(() => void) | null>(null)` in `StickerAnnotationComponent` and `TrendlineAnnotationComponent`.
   - Whenever a drag attaches `window` `mousemove`/`mouseup` listeners, assign cleanup to `activeDragCleanupRef.current`; clear it in `handleMouseUp`; invoke `activeDragCleanupRef.current?.()` in a `useEffect(() => () => activeDragCleanupRef.current?.(), [])` unmount hook.
   - Keep `OverlayCanvas` anchor handles (`data-testid="anchor-handle-..."`) and plugin drag behavior 100% intact for all existing tests.

### 3.4 Quiet Popovers, Keyboard Completeness & Watchlist Polish

1. **`TopHeaderBar.tsx`**:
   > [!IMPORTANT]
   > **Hook Order Preservation Invariant (`TopHeaderBar.tsx`)**:
   > `mooers-law-ux.test.ts` mocks `useState` hook indices `1` (`isAlertsOpen`), `2` (`isProviderSettingsOpen`), and `3` (`isShortcutsOpen`). **DO NOT** alter the order of existing `useState` or `useRef` calls at the top of `TopHeaderBar`.
   - Add optional props `minimalistMode?: boolean` and `getWorkspaceBytes?: () => number` to `TopHeaderBarProps`.
   - Add a `useEffect` (after the existing `pulseTimerRef` cleanup `useEffect`) that listens on `globalThis` `keydown`:
     - Ignore editable elements (`input`, `textarea`, `select`, `isContentEditable`) except `Escape`.
     - On `e.key === 'Escape'`: close all four popovers (`setIsAlertsOpen(false)`, `setIsProviderSettingsOpen(false)`, `setIsShortcutsOpen(false)`, `setIsSyncOpen(false)`).
     - On `e.key === '?'` (when not editable and no `metaKey`/`ctrlKey`/`altKey`): `e.preventDefault()`, toggle `setIsShortcutsOpen((prev) => !prev)` and close the other popovers.
   - Forward `minimalistMode={minimalistMode}` and `getWorkspaceBytes={getWorkspaceBytes}` to `<CloudSyncPopover />`.

2. **`CloudSyncPopover.tsx`**:
   - Add optional props `minimalistMode?: boolean` (default `false`) and `getWorkspaceBytes?: () => number` (when provided and `isOpen === true`, use `getWorkspaceBytes()` instead of eager `currentWorkspaceBytes`).
   - In the Entity Breakdown grid (`lines 345–374`), render `Trades` and `Alerts` rows only when `!minimalistMode`.

3. **`WatchlistSidebar.tsx`**:
   - Add `searchFormRef = useRef<HTMLFormElement | null>(null)` and `highlightedIndex` state (`number`, default `-1`).
   - Clean up `searchDebounceRef.current` on unmount via `useEffect`.
   - Close autocomplete dropdown on outside `mousedown` (when `!searchFormRef.current?.contains(target)`).
   - Support `ArrowDown`, `ArrowUp`, and `Enter` inside the ticker input to highlight and select an autocomplete result seamlessly without leaving the keyboard.

---

## 4. Ordered File Manifest

1. `[NEW]` [tickerReport.ts](file:///home/duke/Project/marketview/src/core/analytics/tickerReport.ts)
   - Extract `extractLatestTradingDaySession`, `buildTickerDetailedReport`, `ETF_CATALOG`, and `STOCK_CATALOG` (fixing `BRK_B` → `'BRK.B'`).
   - Populate `isEstimated: true` on modeled ETF breadth and unquoted ETF top holdings (`isEstimated: false` when live quote exists in `quotesByTicker`).
2. `[MODIFY]` [market.ts](file:///home/duke/Project/marketview/src/core/schemas/market.ts)
   - Add `isEstimated` fields (default `false`/`true`) to `EtfConstituentDriverSchema` and `EtfBreadthSummarySchema`.
   - Re-export `extractLatestTradingDaySession` and `buildTickerDetailedReport` from `../analytics/tickerReport` for 100% backward compatibility.
3. `[MODIFY]` [index.ts](file:///home/duke/Project/marketview/src/core/index.ts)
   - Export `* from './analytics/tickerReport'`.
4. `[MODIFY]` [YahooFinanceProvider.ts](file:///home/duke/Project/marketview/src/core/providers/YahooFinanceProvider.ts)
   - Raise proxy timeout to `YAHOO_PROXY_TIMEOUT_MS = 5000`.
   - Restrict `localProxyDisabled = true` strictly to `404` or `text/html` static-host responses (never transient `5xx`/timeouts).
   - Export `resetYahooProxyState()`.
5. `[MODIFY]` [technicalIndicators.ts](file:///home/duke/Project/marketview/src/core/indicators/technicalIndicators.ts)
   - Add `O(log N)` binary-search fast path to `findNearestHoverPoint(..., isSortedByX = false)` with linear fallback.
6. `[MODIFY]` [prod-server.mjs](file:///home/duke/Project/marketview/scripts/prod-server.mjs)
   - Treat `range=5d` + `interval=1d` quote queries as `QUOTE_TTL_MS` (10s) in `getYahooCacheTtlMs`.
7. `[NEW]` [useCloudSync.ts](file:///home/duke/Project/marketview/src/features/workspace/useCloudSync.ts)
   - Encapsulate Cloud Sync with persistent `FirebaseSyncClient` ref, `isSyncingRef` concurrency mutex, fresh store reads, and lazy `getWorkspaceBytes`.
8. `[NEW]` [useWorkspaceShortcuts.ts](file:///home/duke/Project/marketview/src/features/workspace/useWorkspaceShortcuts.ts)
   - Encapsulate global keyboard shortcuts and guard `s`/`t` when `activeViewMode === 'daily_1d'`.
9. `[MODIFY]` [ChartContainer.tsx](file:///home/duke/Project/marketview/src/features/chart/ChartContainer.tsx)
   - Preserve exact hook order for `refs[0..11]` and `stateSpies[0..4]`.
   - Move `onActiveIndicatorsChange` outside `setActiveIndicators` updater.
   - Coalesce viewport revisions with `requestAnimationFrame`.
   - Skip `buildIntradayPricePoints` when `PRICE_15M` is inactive.
   - Memoize `projector` and track `areHoverCandidatesSortedRef` for `O(log N)` hover snapping.
10. `[MODIFY]` [StickerPlugin.tsx](file:///home/duke/Project/marketview/src/features/chart/overlays/plugins/StickerPlugin.tsx) & [TrendlinePlugin.tsx](file:///home/duke/Project/marketview/src/features/chart/overlays/plugins/TrendlinePlugin.tsx)
    - Add unmount cleanup for any active `window` drag listeners.
11. `[MODIFY]` [DailySessionSplitView.tsx](file:///home/duke/Project/marketview/src/features/chart/DailySessionSplitView.tsx)
    - Remove `preserveAspectRatio="none"` and use `ResizeObserver`-measured pixel `viewBox` (default `900×420`), subtle high/low axis price labels, and readable local-time hover tooltips.
    - Add `minimalistMode?: boolean` to `StockDetailSplitPanel`: clamped desktop width (`lg:w-[400px] xl:w-[440px]`) + mobile slide-over, hide redundant 3rd range bar when `<= 400` bars, label ETF breadth `Est.`, and render `—` for unquoted ETF holdings.
12. `[MODIFY]` [CloudSyncPopover.tsx](file:///home/duke/Project/marketview/src/ui/sync/CloudSyncPopover.tsx)
    - Add `minimalistMode?: boolean` (hide `Trades`/`Alerts` quota lines) and lazy `getWorkspaceBytes?: () => number`.
13. `[MODIFY]` [TopHeaderBar.tsx](file:///home/duke/Project/marketview/src/ui/layout/TopHeaderBar.tsx)
    - Preserve exact `useState` hook order (`1..5`).
    - Wire `?` (toggle Shortcuts) and `Escape` (close open popovers) in a post-existing `useEffect`.
    - Pass `minimalistMode` and `getWorkspaceBytes` to `CloudSyncPopover`.
14. `[MODIFY]` [WatchlistSidebar.tsx](file:///home/duke/Project/marketview/src/ui/watchlist/WatchlistSidebar.tsx)
    - Add `ArrowDown`/`ArrowUp`/`Enter` autocomplete selection, click-outside dismissal, and `searchDebounceRef` unmount cleanup.
15. `[MODIFY]` [App.tsx](file:///home/duke/Project/marketview/src/App.tsx)
    - Wire `useCloudSync` and `useWorkspaceShortcuts`, pass `minimalistMode={true}` to `TopHeaderBar` and `StockDetailSplitPanel`, and pass lazy `getWorkspaceBytes` instead of eager `workspaceBytes`.
16. `[MODIFY]` [package.json](file:///home/duke/Project/marketview/package.json)
    - Remove unused `@tanstack/react-query` dependency.
17. `[NEW]` [milestone-21-minimalist-hardening.test.ts](file:///home/duke/Project/marketview/src/core/__tests__/milestone-21-minimalist-hardening.test.ts) & [milestone-21-ui-and-perf.test.ts](file:///home/duke/Project/marketview/src/features/chart/__tests__/milestone-21-ui-and-perf.test.ts)
    - Comprehensive unit & regression tests covering every core, proxy, sync, performance, and minimalist UI contract below.

---

## 5. Verification & Test Matrix

### 5.1 Core, Proxy & Analytics Tests (`src/core/__tests__/milestone-21-minimalist-hardening.test.ts`)
1. **Honest ETF Estimation & Catalog Fix**:
   - `buildTickerDetailedReport('BRK.B', dailyCandles)` resolves `name: 'Berkshire Hathaway Inc.'` and `exchange: 'NYSE'`.
   - `buildTickerDetailedReport('SPY', dailyCandles, [], undefined, { MSFT: mockQuote })` sets `etfBreadth.isEstimated === true`, `MSFT.isEstimated === false`, and unquoted holdings (e.g. `AAPL`) `isEstimated === true`.
   - Backward-compatible import check: `extractLatestTradingDaySession` and `buildTickerDetailedReport` exported from both `src/core/schemas/market.ts` and `src/core/analytics/tickerReport.ts` are identical references.
2. **Yahoo Proxy Resilience**:
   - Transient `502` or `AbortError` timeout on `/api/yahoo/v8/...` throws on that call **without** locking out a subsequent `200 OK` call to `/api/yahoo/v8/...`.
   - `404` or `200 text/html` on `/api/yahoo/v8/...` locks out subsequent `/api/yahoo/...` requests until `resetYahooProxyState()` is called.
3. **`findNearestHoverPoint` Binary Search Parity**:
   - Across 1,500 monotonic points, `findNearestHoverPoint(x, pts, 120, true)` returns identical results to `findNearestHoverPoint(x, pts, 120, false)` at left edge, right edge, exact hit, midpoint, and out-of-range (`null`).
4. **Production Server Quote TTL (`scripts/prod-server.mjs`)**:
   - `getYahooCacheTtlMs('/v8/finance/chart/AAPL?interval=1d&range=5d') === QUOTE_TTL_MS` (`10_000`), while `interval=1d&range=2y` returns `CANDLE_TTL_MS` (`45_000`).

### 5.2 Minimalist UI, Performance & Hook Tests (`src/features/chart/__tests__/milestone-21-ui-and-perf.test.ts`)
1. **Minimalist `StockDetailSplitPanel`**:
   - With `minimalistMode={true}` and `<= 400` daily candles: uses clamped desktop column classes (`lg:w-[400px]`, NOT `lg:w-1/2`), omits `data-testid="daily-1d-report-history-high-card"`, shows `data-testid="daily-1d-etf-estimated-badge"` (`Est.`), and renders `—` for unquoted ETF holdings while rendering real `%` for holdings present in `quotesByTicker`.
   - With `minimalistMode={false}` (default): preserves all Milestone 19 `data-testid`s and layout behavior unchanged.
2. **Crisp 1D SVG Chart (`DailySessionSplitView`)**:
   - Rendered `<svg>` does **not** contain `preserveAspectRatio="none"` and includes top/bottom domain price labels.
3. **Minimalist & Lazy `CloudSyncPopover`**:
   - When `isOpen={false}`, `getWorkspaceBytes` spy is called **0 times**.
   - When `isOpen={true}` and `minimalistMode={true}`, `getWorkspaceBytes` spy is called **1 time**, and rendered markup shows `Watchlists` & `Annotations` while omitting `Trades:` and `Alerts:`.
4. **`ChartContainer` Side-Effect & Perf Invariants**:
   - Calling `handleToggleIndicator` invokes `onActiveIndicatorsChange` once outside the `setActiveIndicators` state updater.
   - `projector` reference remains stable across renders when `candles` reference is unchanged.
5. **Architectural Boundary, Typecheck & Full Regression Suite**:
   - `npx tsc --noEmit` exits with code `0` (zero errors).
   - `npm run test` (`vitest run`) passes 100% of existing (512+) and new test suites, including `architecture-boundaries.test.ts`, `challenger-m2-2-stress.test.ts`, `mooers-law-ux.test.ts`, `daily-session-split-view.test.ts`, and `empirical-overlay-drag-debounce.test.ts`.
