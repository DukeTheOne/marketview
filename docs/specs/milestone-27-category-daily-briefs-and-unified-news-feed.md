# Milestone 27 — Per-Category 24h Daily Briefs & Unified 48h News Feed

> **Status**: Ready for Execution  
> **Scope**: Market News Window Redesign — Replaces the static global 3-headline-copy Market Brief with a per-category **2–3 sentence narrative "Today's Brief"** strictly scoped to the rolling last **24 hours** (single batched LLM curation call with synthesized deterministic narrative fallback + explicit quiet-day state), removes the artificial **"Top Catalysts" vs. "Other Notable Stories"** split in favor of a single unified single-line ranked feed, and caps Market News feed items (and tab counts) to **48 hours** of freshness.

---

## 1. Slice Scope & Architectural Invariants Check

### Goals
1. **Per-Category 24-Hour Narrative Brief (`CategoryNewsBrief` & `MarketNewsBriefsByTab`)**:
   - Every tab in `NEWS_TAB_CATALOG` (`headline`, `macro_policy`, `tech_ai`, `finance`, `healthcare`, `energy`, `consumer_industrial`) receives its own distinct daily brief (`briefsByTab[selectedTab]`) rather than sharing one global brief.
   - **Narrative Format (2–3 sentences)**: Replace the 3-column bullet grid (which previously copied the top 3 headlines verbatim in deterministic mode) with a cohesive 2–3 sentence narrative paragraph synthesizing today's themes, key catalysts, tone, and active tickers/sectors for the active tab.
   - **Strict Rolling 24-Hour Scope (`DEFAULT_BRIEF_LOOKBACK_SEC = 86_400`)**: Only actionable market-eligible stories published within the last 24 hours contribute to a category's daily brief.
   - **Explicit Quiet-Day State**: When a category has `0` eligible stories within the last 24 hours, render `overallTone: 'Quiet'` and the concise message `"Quiet day in <Category> — no major catalysts in the last 24h."` without falling back to older articles.
2. **Single Batched LLM Curation + Synthesized Deterministic Narrative Fallback**:
   - **Batched LLM Mode**: Extend `/api/news/curate` (`mode: 'market'`) so a single LLM request curates stories AND returns per-tab 2–3 sentence narrative briefs for `headline` plus every populated 24h sector tab (`activeTabs24h`), ensuring instant tab switching and zero extra API calls on tab clicks.
   - **Sector-Balanced Candidate Selection**: Update `ProxyNewsProvider.getMarketNews()` to select up to 36 sector-balanced candidates (top global stories + top stories per populated sector, each tagged with `isWithin24h: boolean`) so smaller sectors like Healthcare or Energy are never starved out of the global top-25 slice.
   - **Synthesized Deterministic Narrative**: Replace `buildMarketNewsBrief()` with `buildCategoryNewsBrief()` and `buildMarketNewsBriefsByTab()` in `src/core/analytics/newsScoring.ts` so offline/demo/non-LLM mode produces real 2–3 sentence analytical prose (covering tone, dominant catalysts, leading tickers/sectors, and multi-source corroboration) instead of copying headlines verbatim.
3. **Unified Single-Line News Feed & 48-Hour Freshness Cap**:
   - **Remove "Top Catalysts" vs. "Other Notable Stories" Split**: Eliminate `spotlightStories` vs. `compactStories` partitioning and `MAX_MARKET_SPOTLIGHT_STORIES = 3` so stories with the same impact badge are never arbitrarily split across sections and quiet tabs never render inconsistently.
   - **Uniform Single-Line Rows**: Render all visible stories in one clean bordered container (`data-testid="news-unified-list"`), where every row displays the exact same scannable single-line anatomy: Impact badge (with `signalTrace` hover tooltip) · Catalyst pill · Truncated headline · Up to 3 clickable ticker pills · Primary source (`+N` cluster count) · Relative timestamp · Chevron (`>`). Clicking any row opens `NewsStoryInspector` with `whyItMatters`, summary, signal breakdown, and source links.
   - **48-Hour Freshness Cap (`DEFAULT_FEED_MAX_AGE_SEC = 172_800`)**: Filter Market News tab lists and tab header counts to actionable stories published within the last 48 hours (relative to `marketFetchedAt`), keeping the existing importance-then-recency ranking and 10-row collapsed cap with `"··· Show more (N more)"` / `"Show less"`.
   - **Out of Scope**: `StockNewsSection` and `StockEarningsStrip` (individual ticker Split Panel) remain unchanged.

