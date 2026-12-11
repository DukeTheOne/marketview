# Vertical Slice Specification: Milestone 30 — Minimalist UI & App-Logic Tweaks (`milestone-30-minimalist-ui-and-app-tweaks`)

> **Status**: Ready for Swarm Execution  
> **Source**: [minimalist-tweaks.md](file:///home/duke/Project/marketview/minimalist-tweaks.md) + Interactive Design Review (`/grill-me`)  
> **Scope**: Implements the **6 confirmed minimalist refinements** (`TWK-002` through `TWK-007`; `TWK-001` explicitly skipped) across the top header bar, `1D` session view, future right-margin chart annotations, inline stock news summaries, responsive `< 1024px` watchlist slide-over drawer, and production bundle tree-shaking of dormant UI modules — partitioned into **6 strictly file-disjoint Wave 1 swarm workers** plus **1 Wave 2 integration & build-verification worker**.

---

## 1. Slice Scope & Architectural Invariants Check

### 1.1 Confirmed Decision Matrix (from `minimalist-tweaks.md` Review)

| Tweak ID | Title | Decision | Confirmed Specification | Swarm Worker |
| :--- | :--- | :--- | :--- | :--- |
| `TWK-001` | Persistent Active Highlight on Historical Timeframe Pills (`1W`–`1Y`) | **SKIPPED** | Keep existing 380ms momentary focus pulse (preserves Milestone 16 free-drag model). Do **not** modify timeframe pill highlight logic. | — |
| `TWK-002` | Clean Up Technical Provider String in Top Header Bar | **APPROVED** | Ultra-minimal **status dot + database icon only** in `TopHeaderBarCore` when `minimalistMode === true` (no text label in header; color-coded `emerald` / `amber` / `rose` status dot; full human-readable status + diagnostic `providerId` in `title` / `aria-label` and inside `ProviderSettingsPopover`). | `minimalist-header-provider` (Wave 1) |
| `TWK-003` | Streamline `1D` Session View Inner Sub-Header | **APPROVED (Option A)** | Keep the Apple Stocks-style `1D` SVG curve in `DailySessionSplitView`, but when `minimalistMode === true`, remove the redundant inner `"← Historical Chart"` button and ticker/badge header bar, replacing it with a quiet single-line session date caption. Keep empty-state recovery button if `!session`. | `daily-1d-cleanup` (Wave 1) |
| `TWK-004` | Future Right-Margin Annotations & Breathing Room | **APPROVED (Expanded)** | Extrapolate future timestamps in `screenToLogical` / `logicalToScreen` via logical bar offsets (`86400s/bar`, capped at `365` future bars) **and** expand default right-margin breathing room to **10 bars** (`DEFAULT_FUTURE_RIGHT_MARGIN_BARS = 10`) on initial launch & timeframe focus clicks. | `chart-future-margin` (Wave 1) |
| `TWK-005` | Inline Story Summary Inside `StockNewsSection` | **APPROVED** | Clicking a news card/headline expands **one inline summary accordion at a time** (auto-reusing `newsStore.loadStorySummary(story.id)`), with loading skeleton, source/paywall badges, error retry, and an explicit `Read source ↗` external link. | `inline-stock-news` (Wave 1) |
| `TWK-006` | Responsive Watchlist Sidebar Overlay (`< 1024px`) | **APPROVED** | Below `lg` (`< 1024px`, matching `StockDetailSplitPanel`), render `WatchlistSidebar` as a fixed slide-over sheet with a click-away backdrop that auto-closes on ticker selection / backdrop click / `Escape`. Narrow-viewport overlay open/close state is **independent** from desktop `preferencesStore.isSidebarCollapsed` (starts closed on `< 1024px` and never overwrites the persisted desktop preference). | `responsive-watchlist-sidebar` (Wave 1) |
| `TWK-007` | Decouple Dormant Non-Minimalist UI Modules | **APPROVED (Tree-Shake)** | Keep minimalist-only UX and decouple `PriceAlertsPopover`, `PriceAlertLinesLayer`, `FibonacciPlugin`, `TradeMarkerPlugin`, and `TradeJournalDrawer` from `App.tsx`'s import graph via modular core components (`TopHeaderBarCore`, `OverlayCanvasCore`) so Vite completely tree-shakes them out of `dist/`, while keeping legacy wrappers (`TopHeaderBar`, `OverlayCanvas`), `src/core/` schemas/stores, Cloud Sync compatibility, and all existing E2E tests passing untouched. | `minimalist-header-provider` + `overlay-bundle-decoupling` (Wave 1) & `app-integration-and-verify` (Wave 2) |

### 1.2 Architectural Invariants Check
- [x] **Strict Headless Core (`src/core/`)**: New module `src/core/indicators/futureCoordinates.ts` contains **zero** imports from `src/ui/**`, `src/features/**`, `react`, `react-dom`, `lightweight-charts`, or browser DOM globals (`window`, `document`, `localStorage`, `HTMLElement`). **CRITICAL**: Do NOT use `window`, `document`, `localStorage`, or `HTMLElement` even as local variable/parameter names in `src/core/**` — `src/core/__tests__/architecture-boundaries.test.ts` scans comment-stripped source with `/\b(window|document|localStorage|HTMLElement)\b/`.
- [x] **Market & News Data Adapter Pattern (`src/core/providers/`)**: Zero direct `fetch()` calls in `src/ui/**` or `src/features/**`. `StockNewsSection` routes all article summary requests strictly through `newsStore.getState().loadStorySummary(story.id)`.
- [x] **Logical Chart Coordinates & `ChartOverlayPlugin`**: Future annotations created or dragged in the right margin persist strictly logical `{ timestamp, price }` anchors conforming to `LogicalAnchorSchema` (`timestamp: positive int`, `price: finite positive number`) and `ChartAnnotationSchema`. Screen coordinates `(x, y)` remain purely ephemeral render-time projections.
- [x] **Storage Repository (`src/core/repositories/StorageRepository.ts`)**: No changes to `StorageRepository`, `UserPreferencesSchema`, `alertStore`, `tradeJournalStore`, or `workspaceExport.ts`. Desktop `isSidebarCollapsed` persistence remains strictly through `preferencesStore`; narrow-screen drawer state is ephemeral React state in `App.tsx`.
- [x] **ChartContainer Hook-Index Safety**: `src/features/chart/__tests__/milestone-21-ui-and-perf.test.ts` inspects hook ordering in `ChartContainer.tsx`. Worker 1 (`chart-future-margin`) MUST NOT add, remove, or reorder any `useRef`, `useState`, `useMemo`, or `useEffect` calls in `ChartContainer.tsx`.

---

## 2. Headless Core Contracts (`src/core/`)

### 2.1 Pure Future Coordinate Extrapolation (`TWK-004` — `[NEW] src/core/indicators/futureCoordinates.ts`)

Create a zero-dependency pure helper module in `src/core/indicators/futureCoordinates.ts` and re-export all symbols from `src/core/index.ts`.

```ts
/**
 * Default number of empty future daily bar slots shown to the right of the
 * latest candle on initial chart launch and explicit timeframe scope focus.
 */
export const DEFAULT_FUTURE_RIGHT_MARGIN_BARS = 10;

/**
 * Canonical daily logical step in seconds (UTC) used to extrapolate future
 * right-margin logical bar indices into persistent Unix timestamps and back.
 */
export const DAILY_BAR_DURATION_SEC = 86_400;

/**
 * Upper safety cap on extrapolated future bar offsets (~1 year ahead) to prevent
 * runaway timestamps from out-of-bounds pointer drags.
 */
export const MAX_FUTURE_EXTRAPOLATION_BARS = 365;

/**
 * Extrapolates a future Unix timestamp (integer seconds UTC) for a logical bar
 * index strictly to the right of the latest candle (`logicalIndex > lastCandleIndex`).
 *
 * Returns `null` if inputs are non-finite, `lastCandleTimestamp <= 0`,
 * `lastCandleIndex < 0`, or `logicalIndex <= lastCandleIndex`.
 * Bar offsets beyond `MAX_FUTURE_EXTRAPOLATION_BARS` are clamped to the cap.
 */
export function extrapolateFutureTimestamp(
  lastCandleTimestamp: number,
  lastCandleIndex: number,
  logicalIndex: number
): number | null {
  if (
    !Number.isFinite(lastCandleTimestamp) ||
    lastCandleTimestamp <= 0 ||
    !Number.isFinite(lastCandleIndex) ||
    lastCandleIndex < 0 ||
    !Number.isFinite(logicalIndex)
  ) {
    return null;
  }

  const rawBarOffset = logicalIndex - lastCandleIndex;
  if (rawBarOffset <= 0) {
    return null;
  }

  const clampedBarOffset = Math.min(rawBarOffset, MAX_FUTURE_EXTRAPOLATION_BARS);
  const extrapolated = Math.round(
    lastCandleTimestamp + clampedBarOffset * DAILY_BAR_DURATION_SEC
  );
  return extrapolated > lastCandleTimestamp ? extrapolated : Math.floor(lastCandleTimestamp) + 1;
}

/**
 * Inverse mapping of `extrapolateFutureTimestamp`: converts a persisted future
 * logical timestamp (`targetTimestamp > lastCandleTimestamp`) back into its
 * floating-point logical bar index beyond `lastCandleIndex` for `timeScale.logicalToCoordinate()`.
 *
 * Returns `null` if inputs are non-finite, `lastCandleTimestamp <= 0`,
 * `lastCandleIndex < 0`, or `targetTimestamp <= lastCandleTimestamp`.
 */
export function computeFutureLogicalIndex(
  lastCandleTimestamp: number,
  lastCandleIndex: number,
  targetTimestamp: number
): number | null {
  if (
    !Number.isFinite(lastCandleTimestamp) ||
    lastCandleTimestamp <= 0 ||
    !Number.isFinite(lastCandleIndex) ||
    lastCandleIndex < 0 ||
    !Number.isFinite(targetTimestamp) ||
    targetTimestamp <= lastCandleTimestamp
  ) {
    return null;
  }

  const barOffset = (targetTimestamp - lastCandleTimestamp) / DAILY_BAR_DURATION_SEC;
  const clampedBarOffset = Math.min(barOffset, MAX_FUTURE_EXTRAPOLATION_BARS);
  return lastCandleIndex + clampedBarOffset;
}
```

### 2.2 Existing Core Stores Verified Unchanged
- `src/core/stores/newsStore.ts`: `loadStorySummary(storyId, options?)` already resolves both `marketStories` and `tickerNewsBySymbol` (`stock_only`) stories and updates `tickerNewsBySymbol[symbol].stories`, `loadingStorySummaryById`, and `storySummaryErrorById` (hardened in Milestone 29 `AUD-014`). **Do NOT modify `newsStore.ts`.**
- `src/core/schemas/annotation.ts`: `LogicalAnchorSchema` already accepts any positive integer `timestamp` and finite positive `price`. **Do NOT modify `annotation.ts`.**
- `src/core/schemas/preferences.ts` & `src/core/stores/preferencesStore.ts`: No schema additions needed. **Do NOT modify.**

---

## 3. UI & Chart Plugin Layer (`src/features/` & `src/ui/`)

### 3.1 Future Right-Margin Margin & Projection (`TWK-004` — `src/features/chart/ChartContainer.tsx`)

1. **Right-Margin Breathing Room (`10` bars)**:
   - Import `DEFAULT_FUTURE_RIGHT_MARGIN_BARS`, `computeFutureLogicalIndex`, and `extrapolateFutureTimestamp` from `../../core/indicators/futureCoordinates`.
   - In `createChart(container, { ... })` `timeScale` options (~line 192):
     ```ts
     timeScale: {
       borderColor: '#1e293b',
       timeVisible: true,
       secondsVisible: false,
       rightOffset: DEFAULT_FUTURE_RIGHT_MARGIN_BARS,
     },
     ```
   - In `Branch A` (`isInitialOrFocusRevision`, ~lines 457–500):
     - When `focusWindow` is non-null:
       ```ts
       const fromIndex = Math.max(
         0,
         sorted.findIndex((c) => c.timestamp >= focusWindow.from)
       );
       const toIndex = Math.max(fromIndex, sorted.length - 1);
       const toWithFutureMargin = toIndex + DEFAULT_FUTURE_RIGHT_MARGIN_BARS;
       ```
       Pass `{ from: fromIndex, to: toWithFutureMargin }` to `timeScale.setVisibleLogicalRange(...)` and store `viewingLogicalRangeRef.current = { from: fromIndex, to: toWithFutureMargin, barCount: sorted.length }`.
       *(Note: `computeCarryOverLogicalRange` in `src/core/schemas/market.ts` already computes `rightOffsetFromLast = prevRange.to - prevLastIndex`, so switching tickers automatically preserves the 10-bar right margin or any custom pan/zoom offset!)*
     - When `focusWindow` is null (`fitContent()` fallback): if `typeof timeScale.setVisibleLogicalRange === 'function'`, set `{ from: 0, to: sorted.length - 1 + DEFAULT_FUTURE_RIGHT_MARGIN_BARS }` (else `timeScale.fitContent()`), and record `viewingLogicalRangeRef.current = { from: 0, to: sorted.length - 1 + DEFAULT_FUTURE_RIGHT_MARGIN_BARS, barCount: sorted.length }`.

2. **`projector.screenToLogical(point)` Extrapolation (~lines 819–838)**:
   ```ts
   screenToLogical(point: ScreenPoint): LogicalAnchor | null {
     const chart = chartApiRef.current;
     const series = candleSeriesRef.current;
     if (!chart || !series) {
       return null;
     }
     const rawPrice = series.coordinateToPrice(point.y);
     if (rawPrice === null) {
       return null;
     }
     const roundedPrice = Math.round(Number(rawPrice) * 100) / 100;
     if (!Number.isFinite(roundedPrice) || roundedPrice <= 0) {
       return null;
     }

     const timeScale = chart.timeScale();
     const rawTime = timeScale.coordinateToTime(point.x);
     if (typeof rawTime === 'number' && Number.isFinite(rawTime) && rawTime > 0) {
       return {
         timestamp: Math.floor(rawTime),
         price: roundedPrice,
       };
     }

     // Right-margin future whitespace extrapolation via logical bar index
     if (sortedCandles.length > 0 && typeof timeScale.coordinateToLogical === 'function') {
       const logicalIdx = timeScale.coordinateToLogical(point.x);
       const lastIdx = sortedCandles.length - 1;
       const lastCandle = sortedCandles[lastIdx];
       if (
         typeof logicalIdx === 'number' &&
         lastCandle &&
         logicalIdx > lastIdx
       ) {
         const futureTs = extrapolateFutureTimestamp(
           lastCandle.timestamp,
           lastIdx,
           logicalIdx
         );
         if (futureTs !== null) {
           return {
             timestamp: futureTs,
             price: roundedPrice,
           };
         }
       }
     }

     return null;
   }
   ```

3. **`projector.logicalToScreen(anchor)` Future Reverse-Projection (~lines 783–815)**:
   - Inside `if (x === null && sortedCandles.length > 0)`:
     - **Before** falling back to snapping to `leftCandle`, check if `anchor.timestamp` is strictly in the future (`anchor.timestamp > lastCandle.timestamp`):
       ```ts
       const lastIdx = sortedCandles.length - 1;
       const lastCandle = sortedCandles[lastIdx];
       if (
         lastCandle &&
         anchor.timestamp > lastCandle.timestamp &&
         typeof timeScale.logicalToCoordinate === 'function'
       ) {
         const futureLogical = computeFutureLogicalIndex(
           lastCandle.timestamp,
           lastIdx,
           anchor.timestamp
         );
         if (futureLogical !== null) {
           const coord = timeScale.logicalToCoordinate(futureLogical as never);
           if (coord !== null && Number.isFinite(Number(coord))) {
             x = Number(coord);
           }
         }
       }
       ```
     - If `x === null` still (e.g., `anchor.timestamp <= lastCandle.timestamp`, or mock `timeScale` lacks `logicalToCoordinate`), run the existing `findSurroundingCandles` interpolation/snap logic unchanged.
   - **Constraint**: Do NOT add or reorder any React hooks in `ChartContainer.tsx`.

---

### 3.2 Streamlined `1D` Session Sub-Header (`TWK-003` — `src/features/chart/DailySessionSplitView.tsx`)

1. Add `minimalistMode?: boolean;` to `DailySessionSplitViewProps` (default `false` so legacy unit tests in `daily-session-split-view.test.ts` continue passing without modification).
2. In `DailySessionSplitView` (~lines 856–881):
   - When `minimalistMode === true`:
     - Do **NOT** render the inner `"← Historical Chart"` button (`data-testid="daily-1d-back-btn"`), duplicate `{ticker}` heading, or `Latest Trading Day (1D)` badge pill inside the top header bar.
     - Instead, render a quiet, compact single-line session date caption directly above the SVG canvas:
       ```tsx
       <div
         data-testid="daily-1d-session-caption"
         className="flex items-center justify-between pb-1.5 font-mono text-[11px] text-slate-500"
       >
         <span>1D Session · {formatDateUtc(session.sessionDateTimestamp)}</span>
         <span>Prev Close ${session.previousClose.toFixed(2)}</span>
       </div>
       ```
   - When `minimalistMode === false`: preserve the existing header block (including `daily-1d-back-btn` when `onBackToHistoricalChart` is provided).
   - Keep the `!session` empty-state fallback recovery button (`lines 776–785`) intact regardless of `minimalistMode`, so users are never stranded if a ticker has zero session bars.

---

### 3.3 Inline Story Summary Accordion (`TWK-005` — `src/features/news/StockNewsSection.tsx`)

1. **Store Subscriptions**:
   - Extend the `useSyncExternalStore` destructure from `newsStore` to also read:
     - `loadingStorySummaryById`
     - `storySummaryErrorById`
2. **Local Accordion State**:
   - Track `const [expandedStoryState, setExpandedStoryState] = useState<{ ticker: string; storyId: string } | null>(null);`
   - Derive `const expandedStoryId = expandedStoryState?.ticker === normalizedTicker ? expandedStoryState.storyId : null;` (automatically resets when switching tickers without an extra `useEffect` render pass!).
   - Define toggle handler:
     ```ts
     const handleToggleStorySummary = (storyId: string) => {
       if (expandedStoryId === storyId) {
         setExpandedStoryState(null);
         return;
       }
       setExpandedStoryState({ ticker: normalizedTicker, storyId });
       void newsStore.getState().loadStorySummary(storyId);
     };
     ```
3. **Card Layout & Interaction**:
   - Replace the headline `<a href={story.primaryUrl} ...>` with an interactive button (`type="button"`, `data-testid="stock-news-toggle-${story.id}"`, `aria-expanded={isStoryExpanded}`, `onClick={() => handleToggleStorySummary(story.id)}`) containing the headline text + a rotating `ChevronDown` / `ChevronUp` indicator (`lucide-react`).
   - Keep `story.whyItMatters`, source metadata, and `coTickers` buttons visible on the collapsed card (ensure `coTickers` clicks do not bubble if nested).
   - Keep a compact explicit external source icon/link (`data-testid="stock-news-external-link-${story.id}"`, `href={story.primaryUrl}`, `target="_blank"`, `rel="noopener noreferrer"`, `onClick={(e) => e.stopPropagation()}`) — placed in the metadata footer or expanded panel footer as `Read source ↗` so users can still jump directly out whenever they want.
   - When `isStoryExpanded === true`, render the inline summary drawer (`data-testid="stock-news-summary-panel-${story.id}"`) inside the `<article>`:
     - Compact header strip showing `"Summary"` + optional `via {story.summarySource}` badge + paywall/partial badge (`story.summaryAccessStatus === 'paywalled_fallback'` → `Preview only (paywalled)`, `'partial'` → `Partial excerpt`).
     - **Loading state** (`isLoadingSummary && !story.articleSummary`): 3-line pulse skeleton (`data-testid="stock-news-summary-loading"`) with `"Reading article..."`.
     - **Resolved summary** (`story.articleSummary`): `<p data-testid="stock-news-summary-text" className="text-[11px] leading-relaxed text-slate-200">{story.articleSummary}</p>`.
     - **Fallback / Error state**: if `!story.articleSummary`, show non-duplicate `story.summary` (guarded with `isNearDuplicateOfHeadline` imported from `../../core/analytics/newsScoring`), and if `summaryError` exists, render a compact rose error notice with a `Retry` button (`data-testid="stock-news-summary-retry-${story.id}"`) calling `void newsStore.getState().loadStorySummary(story.id, { force: true })`.
     - **Accordion footer**: Explicit `Read source ↗` link (`data-testid="stock-news-read-source-${story.id}"`, `href={story.primaryUrl}`, `target="_blank"`, `rel="noopener noreferrer"`).

---

### 3.4 Ultra-Minimal Provider Indicator & Header Bundle Decoupling (`TWK-002` + `TWK-007`)

#### `[NEW] src/ui/layout/TopHeaderBarCore.tsx`
- Move the full `TopHeaderBar` implementation into `TopHeaderBarCore.tsx` with **zero static import of `PriceAlertsPopover`**.
- Export `TopHeaderBarProps` (extended with optional internal slot prop):
  ```ts
  export interface TopHeaderBarAlertsPopoverSlotProps {
    isOpen: boolean;
    activeTicker: string;
    currentPrice: number | undefined;
    alerts: PriceAlert[];
    lastTriggeredAlertIds: string[];
    onClose: () => void;
    onCreateAlert: (input: {
      ticker: string;
      targetPrice: number;
      condition: AlertCondition;
      note?: string;
    }) => void;
    onDismissAlert: (id: string) => void;
    onRearmAlert: (id: string) => void;
    onDeleteAlert: (id: string) => void;
    onClearTriggeredBanner?: () => void;
  }
  ```
  Add `renderAlertsPopover?: (props: TopHeaderBarAlertsPopoverSlotProps) => ReactNode;` to `TopHeaderBarProps`.
- Render `{renderAlertsPopover?.({ ... })}` inside the `showAlerts` block instead of `<PriceAlertsPopover ... />`.
- **Ultra-Minimal Provider Button (`TWK-002`)**:
  - Export a pure helper `resolveProviderStatusMeta(providerMode: ProviderMode, providerId: string, marketError?: string | null)`:
    ```ts
    export interface ProviderStatusMeta {
      status: 'live' | 'demo' | 'error';
      label: string;
      dotClass: string;
      tooltip: string;
    }
    ```
    Rules:
    - `isDemoOnly = providerMode === 'demo' || providerId === 'deterministic-demo' || providerId === 'cached:deterministic-demo'`
    - `label`: `providerMode === 'finnhub' ? 'Finnhub' : isDemoOnly ? 'Demo' : 'Yahoo Finance'`
    - If `Boolean(marketError)`: `status = 'error'`, `dotClass = 'bg-rose-400'`, `tooltip = \`Market Data Source: ${label} error — ${marketError} (${providerId})\``
    - Else if `isDemoOnly`: `status = 'demo'`, `dotClass = 'bg-amber-400'`, `tooltip = \`Market Data Source: Demo (${providerId}) — Click to configure\``
    - Else: `status = 'live'`, `dotClass = 'bg-emerald-400'`, `tooltip = \`Market Data Source: ${label} (${providerId}) — Click to configure\``
  - When `minimalistMode === true`, render `data-testid="provider-settings-btn"` as a compact icon+dot button (zero visible text label, zero raw `providerId` string, zero `DEMO` badge text):
    ```tsx
    <button
      type="button"
      data-testid="provider-settings-btn"
      data-provider-status={providerStatus.status}
      aria-label={providerStatus.tooltip}
      title={providerStatus.tooltip}
      onClick={() => {
        setIsProviderSettingsOpen((prev) => !prev);
        setIsAlertsOpen(false);
        setIsShortcutsOpen(false);
        setIsSyncOpen(false);
      }}
      className={`relative flex h-8 w-8 items-center justify-center rounded-lg border transition ${
        isProviderSettingsOpen
          ? 'border-emerald-500 bg-emerald-500/15 text-emerald-300'
          : marketError
            ? 'border-rose-500/50 bg-rose-500/10 text-rose-300'
            : 'border-slate-800 bg-slate-950 text-slate-300 hover:border-slate-700 hover:text-white'
      }`}
    >
      <Database className="h-3.5 w-3.5" />
      <span
        data-testid="provider-status-dot"
        className={`absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full ${providerStatus.dotClass}`}
      />
    </button>
    ```
  - When `minimalistMode === false`, retain the existing button markup so legacy tests checking `providerId` or `DEMO` in non-minimalist mode stay unaffected.
  - `ProviderSettingsPopover` continues displaying the full diagnostic `Active ID: {providerId}` inside the popover header & footer.

#### `[MODIFY] src/ui/layout/TopHeaderBar.tsx`
- Thin backward-compatible wrapper:
  ```tsx
  import { PriceAlertsPopover } from '../alerts/PriceAlertsPopover';
  import { TopHeaderBarCore, type TopHeaderBarProps } from './TopHeaderBarCore';

  export type { TopHeaderBarProps };

  export function TopHeaderBar(props: TopHeaderBarProps) {
    return (
      <TopHeaderBarCore
        {...props}
        renderAlertsPopover={(slotProps) => <PriceAlertsPopover {...slotProps} />}
      />
    );
  }
  ```

---

### 3.5 Overlay Canvas Bundle Decoupling (`TWK-007`)

#### `[NEW] src/features/chart/overlays/OverlayCanvasCore.tsx`
- Move the full `OverlayCanvas` implementation and `applyDraggedAnchorUpdate` helper into `OverlayCanvasCore.tsx`.
- Side-effect import **ONLY** the minimalist plugins:
  ```ts
  import './plugins/StickerPlugin';
  import './plugins/TrendlinePlugin';
  ```
  (**ZERO** imports of `PriceAlertLinesLayer`, `./plugins/TradeMarkerPlugin`, or `./plugins/FibonacciPlugin`!)
- Add an optional `renderAlertsLayer?: (props: OverlayCanvasAlertsLayerSlotProps) => ReactNode;` prop to `OverlayCanvasProps` where:
  ```ts
  export interface OverlayCanvasAlertsLayerSlotProps {
    ticker: string;
    alerts: PriceAlert[];
    projector: ChartOverlayHostContext['projector'];
    referenceTimestamp?: number;
    onDismissAlert?: (id: string) => void;
    onDeleteAlert?: (id: string) => void;
  }
  ```
- Replace `<PriceAlertLinesLayer ... />` with `{alerts && alerts.length > 0 && renderAlertsLayer?.({ ... })}`.

#### `[MODIFY] src/features/chart/overlays/OverlayCanvas.tsx`
- Thin backward-compatible wrapper preserving all existing exports (`OverlayCanvas`, `applyDraggedAnchorUpdate`, `type OverlayCanvasProps`) and registering advanced plugins for legacy E2E tests:
  ```tsx
  import { PriceAlertLinesLayer } from './PriceAlertLinesLayer';
  import {
    OverlayCanvasCore,
    applyDraggedAnchorUpdate,
    type OverlayCanvasProps,
  } from './OverlayCanvasCore';
  import './plugins/TradeMarkerPlugin';
  import './plugins/FibonacciPlugin';

  export { applyDraggedAnchorUpdate, type OverlayCanvasProps };

  export function OverlayCanvas(props: OverlayCanvasProps) {
    return (
      <OverlayCanvasCore
        {...props}
        renderAlertsLayer={(slotProps) => <PriceAlertLinesLayer {...slotProps} />}
      />
    );
  }
  ```

---

### 3.6 Responsive `< 1024px` Slide-Over Watchlist Sidebar (`TWK-006`)

#### `[MODIFY] src/ui/watchlist/WatchlistSidebar.tsx`
1. Extend `WatchlistSidebarProps`:
   ```ts
   /**
    * Enables responsive slide-over drawer behavior below lg (< 1024px),
    * matching StockDetailSplitPanel. Defaults to false for legacy tests.
    */
   responsiveOverlay?: boolean;
   /**
    * Independent narrow-viewport (< 1024px) drawer visibility.
    * Never mutates desktop persisted `isCollapsed`.
    */
   isMobileOverlayOpen?: boolean;
   /**
    * Invoked on backdrop click, ticker selection, or ticker add while
    * the narrow-viewport slide-over drawer is open.
    */
   onCloseMobileOverlay?: () => void;
   ```
2. **Visibility & Rendering Rules**:
   - When `responsiveOverlay === false` (legacy default): preserve exact existing behavior (`if (isCollapsed) return null;` and static `<aside className="flex h-full w-56 shrink-0 flex-col border-r border-slate-800 bg-slate-900/70">`).
   - When `responsiveOverlay === true`:
     - If `isCollapsed && !isMobileOverlayOpen`, return `null` (neither desktop rail nor narrow drawer is open).
     - Render a Fragment containing:
       1. **Click-away backdrop** (only when `isMobileOverlayOpen === true`):
          ```tsx
          {isMobileOverlayOpen && (
            <div
              data-testid="watchlist-sidebar-backdrop"
              aria-hidden="true"
              onClick={() => onCloseMobileOverlay?.()}
              className="fixed inset-x-0 bottom-0 top-14 z-30 bg-slate-950/60 backdrop-blur-[1px] lg:hidden"
            />
          )}
          ```
       2. **Responsive `<aside>`** (`data-testid="watchlist-sidebar"`):
          - Compute layout classes based on `(isCollapsed, isMobileOverlayOpen)`:
            - Mobile (`< lg`):
              - If `isMobileOverlayOpen`: `fixed inset-y-14 left-0 z-40 flex w-64 max-w-[85vw] flex-col border-r border-slate-800 bg-slate-900 shadow-2xl`
              - Else: `hidden`
            - Desktop (`lg:`):
              - If `!isCollapsed`: `lg:static lg:inset-auto lg:z-auto lg:flex lg:h-full lg:w-56 lg:max-w-none lg:shrink-0 lg:bg-slate-900/70 lg:shadow-none`
              - Else (`isCollapsed && isMobileOverlayOpen`): `lg:hidden`
          - Optional compact close (`X`) button visible only on `< lg` (`lg:hidden`) inside the Watchlist header (`data-testid="watchlist-mobile-close-btn"`), calling `onCloseMobileOverlay?.()`.
3. **Auto-Close on Ticker Selection / Add**:
   - When clicking a ticker row (`onSelectTicker(ticker)`): call `onSelectTicker(ticker)` and, if `isMobileOverlayOpen`, call `onCloseMobileOverlay?.()`.
   - Inside `handleSelectSearchResult` and `handleAddTickerSubmit` (after successful `onAddTicker` or `onSelectTicker`): if `isMobileOverlayOpen`, call `onCloseMobileOverlay?.()`.

#### `[MODIFY] src/features/workspace/useWorkspaceShortcuts.ts`
- Extend `UseWorkspaceShortcutsParams` with optional callbacks (defaulting to existing `preferencesStore` behavior when omitted so all existing tests stay green):
  ```ts
  isMobileSidebarOpen?: boolean;
  onCloseMobileSidebar?: () => void;
  onToggleSidebar?: () => void;
  onOpenSidebarForSearch?: () => void;
  ```
- Behavior updates:
  - **`Escape`**: After checking `e.defaultPrevented` and `[aria-modal="true"], [data-testid="popover-backdrop"]`, if `isMobileSidebarOpen && onCloseMobileSidebar`, call `onCloseMobileSidebar()` and `return;` (so `Escape` dismisses the narrow watchlist overlay cleanly without closing Macro/News or clearing chart selection unexpectedly).
  - **`b`**: If `onToggleSidebar` is provided, call `onToggleSidebar()`; otherwise fall back to toggling `preferencesStore.preferences.isSidebarCollapsed`.
  - **`/`**: If `onOpenSidebarForSearch` is provided, call `onOpenSidebarForSearch()` before focusing `[data-shortcut-search="true"]`; otherwise fall back to uncollapsing `preferencesStore.preferences.isSidebarCollapsed`.

---

### 3.7 Application Integration (`src/App.tsx` — Wave 2)

1. **Lean Minimalist Imports (`TWK-007`)**:
   - Replace `import { TopHeaderBar } from './ui/layout/TopHeaderBar';` with `import { TopHeaderBarCore } from './ui/layout/TopHeaderBarCore';`.
   - Replace `import { OverlayCanvas } from './features/chart/overlays/OverlayCanvas';` with `import { OverlayCanvasCore } from './features/chart/overlays/OverlayCanvasCore';`.
2. **Independent Narrow-Viewport Sidebar State (`TWK-006`)**:
   - Add a small media-query state hook in `App.tsx`:
     ```ts
     const [isNarrowViewport, setIsNarrowViewport] = useState<boolean>(() => {
       if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
         return false;
       }
       return window.matchMedia('(max-width: 1023px)').matches;
     });
     const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState(false);

     useEffect(() => {
       if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
         return;
       }
       const mql = window.matchMedia('(max-width: 1023px)');
       const handleChange = (e: MediaQueryListEvent) => {
         setIsNarrowViewport(e.matches);
         if (!e.matches) {
           setIsMobileSidebarOpen(false);
         }
       };
       setIsNarrowViewport(mql.matches);
       if (typeof mql.addEventListener === 'function') {
         mql.addEventListener('change', handleChange);
         return () => mql.removeEventListener('change', handleChange);
       }
       return undefined;
     }, []);
     ```
   - Define `handleToggleSidebar` and `handleOpenSidebarForSearch`:
     ```ts
     const handleToggleSidebar = useCallback(() => {
       if (isNarrowViewport) {
         setIsMobileSidebarOpen((prev) => !prev);
         return;
       }
       const current = preferencesStore.getState().preferences.isSidebarCollapsed;
       void preferencesStore.getState().updatePreferences({
         isSidebarCollapsed: !current,
       });
     }, [isNarrowViewport, preferencesStore]);

     const handleOpenSidebarForSearch = useCallback(() => {
       if (isNarrowViewport) {
         setIsMobileSidebarOpen(true);
         return;
       }
       if (preferencesStore.getState().preferences.isSidebarCollapsed) {
         void preferencesStore.getState().updatePreferences({
           isSidebarCollapsed: false,
         });
       }
     }, [isNarrowViewport, preferencesStore]);
     ```
   - Pass `isSidebarCollapsed={isNarrowViewport ? !isMobileSidebarOpen : savedPreferences.isSidebarCollapsed}` and `onToggleSidebar={handleToggleSidebar}` to `<TopHeaderBarCore />`.
   - Pass `responsiveOverlay={true}`, `isMobileOverlayOpen={isMobileSidebarOpen}`, `onCloseMobileOverlay={() => setIsMobileSidebarOpen(false)}` to `<WatchlistSidebar />`.
   - Pass `isMobileSidebarOpen`, `onCloseMobileSidebar={() => setIsMobileSidebarOpen(false)}`, `onToggleSidebar={handleToggleSidebar}`, `onOpenSidebarForSearch={handleOpenSidebarForSearch}` to `useWorkspaceShortcuts(...)`.
3. **Streamlined `1D` View (`TWK-003`)**:
   - Pass `minimalistMode={true}` to `<DailySessionSplitView />` (keeping `onBackToHistoricalChart={() => setActiveViewMode('historical')}` solely for empty-state safety).

---

## 4. Swarm Execution Partitioning & Ordered File Manifest

### 4.1 Disjoint Swarm Workstream Map

#### Wave 1 — 6 Strictly File-Disjoint Parallel Workers (Zero Shared Files)

| Worker Name | Tweaks | Owned Source Files | Owned Test File |
| :--- | :--- | :--- | :--- |
| `chart-future-margin` | `TWK-004` | `[NEW] src/core/indicators/futureCoordinates.ts`<br>`[MODIFY] src/core/index.ts`<br>`[MODIFY] src/features/chart/ChartContainer.tsx` | `[NEW] src/features/chart/__tests__/milestone-30-future-margin.test.ts` |
| `daily-1d-cleanup` | `TWK-003` | `[MODIFY] src/features/chart/DailySessionSplitView.tsx` | `[NEW] src/features/chart/__tests__/milestone-30-daily-1d-cleanup.test.ts` |
| `inline-stock-news` | `TWK-005` | `[MODIFY] src/features/news/StockNewsSection.tsx` | `[NEW] src/features/news/__tests__/milestone-30-inline-stock-news.test.tsx` |
| `minimalist-header-provider` | `TWK-002`, `TWK-007` | `[NEW] src/ui/layout/TopHeaderBarCore.tsx`<br>`[MODIFY] src/ui/layout/TopHeaderBar.tsx` | `[NEW] src/ui/layout/__tests__/milestone-30-minimalist-header.test.tsx` |
| `overlay-bundle-decoupling` | `TWK-007` | `[NEW] src/features/chart/overlays/OverlayCanvasCore.tsx`<br>`[MODIFY] src/features/chart/overlays/OverlayCanvas.tsx` | `[NEW] src/features/chart/__tests__/milestone-30-bundle-decoupling.test.ts` |
| `responsive-watchlist-sidebar` | `TWK-006` | `[MODIFY] src/ui/watchlist/WatchlistSidebar.tsx`<br>`[MODIFY] src/features/workspace/useWorkspaceShortcuts.ts` | `[NEW] src/ui/watchlist/__tests__/milestone-30-responsive-sidebar.test.tsx` |

#### Wave 2 — 1 Integration & Verification Worker (Runs After All Wave 1 Workers Merge)

| Worker Name | Tweaks | Owned Source Files | Owned Test File |
| :--- | :--- | :--- | :--- |
| `app-integration-and-verify` | All (`TWK-002`–`007`) | `[MODIFY] src/App.tsx` | `[NEW] src/test/milestone-30-integration.test.ts` |

### 4.2 Ordered File Manifest (Bottom-Up Dependency Order)

1. `[NEW]` `src/core/indicators/futureCoordinates.ts` — Pure constants & `extrapolateFutureTimestamp` / `computeFutureLogicalIndex` helpers (zero UI/DOM deps).
2. `[MODIFY]` `src/core/index.ts` — Re-export `futureCoordinates` symbols.
3. `[MODIFY]` `src/features/chart/ChartContainer.tsx` — 10-bar right margin (`rightOffset` & `Branch A` `toWithFutureMargin`) + future margin `screenToLogical` / `logicalToScreen` extrapolation.
4. `[MODIFY]` `src/features/chart/DailySessionSplitView.tsx` — `minimalistMode` prop replacing redundant inner header + back button with quiet session date caption.
5. `[MODIFY]` `src/features/news/StockNewsSection.tsx` — Single-open inline story summary accordion calling `newsStore.loadStorySummary(story.id)` + explicit `Read source ↗` external link.
6. `[NEW]` `src/ui/layout/TopHeaderBarCore.tsx` — Lean header core without `PriceAlertsPopover` import + ultra-minimal status dot & database icon button in `minimalistMode`.
7. `[MODIFY]` `src/ui/layout/TopHeaderBar.tsx` — Compatibility wrapper injecting `PriceAlertsPopover` into `TopHeaderBarCore`.
8. `[NEW]` `src/features/chart/overlays/OverlayCanvasCore.tsx` — Lean overlay canvas registering only `StickerPlugin` & `TrendlinePlugin`, with slot prop for alerts layer.
9. `[MODIFY]` `src/features/chart/overlays/OverlayCanvas.tsx` — Compatibility wrapper registering `TradeMarkerPlugin` & `FibonacciPlugin` and injecting `PriceAlertLinesLayer`.
10. `[MODIFY]` `src/ui/watchlist/WatchlistSidebar.tsx` — Responsive `< 1024px` fixed slide-over overlay + click-away backdrop + auto-close on ticker selection/add.
11. `[MODIFY]` `src/features/workspace/useWorkspaceShortcuts.ts` — Optional narrow-sidebar callbacks for `b`, `/`, and `Escape`.
12. `[MODIFY]` `src/App.tsx` — Wire `TopHeaderBarCore`, `OverlayCanvasCore`, `DailySessionSplitView minimalistMode={true}`, independent `< 1024px` drawer state, and shortcut callbacks.
13. `[NEW]` Test files listed in Section 5.

---

## 5. Verification & Test Matrix

### 5.1 Unit & Component Tests

| Test File | Mandatory Assertions |
| :--- | :--- |
| `src/features/chart/__tests__/milestone-30-future-margin.test.ts` | 1. `extrapolateFutureTimestamp` returns `null` for `logicalIndex <= lastCandleIndex` or invalid/non-finite inputs.<br>2. `extrapolateFutureTimestamp` extrapolates `+5.5` bars as `lastTs + Math.round(5.5 * 86400)` and clamps offsets `> 365` bars to `365`.<br>3. `computeFutureLogicalIndex` round-trips cleanly with `extrapolateFutureTimestamp` (`Math.abs(roundTrip - logicalIdx) < 1e-4`).<br>4. Extrapolated anchors pass `LogicalAnchorSchema.parse(...)` and `ChartAnnotationSchema.parse(...)`.<br>5. `ChartContainer` projector `screenToLogical` extrapolates when `coordinateToTime` returns `null` and `coordinateToLogical` returns `lastIdx + 4`, and `logicalToScreen` projects that future timestamp via `logicalToCoordinate` instead of snapping to `lastCandle`.<br>6. `ChartContainer` sets `rightOffset: 10` and `Branch A` `setVisibleLogicalRange` extends `to` by `+10` bars beyond `sorted.length - 1`. |
| `src/features/chart/__tests__/milestone-30-daily-1d-cleanup.test.ts` | 1. `DailySessionSplitView` with `minimalistMode={true}` renders `data-testid="daily-1d-session-caption"` with the UTC session date and **does not** render `data-testid="daily-1d-back-btn"` or `"← Historical Chart"`.<br>2. `DailySessionSplitView` with `minimalistMode={false}` (default) continues rendering `data-testid="daily-1d-back-btn"` for backward compatibility.<br>3. Empty-state (`dailyCandles: []`) still renders the recovery `daily-1d-back-btn` when `onBackToHistoricalChart` is provided, even in `minimalistMode={true}`. |
| `src/features/news/__tests__/milestone-30-inline-stock-news.test.tsx` | 1. Clicking a story headline button (`stock-news-toggle-<id>`) expands `stock-news-summary-panel-<id>` and calls `newsStore.loadStorySummary(id)`.<br>2. Clicking a second story collapses the first (single-open accordion invariant).<br>3. Clicking the same story again collapses it.<br>4. Switching `ticker` prop automatically closes any previously expanded story.<br>5. Loading skeleton (`stock-news-summary-loading`), resolved `articleSummary` (`stock-news-summary-text`), paywall badge, error + `Retry` (`force: true`), and explicit `Read source ↗` (`target="_blank"`) all render accurately. |
| `src/ui/layout/__tests__/milestone-30-minimalist-header.test.tsx` | 1. `resolveProviderStatusMeta` maps `yahoo`/`finnhub` (healthy) → `live` (`bg-emerald-400`), `demo` → `demo` (`bg-amber-400`), and `marketError` → `error` (`bg-rose-400`).<br>2. `TopHeaderBarCore` with `minimalistMode={true}` renders `provider-settings-btn` with `provider-status-dot`, `aria-label`/`title` containing human-readable source + `providerId`, and **no** visible raw `cached:yahoo-finance+deterministic-demo` text or `DEMO` badge inside the button.<br>3. `TopHeaderBarCore.tsx` source contains zero imports of `PriceAlertsPopover`.<br>4. Legacy `TopHeaderBar` wrapper still renders `price-alerts-popover` when `initialAlertsOpen={true}`. |
| `src/features/chart/__tests__/milestone-30-bundle-decoupling.test.ts` | 1. Static source inspection verifies `OverlayCanvasCore.tsx` has zero imports of `PriceAlertLinesLayer`, `FibonacciPlugin`, or `TradeMarkerPlugin`, and registers `StickerPlugin` + `TrendlinePlugin`.<br>2. `OverlayCanvasCore` renders sticker and trendline annotations cleanly without errors when alerts are omitted.<br>3. Legacy `OverlayCanvas` wrapper still registers `fibonacci` & `trade_marker` and renders `PriceAlertLinesLayer` when `alerts` are provided. |
| `src/ui/watchlist/__tests__/milestone-30-responsive-sidebar.test.tsx` | 1. `WatchlistSidebar` with `responsiveOverlay={true}` and `isMobileOverlayOpen={true}` renders `watchlist-sidebar-backdrop`, fixed `inset-y-14 left-0 z-40` drawer classes, and `lg:static` desktop rail classes.<br>2. Clicking `watchlist-sidebar-backdrop` invokes `onCloseMobileOverlay` without touching desktop collapse state.<br>3. Selecting a ticker while `isMobileOverlayOpen={true}` calls both `onSelectTicker` and `onCloseMobileOverlay`.<br>4. When `isCollapsed={true}` and `isMobileOverlayOpen={false}`, returns `null`.<br>5. `useWorkspaceShortcuts` routes `b`, `/`, and `Escape` to `onToggleSidebar`, `onOpenSidebarForSearch`, and `onCloseMobileSidebar` when provided, and falls back to `preferencesStore` when omitted. |
| `src/test/milestone-30-integration.test.ts` | 1. Verifies `src/App.tsx` imports `TopHeaderBarCore` (not `TopHeaderBar`) and `OverlayCanvasCore` (not `OverlayCanvas`) and passes `minimalistMode={true}` to `DailySessionSplitView` and `responsiveOverlay={true}` to `WatchlistSidebar`.<br>2. Verifies `src/App.tsx` has zero static import graph reachability to `PriceAlertsPopover`, `PriceAlertLinesLayer`, `FibonacciPlugin`, `TradeMarkerPlugin`, or `TradeJournalDrawer`. |

### 5.2 Sign-Off Gate Commands (Executed by Wave 2 Worker)

1. **Strict Typecheck**:
   ```bash
   npm run typecheck
   ```
   Must exit `0` with zero TypeScript errors (`strict: true`, `noUncheckedIndexedAccess: true`).
2. **Full Test Suite & Architecture Boundaries**:
   ```bash
   npm run test
   ```
   All existing tests (including `architecture-boundaries.test.ts`, `milestone-21-ui-and-perf.test.ts`, `daily-session-split-view.test.ts`, `milestone5-e2e.test.ts`, `mooers-law-ux.test.ts`, `news-ui.test.tsx`) AND all 7 new Milestone 30 test files must pass.
3. **Production Bundle Tree-Shake Verification**:
   ```bash
   npm run build
   ```
   Verify `dist/assets/*.js` contains **zero** occurrences of dormant UI test IDs/strings (`price-alerts-popover`, `trade-journal-drawer`, `fib-level-`, `PriceAlertLinesLayer`, `TradeJournalDrawer`).
