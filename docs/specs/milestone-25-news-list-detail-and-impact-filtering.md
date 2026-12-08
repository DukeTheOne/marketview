# Milestone 25 — Market News List-to-Detail Flow & High/Medium Impact Filtering

> **Status**: Ready for Execution  
> **Scope**: UX & Headless Filtering Slice — Replaces the Market News split layout with a clean single-line title list that navigates into a full-page story detail view (`← Back to News` top-left + two-step `Escape`), filters out `low`-impact news across all Market News tabs and Individual Stock News, and caps Individual Stock News to the top 3 catalysts with an expandable `Show more` / `Show less` control.

---

## 1. Slice Scope & Architectural Invariants Check

### Goals
1. **Market News Window (`NewsDashboardView` + `NewsStoryInspector`)**:
   - Remove the 2-column master-detail split layout (`lg:grid-cols-[minmax(360px,46%)_1fr]`).
   - **List View (default when `selectedStoryId === null`)**:
     - Retain the top toolbar (title, DEMO badge, 7 topic tabs with filtered counts, sync timestamp, Refresh, Chart) and `NewsBriefStrip`.
     - Render each story as a **clean, full-width single-line row**: Impact badge, news title, source + cluster count (`+N`), relative timestamp, clickable ticker pills (right-aligned, stop propagation to jump straight to chart), and a subtle right chevron. Hide `whyItMatters` and `summary` previews on the list view.
   - **Story Detail Page (when `selectedStoryId !== null`)**:
     - Hop into a full-page detail view that **hides** `NewsBriefStrip` and the topic tabs.
     - Render a slim detail top bar with a prominent **`← Back to News`** button on the **top left** (returning to the active topic tab's list) and the existing `Chart` button on the right.
     - Render `NewsStoryInspector` full-width inside a centered reading column (`max-w-4xl mx-auto w-full`) preserving all existing sections (Impact/Tone/Catalyst/Sector Mover/AI badges, Headline, Why It Matters, Story Snippet, Signal Breakdown, Related Tickers, Coverage Cluster external links).
   - **Two-Step `Escape` Navigation**:
     - Inside `activeViewMode === 'news'`: first `Escape` while viewing a story detail returns to the news list (`setSelectedStoryId(null)`); pressing `Escape` on the news list exits News back to Chart (`onExitNewsView()`).
     - Exiting the News window (via `Chart` button, `n` toggle, ticker click, or `Escape`) resets `selectedStoryId` to `null` so re-opening News always lands on the list view.
2. **Global Low-Impact Filtering**:
   - Filter out `impactTier === 'low'` across **all** Market News tabs (`headline` AND all 6 sector tabs: `macro_policy`, `tech_ai`, `finance`, `healthcare`, `energy`, `consumer_industrial`).
   - Filter out `impactTier === 'low'` by default in the Individual Stock Info Split Panel (`StockNewsSection`).
3. **Individual Stock News (`StockNewsSection`) Top-3 Cap & Fallback**:
   - Keep the existing stock news card presentation and external hyperlink click behavior (`<a href={story.primaryUrl} target="_blank" rel="noopener noreferrer">`).
   - Show only the **top 3** High/Medium stories initially.
   - When more than 3 High/Medium stories exist, render a compact **`... Show more (N more)`** button that expands all remaining High/Medium stories (with a **`Show less`** button to collapse back to 3). Expansion state auto-resets to collapsed whenever the active `ticker` changes.
   - When 0 High/Medium stories exist for a ticker that still has Low-impact stories, render a clean empty state (`"No high or medium impact news for <TICKER> right now."`) with a subtle optional link (`"Show N low-impact headline(s)"`) to reveal them on demand (also resetting when switching tickers).

### Architectural Invariants Check
- [x] **Strict Headless Core (`src/core/`)**: Zero imports from `src/ui/**`, `src/features/**`, `react-dom`, `lightweight-charts`, or browser DOM globals. All filtering, ranking, and collapsed-window selection logic lives in pure TypeScript functions in `src/core/stores/newsStore.ts` (re-exported via `src/core/index.ts`).
- [x] **Market Data & News Adapter Pattern**: Zero direct `fetch()` calls from UI/features. Existing `NewsDataProvider` -> `ResilientNewsDataProvider` -> `CachedNewsDataProvider` pipeline and Zod schemas in `src/core/schemas/news.ts` remain untouched and backward-compatible.
- [x] **Logical Chart Coordinates (`ChartOverlayPlugin`)**: N/A — this slice does not add or modify chart overlays or coordinate persistence.
- [x] **Storage Repository**: N/A — expansion state (`isExpanded`, `showLowImpactFallback`) and active story detail navigation (`selectedStoryId`) are strictly ephemeral UI/session state and are never persisted to `StorageRepository`, `UserPreferencesSchema`, or Cloud Sync.

---

## 2. Headless Core Contracts (`src/core/`)

### 2.1 Schemas (`src/core/schemas/news.ts`)
No breaking schema changes are required. Existing `NewsStory`, `NewsImpactTier` (`'high' | 'medium' | 'low'`), `NewsTabId`, `MarketNewsSnapshot`, and `TickerNewsSnapshot` contracts remain intact.

### 2.2 Pure Selectors & Store Contracts (`src/core/stores/newsStore.ts`)

#### A. Updated `selectStoriesForNewsTab`
Exclude both `placementScope === 'stock_only'` AND `impactTier === 'low'` for **every** tab (both `'headline'` and sector tabs):

```ts
export function selectStoriesForNewsTab(
  stories: readonly NewsStory[],
  tab: NewsTabId
): NewsStory[] {
  const highMediumMarketEligible = stories.filter(
    (story) =>
      story.placementScope !== 'stock_only' && story.impactTier !== 'low'
  );

  if (tab === 'headline') {
    const ranked = sortStoriesByRank(highMediumMarketEligible);
    const highItems = ranked.filter((story) => story.impactTier === 'high');
    if (highItems.length >= HEADLINE_MAX_ITEMS) {
      return highItems;
    }
    return ranked.slice(0, HEADLINE_MAX_ITEMS);
  }

  return sortStoriesByRank(
    highMediumMarketEligible.filter((story) => story.sectors.includes(tab))
  );
}
```

#### B. New Pure Selector: `selectTickerNewsForDisplay`
Add and export the following pure selector and types in `src/core/stores/newsStore.ts` (automatically re-exported via `export * from './stores/newsStore'` in `src/core/index.ts`):

```ts
export const DEFAULT_TICKER_NEWS_COLLAPSED_LIMIT = 3;

export interface TickerNewsDisplayOptions {
  /** Maximum stories shown when collapsed (defaults to 3) */
  maxCollapsedCount?: number;
  /** When true, returns all eligible stories instead of slicing to maxCollapsedCount */
  isExpanded?: boolean;
  /**
   * When true AND zero High/Medium stories exist, reveals Low-impact stories
   * (still respecting maxCollapsedCount / isExpanded).
   */
  includeLowImpactFallback?: boolean;
}

export interface TickerNewsDisplaySelection {
  /** Final list of stories to render right now */
  visibleStories: NewsStory[];
  /** All High & Medium impact stories (ranked) */
  highMediumStories: NewsStory[];
  /** All filtered-out Low impact stories (ranked) */
  lowImpactStories: NewsStory[];
  /** Total stories in the active pool before collapsed slicing */
  activePoolCount: number;
  /** Number of remaining stories hidden behind "Show more" */
  hiddenCount: number;
  /** True when activePoolCount > maxCollapsedCount */
  canExpand: boolean;
  /** True when highMediumStories.length === 0 && lowImpactStories.length > 0 */
  hasLowImpactFallback: boolean;
  /** True when currently displaying the opt-in Low-impact fallback list */
  isShowingLowImpactFallback: boolean;
}

export function selectTickerNewsForDisplay(
  stories: readonly NewsStory[],
  options: TickerNewsDisplayOptions = {}
): TickerNewsDisplaySelection
```

**Deterministic Rules for `selectTickerNewsForDisplay`**:
1. Partition `sortStoriesByRank(stories)` into:
   - `highMediumStories`: `story.impactTier !== 'low'`
   - `lowImpactStories`: `story.impactTier === 'low'`
2. Normalize `limit = Math.max(1, options.maxCollapsedCount ?? DEFAULT_TICKER_NEWS_COLLAPSED_LIMIT)`.
3. Determine `isShowingLowImpactFallback = highMediumStories.length === 0 && lowImpactStories.length > 0 && Boolean(options.includeLowImpactFallback)`.
4. Determine `activePool = isShowingLowImpactFallback ? lowImpactStories : highMediumStories`.
5. Compute:
   - `activePoolCount = activePool.length`
   - `canExpand = activePoolCount > limit`
   - `visibleStories = options.isExpanded ? activePool : activePool.slice(0, limit)`
   - `hiddenCount = Math.max(0, activePoolCount - visibleStories.length)`
   - `hasLowImpactFallback = highMediumStories.length === 0 && lowImpactStories.length > 0`

#### C. Updated `selectedStoryId` Lifecycle in `createNewsStore`
Because the Market News window is now a **List -> Detail** flow instead of a persistent split inspector:
1. Initial state: `selectedStoryId: null` (lands on List View).
2. `loadMarketNews`:
   - If `currentState.selectedStoryId !== null` AND `visibleForTab.some((s) => s.id === currentState.selectedStoryId)`, keep `currentState.selectedStoryId` (so refreshing while reading an open story keeps it open if still present).
   - Otherwise set `selectedStoryId: null` (do **NOT** auto-select `visibleForTab[0]`).
3. `setSelectedTab(tab)`:
   - Always resets `selectedStoryId: null` alongside `selectedTab: tab`.
4. `setSelectedStoryId(id: string | null)`:
   - Unchanged: sets `selectedStoryId: id`.

---

## 3. UI Layer (`src/features/` & `src/App.tsx`)

### 3.1 Component Tree

```text
App.tsx
├── useWorkspaceShortcuts (Escape: step back from story detail -> news list -> chart)
├── NewsDashboardView (when activeViewMode === 'news')
│   ├── [Detail Mode: activeStory !== null]
│   │   ├── Detail Header Bar
│   │   │   ├── Left: "← Back to News" button (data-testid="news-detail-back-btn") + active tab context label
│   │   │   └── Right: "Chart" button (data-testid="news-back-to-chart-btn")
│   │   └── Centered Reading Container (max-w-4xl mx-auto w-full)
│   │       └── NewsStoryInspector (full-page story detail, all existing sections preserved)
│   └── [List Mode: activeStory === null]
│       ├── Slim Unified Top Toolbar (Title, DEMO badge, 7 Topic Tabs w/ filtered counts, Synced, Refresh, Chart)
│       ├── Market Error Banner (if marketError)
│       ├── NewsBriefStrip (top market brief + AI Config trigger)
│       ├── Full-Width Single-Line Story List (data-testid="news-story-feed")
│       │   └── Compact Story Row (data-testid="news-story-card-${story.id}")
│       │       ├── Left: Impact badge + Title (single-line truncated on sm+, crisp hover highlight)
│       │       └── Right: Source (+N cluster count) · Relative time + Clickable Ticker Pills (up to 3, stopPropagation) + ChevronRight
│       └── NewsAiSettingsModal
└── StockDetailSplitPanel
    └── StockNewsSection
        ├── Header (Newspaper icon, "News & Catalysts", filtered count badge, DEMO badge, AI Brief button, Refresh)
        ├── Stock AI Brief Card (if snapshot.aiBrief)
        ├── Error / Loading / Empty States
        │   ├── Empty raw stories (data-testid="stock-news-empty")
        │   └── Filtered-out empty state (data-testid="stock-news-filtered-empty")
        │       └── "Show N low-impact headline(s)" button (data-testid="stock-news-show-low-impact-btn")
        ├── Story Card List (existing hyperlink card layout preserved; top 3 when collapsed)
        │   └── Optional Low-Impact Banner + "Hide low-impact" button (data-testid="stock-news-hide-low-impact-btn") when fallback is active
        └── Footer Expand/Collapse Control (when selection.canExpand)
            ├── Collapsed: "... Show more (N more)" button (data-testid="stock-news-show-more-btn")
            └── Expanded: "Show less" button (data-testid="stock-news-show-less-btn")
```

### 3.2 `NewsDashboardView` Details (`src/features/news/NewsDashboardView.tsx`)
- **Active Story Resolution**:
  ```ts
  const activeStory = useMemo(() => {
    if (!selectedStoryId) return null;
    return visibleStories.find((s) => s.id === selectedStoryId) ?? null;
  }, [visibleStories, selectedStoryId]);
  ```
  - Notice: if `selectedStoryId` is `null` or no longer in `visibleStories`, `activeStory` is `null` and the component renders **List Mode**.
- **Detail Mode (`activeStory !== null`)**:
  - Top bar (`data-testid="news-detail-header"`) has:
    - Top-left button (`data-testid="news-detail-back-btn"`): `<ArrowLeft />` + `Back to News` (plus optional muted active tab name, e.g. `· Headline`), calling `newsStore.getState().setSelectedStoryId(null)`.
    - Top-right button (`data-testid="news-back-to-chart-btn"`): `<ArrowLeft />` + `Chart`, calling `onBackToChart()`.
  - Body (`data-testid="news-detail-page"`): scrollable container (`flex-1 min-h-0 overflow-y-auto p-3 sm:p-5`) wrapping `<div className="mx-auto w-full max-w-4xl">` containing `<NewsStoryInspector story={activeStory} onSelectTicker={onSelectTicker} />`.
  - `NewsBriefStrip` and Topic Tabs are **not rendered** in Detail Mode.
- **List Mode (`activeStory === null`)**:
  - Top toolbar and `NewsBriefStrip` remain at the top.
  - Below `NewsBriefStrip`, render a single full-width scrollable container (`data-testid="news-story-feed"`) divided by subtle row borders (`divide-y divide-slate-800/70 rounded-xl border border-slate-800/80 bg-slate-900/40`), rather than heavy multi-line cards.
  - Each row (`data-testid={`news-story-card-${story.id}`}`, `role="button"`, `tabIndex={0}`):
    - Single horizontal flex row (`flex items-center justify-between gap-3 px-3.5 py-2.5 text-left transition hover:bg-slate-800/50 cursor-pointer`):
      - **Left group (`flex min-w-0 flex-1 items-center gap-2.5`)**:
        - Impact badge (`High` / `Medium`, `shrink-0`)
        - Headline (`<span className="truncate text-xs font-semibold text-slate-100 sm:text-[13px]">{story.title}</span>`, with `title={story.title}` for full hover tooltip on long headlines)
      - **Right group (`flex shrink-0 items-center gap-2`)**:
        - Clickable ticker pills (`story.relatedTickers.slice(0, 3)`, hidden on very narrow screens or cleanly wrapped, `data-testid={`news-card-ticker-${sym}`}`, `e.stopPropagation()` -> `onSelectTicker(sym)`)
        - Source + cluster count + relative time (`font-mono text-[10px] text-slate-400 whitespace-nowrap`)
        - Subtle `<ChevronRight className="h-3.5 w-3.5 text-slate-500" />`
    - Clicking the row or pressing `Enter` / `Space` calls `newsStore.getState().setSelectedStoryId(story.id)`.
    - Do **NOT** render `whyItMatters`, `summary`, `catalyst`, `tone`, or `Sector Mover` clutter inside the single-line list row; those live cleanly on the Story Detail Page (`NewsStoryInspector`).

### 3.3 `NewsStoryInspector` Details (`src/features/news/NewsStoryInspector.tsx`)
- Preserves all existing sections (`Why It Matters`, `Story Snippet`, `Signal Breakdown`, `Related Tickers`, `Coverage Cluster`, and all metadata badges including `Sector Mover`, `AI Enriched`, `Impact · Score`, `Tone`, `Catalyst`, `DEMO`).
- Since it now sits inside the centered full-page scrolling container in Detail Mode, ensure its outer `<section>` works cleanly without double scrollbars (remove restrictive `flex-1 min-h-0 overflow-y-auto` or keep it clean inside the parent scroll wrapper so the entire detail page scrolls smoothly as one document).

### 3.4 `StockNewsSection` Details (`src/features/news/StockNewsSection.tsx`)
- Track per-ticker UI expansion state cleanly without stale carry-over when switching symbols:
  ```ts
  const [expandedTicker, setExpandedTicker] = useState<string | null>(null);
  const [lowImpactFallbackTicker, setLowImpactFallbackTicker] = useState<string | null>(null);

  const isExpanded = expandedTicker === normalizedTicker;
  const includeLowImpactFallback = lowImpactFallbackTicker === normalizedTicker;
  ```
  - **Why this pattern is superior to `useEffect` reset**: Because `isExpanded` is derived directly from `expandedTicker === normalizedTicker`, switching from `NVDA` to `AAPL` resets both `isExpanded` and `includeLowImpactFallback` to `false` **synchronously on the exact same render**, with zero flash, zero extra effect pass, and full SSR/test determinism.
- Compute display selection via headless core selector:
  ```ts
  const selection = selectTickerNewsForDisplay(stories, {
    maxCollapsedCount: DEFAULT_TICKER_NEWS_COLLAPSED_LIMIT,
    isExpanded,
    includeLowImpactFallback,
  });
  ```
- **Header count badge**:
  - When `selection.activePoolCount > 0`, show `{selection.activePoolCount}` (or `{selection.highMediumStories.length}` when not in low-impact fallback).
- **Empty / Filtered-Empty Rendering**:
  - If `stories.length === 0`: render existing `data-testid="stock-news-empty"`.
  - Else if `selection.visibleStories.length === 0 && selection.hasLowImpactFallback`:
    - Render `data-testid="stock-news-filtered-empty"` with message `"No high or medium impact news for {normalizedTicker} right now."` and button `data-testid="stock-news-show-low-impact-btn"` labeled `Show {selection.lowImpactStories.length} low-impact {selection.lowImpactStories.length === 1 ? 'headline' : 'headlines'}` -> `setLowImpactFallbackTicker(normalizedTicker)`.
- **Low-Impact Fallback Indicator**:
  - If `selection.isShowingLowImpactFallback`, show a subtle top strip with label `Showing low-impact headlines` and button `data-testid="stock-news-hide-low-impact-btn"` (`Hide`) -> `setLowImpactFallbackTicker(null); setExpandedTicker(null);`.
- **Story Cards**:
  - Render `selection.visibleStories.map(...)` using the **exact same card structure and external hyperlink click behavior** (`<a href={story.primaryUrl} target="_blank" rel="noopener noreferrer">`).
- **Expand / Collapse Footer**:
  - When `selection.canExpand`:
    - If `!isExpanded`: render full-width subtle button `data-testid="stock-news-show-more-btn"` showing `··· Show more ({selection.hiddenCount} more)` -> `setExpandedTicker(normalizedTicker)`.
    - If `isExpanded`: render full-width subtle button `data-testid="stock-news-show-less-btn"` showing `Show less` -> `setExpandedTicker(null)`.

### 3.5 Two-Step `Escape` & View Reset Wiring (`src/App.tsx` & `src/features/workspace/useWorkspaceShortcuts.ts`)
- In `src/App.tsx`:
  - **`handleExitNewsView`**: Reset `newsStore.getState().setSelectedStoryId(null)` and return to `lastChartViewModeRef.current`.
  - **`handleEscapeInNewsView`** (or directly inside `handleExitNewsView`? Keep explicit separation!):
    - Keep `handleExitNewsView` for explicit "Back to Chart" buttons (`TopHeaderBar` ticker button, `NewsDashboardView` Chart button), which always resets `selectedStoryId(null)` and exits to chart.
    - For `useWorkspaceShortcuts`'s `onExitNewsView` (triggered by `Escape`):
      ```ts
      const handleEscapeNewsView = useCallback(() => {
        if (newsStore.getState().selectedStoryId !== null) {
          newsStore.getState().setSelectedStoryId(null);
          return;
        }
        handleExitNewsView();
      }, [newsStore, handleExitNewsView]);
      ```
    - Pass `onExitNewsView: handleEscapeNewsView` to `useWorkspaceShortcuts`!
    - Look how clean that is: `useWorkspaceShortcuts.ts` doesn't even need a new prop or dependency on `newsStore`, preserving its clean signature and existing unit tests!
  - Also reset `newsStore.getState().setSelectedStoryId(null)` inside `handleToggleNewsView` (when toggling out of `'news'`) and `handleSelectTickerFromNews` (when jumping to a ticker chart from News).

---

## 4. Ordered File Manifest

Execute strictly in bottom-up dependency order (Core -> UI -> App Integration -> Tests):

1. **`[MODIFY]` `src/core/stores/newsStore.ts`**
   - Update `selectStoriesForNewsTab` to exclude `impactTier === 'low'` across all tabs (both `headline` and all sector tabs).
   - Add and export `DEFAULT_TICKER_NEWS_COLLAPSED_LIMIT`, `TickerNewsDisplayOptions`, `TickerNewsDisplaySelection`, and `selectTickerNewsForDisplay`.
   - Update `loadMarketNews` and `setSelectedTab` so `selectedStoryId` defaults to `null` (list view) instead of auto-selecting `visible[0]`.
2. **`[MODIFY]` `src/features/news/NewsStoryInspector.tsx`**
   - Adjust outer container scroll classes so it renders cleanly inside the full-page centered detail view without nested scroll traps.
3. **`[MODIFY]` `src/features/news/NewsDashboardView.tsx`**
   - Replace the 2-column split grid with List Mode (`activeStory === null`) vs. Full-Page Detail Mode (`activeStory !== null`).
   - Implement clean single-line news title rows in List Mode (Impact badge, truncated title, source/time, clickable ticker pills, chevron).
   - Implement Detail Mode top bar with top-left `← Back to News` button (`news-detail-back-btn`), hiding `NewsBriefStrip` and topic tabs, and centering `NewsStoryInspector` in `max-w-4xl mx-auto`.
4. **`[MODIFY]` `src/features/news/StockNewsSection.tsx`**
   - Wire `selectTickerNewsForDisplay` with default cap of 3 High/Medium stories.
   - Add ticker-keyed ephemeral `expandedTicker` and `lowImpactFallbackTicker` states (auto-resetting on ticker change).
   - Render `... Show more (N more)` / `Show less` controls and the filtered-empty state with optional `"Show N low-impact headline(s)"` reveal link.
   - Keep existing stock news card layout and external hyperlink click behavior untouched.
5. **`[MODIFY]` `src/App.tsx`**
   - Wire two-step `Escape` (`handleEscapeNewsView`: story detail -> news list -> chart).
   - Reset `newsStore.getState().setSelectedStoryId(null)` whenever exiting the `'news'` view mode.
6. **`[MODIFY]` `src/core/__tests__/news-core.test.ts`**
   - Add unit tests for Milestone 25 core selectors and store navigation semantics.
7. **`[MODIFY]` `src/features/news/__tests__/news-ui.test.tsx`**
   - Update Milestone 24 UI assertions for the new list-to-detail layout (no split inspector on list view; inspector appears when `selectedStoryId` is set with top-left `Back to News` button) and add Milestone 25 UI tests for single-line rows, detail page chrome, individual stock Low-impact filtering, top-3 cap + Show more, and low-impact fallback reveal.

---

## 5. Verification & Test Matrix

### 5.1 Headless Core Unit Tests (`src/core/__tests__/news-core.test.ts`)
1. **`selectStoriesForNewsTab` filters out `low`-impact stories on ALL tabs**:
   - Given a mix of `high`, `medium`, and `low` stories tagged with `tech_ai` and `macro_policy`, verify neither `'headline'` nor `'tech_ai'` nor `'macro_policy'` includes any `impactTier === 'low'` story.
2. **`createNewsStore` List-First Navigation State**:
   - After `loadMarketNews()`, `selectedStoryId` is `null` (lands on list view).
   - After `setSelectedStoryId(story.id)` and calling `setSelectedTab('tech_ai')`, `selectedStoryId` resets to `null`.
   - After `setSelectedStoryId(validId)` and calling `refreshMarketNews()` where `validId` still exists in the active tab, `selectedStoryId` is preserved; if `validId` disappears, `selectedStoryId` resets to `null`.
3. **`selectTickerNewsForDisplay` Top-3 Cap, Expansion & Low-Impact Fallback**:
   - Given 5 High/Medium stories + 2 Low stories:
     - Default (`isExpanded: false`): returns 3 `visibleStories` (ranked highest first), `highMediumStories.length === 5`, `lowImpactStories.length === 2`, `hiddenCount === 2`, `canExpand === true`, `hasLowImpactFallback === false`.
     - Expanded (`isExpanded: true`): returns all 5 High/Medium `visibleStories`, `hiddenCount === 0`, still excludes the 2 Low stories.
   - Given 0 High/Medium stories + 4 Low stories:
     - Default (`includeLowImpactFallback: false`): `visibleStories.length === 0`, `hasLowImpactFallback === true`, `isShowingLowImpactFallback === false`.
     - Fallback enabled (`includeLowImpactFallback: true`, `isExpanded: false`): returns top 3 Low stories, `isShowingLowImpactFallback === true`, `canExpand === true`, `hiddenCount === 1`.
     - Fallback enabled + expanded: returns all 4 Low stories, `hiddenCount === 0`.
   - Given 0 total stories: `visibleStories.length === 0`, `hasLowImpactFallback === false`, `canExpand === false`.

### 5.2 Feature UI Tests (`src/features/news/__tests__/news-ui.test.tsx`)
1. **Market News List Mode (`selectedStoryId === null`)**:
   - Renders `news-brief-strip`, all 7 topic tabs, and `news-story-feed` with single-line rows (`news-story-card-*`).
   - Does **NOT** render `news-story-inspector` or `news-detail-back-btn` while on the list view.
   - Does **NOT** render `whyItMatters` text in the list view rows.
   - Does **NOT** render any `low`-impact story in sector tabs (e.g., `tech_ai`).
2. **Market News Detail Mode (`selectedStoryId !== null`)**:
   - Setting `store.getState().setSelectedStoryId(firstStory.id)` renders `news-detail-header`, `news-detail-back-btn` (`Back to News`), and `news-story-inspector` (containing `Why It Matters`, `Signal Breakdown`, `Coverage Cluster`).
   - Hides `news-brief-strip`, `news-tab-headline`, and `news-story-feed`.
3. **Individual Stock News (`StockNewsSection`) Top-3 Cap & Low-Impact Filtering**:
   - With 5 High/Medium + 2 Low stories: renders exactly 3 `<article data-testid="stock-news-story-...">` elements initially, excludes Low stories, renders `data-testid="stock-news-show-more-btn"` with `2 more`, preserves external `<a target="_blank" rel="noopener noreferrer">` links.
   - With 0 High/Medium + 2 Low stories: renders `data-testid="stock-news-filtered-empty"` and `data-testid="stock-news-show-low-impact-btn"` (`Show 2 low-impact headlines`), and renders 0 story cards by default.

### 5.3 Mandatory Sign-Off Commands
```bash
npm run typecheck
npm run test
```
Both commands MUST pass with zero TypeScript errors and zero failing tests across the entire suite (including `architecture-boundaries.test.ts` and `mobile-portability.test.ts`).