### Architectural Invariants Check
- [x] **Strict Headless Core (`src/core/`)**: Zero imports from `src/ui/**`, `src/features/**`, `react`, `react-dom`, `lightweight-charts`, or browser DOM globals (`window`, `document`, `localStorage`, `HTMLElement` — do not use `window` or `document` even as standalone local variable identifiers in `src/core/**` per `src/core/__tests__/architecture-boundaries.test.ts`).
- [x] **Market & News Data Adapter Pattern**: Zero direct `fetch()` calls in `src/ui/**` or `src/features/**`. All market news feeds and batched LLM curation flow strictly through `NewsDataProvider` (`ProxyNewsProvider` -> `ResilientNewsDataProvider` -> `CachedNewsDataProvider`).
- [x] **Zod Boundary Validation**: All new brief schemas (`CategoryNewsBriefSchema`, `MarketNewsBriefsByTabSchema`, `LlmCategoryBriefPatchSchema`, `LlmBriefsByTabPatchSchema`) are defined in `src/core/schemas/news.ts` and validated at provider boundaries.
- [x] **Logical Chart Coordinates (`ChartOverlayPlugin`)**: Untouched — no chart annotations or pixel coordinates are modified.
- [x] **Storage Repository**: News briefs and ephemeral feed expansion state remain runtime session state and are never persisted to `IndexedDBStorageRepository` or Cloud Sync.

---

## 2. Headless Core & Proxy Contracts (`src/core/` & `api/`)

### 2.1 Zod Schemas (`src/core/schemas/news.ts`)

Note: MarketView uses `zod@^3.24.2` (`z.object` explicit tab keys are used for strict `noUncheckedIndexedAccess` safety).

#### A. Per-Category Daily Brief Schemas
Replace `MarketNewsBriefSchema` with `NewsBriefToneSchema`, `CategoryNewsBriefSchema`, and `MarketNewsBriefsByTabSchema`:

```ts
export const NewsBriefToneSchema = z.enum([
  'Risk-On',
  'Cautious',
  'Risk-Off',
  'Mixed',
  'Quiet',
]);
export type NewsBriefTone = z.infer<typeof NewsBriefToneSchema>;

/**
 * Per-category top-of-window daily brief strictly scoped to the rolling last 24 hours.
 */
export const CategoryNewsBriefSchema = z.object({
  tabId: NewsTabIdSchema,
  overallTone: NewsBriefToneSchema,
  /** Cohesive 2-3 sentence narrative summary for this category over the last 24h */
  summary: z.string().min(1),
  /** Count of actionable market-eligible stories published in the last 24h for this tab */
  storyCount24h: z.number().int().min(0),
  /** True when storyCount24h === 0 */
  isQuiet: z.boolean().default(false),
  curationMode: NewsCurationModeSchema,
  modelLabel: z.string().nullable().default(null),
  updatedAt: z.number().int().positive(),
});
export type CategoryNewsBrief = z.infer<typeof CategoryNewsBriefSchema>;

export const MarketNewsBriefsByTabSchema = z.object({
  headline: CategoryNewsBriefSchema,
  macro_policy: CategoryNewsBriefSchema,
  tech_ai: CategoryNewsBriefSchema,
  finance: CategoryNewsBriefSchema,
  healthcare: CategoryNewsBriefSchema,
  energy: CategoryNewsBriefSchema,
  consumer_industrial: CategoryNewsBriefSchema,
});
export type MarketNewsBriefsByTab = z.infer<typeof MarketNewsBriefsByTabSchema>;
```

#### B. Updated `MarketNewsSnapshotSchema`
Replace `brief: MarketNewsBriefSchema` with `briefsByTab: MarketNewsBriefsByTabSchema`:

```ts
export const MarketNewsSnapshotSchema = z.object({
  stories: z.array(NewsStorySchema),
  briefsByTab: MarketNewsBriefsByTabSchema,
  fetchedAt: z.number().int().positive(),
  isEstimated: z.boolean().default(false),
  providerId: z.string().min(1),
  /** Optional non-fatal notice (e.g., LLM fell back to deterministic mode) */
  curationNotice: z.string().nullable().default(null),
});
export type MarketNewsSnapshot = z.infer<typeof MarketNewsSnapshotSchema>;
```

#### C. Updated Stage-2 LLM Response Contract (`LlmMarketCurationResponseSchema`)
Update `LlmMarketCurationResponseSchema` to carry per-tab narrative briefs (`briefs`) for all populated 24h tabs in a single response:

