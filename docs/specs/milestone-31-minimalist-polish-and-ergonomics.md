# Vertical Slice Specification: Milestone 31 — Minimalist Polish, Ergonomics & Responsive Craft (`milestone-31-minimalist-polish-and-ergonomics`)

> **Status**: Ready for Execution  
> **Source**: Interactive Design Review (`/grill-me`) following Milestone 30  
> **Scope**: Implements **4 cohesive minimalist polish pillars** — (1) Zen Navigation & Live Clarity, (2) Pure-Chart Drawing Ergonomics, (3) Watchlist Ordering & Undo Safety, and (4) Responsive `< 1024px` Two-Tier Header & Touch Polish — with **zero feature bloat**, **zero schema-breaking migrations**, and full backward compatibility with all Milestone 1–30 tests.

---

## 1. Slice Scope & Architectural Invariants Check

### 1.1 Confirmed Decision Matrix (from `/grill-me`)

| Pillar | ID | Title | Confirmed Specification |
| :--- | :--- | :--- | :--- |
| **A. Zen Navigation** | `M31-01` | Keyboard Watchlist Cycling (`j` / `k`) | In chart views (`historical` & `daily_1d`), pressing `j` selects the next ticker and `k` selects the previous ticker in the active watchlist (wrapping around and respecting the current view-only sort order). Ignored in `macro`/`news` views or editable inputs. |
| **A. Zen Navigation** | `M31-02` | Dynamic Live Browser Tab Title | Replace stale `index.html` title (`"... & Trade Journal"`) with `"MarketView"`. Sync `document.title` dynamically via pure `formatWorkspaceDocumentTitle`: `AAPL $224.50 (+1.45%) · MarketView` in chart views, `Macro · MarketView` in Macro view, `News · MarketView` in News view. |
| **A. Zen Navigation** | `M31-03` | Clickable ETF Top Holdings | In `StockDetailSplitPanel`, clicking any ticker in the ETF **Top Holdings Pulse** list navigates directly to that ticker's chart (matching clickable News co-ticker badges). |
| **B. Pure-Chart Ergonomics** | `M31-04` | Compact Icon-Only `ChartToolbar` | Add `compactMinimalist?: boolean` to `ChartToolbar` (enabled in `App.tsx`). Renders a sleek, muted-at-rest (`opacity-70 hover:opacity-100`, crisp `opacity-100` when active/hidden) icon-only pill bar with tooltips: Pointer, Sticker, Trendline, Hide/Show Drawings (`h`), conditional Undo (`⌘Z`), and subtle item count. |
| **B. Pure-Chart Ergonomics** | `M31-05` | Hide/Show Drawings Toggle (`h`) | Ephemeral per-session `areAnnotationsHidden` flag (defaults `false`; never persisted so users never mistake hidden drawings for deleted ones). Pressing `h` or clicking the Eye button hides rendered annotations & anchor handles. Activating `sticker` or `trendline` (via click or `s`/`t`) automatically unhides drawings. |
| **B. Pure-Chart Ergonomics** | `M31-06` | Headless Annotation Undo (`Cmd/Ctrl+Z`) | Bounded in-memory undo stack (`MAX_ANNOTATION_UNDO_STACK = 30`) inside `annotationStore` covering `addAnnotation`, `updateAnnotation`, and `deleteAnnotation`. Undoing a deletion restores the exact annotation (preserving original `id`, `anchors`, `payload`) and clears its Cloud Sync tombstone via `preferencesStore.clearTombstone(id)`. |
| **C. Watchlist Ordering & Safety** | `M31-07` | View-Only Sort & Manual Drag Reorder | Add view-only sort cycle button (`Custom` → `% Chg` → `A–Z`) in `WatchlistSidebar` header without mutating saved manual order. In `Custom` mode, allow HTML5 drag-and-drop ticker reordering backed by `watchlistStore.reorderTicker(watchlistId, fromIndex, toIndex)`. |
| **C. Watchlist Ordering & Safety** | `M31-08` | Quiet 5s Undo Toast on Delete | Removing a ticker or deleting a watchlist triggers no modal confirmation; instead displays a minimal bottom toast (`Removed NVDA · Undo` / `Deleted "High Beta" · Undo`) for 5 seconds. Clicking `Undo` restores the ticker at its exact prior index or restores the deleted watchlist and clears its Cloud Sync tombstone via `preferencesStore.clearTombstone(id)`. |
| **D. Responsive & Touch** | `M31-09` | Adaptive Two-Tier `< lg` Header | Desktop (`lg:`) single-row `h-14` header stays identical. Below `lg` (`< 1024px`), Row 1 stays clean (sidebar toggle, icon-only brand mark without wordmark, ticker + price/change, compact action icons, `?` hidden below `md`) and `1D`–`1Y` timeframe pills move into a slim second strip (`h-9 border-t lg:hidden`) so nothing ever clips or overflows horizontally. |
| **D. Responsive & Touch** | `M31-10` | Touch-Visible Watchlist Remove (`×`) | In `WatchlistSidebar`, ticker remove button (`×`) uses `opacity-70 lg:opacity-0 lg:group-hover:opacity-100` so touch/mobile users can remove symbols without needing CSS `:hover`. |