```ts
export const LlmCategoryBriefPatchSchema = z.object({
  overallTone: z.enum(['Risk-On', 'Cautious', 'Risk-Off', 'Mixed']),
  summary: z.string().min(1).max(600),
});
export type LlmCategoryBriefPatch = z.infer<typeof LlmCategoryBriefPatchSchema>;

export const LlmBriefsByTabPatchSchema = z.object({
  headline: LlmCategoryBriefPatchSchema.optional(),
  macro_policy: LlmCategoryBriefPatchSchema.optional(),
  tech_ai: LlmCategoryBriefPatchSchema.optional(),
  finance: LlmCategoryBriefPatchSchema.optional(),
  healthcare: LlmCategoryBriefPatchSchema.optional(),
  energy: LlmCategoryBriefPatchSchema.optional(),
  consumer_industrial: LlmCategoryBriefPatchSchema.optional(),
});
export type LlmBriefsByTabPatch = z.infer<typeof LlmBriefsByTabPatchSchema>;

export const LlmMarketCurationResponseSchema = z.object({
  provider: LlmProviderKindSchema,
  model: z.string().min(1),
  briefs: LlmBriefsByTabPatchSchema,
  stories: z.array(LlmCuratedStoryPatchSchema),
});
export type LlmMarketCurationResponse = z.infer<
  typeof LlmMarketCurationResponseSchema
>;
```

---

### 2.2 Pure Core Analytics & Brief Synthesis (`src/core/analytics/newsScoring.ts`)

#### A. Time-Horizon Constants & Tab Eligibility Helper
Export canonical lookback constants (avoiding the word `window` in identifiers):

```ts
export const DEFAULT_BRIEF_LOOKBACK_SEC = 24 * 3600; // 86,400s (strict 24h daily brief)
export const DEFAULT_FEED_MAX_AGE_SEC = 48 * 3600;   // 172,800s (48h Market News feed cap)
```

Add a pure helper to select eligible stories for a tab within a given lookback horizon:

```ts
export function filterMarketStoriesForTabWithinLookback(
  stories: readonly NewsStory[],
  tab: NewsTabId,
  nowSec: number,
  lookbackSec: number = DEFAULT_BRIEF_LOOKBACK_SEC
): NewsStory[]
```
- Filters to `story.placementScope !== 'stock_only'` AND `isActionableImpactTier(story.impactTier)` AND `story.publishedAt >= nowSec - lookbackSec`.
- For `tab === 'headline'`: returns all matching stories sorted by `importanceScore` desc, then `publishedAt` desc.
- For any sector tab: filters `story.sectors.includes(tab)`, sorted by `importanceScore` desc, then `publishedAt` desc.

#### B. Synthesized Deterministic Narrative Builder (`buildCategoryNewsBrief` & `buildMarketNewsBriefsByTab`)
Replace `buildMarketNewsBrief()` with per-tab synthesis functions that **never copy individual headlines verbatim**:

```ts
export function formatQuietCategorySummary(tabId: NewsTabId): string
// Returns: `Quiet day in ${TAB_LABELS[tabId]} — no major catalysts in the last 24h.`

export function buildCategoryNewsBrief(
  stories: readonly NewsStory[],
  tabId: NewsTabId,
  options?: {
    nowSec?: number;
    lookbackSec?: number;
    isEstimated?: boolean;
  }
): CategoryNewsBrief

export function buildMarketNewsBriefsByTab(
  stories: readonly NewsStory[],
  options?: {
    nowSec?: number;
    lookbackSec?: number;
    isEstimated?: boolean;
  }
): MarketNewsBriefsByTab
```

**Deterministic Narrative Synthesis Rules** (2–3 concise sentences when `storyCount24h > 0`):
1. **Quiet Tab (`storyCount24h === 0`)**:
   - `overallTone: 'Quiet'`, `isQuiet: true`, `storyCount24h: 0`
   - `summary: formatQuietCategorySummary(tabId)`
   - `curationMode: isEstimated ? 'demo' : 'deterministic'`, `modelLabel: null`.
2. **Populated Tab (`storyCount24h > 0`)**:
   - Compute `overallTone` (`'Risk-On' | 'Cautious' | 'Risk-Off' | 'Mixed'`) strictly from the tab's 24h stories (up to top 10).
   - **Sentence 1 (Scope, Tone & Dominant Catalysts)**: Summarize the tab's 24h posture, story volume, and top 1–2 catalyst categories (e.g., for `headline`: `"Broad market coverage over the last 24 hours leans cautious across 6 catalysts, led by central bank and deal/M&A developments."`; for `healthcare`: `"Healthcare coverage over the last 24 hours skews bullish across 2 catalysts, centered on regulatory developments."`).
   - **Sentence 2 (Active Sectors / Tickers & Themes)**:
     - For `headline`: list top 2–3 active sectors plus up to 3 most-referenced tickers (e.g., `"Activity spans Macro & Policy, Tech & AI, and Finance, with key focus on NVDA, GOOG, and JPM."`).
     - For a sector tab: list up to 3 active tickers if present (e.g., `"Key corporate focus centers on LLY and UNH."`) or summarize dominant sub-themes derived from non-stopword frequent catalyst/topic tokens (never repeating any full `story.title`).
   - **Sentence 3 (Intensity & Corroboration)**: Summarize high-impact/corroborated signal density (e.g., `"Two critical or high-impact stories drew multi-outlet corroboration, pointing to elevated near-term sensitivity."` or `"Coverage remains driven by single-outlet updates with moderate sector read-through."`).
   - **Strict Anti-Copy Guarantee**: `summary` MUST NEVER equal or contain a verbatim `story.title` concatenated with `(${story.primarySource})`.

#### C. Sector-Balanced LLM Candidate Selection (`selectLlmCurationCandidates`)
Add a pure helper in `src/core/analytics/newsScoring.ts` used by `ProxyNewsProvider`:

```ts
export const MAX_LLM_CURATION_CANDIDATES = 36;

export interface LlmCurationCandidateSelection {
  candidates: Array<{
    clusterId: string;
    title: string;
    summary: string;
    primarySource: string;
    sourceCount: number;
    catalyst: NewsCatalystType;
    sectors: NewsSector[];
    relatedTickers: TickerSymbol[];
    importanceScore: number;
    publishedAt: number;
    isWithin24h: boolean;
  }>;
  activeTabs24h: NewsTabId[];
}

export function selectLlmCurationCandidates(
  stories: readonly NewsStory[],
  nowSec: number,
  options?: {
    maxCandidates?: number;
    briefLookbackSec?: number;
    feedMaxAgeSec?: number;
  }
): LlmCurationCandidateSelection
```
- Restricts candidate pool to stories within `feedMaxAgeSec` (48h) so stale articles do not waste LLM tokens.
- Pass 1: Guarantees at least the top **3** stories from each populated sector (preferring `isWithin24h === true` stories first) are included in the candidate set.
- Pass 2: Fills remaining slots up to `maxCandidates` (`36`) by global `importanceScore` desc, then `publishedAt` desc.
- Computes `activeTabs24h`: includes `'headline'` if any market-eligible actionable story exists within 24h, plus each `NewsSector` that has ≥1 market-eligible actionable story within 24h.

#### D. Updated `applyLlmCurationPatches` Signature & Merge Logic
Update `applyLlmCurationPatches()` to return `{ stories: NewsStory[]; briefsByTab: MarketNewsBriefsByTab }`:

```ts
export function applyLlmCurationPatches(
  stories: readonly NewsStory[],
  curation: LlmMarketCurationResponse,
  updatedAtSec?: number
): { stories: NewsStory[]; briefsByTab: MarketNewsBriefsByTab }
```
- First applies all story-level patches (`impactTier` anti-inflation caps, `syncScoreToImpactTier`, `whyItMatters`, `tone`, `sectors`, `relatedTickers`, `placementScope`).
- Then iterates all 7 tabs in `NEWS_TAB_CATALOG` against the **post-patch** stories using strict `DEFAULT_BRIEF_LOOKBACK_SEC` (24h relative to `updatedAtSec`):
  - If `tabStories24h.length === 0`: builds the deterministic quiet brief (`isQuiet: true`, `overallTone: 'Quiet'`, `storyCount24h: 0`).
  - Else if `curation.briefs[tabId]` is present: builds `CategoryNewsBrief` using the LLM's `overallTone` and `summary`, with `storyCount24h: tabStories24h.length`, `isQuiet: false`, `curationMode: curation.provider === 'gemini' ? 'llm_gemini' : 'llm_openai_compatible'`, `modelLabel: curation.model`, `updatedAt: updatedAtSec`.
  - Else (LLM omitted a populated tab): falls back cleanly to `buildCategoryNewsBrief(sortedStories, tabId, { nowSec: updatedAtSec, isEstimated: false })` (deterministic narrative for that tab only).

---

### 2.3 Server Proxy & LLM Prompt Contract (`api/news-shared.mjs` & `api/news.mjs`)

1. **Request Payload (`api/news.mjs`)**:
   - Accept optional `activeTabs24h` (validated array subset of the 7 `NewsTabId` values) on `POST /api/news/curate` (`mode: 'market'`), and preserve `isWithin24h` boolean on each candidate in `normalizedPayload`.
   - Include `activeTabs24h` in `buildCurateCacheKey()` so cache keys stay accurate when active tabs change.