### 1.2 Architectural Invariants Check
- [x] **Strict Headless Core (`src/core/`)**: All new/modified core modules (`src/core/analytics/workspaceTitle.ts`, `src/core/schemas/watchlist.ts`, `src/core/stores/watchlistStore.ts`, `src/core/stores/annotationStore.ts`, `src/core/stores/preferencesStore.ts`) contain **zero** imports from `src/ui/**`, `src/features/**`, `react`, `react-dom`, `lightweight-charts`, or browser DOM globals (`window`, `document`, `localStorage`, `HTMLElement`). **CRITICAL**: Do NOT use `window`, `document`, `localStorage`, or `HTMLElement` even as variable/parameter names inside `src/core/**` — `architecture-boundaries.test.ts` scans comment-stripped source with `/\b(window|document|localStorage|HTMLElement)\b/`.
- [x] **Market Data Adapter Pattern (`src/core/providers/`)**: Zero direct `fetch()` calls anywhere in `src/ui/**` or `src/features/**`. No provider changes required.
- [x] **Logical Chart Coordinates & `ChartOverlayPlugin`**: All annotations pushed onto / popped from `annotationStore`'s undo stack remain strictly `ChartAnnotation` objects validated by `ChartAnnotationSchema` with logical `{ timestamp, price }` anchors. Screen coordinates `(x, y)` are never stored.
- [x] **Storage Repository (`src/core/repositories/StorageRepository.ts`)**: Watchlist reordering/restoration, annotation undo commits, and `clearTombstone` all persist exclusively through the injected `StorageRepository`. Undo stack itself is strictly ephemeral in-memory state.
- [x] **Minimalist Bundle Decoupling Preserved**: `src/App.tsx` continues importing `TopHeaderBarCore` and `OverlayCanvasCore` only — zero re-introduction of dormant `PriceAlertsPopover`, `PriceAlertLinesLayer`, `FibonacciPlugin`, `TradeMarkerPlugin`, or `TradeJournalDrawer`.
- [x] **ChartContainer Hook-Index Safety**: `src/features/chart/ChartContainer.tsx` is **NOT modified** in Milestone 31.
- [x] **Milestone 30 Test Compatibility**: `WatchlistSidebar` retains `fixed inset-y-14 left-0 z-40` for `< lg` (sliding cleanly underneath Row 1 of the two-tier header and overlaying Row 2), and `TopHeaderBarCore` preserves `provider-settings-btn`, `provider-status-dot`, and `timeframe-btn-*` semantics.

---

## 2. Headless Core Contracts (`src/core/`)

### 2.1 Pure Workspace Tab Title Formatter (`[NEW] src/core/analytics/workspaceTitle.ts`)

Zero-dependency pure helper re-exported from `src/core/index.ts`:

```ts
import type { TickerQuote, WorkspaceViewMode } from '../schemas/market';

export interface WorkspaceTitleInput {
  activeViewMode: WorkspaceViewMode;
  activeTicker: string;
  quote?: TickerQuote;
  appName?: string;
}

/**
 * Computes a clean, minimalist browser tab title for the active workspace state.
 * Pure string formatter (no DOM references) so it remains strictly headless.
 */
export function formatWorkspaceDocumentTitle({
  activeViewMode,
  activeTicker,
  quote,
  appName = 'MarketView',
}: WorkspaceTitleInput): string {
  if (activeViewMode === 'macro') {
    return `Macro · ${appName}`;
  }
  if (activeViewMode === 'news') {
    return `News · ${appName}`;
  }

  const normalizedTicker = activeTicker.trim().toUpperCase();
  if (!normalizedTicker) {
    return appName;
  }

  if (
    quote &&
    Number.isFinite(quote.price) &&
    Number.isFinite(quote.changePercent)
  ) {
    const sign = quote.changePercent >= 0 ? '+' : '';
    return `${normalizedTicker} $${quote.price.toFixed(2)} (${sign}${quote.changePercent.toFixed(2)}%) · ${appName}`;
  }

  return `${normalizedTicker} · ${appName}`;
}
```

### 2.2 View-Only Watchlist Sort Schema & Helper (`[MODIFY] src/core/schemas/watchlist.ts`)

Append pure view-only sort mode schema & deterministic comparator (no persistence schema breaking change to `WatchlistSchema`):

```ts
import type { TickerQuote } from './market';

export const WatchlistSortModeSchema = z.enum([
  'custom',
  'change_desc',
  'alpha_asc',
]);
export type WatchlistSortMode = z.infer<typeof WatchlistSortModeSchema>;

/**
 * Returns a new ticker array ordered according to `sortMode` without mutating
 * the underlying persisted manual watchlist order.
 * For `change_desc`, tickers with missing quotes sort after quoted tickers,
 * preserving relative manual order as a deterministic tie-breaker.
 */
export function sortWatchlistTickers(
  tickers: readonly string[],
  sortMode: WatchlistSortMode,
  quotesByTicker: Record<string, TickerQuote | undefined>
): string[] {
  if (sortMode === 'custom') {
    return [...tickers];
  }
  if (sortMode === 'alpha_asc') {
    return [...tickers].sort((a, b) => a.localeCompare(b));
  }

  // 'change_desc'
  const indexMap = new Map<string, number>();
  tickers.forEach((t, idx) => indexMap.set(t, idx));

  return [...tickers].sort((a, b) => {
    const qa = quotesByTicker[a];
    const qb = quotesByTicker[b];
    const aHas = qa !== undefined && Number.isFinite(qa.changePercent);
    const bHas = qb !== undefined && Number.isFinite(qb.changePercent);
    if (aHas && !bHas) return -1;
    if (!aHas && bHas) return 1;
    if (aHas && bHas && qb!.changePercent !== qa!.changePercent) {
      return qb!.changePercent - qa!.changePercent;
    }
    return (indexMap.get(a) ?? 0) - (indexMap.get(b) ?? 0);
  });
}
```