2. **Batched Per-Category Prompt (`api/news-shared.mjs` -> `buildCurationPrompt`)**:
   - Accept up to 36 candidates (matching `MAX_LLM_CURATION_CANDIDATES`).
   - Prompt the LLM to return:
     ```json
     {
       "briefs": {
         "headline": { "overallTone": "Risk-On|Cautious|Risk-Off|Mixed", "summary": "2-3 sentence narrative..." },
         "healthcare": { "overallTone": "Risk-On|Cautious|Risk-Off|Mixed", "summary": "2-3 sentence narrative..." }
       },
       "stories": [
         {
           "clusterId": "...",
           "impactTier": "critical|high|notable|routine|noise",
           "whyItMatters": "...",
           "tone": "bullish|bearish|mixed|neutral",
           "promoteToMarketWindow": false,
           "sectors": ["..."],
           "relatedTickers": ["..."]
         }
       ]
     }
     ```
   - Explicit prompt rules:
     - Generate a `briefs[tabId]` entry **only** for tabs listed in `activeTabs24h` (or tabs that have candidates with `isWithin24h: true`).
     - Ground each category summary **strictly** in candidates with `isWithin24h: true` matching that category (`headline` synthesizes across all 24h market stories; each sector tab synthesizes only stories tagged with that sector).
     - Write a cohesive **2–3 sentence narrative paragraph** (<= 550 chars) summarizing today's overarching themes, drivers, and market tone — **never** list or copy individual headlines verbatim.
3. **Response Normalization (`api/news-shared.mjs` -> `normalizeLlmJsonOutput`)**:
   - Validate and sanitize each entry in `rawParsed.briefs` against `VALID_TAB_IDS` and `VALID_OVERALL_TONES`, trimming `summary` to 600 chars.
   - **Graceful Legacy Compatibility**: If an OpenAI-compatible model returns legacy `rawParsed.brief` (`{ overallTone, bullets }`) without `rawParsed.briefs`, join non-empty `bullets` into `briefs.headline.summary` so custom models degrade gracefully instead of failing validation.
   - Return `{ provider, model, briefs, stories }`.

---

### 2.4 News Providers & Headless Store (`src/core/providers/` & `src/core/stores/newsStore.ts`)

#### A. Providers
- `ProxyNewsProvider.getMarketNews()`:
  - Builds Stage-1 `briefsByTab = buildMarketNewsBriefsByTab(stories, { nowSec, isEstimated: false })`.
  - Uses `selectLlmCurationCandidates(stories, nowSec)` to send `{ mode: 'market', activeTabs24h, candidates }` to `/api/news/curate`.
  - Applies `applyLlmCurationPatches(stories, parsedCuration, nowSec)` -> `{ stories, briefsByTab }`.
  - Returns validated `MarketNewsSnapshotSchema.parse({ stories, briefsByTab, fetchedAt, ... })`.
- `DeterministicDemoNewsProvider.getMarketNews()`:
  - Builds `briefsByTab = buildMarketNewsBriefsByTab(stories, { nowSec: anchorSec, isEstimated: true })`.
  - Returns validated `MarketNewsSnapshotSchema.parse({ stories, briefsByTab, fetchedAt: anchorSec, isEstimated: true, ... })`.
- `CachedNewsDataProvider` & `ResilientNewsDataProvider`: No interface signature changes; boundary validation automatically validates `MarketNewsSnapshotSchema` with `briefsByTab`.

#### B. Headless Store (`src/core/stores/newsStore.ts`)
1. **State Replacement**:
   - Replace `marketBrief: MarketNewsBrief | null` with `marketBriefsByTab: MarketNewsBriefsByTab | null`.
   - Update `loadMarketNews()` to set `marketBriefsByTab: snapshot.briefsByTab`, and pass `{ nowSec: snapshot.fetchedAt }` when checking `keepSelected`.
2. **48-Hour Cap in `selectStoriesForNewsTab`**:
   ```ts
   export interface NewsTabQueryOptions {
     /** Reference Unix seconds UTC; when provided, enforces maxAgeSec freshness cap */
     nowSec?: number;
     /** Maximum story age in seconds (defaults to DEFAULT_FEED_MAX_AGE_SEC = 48h) */
     maxAgeSec?: number;
   }

   export function selectStoriesForNewsTab(
     stories: readonly NewsStory[],
     tab: NewsTabId,
     options: NewsTabQueryOptions = {}
   ): NewsStory[]
   ```
   - Filters `story.placementScope !== 'stock_only'` AND `isActionableImpactTier(story.impactTier)`.
   - When `options.nowSec !== undefined`: excludes stories where `story.publishedAt < options.nowSec - (options.maxAgeSec ?? DEFAULT_FEED_MAX_AGE_SEC)`.
   - Keeps `HEADLINE_MAX_ITEMS = 20` cap (and critical overflow allowance) for `tab === 'headline'`.
3. **Unified Feed Selector (`selectMarketNewsForDisplay`)**:
   Remove `MAX_MARKET_SPOTLIGHT_STORIES`, `spotlightStories`, and `compactStories`. Return a single unified list:

   ```ts
   export interface MarketNewsDisplayOptions extends NewsTabQueryOptions {
     maxCollapsedCount?: number;
     isExpanded?: boolean;
   }

   export interface MarketNewsDisplaySelection {
     /** Single unified ranked list of visible stories (capped at 10 when collapsed) */
     visibleStories: NewsStory[];
     allEligibleStories: NewsStory[];
     visibleCount: number;
     hiddenCount: number;
     canExpand: boolean;
   }

   export function selectMarketNewsForDisplay(
     stories: readonly NewsStory[],
     tab: NewsTabId,
     options: MarketNewsDisplayOptions = {}
   ): MarketNewsDisplaySelection
   ```
   - Calls `selectStoriesForNewsTab(stories, tab, options)`.
   - Slices `visibleStories = options.isExpanded ? allEligibleStories : allEligibleStories.slice(0, limit)` (`limit` defaults to `DEFAULT_MARKET_NEWS_COLLAPSED_LIMIT = 10`).
4. **Active Tab Brief Selector (`selectBriefForNewsTab`)**:
   ```ts
   export function selectBriefForNewsTab(
     briefsByTab: MarketNewsBriefsByTab | null,
     tab: NewsTabId
   ): CategoryNewsBrief | null
   ```
   - Pure helper returning `briefsByTab ? briefsByTab[tab] : null`.

---

## 3. UI Layer (`src/features/news/`)

### 3.1 Component Tree & Data Flow
```text
NewsDashboardView
├── Top Toolbar (Title, DEMO badge, 7 Topic Tabs with 48h counts, Sync time, Refresh, Chart)
├── NewsBriefStrip
│   ├── Header Left: "<Tab Label> · Today's Brief" | Tone badge (Risk-On/Cautious/Risk-Off/Mixed/Quiet) | Curation badge | Model label
│   ├── Header Right: Story count pill ("N stories · 24h") | Optional curationNotice | AI Config button
│   └── Body: Single 2–3 sentence narrative paragraph (data-testid="news-brief-summary")
└── News Story Feed (data-testid="news-story-feed")
    ├── Empty State (data-testid="news-tab-empty") when visibleCount === 0
    └── Unified Single-Line List (data-testid="news-unified-list")
        ├── Uniform Story Rows (data-testid="news-story-card-<id>")
        │   ├── Impact badge (title="Why <Tier>: <signalTrace>")
        │   ├── Catalyst pill (hidden on xs, sm:inline-block)
        │   ├── Truncated headline (title={story.title})
        │   └── StoryMetaRight (up to 3 clickable ticker pills, Primary source, +N cluster badge, timestamp, chevron)
        └── Show More / Show Less button (when canExpand)
```

### 3.2 `NewsBriefStrip.tsx` Props & Rendering
```ts
export interface NewsBriefStripProps {
  brief: CategoryNewsBrief | null;
  tabLabel: string;
  isEstimated: boolean;
  curationNotice?: string | null;
  hasByokEnabled?: boolean;
  onOpenAiSettings?: () => void;
}
```
- **Dynamic Header Title**: Displays `{tabLabel} · Today's Brief` (`data-testid="news-brief-heading"`).
- **Tone Badge (`data-testid="news-overall-tone-badge"`)**: Supports `'Quiet'` with muted slate styling (`border-slate-700/80 bg-slate-800/70 text-slate-400`) alongside existing colors for `'Risk-On'`, `'Cautious'`, `'Risk-Off'`, and `'Mixed'`.
- **24h Coverage Pill (`data-testid="news-brief-count"`)**: Compact monospace pill showing `{brief.storyCount24h === 0 ? '0 stories · 24h' : `${brief.storyCount24h} ${brief.storyCount24h === 1 ? 'story' : 'stories'} · 24h`}`.
- **Narrative Body (`data-testid="news-brief-summary"`)**: Renders `<p>` with `mt-2 text-xs leading-relaxed text-slate-200` (or `text-slate-400 italic` when `brief.isQuiet === true`). Removes the old 3-column `<ul>` grid.

### 3.3 `NewsDashboardView.tsx` Updates
- Subscribe to `marketBriefsByTab` instead of `marketBrief`.
- Compute `referenceNowSec = marketFetchedAt ?? Math.floor(Date.now() / 1000)` inside `useMemo` (or derived directly from `marketFetchedAt`) so both tab counts and feed rows consistently enforce the **48-hour** cap (`DEFAULT_FEED_MAX_AGE_SEC`) without wall-clock drift in demo/test runs.
- Pass `selectBriefForNewsTab(marketBriefsByTab, selectedTab)` and `tabLabel={activeTabMeta?.label ?? 'Headline'}` to `<NewsBriefStrip />`.
- Remove the `news-spotlight-section` ("Top Catalysts") and `"Other Notable Stories"` subheaders completely.
- Render `feedSelection.visibleStories` inside one `data-testid="news-unified-list"` container (`divide-y divide-slate-800/70 rounded-xl border border-slate-800/80 bg-slate-900/40`), with each row displaying:
  - Impact tier badge (`getImpactLabel` + `signalTrace` hover tooltip)
  - Catalyst pill (`getCatalystLabel(story.catalyst)`, `hidden shrink-0 ... sm:inline-block`)
  - Truncated headline (`text-xs font-semibold text-slate-100 sm:text-[13px]`)
  - `<StoryMetaRight />` (tickers, source, `+N`, timestamp, chevron)
  - No `whyItMatters` line on list rows (full takeaway remains in `NewsStoryInspector` on click).