### 2.3 Watchlist Reorder & Undo Restoration Actions (`[MODIFY] src/core/stores/watchlistStore.ts`)

Extend `WatchlistState`:

```ts
export interface WatchlistState {
  // ...existing fields & actions...
  reorderTicker: (
    watchlistId: string,
    fromIndex: number,
    toIndex: number
  ) => Promise<void>;
  insertTickerAt: (
    watchlistId: string,
    ticker: string,
    index: number
  ) => Promise<void>;
  restoreWatchlist: (
    watchlist: Watchlist,
    index?: number
  ) => Promise<void>;
}
```

Behavior contracts:
- `reorderTicker(watchlistId, fromIndex, toIndex)`:
  - No-op if watchlist not found, `fromIndex === toIndex`, or either index is out of `[0, tickers.length - 1]`.
  - Moves the ticker immutably from `fromIndex` to `toIndex`, validates with `WatchlistSchema.parse({ ...w, tickers: nextTickers, updatedAt: nowSec })`, updates store, and persists via `repository.saveWatchlists(next)`.
- `insertTickerAt(watchlistId, rawTicker, index)`:
  - Parses `ticker = TickerSymbolSchema.parse(rawTicker)`.
  - If already in watchlist, no-op.
  - Clamps `insertIdx = Math.max(0, Math.min(index, w.tickers.length))`, splices `ticker` into a copy of `w.tickers`, validates via `WatchlistSchema.parse`, updates state, and persists via `repository.saveWatchlists(next)`.
- `restoreWatchlist(rawWatchlist, index?)`:
  - Validates `restored = WatchlistSchema.parse({ ...rawWatchlist, updatedAt: nowSecProvider() })`.
  - If a watchlist with `restored.id` already exists, no-op.
  - Inserts `restored` at `index` (clamped to `[0, current.length]`, defaulting to end), sets `activeWatchlistId: restored.id`, and persists via `repository.saveWatchlists(next)`.

### 2.4 Annotation Store Ephemeral Undo Stack (`[MODIFY] src/core/stores/annotationStore.ts`)

Add bounded in-memory undo support (`MAX_ANNOTATION_UNDO_STACK = 30`):

```ts
export const MAX_ANNOTATION_UNDO_STACK = 30;

export type AnnotationUndoEntry =
  | { kind: 'add'; annotation: ChartAnnotation }
  | { kind: 'update'; previous: ChartAnnotation }
  | { kind: 'delete'; previous: ChartAnnotation; index: number };

export interface AnnotationUndoResult {
  undoneKind: AnnotationUndoEntry['kind'];
  annotationId: string;
  /** Non-null when undoing an 'add' deleted an annotation (caller may record tombstone). */
  deletedId: string | null;
  /** Non-null when undoing a 'delete' restored an annotation (caller should clear tombstone). */
  restoredId: string | null;
}
```

Extend `AnnotationState`:

```ts
export interface AnnotationState {
  // ...existing fields & actions...
  undoStack: AnnotationUndoEntry[];
  undoLastAction: () => Promise<AnnotationUndoResult | null>;
  clearUndoHistory: () => void;
}
```

Behavior contracts:
- `addAnnotation`: pushes `{ kind: 'add', annotation: newAnnotation }` onto `undoStack` (trimmed to last `MAX_ANNOTATION_UNDO_STACK` entries).
- `updateAnnotation`: before applying update, captures the existing `target` snapshot and pushes `{ kind: 'update', previous: target }` onto `undoStack` (trimmed to `MAX_ANNOTATION_UNDO_STACK`).
- `deleteAnnotation`: captures `index = current.findIndex((a) => a.id === id)` and `target = current[index]`. If found, pushes `{ kind: 'delete', previous: target, index }` onto `undoStack` (trimmed to `MAX_ANNOTATION_UNDO_STACK`).
- `hydrate`: resets `undoStack: []` (stale history from prior hydration is cleared).
- `undoLastAction()`:
  - If `undoStack.length === 0`, returns `null`.
  - Pops the top entry `entry` and sets `remainingStack = undoStack.slice(0, -1)`:
    - `kind === 'add'`: removes `entry.annotation.id` from `annotations`, clears `selectedAnnotationId` if it matched, persists via `repository.saveAnnotations(next)`, returns `{ undoneKind: 'add', annotationId: entry.annotation.id, deletedId: entry.annotation.id, restoredId: null }`.
    - `kind === 'update'`: replaces annotation with `ChartAnnotationSchema.parse({ ...entry.previous, updatedAt: nowSecProvider() })` (or skips if no longer present), persists via `repository.saveAnnotations(next)`, returns `{ undoneKind: 'update', annotationId: entry.previous.id, deletedId: null, restoredId: null }`.
    - `kind === 'delete'`: if not already present, re-inserts `ChartAnnotationSchema.parse({ ...entry.previous, updatedAt: nowSecProvider() })` at `Math.min(entry.index, current.length)`, sets `selectedAnnotationId: entry.previous.id`, persists via `repository.saveAnnotations(next)`, returns `{ undoneKind: 'delete', annotationId: entry.previous.id, deletedId: null, restoredId: entry.previous.id }`.