- Empty state copy: `"No actionable stories in the last 48 hours for this topic."`

---

## 4. Ordered File Manifest

Execute strictly in dependency order from zero-dependency schemas up to UI & tests:

1. **[MODIFY]** `src/core/schemas/news.ts`
   - Add `NewsBriefToneSchema`, `CategoryNewsBriefSchema`, `MarketNewsBriefsByTabSchema`, `LlmCategoryBriefPatchSchema`, `LlmBriefsByTabPatchSchema`.
   - Replace `MarketNewsBriefSchema` on `MarketNewsSnapshotSchema` (`briefsByTab`) and update `LlmMarketCurationResponseSchema` (`briefs`).
2. **[MODIFY]** `src/core/analytics/newsScoring.ts`
   - Export `DEFAULT_BRIEF_LOOKBACK_SEC`, `DEFAULT_FEED_MAX_AGE_SEC`, `MAX_LLM_CURATION_CANDIDATES`.
   - Add `filterMarketStoriesForTabWithinLookback`, `formatQuietCategorySummary`, `buildCategoryNewsBrief`, `buildMarketNewsBriefsByTab`, and `selectLlmCurationCandidates`.
   - Remove legacy verbatim headline-copying `buildMarketNewsBrief`.
   - Update `applyLlmCurationPatches` to merge post-patch stories with per-tab 24h LLM briefs, deterministic fallbacks for omitted populated tabs, and quiet-day briefs for empty 24h tabs.
3. **[MODIFY]** `api/news-shared.mjs`
   - Update `buildCurationPrompt()` for `mode === 'market'` to accept up to 36 candidates (with `isWithin24h`) and `activeTabs24h`, instructing the LLM to generate cohesive 2–3 sentence narrative summaries per active tab without repeating headlines verbatim.
   - Update `normalizeLlmJsonOutput()` to validate/normalize `briefs` keyed by `NewsTabId` (with graceful legacy `rawParsed.brief` fallback).
4. **[MODIFY]** `api/news.mjs`
   - Forward validated `activeTabs24h` (and `isWithin24h` on candidates) into `normalizedPayload` and `buildCurateCacheKey()`.
5. **[MODIFY]** `src/core/providers/ProxyNewsProvider.ts`
   - Use `buildMarketNewsBriefsByTab` for Stage-1 briefs.
   - Use `selectLlmCurationCandidates` when calling `/api/news/curate` and unpack `merged.briefsByTab`.
6. **[MODIFY]** `src/core/providers/DeterministicDemoNewsProvider.ts`
   - Replace `buildMarketNewsBrief` with `buildMarketNewsBriefsByTab` and return `briefsByTab`.
7. **[MODIFY]** `src/core/stores/newsStore.ts`
   - Replace `marketBrief` with `marketBriefsByTab` in `NewsState`.
   - Add `NewsTabQueryOptions` (`nowSec`, `maxAgeSec = DEFAULT_FEED_MAX_AGE_SEC`) to `selectStoriesForNewsTab`.
   - Refactor `selectMarketNewsForDisplay` to return `{ visibleStories, allEligibleStories, visibleCount, hiddenCount, canExpand }` (removing `spotlightStories`, `compactStories`, and `MAX_MARKET_SPOTLIGHT_STORIES`).
   - Export `selectBriefForNewsTab`.
8. **[MODIFY]** `src/features/news/NewsBriefStrip.tsx`
   - Render `{tabLabel} · Today's Brief`, `'Quiet'` tone badge styling, 24h story count pill, and the 2–3 sentence narrative `<p data-testid="news-brief-summary">`.
9. **[MODIFY]** `src/features/news/NewsDashboardView.tsx`
   - Wire `marketBriefsByTab` + `selectBriefForNewsTab(marketBriefsByTab, selectedTab)` into `NewsBriefStrip`.
   - Pass `{ nowSec: referenceNowSec }` (48h freshness cap) to `selectStoriesForNewsTab` (tab counts) and `selectMarketNewsForDisplay`.
   - Replace split Spotlight/Compact rendering with single unified `data-testid="news-unified-list"` single-line rows (with catalyst pill included on every row).