### 2.5 Clear Cloud Sync Tombstone Action (`[MODIFY] src/core/stores/preferencesStore.ts`)

Extend `PreferencesState`:

```ts
export interface PreferencesState {
  // ...existing fields & actions...
  clearTombstone: (id: string) => Promise<UserPreferences>;
}
```

Behavior contract:
- If `id` is not present in `get().preferences.deletedIds`, returns current `preferences` without an unnecessary repository write.
- Otherwise creates a shallow copy of `deletedIds` omitting `id`, validates via `UserPreferencesSchema.parse`, updates state, and persists via `repository?.savePreferences?.(next)`.

### 2.6 Core Barrel Exports (`[MODIFY] src/core/index.ts`)
- Export `formatWorkspaceDocumentTitle` and `type WorkspaceTitleInput` from `./analytics/workspaceTitle`.
- Export `WatchlistSortModeSchema`, `sortWatchlistTickers`, and `type WatchlistSortMode` from `./schemas/watchlist`.
- Export `MAX_ANNOTATION_UNDO_STACK`, `type AnnotationUndoEntry`, and `type AnnotationUndoResult` from `./stores/annotationStore`.

---

## 3. UI & Chart Plugin Layer (`src/features/` & `src/ui/`)

### 3.1 Quiet Floating `ChartToolbar` & Hide/Show Toggle (`M31-04`, `M31-05`, `M31-06`)

#### `[MODIFY] src/features/chart/overlays/ChartToolbar.tsx`
- Extend `ChartToolbarProps` (all new props optional with backward-compatible defaults):
  ```ts
  export interface ChartToolbarProps {
    activeTool: ChartAnnotationType | null;
    annotationCount: number;
    onSelectTool: (tool: ChartAnnotationType | null) => void;
    showAdvancedTools?: boolean;
    /**
     * When true, renders compact icon-only controls with muted resting opacity
     * that sharpen on hover or when a tool/hidden state is active.
     */
    compactMinimalist?: boolean;
    areAnnotationsHidden?: boolean;
    onToggleAnnotationsHidden?: () => void;
    canUndo?: boolean;
    onUndo?: () => void;
  }
  ```
- Visual & interaction rules:
  - When `compactMinimalist === false` (legacy default): preserve existing text labels so legacy tests stay unaffected.
  - When `compactMinimalist === true`:
    - Container opacity: `activeTool !== null || areAnnotationsHidden ? 'opacity-100' : 'opacity-70 hover:opacity-100 focus-within:opacity-100'` with smooth `transition-opacity`.
    - Pointer (`aria-label="Pointer tool"`), Sticker (`aria-label="Sticker note tool (s)"`), Trendline (`aria-label="Trendline tool (t)"`) render compact square icon buttons (`h-7 w-7 justify-center`) with descriptive `title` tooltips and zero text labels.
    - When `onToggleAnnotationsHidden` is provided, render an Eye / EyeOff button (`data-testid="toggle-annotations-visibility-btn"`, `aria-pressed={Boolean(areAnnotationsHidden)}`, `title={areAnnotationsHidden ? 'Show chart drawings (h)' : 'Hide chart drawings (h)'}`). When `areAnnotationsHidden === true`, highlight gently in amber (`bg-amber-500/20 text-amber-300 ring-1 ring-amber-500/40`) so hidden state is unmistakable.
    - When `onUndo` is provided and `canUndo === true`, render a compact `Undo2` button (`data-testid="annotation-undo-btn"`, `title="Undo last drawing change (Ctrl/⌘+Z)"`, `aria-label="Undo last drawing change"`).
    - When `annotationCount > 0`, show compact mono count badge (`{annotationCount}` in compact mode, `{annotationCount} item(s)` in legacy mode).

#### `[MODIFY] src/features/chart/overlays/OverlayCanvasCore.tsx`
- Add optional `areAnnotationsHidden?: boolean;` to `OverlayCanvasProps` (default `false`).
- When `areAnnotationsHidden === true`:
  - Skip rendering `tickerAnnotations.map(...)` and selected anchor handles.
  - Continue rendering `renderStatusBanner()` / `renderDraftPreview` (and in `App.tsx`, picking a drawing tool auto-unhides anyway).
- Add `data-annotations-hidden={areAnnotationsHidden ? 'true' : 'false'}` on the root `overlay-canvas-root` div for clean testing.

### 3.2 Clickable ETF Top Holdings (`M31-03`)

#### `[MODIFY] src/features/chart/DailySessionSplitView.tsx`
- Inside `StockDetailSplitPanel`'s ETF **Top Holdings Pulse** list (`data-testid="daily-1d-etf-top-holdings"`):
  - When `onSelectTicker` is provided, render each holding row (or its ticker button) as an interactive `<button type="button" data-testid={`etf-holding-btn-${h.ticker}`} title={`Open ${h.ticker} chart`} onClick={() => onSelectTicker(h.ticker)} ...>` with crisp hover highlight (`hover:bg-slate-800/50 rounded-md px-1.5 -mx-1.5 transition cursor-pointer`).
  - When `onSelectTicker` is omitted (e.g., standalone unit tests), render the existing non-interactive `<div>` row unchanged.

### 3.3 Watchlist Sort, Drag-to-Reorder & Touch-Friendly Delete (`M31-07`, `M31-10`)

#### `[MODIFY] src/ui/watchlist/WatchlistSidebar.tsx`
- Extend `WatchlistSidebarProps` (all optional for full backward compatibility):
  ```ts
  sortMode?: WatchlistSortMode;
  onChangeSortMode?: (mode: WatchlistSortMode) => void;
  onReorderTicker?: (
    watchlistId: string,
    fromIndex: number,
    toIndex: number
  ) => Promise<void>;
  ```
- **View-Only Sort Cycle Button**:
  - Maintain internal fallback `localSortMode` state if `sortMode` prop is omitted, or use controlled `sortMode` + `onChangeSortMode` when passed from `App.tsx` (passing controlled `sortMode` from `App.tsx` guarantees `j`/`k` keyboard cycling matches the exact visual order!).
  - Cycle order on click: `'custom'` → `'change_desc'` → `'alpha_asc'` → `'custom'`.
  - Render a compact icon/label toggle button in the Watchlist header (`data-testid="watchlist-sort-btn"`, `data-sort-mode={effectiveSortMode}`, `title` describing current mode: `Order: Custom (drag to reorder)` / `Sorted by % Change` / `Sorted A–Z`).
  - Derive `displayedTickers = sortWatchlistTickers(activeWatchlist?.tickers ?? [], effectiveSortMode, quotesByTicker)`.
- **Drag-to-Reorder (Custom Mode Only)**:
  - Enabled when `effectiveSortMode === 'custom'` and `Boolean(onReorderTicker)` and `Boolean(activeWatchlist)`.
  - Each ticker row sets `draggable={canDragReorder}`, tracks `draggedIndex` and `dragOverIndex` in local component state, renders a subtle `GripVertical` icon on hover (`hidden lg:inline-flex`), and highlights the drop target with `border-t-2 border-t-emerald-400`.
  - On `onDrop`: calls `void onReorderTicker(activeWatchlist.id, fromIndex, toIndex)` and resets drag state.
- **Touch-Visible Remove Button (`M31-10`)**:
  - Update the ticker remove `<button>` class from `opacity-0 group-hover:opacity-100` to `opacity-70 lg:opacity-0 lg:group-hover:opacity-100 focus-visible:opacity-100` so touch users on `< lg` screens can tap `×` directly without hover.

### 3.4 Minimalist Undo Toast (`M31-08`)

#### `[NEW] src/ui/feedback/UndoToast.tsx`
- Presentational zero-store component:
  ```ts
  export interface UndoToastItem {
    id: string;
    message: string;
    onUndo: () => void | Promise<void>;
  }

  export interface UndoToastProps {
    toast: UndoToastItem | null;
    onDismiss: () => void;
    durationMs?: number; // default 5000
  }
  ```
- Renders a sleek fixed bottom-center floating pill (`data-testid="undo-toast"`, `role="status"`, `aria-live="polite"`, `z-50`) with:
  - Quiet message (`text-xs text-slate-200`)
  - Accent `Undo` button (`data-testid="undo-toast-action-btn"`, invokes `toast.onUndo()` then `onDismiss()`)
  - Compact `×` dismiss icon (`data-testid="undo-toast-dismiss-btn"`)
- Auto-dismiss timer (`setTimeout` for `durationMs`, cleared cleanly on toast change or unmount).

### 3.5 Adaptive Two-Tier `< lg` Header (`M31-09`)

#### `[MODIFY] src/ui/layout/TopHeaderBarCore.tsx`
- Keep `<header>` as a flex-column container on `< lg` (`flex shrink-0 flex-col border-b border-slate-800 bg-slate-900/90`) containing:
  - **Row 1** (`flex h-14 items-center justify-between gap-2 px-3 sm:px-4`):
    - **Left group** (`flex min-w-0 items-center gap-2.5 sm:gap-4 lg:gap-5`):
      - Sidebar toggle button (`toggle-sidebar-btn`)
      - Brand icon (`Activity`) + wordmark (`<span className="hidden lg:inline text-sm font-bold tracking-tight text-slate-100">MarketView</span>`) — hides text on `< lg` to free ~90px cleanly.
      - Divider (`hidden sm:block h-6 w-px bg-slate-800`)
      - Active Ticker + Price + Change (`min-w-0 truncate`, hiding absolute dollar delta on extra-small screens `< sm` while keeping ticker, price, and `%` change crisp and readable).
    - **Right group** (`flex shrink-0 items-center gap-1.5 sm:gap-2 lg:gap-3`):
      - Desktop inline timeframe switcher (`hidden lg:flex items-center rounded-lg border border-slate-800 bg-slate-950 p-0.5`, containing `timeframe-btn-${tf}`).
      - `Macro`, `News`, `Info`, Provider status dot, Refresh, Cloud Sync buttons (unchanged test IDs and semantics).
      - Keyboard Shortcuts `?` button wrapped in `hidden md:block relative z-50` so touch phones don't waste header width on keyboard shortcuts.
  - **Row 2 — Mobile/Tablet Timeframe Strip** (`data-testid="mobile-timeframe-strip"`, `flex h-9 items-center justify-between gap-1 overflow-x-auto border-t border-slate-800/70 bg-slate-950/60 px-3 lg:hidden`):
    - Renders the 6 `PRIMARY_TIMEFRAMES` (`1D`–`1Y`) as clean full-tap-target pills (`data-testid={`mobile-timeframe-btn-${tf}`}`, invoking the same `handleTimeframeClick(tf)` with identical pulse & `1D` active highlight).
    - *Note*: Using distinct `mobile-timeframe-btn-${tf}` test IDs on Row 2 guarantees every existing test querying `timeframe-btn-${tf}` finds a single unique button with zero duplicate-testid collisions!