10. **[MODIFY]** `src/core/__tests__/news-core.test.ts`
    - Update and expand unit tests for per-category 24h brief synthesis, quiet-day handling, sector-balanced LLM candidates, batched LLM brief merging, 48h feed freshness filtering, and unified `selectMarketNewsForDisplay`.
11. **[MODIFY]** `src/test/news-proxy.test.ts`
    - Update `/api/news/curate` proxy tests to verify batched per-tab `briefs`, `activeTabs24h` forwarding/caching, and legacy `brief` fallback normalization.
12. **[MODIFY]** `src/features/news/__tests__/news-ui.test.tsx`
    - Update UI tests to verify dynamic per-tab brief switching (e.g. `Headline` vs. `Healthcare` vs. quiet tab), narrative paragraph rendering (no verbatim headline-copy bullets), unified single-line list rendering (no `news-spotlight-section` / `"Top Catalysts"` / `"Other Notable Stories"`), catalyst pill presence, and 48h feed filtering.

---

## 5. Verification & Test Matrix

### Required Automated Checks
- **Typecheck**: `npm run typecheck` (`tsc --noEmit`) — zero errors under `strict: true` and `noUncheckedIndexedAccess: true`.
- **Full Unit & Integration Test Suite**: `npm run test` (`vitest run`) — all existing and new tests passing, including `src/core/__tests__/architecture-boundaries.test.ts` (zero DOM/UI imports or forbidden `window`/`document` identifiers in `src/core/**`).
- **Production Build Check**: `npm run build` — clean Vite + TypeScript bundle.

### Required Vitest Test Cases
1. **`src/core/__tests__/news-core.test.ts`**:
   - `buildMarketNewsBriefsByTab` produces distinct narratives for each populated tab (`headline`, `tech_ai`, `healthcare`, etc.) and **never** copies verbatim `title (primarySource)` strings.
   - Strict 24h brief cutoff: a story published 23h ago is included in `storyCount24h` and summarized; a story published 25h ago is excluded — if a category has only 25h–47h stories, its brief returns `isQuiet: true`, `overallTone: 'Quiet'`, `storyCount24h: 0`, and `"Quiet day in <Category> — no major catalysts in the last 24h."`.
   - `selectLlmCurationCandidates` guarantees every populated sector is represented (even when a sector's stories rank outside the global top 25), sets `isWithin24h` accurately, excludes >48h stories, and computes `activeTabs24h` accurately.
   - `applyLlmCurationPatches` applies batched per-tab LLM briefs to populated 24h tabs, enforces quiet state on tabs with 0 post-patch 24h stories (even if the LLM hallucinated a brief for a quiet tab), and falls back to deterministic narrative synthesis if the LLM omits a populated tab.
   - `selectStoriesForNewsTab` enforces the 48h cap when `nowSec` is provided (keeps 47h59m story, excludes 48h01m story) while continuing to exclude `stock_only`, `routine`, and `noise`.
   - `selectMarketNewsForDisplay` returns a single unified `visibleStories` array sorted by `importanceScore` desc -> `publishedAt` desc with 10-item collapsed cap and `canExpand` / `hiddenCount` semantics, with zero spotlight/compact splitting.
2. **`src/test/news-proxy.test.ts`**:
   - `/api/news/curate` forwards `activeTabs24h` and `isWithin24h`, normalizes batched `briefs` across multiple tabs (`headline`, `healthcare`, `tech_ai`), drops invalid tab keys/tones, and caches distinct `activeTabs24h` sets separately.
   - Legacy LLM JSON shape `{ brief: { overallTone, bullets }, stories }` gracefully normalizes into `briefs.headline.summary`.
3. **`src/features/news/__tests__/news-ui.test.tsx`**:
   - Switching tabs in `NewsDashboardView` updates `NewsBriefStrip` heading (`Headline · Today's Brief` -> `Tech & AI · Today's Brief` -> `Healthcare · Today's Brief`), tone badge, 24h count pill, and narrative paragraph (`data-testid="news-brief-summary"`).
   - A category with 0 stories in the last 24h renders the `Quiet` tone badge and `"Quiet day in Healthcare — no major catalysts in the last 24h."` even if it has 25h–47h stories in the feed below.
   - `NewsDashboardView` renders one unified `data-testid="news-unified-list"` with uniform single-line rows (impact badge + catalyst pill + headline + meta), does **not** render `data-testid="news-spotlight-section"`, `"Top Catalysts"`, `"Other Notable Stories"`, or inline `whyItMatters` in list mode, and still shows full `whyItMatters` in `NewsStoryInspector` upon selecting a story.
   - Stories older than 48h relative to `marketFetchedAt` are excluded from both tab counts and the rendered feed list.