### 3.6 Workspace Shortcuts & Popover Updates (`M31-01`, `M31-05`, `M31-06`)

#### `[MODIFY] src/features/workspace/useWorkspaceShortcuts.ts`
- Extend `UseWorkspaceShortcutsParams` with optional callbacks (omitting them preserves all existing behavior):
  ```ts
  onCycleWatchlistTicker?: (direction: 1 | -1) => void;
  onToggleAnnotationsHidden?: () => void;
  onUndoAnnotation?: () => void;
  ```
- Key handling rules (all strictly ignored inside editable inputs):
  - **`(e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'z'`**:
    - Only when in `historical` chart view and `onUndoAnnotation` is provided (and not inside an editable input): `e.preventDefault(); onUndoAnnotation(); return;`.
  - **`j`** (no modifiers): when `activeViewMode === 'historical' || activeViewMode === 'daily_1d'` and `onCycleWatchlistTicker` is provided: `e.preventDefault(); onCycleWatchlistTicker(1); return;`.
  - **`k`** (no modifiers): when `activeViewMode === 'historical' || activeViewMode === 'daily_1d'` and `onCycleWatchlistTicker` is provided: `e.preventDefault(); onCycleWatchlistTicker(-1); return;`.
  - **`h`** (no modifiers): when `activeViewMode === 'historical'` and `onToggleAnnotationsHidden` is provided: `e.preventDefault(); onToggleAnnotationsHidden(); return;`.

#### `[MODIFY] src/ui/shortcuts/KeyboardShortcutsPopover.tsx`
- Update `MINIMALIST_SHORTCUT_CATEGORIES`:
  - Under **Navigation & Watchlist**: add `{ keys: ['j', 'k'], description: 'Next / previous ticker in watchlist' }`.
  - Under **Chart Drawing & Memos**: add `{ keys: ['h'], description: 'Hide / show all chart drawings' }` and `{ keys: ['⌘Z', 'Ctrl+Z'], description: 'Undo last chart drawing change' }`.

### 3.7 Static Title & Application Integration (`index.html`, `src/App.tsx`)

#### `[MODIFY] index.html`
- Update `<title>` to `<title>MarketView</title>` (removes legacy `"Trade Journal"` reference).

#### `[MODIFY] src/App.tsx`
1. **Dynamic Tab Title (`M31-02`)**:
   - `useEffect` setting `document.title = formatWorkspaceDocumentTitle({ activeViewMode, activeTicker, quote: activeQuote })`.
2. **Watchlist View Sort & `j`/`k` Ticker Cycling (`M31-01`, `M31-07`)**:
   - `const [watchlistSortMode, setWatchlistSortMode] = useState<WatchlistSortMode>('custom');`
   - `displayedWatchlistTickers = useMemo(() => sortWatchlistTickers(activeWatchlist?.tickers ?? [], watchlistSortMode, quotesByTicker), [activeWatchlist, watchlistSortMode, quotesByTicker]);`
   - `handleCycleWatchlistTicker(direction: 1 | -1)`: computes next ticker index wrapping modulo `displayedWatchlistTickers.length`, calls `marketStore.getState().setActiveTicker(next)` and persists `preferencesStore.getState().updatePreferences({ activeTicker: next })`.
3. **Ephemeral Hide Drawings & Annotation Undo (`M31-04`, `M31-05`, `M31-06`)**:
   - `const [areAnnotationsHidden, setAreAnnotationsHidden] = useState(false);`
   - Subscribe `canUndoAnnotation = useStore(annotationStore, (s) => s.undoStack.length > 0)`.
   - Helper `handleSelectAnnotationTool(tool)`: calls `annotationStore.getState().setActiveTool(tool)`; if `tool !== null`, sets `setAreAnnotationsHidden(false)` so drawing never happens invisibly.
   - `handleUndoAnnotation`: awaits `annotationStore.getState().undoLastAction()`. If `result?.restoredId`, calls `void preferencesStore.getState().clearTombstone(result.restoredId)`. If `result?.deletedId`, calls `void preferencesStore.getState().recordTombstone(result.deletedId)`.
   - Pass `compactMinimalist={true}`, `areAnnotationsHidden`, `onToggleAnnotationsHidden`, `canUndo={canUndoAnnotation}`, `onUndo={handleUndoAnnotation}` to `<ChartToolbar />`, and `areAnnotationsHidden` to `<OverlayCanvasCore />`.
4. **Watchlist Undo Toast (`M31-08`)**:
   - `const [undoToast, setUndoToast] = useState<UndoToastItem | null>(null);`
   - On `onRemoveTicker(watchlistId, ticker)`: capture previous `index = wl.tickers.indexOf(ticker)`, remove ticker, and set `undoToast` (`Removed ${ticker}`) whose `onUndo` calls `watchlistStore.getState().insertTickerAt(watchlistId, ticker, index)`.
   - On `onDeleteWatchlist(id)`: capture `{ watchlist, index }` before deleting, record tombstone as today, and set `undoToast` (`Deleted "${watchlist.name}"`) whose `onUndo` calls `watchlistStore.getState().restoreWatchlist(watchlist, index)`, `preferencesStore.getState().clearTombstone(watchlist.id)`, and `preferencesStore.getState().updatePreferences({ activeWatchlistId: watchlist.id })`.
   - Render `<UndoToast toast={undoToast} onDismiss={() => setUndoToast(null)} />` inside the root layout container.

---

## 4. Ordered File Manifest (Bottom-Up Dependency Order)

### 4.1 Disjoint Execution Partitioning (Optional 2-Wave Swarm Layout)

| Wave | Worker | Owned Source Files | Owned Test File |
| :--- | :--- | :--- | :--- |
| **Wave 1** | `core-ergonomics` | `[NEW] src/core/analytics/workspaceTitle.ts`<br>`[MODIFY] src/core/schemas/watchlist.ts`<br>`[MODIFY] src/core/stores/watchlistStore.ts`<br>`[MODIFY] src/core/stores/annotationStore.ts`<br>`[MODIFY] src/core/stores/preferencesStore.ts`<br>`[MODIFY] src/core/index.ts` | `[NEW] src/core/__tests__/milestone-31-core-ergonomics.test.ts` |
| **Wave 1** | `chart-toolbar-and-canvas` | `[MODIFY] src/features/chart/overlays/ChartToolbar.tsx`<br>`[MODIFY] src/features/chart/overlays/OverlayCanvasCore.tsx`<br>`[MODIFY] src/features/chart/DailySessionSplitView.tsx` | `[NEW] src/features/chart/__tests__/milestone-31-chart-ergonomics.test.tsx` |
| **Wave 1** | `responsive-header-and-toast` | `[MODIFY] src/ui/layout/TopHeaderBarCore.tsx`<br>`[MODIFY] src/ui/shortcuts/KeyboardShortcutsPopover.tsx`<br>`[NEW] src/ui/feedback/UndoToast.tsx`<br>`[MODIFY] index.html` | `[NEW] src/ui/layout/__tests__/milestone-31-responsive-header.test.tsx` |
| **Wave 1** | `watchlist-and-shortcuts` | `[MODIFY] src/ui/watchlist/WatchlistSidebar.tsx`<br>`[MODIFY] src/features/workspace/useWorkspaceShortcuts.ts` | `[NEW] src/ui/watchlist/__tests__/milestone-31-watchlist-ordering.test.tsx` |
| **Wave 2** | `app-integration` | `[MODIFY] src/App.tsx` | `[NEW] src/test/milestone-31-integration.test.ts` |

*(Note: Because `watchlist-and-shortcuts` imports `WatchlistSortMode` & `sortWatchlistTickers` from `src/core/schemas/watchlist.ts`, if running as a swarm either complete `core-ergonomics` first as Wave 1a and run the 3 UI workers in parallel as Wave 1b, followed by `app-integration` as Wave 2.)*

### 4.2 Ordered Single-Pass Checklist

1. `[NEW]` `src/core/analytics/workspaceTitle.ts` — Pure `formatWorkspaceDocumentTitle` helper.
2. `[MODIFY]` `src/core/schemas/watchlist.ts` — Add `WatchlistSortModeSchema`, `WatchlistSortMode`, and `sortWatchlistTickers`.
3. `[MODIFY]` `src/core/stores/watchlistStore.ts` — Add `reorderTicker`, `insertTickerAt`, and `restoreWatchlist`.
4. `[MODIFY]` `src/core/stores/annotationStore.ts` — Add bounded in-memory `undoStack`, `undoLastAction`, and `clearUndoHistory`.
5. `[MODIFY]` `src/core/stores/preferencesStore.ts` — Add `clearTombstone(id)`.
6. `[MODIFY]` `src/core/index.ts` — Re-export new core helpers, types, and constants.
7. `[NEW]` `src/ui/feedback/UndoToast.tsx` — Minimalist auto-dismissing undo toast component.
8. `[MODIFY]` `src/features/chart/overlays/ChartToolbar.tsx` — Add `compactMinimalist`, Eye hide/show toggle, and conditional Undo button.
9. `[MODIFY]` `src/features/chart/overlays/OverlayCanvasCore.tsx` — Add `areAnnotationsHidden` prop suppressing annotation/handle rendering.
10. `[MODIFY]` `src/features/chart/DailySessionSplitView.tsx` — Make ETF Top Holdings rows clickable when `onSelectTicker` is provided.
11. `[MODIFY]` `src/ui/watchlist/WatchlistSidebar.tsx` — Add view-only sort cycle button, `Custom`-mode drag-and-drop reorder, and touch-visible remove button.
12. `[MODIFY]` `src/ui/layout/TopHeaderBarCore.tsx` — Add adaptive two-tier `< lg` header with `mobile-timeframe-strip`, responsive brand wordmark hiding, and `hidden md:block` shortcuts button.
13. `[MODIFY]` `src/ui/shortcuts/KeyboardShortcutsPopover.tsx` — Document `j`/`k`, `h`, and `⌘Z / Ctrl+Z` in minimalist categories.
14. `[MODIFY]` `src/features/workspace/useWorkspaceShortcuts.ts` — Wire `j`, `k`, `h`, and `Cmd/Ctrl+Z` callbacks safely outside editable elements.
15. `[MODIFY]` `index.html` — Update fallback `<title>` to `MarketView`.
16. `[MODIFY]` `src/App.tsx` — Connect tab title sync, `j`/`k` cycling, `h` hide/auto-unhide, `Cmd/Ctrl+Z` annotation undo + tombstone sync, watchlist sort/reorder, and delete UndoToast.
17. `[NEW]` Verification test files listed in Section 5.

---

## 5. Verification & Test Matrix

### 5.1 Unit & Component Tests

| Test File | Mandatory Assertions |
| :--- | :--- |
| `src/core/__tests__/milestone-31-core-ergonomics.test.ts` | 1. `formatWorkspaceDocumentTitle` formats chart quote (`AAPL $224.50 (+1.45%) · MarketView`), negative change, missing quote (`AAPL · MarketView`), `macro` (`Macro · MarketView`), and `news` (`News · MarketView`).<br>2. `sortWatchlistTickers` handles `custom`, `alpha_asc`, and `change_desc` (placing unquoted tickers last while preserving relative order) without mutating the source array.<br>3. `watchlistStore.reorderTicker`, `insertTickerAt`, and `restoreWatchlist` validate via `WatchlistSchema` and persist to `InMemoryStorageRepository`.<br>4. `annotationStore` records `add`, `update`, and `delete` entries, caps stack at `30`, and `undoLastAction()` accurately reverses each operation and reports `restoredId` / `deletedId`.<br>5. `preferencesStore.clearTombstone(id)` removes the tombstone and persists cleanly without affecting other tombstones. |
| `src/features/chart/__tests__/milestone-31-chart-ergonomics.test.tsx` | 1. `ChartToolbar` with `compactMinimalist={true}` renders icon-only buttons, `toggle-annotations-visibility-btn`, muted resting opacity (`opacity-70`), full opacity when active/hidden, and `annotation-undo-btn` only when `canUndo={true}`.<br>2. `OverlayCanvasCore` with `areAnnotationsHidden={true}` hides rendered annotation markup and sets `data-annotations-hidden="true"`, and restores them when `false`.<br>3. `StockDetailSplitPanel` renders clickable `etf-holding-btn-<TICKER>` buttons when `onSelectTicker` is passed and invokes `onSelectTicker` on click. |
| `src/ui/layout/__tests__/milestone-31-responsive-header.test.tsx` | 1. `TopHeaderBarCore` renders `mobile-timeframe-strip` (`lg:hidden`) with `mobile-timeframe-btn-1D`..`1Y`, hides brand wordmark on `< lg` (`hidden lg:inline`), and hides `?` shortcuts button below `md` (`hidden md:block`).<br>2. `UndoToast` renders message + `undo-toast-action-btn`, triggers `onUndo` + `onDismiss` on click, and returns empty markup when `toast === null`.<br>3. `KeyboardShortcutsPopover` in `minimalistMode` lists `j`, `k`, `h`, and `Ctrl+Z`. |
| `src/ui/watchlist/__tests__/milestone-31-watchlist-ordering.test.tsx` | 1. Clicking `watchlist-sort-btn` cycles `custom` → `change_desc` → `alpha_asc` → `custom` and reorders displayed rows without mutating underlying watchlist tickers.<br>2. In `custom` mode, rows are `draggable` and drop events invoke `onReorderTicker(wlId, from, to)`; in sorted modes, `draggable` is disabled.<br>3. Ticker remove button includes `opacity-70 lg:opacity-0 lg:group-hover:opacity-100` for touch accessibility.<br>4. `useWorkspaceShortcuts` dispatches `j` (`+1`), `k` (`-1`), `h`, and `Ctrl+Z` / `Meta+Z` appropriately and ignores them inside `<input>` or non-chart views. |
| `src/test/milestone-31-integration.test.ts` | 1. Verifies `index.html` title is `MarketView` (no stale `Trade Journal`).<br>2. Verifies `src/App.tsx` wires `formatWorkspaceDocumentTitle`, `UndoToast`, `compactMinimalist={true}`, `areAnnotationsHidden`, `clearTombstone`, and retains zero static reachability to dormant non-minimalist UI modules. |

### 5.2 Sign-Off Gate Commands

1. **Strict Typecheck**:
   ```bash
   npm run typecheck
   ```
2. **Full Test Suite & Architecture Boundaries**:
   ```bash
   npm run test
   ```
   Confirm `architecture-boundaries.test.ts`, all Milestone 1–30 tests, and all 5 new Milestone 31 test files pass.
3. **Production Build & Tree-Shake Check**:
   ```bash
   npm run build
   ```
   Confirm `dist/assets/*.js` remains free of dormant non-minimalist UI modules (`price-alerts-popover`, `trade-journal-drawer`, `fib-level-`).
