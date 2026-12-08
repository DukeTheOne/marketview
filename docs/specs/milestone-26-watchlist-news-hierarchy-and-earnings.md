# Milestone 26 — Compact Watchlist, 5-Tier News Importance & Spotlight Hierarchy, and SEC Earnings Strip

> **Status**: Ready for Execution  
> **Scope**: UX Polish, News Ranking Recalibration & SEC Earnings Integration — Narrows the left Watchlist sidebar by 30% (`w-56` / `224px`), replaces the 3-level news impact scale with a calibrated 5-tier scale (`Critical`, `High`, `Notable`, `Routine`, `Noise`) backed by a strict event-severity rubric + anti-inflation caps + Spotlight-first layout, and adds a slim SEC `10-Q` / `10-K` Latest Filing & Next Earnings countdown strip directly above each individual stock's news section.

---

## 1. Slice Scope & Architectural Invariants Check

### Goals
1. **Compact 224px (`w-56`) Left Watchlist Sidebar (`WatchlistSidebar`)**:
   - Reduce sidebar width from `w-80` (`320px`) to `w-56` (`224px`, 30% narrower) to eliminate the ~150px empty gap between ticker symbols and right-aligned quotes.
   - Tighten header, add-ticker bar, and row padding (`p-2.5` / `px-2.5 py-2`) while replacing the `"Add"` button text label with a compact icon-only `+` submit button (`aria-label="Add ticker"`).
   - Allow the live search autocomplete dropdown (`ticker-search-dropdown`) to float at `w-64 sm:w-72` so full company names and exchange badges remain readable without widening the sidebar.
2. **5-Tier News Importance Scale, Quota-Bounded Rubric & Spotlight Hierarchy**:
   - **5-Level Scale (`NewsImpactTierSchema`)**: `'critical' | 'high' | 'notable' | 'routine' | 'noise'`.
   - **Default Filtering**: Show only actionable tiers (`'critical' | 'high' | 'notable'`) across all Market News tabs and Individual Stock News. Permanently suppress `'noise'` clickbait, and hide `'routine'` by default (with opt-in fallback reveal in `StockNewsSection` only when 0 `Critical`/`High`/`Notable` stories exist).
   - **Recalibrated Stage-1 Deterministic Formula**: Break the old 44–62pt single-outlet bottleneck by weighting explicit shock/magnitude markers (`FOMC`, `rate cut/hike`, `CPI`, `beats/misses`, `raises/cuts guidance`, `$X billion`, `FDA approval`, etc.), official primary releases (`fed_press`), and Tier-1/Tier-2 catalysts so genuine single-source breakthroughs reach `High` or `Critical` while routine updates drop to `Routine`.
   - **Stage-2 LLM Rubric, Anti-Inflation Caps & Score Sync**:
     - Equip `/api/news/curate` with a strict institutional severity rubric (allowing **0 `Critical` stories on quiet days**) and enforce deterministic post-LLM caps (`Critical <= max(2, ceil(15%))`, `High <= max(4, ceil(30%))`).
     - Synchronize `importanceScore` into the assigned tier's canonical score band (`critical: 82..100`, `high: 64..81`, `notable: 46..63`, `routine: 25..45`, `noise: 0..24`) so list sorting always matches badge severity.
     - Expose transparent reasoning via hover tooltip (`title={story.signalTrace}`) on every tier badge.
   - **Anti-Fatigue Spotlight + Compact List (`NewsDashboardView`)**:
     - Elevate the top 1–3 `Critical` / `High` stories at the top of the active tab in a **"Top Catalysts"** spotlight block featuring their 1-line `whyItMatters` takeaway (skipped gracefully if a quiet tab has only `Notable` stories).
     - Render remaining stories below as clean single-line rows, capped at **10 total visible stories** (`spotlight + compact <= 10`) with an expandable `"··· Show more (N more)"` / `"Show less"` toggle that resets on tab change.
3. **Slim SEC Earnings Filing & Next Earnings Strip (`StockEarningsStrip`)**:
   - Render a compact ~56px 2-column strip (`Latest SEC Report` on the left, `Next Earnings` + countdown on the right) directly above `StockNewsSection` inside `StockDetailSplitPanel`.
   - **Automatically hide** the earnings strip for ETFs (`report.instrumentType === 'etf'`, e.g., `SPY`, `QQQ`, `VOO`, `SMH`).
   - **Latest Report Link**: Single external link (`target="_blank" rel="noopener noreferrer"`) pointing directly to the latest official SEC EDGAR `10-Q` or `10-K` filing document on `sec.gov` (with `20-F` / `40-F` / `6-K` fallback for foreign ADRs, and SEC company search URL fallback if unindexed).
   - **Next Earnings Date & Countdown**: Uses confirmed earnings date + `BMO` / `AMC` timing + countdown (`in Xd` / `Tomorrow` / `Today`) from Finnhub `/calendar/earnings` when a Finnhub key is configured, and automatically falls back to a clearly badged **`Est.`** date projected from the company's latest SEC quarterly earnings cadence (`8-K Item 2.02` or `10-Q` / `10-K` + ~91-day fiscal quarter increments).

### Architectural Invariants Check
- [x] **Strict Headless Core (`src/core/`)**: Zero imports from `src/ui/**`, `src/features/**`, `react`, `react-dom`, `lightweight-charts`, or browser DOM globals (`window`, `document`, `localStorage`, `HTMLElement` — note: avoid even variable names matching `window` or `document` in `src/core/**` per `architecture-boundaries.test.ts`).
- [x] **Market & News Data Adapter Pattern**: Zero direct `fetch()` calls in `src/ui/**` or `src/features/**`. All SEC EDGAR & Finnhub earnings calendar lookups flow through `NewsDataProvider.getTickerEarnings()` wrapped by `ResilientNewsDataProvider` (offline demo fallback) and `CachedNewsDataProvider` (1-hour TTL + in-flight deduplication).
- [x] **Logical Chart Coordinates (`ChartOverlayPlugin`)**: Untouched — no chart annotations or pixel coordinates are modified in this slice.
- [x] **Storage Repository**: Ephemeral news list expansion (`expandedTab`) and cached SEC earnings snapshots remain runtime session state and are never persisted to `IndexedDBStorageRepository` or Cloud Sync.

---

## 2. Headless Core & Proxy Contracts (`src/core/` & `api/`)

### 2.1 Zod Schemas (`src/core/schemas/news.ts`)

#### A. 5-Level `NewsImpactTierSchema`
Replace the 3-value enum with the 5-level enum:

```ts
export const NewsImpactTierSchema = z.enum([
  'critical',
  'high',
  'notable',
  'routine',
  'noise',
]);
export type NewsImpactTier = z.infer<typeof NewsImpactTierSchema>;
```

#### B. `TickerEarningsSnapshotSchema`
Add and export the SEC filing and next-earnings schemas in `src/core/schemas/news.ts` (automatically re-exported via `src/core/index.ts`):

```ts
export const EarningsReleaseTimingSchema = z.enum([
  'bmo',
  'amc',
  'dmh',
  'unknown',
]);
export type EarningsReleaseTiming = z.infer<typeof EarningsReleaseTimingSchema>;

export const LatestSecEarningsFilingSchema = z.object({
  /** SEC periodic form code: '10-Q', '10-K', '20-F', '40-F', or '6-K' */
  form: z.string().min(1),
  /** Filing date in YYYY-MM-DD UTC */
  filingDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  /** Fiscal period end date in YYYY-MM-DD UTC when available */
  reportDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .default(null),
  /** Direct official sec.gov Archives document URL */
  url: z.string().url(),
});
export type LatestSecEarningsFiling = z.infer<
  typeof LatestSecEarningsFilingSchema
>;

export const TickerEarningsSnapshotSchema = z.object({
  ticker: TickerSymbolSchema,
  latestFiling: LatestSecEarningsFilingSchema.nullable().default(null),
  /** Fallback official SEC EDGAR company filings browse URL */
  secSearchUrl: z.string().url(),
  /** Upcoming earnings date in YYYY-MM-DD UTC, or null when unknown */
  nextEarningsDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .default(null),
  nextEarningsTiming: EarningsReleaseTimingSchema.default('unknown'),
  /** True when projected from SEC quarterly cadence rather than confirmed calendar */
  isNextEarningsEstimated: z.boolean().default(true),
  fetchedAt: z.number().int().positive(),
  /** True when generated by DeterministicDemoNewsProvider */
  isEstimated: z.boolean().default(false),
  providerId: z.string().min(1),
});
export type TickerEarningsSnapshot = z.infer<
  typeof TickerEarningsSnapshotSchema
>;
```

---

### 2.2 Recalibrated Scoring, Score Band Sync & Earnings Date Math (`src/core/analytics/newsScoring.ts`)

#### A. Tier Score Bands & Actionability Helper
Export canonical score bands and pure helpers:

```ts
export const IMPACT_TIER_SCORE_BANDS: Readonly<
  Record<NewsImpactTier, { min: number; max: number }>
> = {
  critical: { min: 82, max: 100 },
  high: { min: 64, max: 81 },
  notable: { min: 45, max: 63 },
  routine: { min: 25, max: 44 },
  noise: { min: 0, max: 24 },
};

export function isActionableImpactTier(tier: NewsImpactTier): boolean {
  return tier === 'critical' || tier === 'high' || tier === 'notable';
}

export function scoreToImpactTier(score: number): NewsImpactTier {
  if (score >= 82) return 'critical';
  if (score >= 64) return 'high';
  if (score >= 45) return 'notable';
  if (score >= 25) return 'routine';
  return 'noise';
}

/**
 * Clamps or linearly projects an existing 0..100 score into the target tier's
 * [min, max] band so sorting by importanceScore ALWAYS respects impactTier rank.
 */
export function syncScoreToImpactTier(
  currentScore: number,
  targetTier: NewsImpactTier
): number {
  const band = IMPACT_TIER_SCORE_BANDS[targetTier];
  if (currentScore >= band.min && currentScore <= band.max) {
    return currentScore;
  }
  const normalized = Math.max(0, Math.min(100, currentScore)) / 100;
  const projected = Math.round(band.min + normalized * (band.max - band.min));
  return Math.max(band.min, Math.min(band.max, projected));
}
```

#### B. Recalibrated `computeImportanceScore`
Update Stage-1 deterministic scoring in `src/core/analytics/newsScoring.ts`:
1. **Base Outlet Weight**:
   - Official primary policy feed (`sourceId === 'fed_press'`): `32`
   - `sourceTier === 1` (`CNBC`, `WSJ`, `MarketWatch`): `24`
   - `sourceTier === 2` (`Yahoo Finance`, `Finnhub`): `18`
2. **Multi-Outlet Convergence Bonus**:
   - `sourceCount >= 4`: `+34`
   - `sourceCount === 3`: `+28`
   - `sourceCount === 2`: `+16`
   - `sourceCount === 1`: `+0`
3. **Catalyst Weight**:
   - `'central_bank' | 'macro_release'`: `+28`
   - `'geopolitics' | 'deal_ma' | 'regulatory' | 'earnings' | 'guidance'`: `+22`
   - `'market_move' | 'sector_trend'`: `+14`
   - `'product_launch' | 'analyst_action'`: `+11`
4. **High-Magnitude Shock Signal (`hasShockHeadlineSignal(title, summary)`)**:
   - `+12` when matching explicit high-impact event terms:
     `/\b(fomc|rate cut|rate hike|emergency|cpi|pce|nonfarm payrolls|jobs report|tariffs?|sanctions?|antitrust|fda approval|fda clears|beats? estimates|eps beat|revenue beat|misses? estimates|raises? (?:full-year |annual )?(?:guidance|outlook|forecast)|cuts? (?:full-year |annual )?(?:guidance|outlook|forecast)|acquires?|acquisition|merger|buyout|\$\d+(?:\.\d+)?\s*billion|sec charges|doj )\b/i`
5. **Bellwether Equity Weight**:
   - `bellwetherCount >= 2`: `+12`
   - `bellwetherCount === 1`: `+6`
6. **Recency Weight**:
   - `ageSec < 3 * 3600`: `+10`
   - `ageSec < 12 * 3600`: `+6`
   - `ageSec < 24 * 3600`: `+3`
   - `ageSec > 48 * 3600`: `-12`
7. **Routine & Noise Adjustments**:
   - `isNoise` (`isNoiseHeadline(title)`): `-55` (guarantees `score <= 24` -> `'noise'`).
   - `isRoutine` (`!hasShock && sourceCount === 1 && /\b(guidelines|icon|minor|routine|administrative|investor presentation|conference call schedule|rings? (?:opening|closing) bell)\b/i.test(text)`): `-12` (pushes minor corporate housekeeping into `25..44` -> `'routine'`).
8. **Transparent `signalTrace`**:
   - Append `'High-magnitude shock'` to `signalTrace` when `hasShockHeadlineSignal` triggers, or `'Routine update'` when `isRoutine` triggers.

#### C. Post-LLM Anti-Inflation Guard & Score Sync in `applyLlmCurationPatches`
Inside `applyLlmCurationPatches(stories, curation, updatedAtSec)`:
1. Order candidate patches by Stage-1 `story.importanceScore` descending before applying quota caps:
   - `maxCritical = Math.max(2, Math.ceil(stories.length * 0.15))`
   - `maxHigh = Math.max(4, Math.ceil(stories.length * 0.30))`
   - Track `criticalUsed` and `highUsed`:
     - If a patch requests `'critical'` and `criticalUsed >= maxCritical`, demote effective tier to `'high'`.
     - If effective tier is `'high'` and `highUsed >= maxHigh`, demote effective tier to `'notable'`.
     - Never allow an LLM patch to promote a story flagged `isNoiseHeadline(story.title)` above `'routine'`.
2. Compute `syncedScore = syncScoreToImpactTier(story.importanceScore, effectiveTier)`.
3. Update `signalTrace` on LLM-enriched stories to include the AI tier tag: `` `AI Rubric (${effectiveTier.toUpperCase()}) · ${story.signalTrace}` `` (unless already prefixed).
4. Sort merged stories by `importanceScore` desc, then `publishedAt` desc.

#### D. Pure Earnings Date & Countdown Helpers (`src/core/analytics/newsScoring.ts` or `src/core/analytics/earningsDate.ts`)
Export pure, zero-DOM UTC date helpers (re-exported from `src/core/index.ts`):

```ts
/** Formats 'YYYY-MM-DD' into 'Feb 24, 2027' deterministically in UTC across Node & Browser. */
export function formatEarningsDateLabel(ymd: string): string;

/**
 * Returns integer UTC day delta from nowSec's UTC calendar date to targetYmd ('YYYY-MM-DD').
 * E.g. 0 => today, 1 => tomorrow, 45 => in 45 days, < 0 => past.
 */
export function computeDaysUntilEarningsUtc(
  targetYmd: string,
  nowSec?: number
): number | null;

/** Formats countdown pill text: 'Today' | 'Tomorrow' | 'in Xd' (or null if delta < 0). */
export function formatEarningsCountdown(
  targetYmd: string,
  nowSec?: number
): string | null;

/**
 * Projects the next quarterly earnings date from a prior filing/release YYYY-MM-DD
 * by stepping forward in 91-day increments until >= todayUtc (up to 5 quarters),
 * snapping Saturday -> Tuesday (+3d) and Sunday -> Tuesday (+2d).
 */
export function projectNextQuarterlyEarningsDate(
  anchorYmd: string,
  nowSec?: number
): string | null;
```

---

### 2.3 Serverless & Dev Proxy Contract (`api/news-shared.mjs` & `api/news.mjs`)

*(Note: `vercel.json`, `vite.config.ts`, and `scripts/prod-server.mjs` already route all `/api/news/*` paths to `api/news.mjs`! No new serverless function or rewrite rule is needed.)*

#### A. Route Resolution (`resolveNewsRoute` in `api/news-shared.mjs`)
Extend `resolveNewsRoute` allowlist to accept `'earnings'` alongside `'feed' | 'ticker' | 'status' | 'curate'`.

#### B. Updated Stage-2 LLM Prompt & Output Normalizer (`api/news-shared.mjs`)
1. Update `VALID_IMPACT_TIERS`:
   ```js
   const VALID_IMPACT_TIERS = new Set([
     'critical',
     'high',
     'notable',
     'routine',
     'noise',
   ]);
   ```
2. In `normalizeLlmJsonOutput`:
   - Normalize `rawTier = String(item.impactTier || '').trim().toLowerCase()`.
   - Backward-compatible alias fallback for small/custom BYOK models: map `'medium' -> 'notable'` and `'low' -> 'routine'`; default unrecognized values to `'notable'`.
3. In `buildCurationPrompt` (`mode === 'market'`):
   - Replace `"impactTier":"high|medium|low"` with `"impactTier":"critical|high|notable|routine|noise"` and embed explicit rubric rules:
     - `critical` (0–3 items max; use 0 on quiet news days): Only systemic regime shocks (Fed/central bank policy shifts, major CPI/PCE/Jobs/GDP surprises, mega-cap earnings/guidance shocks, $5B+ M&A, major tariffs/antitrust/FDA breakthroughs).
     - `high` (max ~30% of batch): Major company or sector catalysts (confirmed earnings/guidance, M&A/partnerships, regulatory rulings, multi-outlet corroborated moves).
     - `notable`: Valid secondary catalysts, single-outlet sector trends, notable analyst upgrades/downgrades.
     - `routine`: Minor corporate updates, recaps, routine operational PR.
     - `noise`: Clickbait listicles ("X Stocks to Buy"), speculative opinion fluff.

#### C. Official SEC EDGAR Proxy Route: `GET /api/news/earnings?symbol=<TICKER>`
Add `handleEarnings(req, res, searchParams, fetchImpl)` in `api/news.mjs` (backed by pure helpers in `api/news-shared.mjs`):
1. **Validation & Method Guard**:
   - Reject non-`GET`/`HEAD` with `405`.
   - Validate `symbol` with `validateTickerSymbol(rawSymbol)` (`400` if invalid).
2. **Caching & In-Flight Deduplication**:
   - Cache per validated symbol for `NEWS_EARNINGS_TTL_MS = 3_600_000` (1 hour) with `Cache-Control: s-maxage=3600, stale-while-revalidate=86400`, in-flight deduplication, and `STALE` fallback on transient SEC upstream failure.
   - Include `earningsCache.clear()` inside `handleRequest.clearCache()`.
3. **SEC EDGAR Resolution Flow (Strict Allowlisted Hosts Only: `www.sec.gov` and `data.sec.gov`)**:
   - Use SEC-compliant header `SEC_EDGAR_USER_AGENT = 'MarketView/1.0 (https://marketview.local; opensource@marketview.local)'`.
   - **Step 1 — Ticker -> 10-digit CIK**:
     - Check built-in `BELLWETHER_CIK_BY_TICKER` map first (~60 major US tickers including `AAPL`, `NVDA`, `MSFT`, `GOOG`, `GOOGL`, `AMZN`, `META`, `TSLA`, `BRK.B`, `JPM`, `GS`, `LLY`, `UNH`, `XOM`, `WMT`, `AMD`, `AVGO`, `NFLX`, `ORCL`, `CRM`, `TSM`, `ASML`, `NVO`, etc. — zero network hop for major tickers!).
     - If not in fast-map, fetch & cache `https://www.sec.gov/files/company_tickers.json` (24h TTL in memory), matching `symbol` or `symbol.replace(/\./g, '-')` case-insensitively, and zero-pad `cik_str` to 10 digits.
   - **Step 2 — Recent Filings Parse (`extractLatestSecEarningsFromSubmissions(submissionsJson, cik10, nowSec)`)**:
     - Fetch `https://data.sec.gov/submissions/CIK${cik10}.json`.
     - Scan `filings.recent` arrays (`form`, `filingDate`, `reportDate`, `accessionNumber`, `primaryDocument`, `items`):
       - Find latest periodic report where `form[i]` is `'10-Q'` or `'10-K'` (fallback if none found across recent list: `'20-F'`, `'40-F'`, or `'6-K'` for foreign private issuers).
       - Build safe direct `sec.gov` URL:
         `https://www.sec.gov/Archives/edgar/data/${Number(cik10)}/${accessionNoHyphens}/${safePrimaryDoc}` (validating `safePrimaryDoc` matches `/^[A-Za-z0-9._-]+$/` without `..`, falling back to `${accessionNumber}-index.htm`).
       - Find latest earnings release anchor date: if a newer `'8-K'` with `'2.02'` in `items[i]` exists after `latestFiling.filingDate`, use that `8-K` `filingDate` as `cadenceAnchorYmd`; else use `latestFiling.filingDate`.
       - Compute `projectedNextDate = projectNextQuarterlyEarningsDate(cadenceAnchorYmd, nowSec)`.
   - **Graceful Unmapped Ticker Response**:
     - If ticker has no SEC CIK (e.g. non-US or unindexed symbol), return `200` with `latestFiling: null`, `secSearchUrl: 'https://www.sec.gov/edgar/searchedgar/companysearch'`, `nextEarningsDate: null`, `isNextEarningsEstimated: true`.

---

### 2.4 Provider & Store Contracts (`src/core/providers/*` & `src/core/stores/newsStore.ts`)

#### A. `NewsDataProvider` Interface (`src/core/providers/NewsDataProvider.ts`)
Add `getTickerEarnings`:

```ts
export interface NewsDataProvider {
  readonly id: string;
  getMarketNews(options?: NewsQueryOptions): Promise<MarketNewsSnapshot>;
  getTickerNews(
    ticker: string,
    options?: NewsQueryOptions
  ): Promise<TickerNewsSnapshot>;
  getTickerEarnings(
    ticker: string,
    options?: NewsQueryOptions
  ): Promise<TickerEarningsSnapshot>;
  getLlmStatus(): Promise<LlmServerStatus>;
  generateTickerAiBrief(
    ticker: string,
    stories: readonly NewsStory[],
    byokLlmConfig?: ByokLlmConfig | null
  ): Promise<LlmTickerBriefResponse | null>;
}
```

- **`ProxyNewsProvider.getTickerEarnings(rawTicker, options)`**:
  - Fetches `/api/news/earnings?symbol=${encodeURIComponent(ticker)}` and, when `options?.finnhubApiKey?.trim()` is present, concurrently queries Finnhub `GET ${this.finnhubBaseUrl}/calendar/earnings?from=${todayYmd}&to=${plus150DaysYmd}&symbol=${encodeURIComponent(ticker)}&token=${encodeURIComponent(key)}` (catching Finnhub errors non-fatally).
  - If Finnhub returns one or more upcoming calendar rows (`date >= todayYmd`), picks the earliest upcoming `date`, normalizes `hour` (`'bmo' | 'amc' | 'dmh' | 'unknown'`), and sets `isNextEarningsEstimated: false`.
  - Otherwise preserves the SEC-projected `nextEarningsDate` with `isNextEarningsEstimated: true`.
  - Validates output with `TickerEarningsSnapshotSchema.parse(...)`.
- **`DeterministicDemoNewsProvider.getTickerEarnings(rawTicker)`**:
  - Deterministically synthesizes a realistic latest `10-Q` (or `10-K`) SEC EDGAR URL (`https://www.sec.gov/Archives/edgar/data/...`) filed ~35–55 days before `this.nowSecFn()` and a projected `nextEarningsDate` ~36–56 days after `this.nowSecFn()`, flagged `isEstimated: true`, `isNextEarningsEstimated: true`.
- **`ResilientNewsDataProvider.getTickerEarnings`**:
  - Delegates to `primary.getTickerEarnings(ticker, options)`, falling back to `fallback.getTickerEarnings(ticker, options)` on error.
- **`CachedNewsDataProvider.getTickerEarnings`**:
  - Caches per `${ticker}|fh:${hasFinnhubKey ? 1 : 0}` with `earningsTtlMs` (default `3_600_000` = 1 hour) and in-flight deduplication; cleared by `clearCache()` / `clearCache('earnings')` / `clearCache(ticker)`.

#### B. `NewsStore` Selectors & State (`src/core/stores/newsStore.ts`)
1. **Updated `selectStoriesForNewsTab(stories, tab)`**:
   - Filter out `placementScope === 'stock_only'` AND `!isActionableImpactTier(story.impactTier)` (excludes `'routine'` and `'noise'` on all tabs).
   - For `'headline'`: cap total pool at `HEADLINE_MAX_ITEMS = 20` (preserving all `'critical'` stories if `> 20`).
2. **New Pure Selector: `selectMarketNewsForDisplay`**:
   ```ts
   export const DEFAULT_MARKET_NEWS_COLLAPSED_LIMIT = 10;
   export const MAX_MARKET_SPOTLIGHT_STORIES = 3;

   export interface MarketNewsDisplayOptions {
     maxCollapsedCount?: number;
     isExpanded?: boolean;
   }

   export interface MarketNewsDisplaySelection {
     spotlightStories: NewsStory[];
     compactStories: NewsStory[];
     allEligibleStories: NewsStory[];
     visibleCount: number;
     hiddenCount: number;
     canExpand: boolean;
   }

   export function selectMarketNewsForDisplay(
     stories: readonly NewsStory[],
     tab: NewsTabId,
     options?: MarketNewsDisplayOptions
   ): MarketNewsDisplaySelection;
   ```
   - `allEligibleStories = selectStoriesForNewsTab(stories, tab)`.
   - `limit = Math.max(1, options?.maxCollapsedCount ?? DEFAULT_MARKET_NEWS_COLLAPSED_LIMIT)`.
   - `visiblePool = options?.isExpanded ? allEligibleStories : allEligibleStories.slice(0, limit)`.
   - `spotlightStories`: take up to `MAX_MARKET_SPOTLIGHT_STORIES` (`3`) items from `visiblePool` where `story.impactTier === 'critical' || story.impactTier === 'high'`.
   - `compactStories`: all stories in `visiblePool` not included in `spotlightStories` (preserving rank order).
   - `hiddenCount = Math.max(0, allEligibleStories.length - visiblePool.length)`, `canExpand = allEligibleStories.length > limit`.
3. **Updated `selectTickerNewsForDisplay`**:
   - Primary actionable pool (`actionableStories` / aliased as `highMediumStories` or updated cleanly): `isActionableImpactTier(story.impactTier)` (`'critical' | 'high' | 'notable'`).
   - Fallback pool (`routineStories`, only `'routine'` — `'noise'` is **always** excluded even in fallback!): when `actionableStories.length === 0 && routineStories.length > 0`, reveals `routineStories` if `options.includeLowImpactFallback` (or `includeRoutineFallback`) is `true`. *(Keep existing property names `highMediumStories`, `lowImpactStories`, `hasLowImpactFallback`, `isShowingLowImpactFallback`, `includeLowImpactFallback` on `TickerNewsDisplayOptions` / `TickerNewsDisplaySelection` so existing call sites stay clean and backward-compatible, populated with `actionableStories` and `routineStories` respectively!)*
4. **Earnings State & Action on `NewsState`**:
   ```ts
   tickerEarningsBySymbol: Record<string, TickerEarningsSnapshot>;
   loadingEarningsBySymbol: Record<string, boolean>;
   earningsErrorBySymbol: Record<string, string | null>;
   loadTickerEarnings: (
     ticker: string,
     options?: { force?: boolean; finnhubApiKey?: string }
   ) => Promise<void>;
   ```

---

## 3. UI Layer (`src/ui/` & `src/features/`)

### 3.1 Component Tree

```text
App.tsx
├── WatchlistSidebar (w-56 / 224px compact layout)
│   ├── Header (p-2.5, inline title or multi-watchlist select, rename/create/delete icons)
│   ├── Add Ticker Bar (p-2.5, min-w-0 input + icon-only '+' button, floating w-64 sm:w-72 autocomplete dropdown)
│   └── Compact Ticker Rows (px-2.5 py-2, ticker + annotation count on left, $price + %change + hover X on right)
├── NewsDashboardView (when activeViewMode === 'news')
│   ├── [Detail Mode: activeStory !== null] (unchanged centered max-w-4xl NewsStoryInspector + ← Back to News)
│   └── [List Mode: activeStory === null]
│       ├── Slim Unified Top Toolbar (7 topic tabs w/ actionable counts, Refresh, Chart)
│       ├── NewsBriefStrip
│       └── Ranked Feed (data-testid="news-story-feed")
│           ├── [If spotlightStories.length > 0] "Top Catalysts" Spotlight Block (data-testid="news-spotlight-section")
│           │   └── Spotlight Story Cards (1-3 Critical/High cards w/ tier tooltip + 1-line whyItMatters takeaway)
│           ├── [If compactStories.length > 0] Compact Single-Line List (data-testid="news-compact-list")
│           │   └── Single-Line Rows (Tier badge w/ signalTrace tooltip + Headline + Ticker pills + Source/Time + Chevron)
│           └── [If canExpand] "... Show more (N more)" / "Show less" button (resets on tab switch)
└── StockDetailSplitPanel
    ├── Upper Session / Range / Horizon / Pulse Metrics (unchanged)
    ├── [When newsStore && report.instrumentType === 'stock'] StockEarningsStrip (NEW, hidden on ETFs)
    │   ├── Left Cell: "Latest SEC Report" -> single external link ("10-Q · Nov 20, 2026 ↗")
    │   └── Right Cell: "Next Earnings" + "Est." or "BMO"/"AMC" badge -> Date + Countdown pill ("Feb 19, 2027 · in 74d")
    └── [When newsStore] StockNewsSection (5-tier badges w/ signalTrace tooltip, top-3 cap + Show more, routine fallback)
```

### 3.2 `WatchlistSidebar` (`src/ui/watchlist/WatchlistSidebar.tsx`)
- `<aside className="flex h-full w-56 shrink-0 flex-col border-r border-slate-800 bg-slate-900/70">`.
- Header wrapper & Add Ticker `<form>`: `p-2.5` (was `p-3`).
- Add Ticker input: keep `data-shortcut-search="true"` and `placeholder="Add ticker (e.g. NVDA, NFLX)..."`, add `min-w-0` alongside `flex-1` (`min-w-0 flex-1 rounded-lg border border-slate-800 bg-slate-950 px-2 py-1.5 font-mono text-xs ...`).
- Submit button: compact icon-only `<button type="submit" aria-label="Add ticker" title="Add ticker" className="flex shrink-0 items-center justify-center rounded-lg bg-emerald-500/15 px-2 py-1.5 text-emerald-400 ring-1 ring-emerald-500/30 transition hover:bg-emerald-500 hover:text-slate-950"><Plus className="h-3.5 w-3.5" /></button>`.
- Autocomplete dropdown (`data-testid="ticker-search-dropdown"`): `className="absolute left-2.5 top-full z-30 mt-1 max-h-60 w-64 sm:w-72 overflow-y-auto rounded-lg border border-slate-700 bg-slate-900 shadow-xl"`.
- Ticker rows: `px-2.5 py-2 gap-1.5` (was `px-3.5 py-2.5`).

### 3.3 5-Tier Visual Styling & Tooltip (`src/features/news/NewsStoryInspector.tsx`)
Update `getImpactBadgeClass(tier: NewsImpactTier)` and `getImpactLabel(tier: NewsImpactTier)` for distinct visual hierarchy:
- `'critical'`: Label `'Critical'`, classes `'border-rose-500/50 bg-rose-500/20 text-rose-200 shadow-[0_0_8px_rgba(244,63,94,0.18)]'`
- `'high'`: Label `'High'`, classes `'border-amber-500/40 bg-amber-500/15 text-amber-200'`
- `'notable'`: Label `'Notable'`, classes `'border-sky-500/30 bg-sky-500/10 text-sky-300'`
- `'routine'`: Label `'Routine'`, classes `'border-slate-700 bg-slate-800/80 text-slate-400'`
- `'noise'`: Label `'Noise'`, classes `'border-slate-800 bg-slate-900 text-slate-500'`

Every tier badge rendered in `NewsDashboardView`, `StockNewsSection`, and `NewsStoryInspector` MUST carry `title={`Why ${getImpactLabel(story.impactTier)}: ${story.signalTrace}`}` so hovering any badge reveals why it received that importance rating.

### 3.4 `NewsDashboardView` Spotlight + Compact Feed (`src/features/news/NewsDashboardView.tsx`)
- Track tab-keyed expansion state (auto-resets on tab change with zero `useEffect` flash):
  ```ts
  const [expandedTab, setExpandedTab] = useState<NewsTabId | null>(null);
  const isFeedExpanded = expandedTab === selectedTab;
  ```
- Compute display selection:
  ```ts
  const feedSelection = useMemo(
    () =>
      selectMarketNewsForDisplay(marketStories, selectedTab, {
        maxCollapsedCount: DEFAULT_MARKET_NEWS_COLLAPSED_LIMIT,
        isExpanded: isFeedExpanded,
      }),
    [marketStories, selectedTab, isFeedExpanded]
  );
  ```
- Inside `<section data-testid="news-story-feed" ...>`:
  1. **Spotlight Section (`feedSelection.spotlightStories.length > 0`)**:
     - `<div data-testid="news-spotlight-section" className="space-y-1.5">`
     - Subtle header: `Top Catalysts` (`text-[10px] font-bold uppercase tracking-wider text-slate-400 px-1`).
     - Cards (`data-testid={`news-story-card-${story.id}`}`, `data-spotlight="true"`): slightly richer container (`rounded-xl border border-slate-800 bg-slate-900/70 px-3.5 py-2.5 transition hover:border-slate-700 hover:bg-slate-800/60`) showing:
       - Top line: Tier badge (with `signalTrace` hover tooltip) + Catalyst badge + Headline (`text-xs sm:text-sm font-bold text-white`) on the left; clickable Ticker pills + Source (`+N`) · Time + `<ChevronRight />` on the right.
       - Second line (`data-testid={`news-spotlight-takeaway-${story.id}`}`): `<p className="mt-1 truncate text-[11px] text-slate-300">{story.whyItMatters}</p>`.
  2. **Compact Single-Line List (`feedSelection.compactStories.length > 0`)**:
     - Optional subtle label `Other Notable Stories` when `spotlightStories.length > 0`.
     - `<div data-testid="news-compact-list" className="divide-y divide-slate-800/70 rounded-xl border border-slate-800/80 bg-slate-900/40">`
     - Single-line rows (`data-testid={`news-story-card-${story.id}`}`, `data-spotlight="false"`): Tier badge (with `signalTrace` hover tooltip) + truncated single-line Headline + clickable Ticker pills + Source/Time + `<ChevronRight />` (no `whyItMatters` line).
  3. **Expand / Collapse Button (`feedSelection.canExpand`)**:
     - `data-testid={isFeedExpanded ? 'news-feed-show-less-btn' : 'news-feed-show-more-btn'}` toggling `setExpandedTab(isFeedExpanded ? null : selectedTab)` with label `Show less` or `··· Show more (${feedSelection.hiddenCount} more)`.

### 3.5 `StockEarningsStrip` & `StockDetailSplitPanel` Integration
1. **`[NEW]` `src/features/news/StockEarningsStrip.tsx`**:
   - Props: `{ ticker: string; newsStore: NewsStore; finnhubApiKey?: string }`.
   - Subscribes to `newsStore` via `useSyncExternalStore` and triggers `newsStore.getState().loadTickerEarnings(normalizedTicker, { finnhubApiKey })` in `useEffect`.
   - Renders a slim ~56px 2-column strip (`data-testid="stock-earnings-strip"`):
     - **Left column (`Latest Report`)**:
       - Label: `<FileText className="h-3 w-3 text-sky-400" />` + `Latest SEC Report` (plus `DEMO` micro-tag only if `snapshot?.isEstimated`).
       - Single link (`data-testid="stock-latest-earnings-link"`, `target="_blank" rel="noopener noreferrer"`):
         - If `snapshot?.latestFiling`: renders `{latestFiling.form} · {formatEarningsDateLabel(latestFiling.filingDate)}` + `<ExternalLink />` linking to `latestFiling.url`.
         - Else if loading: renders `Loading SEC filing...`.
         - Else: renders `SEC EDGAR Filings` + `<ExternalLink />` linking to `snapshot?.secSearchUrl ?? 'https://www.sec.gov/edgar/searchedgar/companysearch'`.
     - **Right column (`Next Earnings`)**:
       - Label row: `<Calendar className="h-3 w-3 text-emerald-400" />` + `Next Earnings` + (`Est.` badge `data-testid="stock-next-earnings-est-badge"` when `snapshot?.nextEarningsDate && snapshot.isNextEarningsEstimated`, OR `BMO` / `AMC` badge when confirmed timing is `'bmo' | 'amc'`).
       - Value row (`data-testid="stock-next-earnings-date"`):
         - If `snapshot?.nextEarningsDate`: `{snapshot.isNextEarningsEstimated ? '~' : ''}{formatEarningsDateLabel(snapshot.nextEarningsDate)}` + countdown pill (`data-testid="stock-next-earnings-countdown"`, e.g. `in 52d` / `Tomorrow` / `Today`).
         - Else if loading: `Checking...`.
         - Else: `TBA`.
2. **`[MODIFY]` `src/features/chart/DailySessionSplitView.tsx` (`StockDetailSplitPanel`)**:
   - When `newsStore` is provided:
     - Render `<StockEarningsStrip ticker={report.ticker} newsStore={newsStore} finnhubApiKey={finnhubApiKey} />` **ONLY when `report.instrumentType === 'stock'`** (omitted when `report.instrumentType === 'etf'`).
     - Render `<StockNewsSection ... />` immediately below it.
3. **`[MODIFY]` `src/features/news/StockNewsSection.tsx`**:
   - Add `title={`Why ${getImpactLabel(story.impactTier)}: ${story.signalTrace}`}` tooltip on each story's impact badge.
   - Update filtered-empty message copy cleanly for the 5-tier scale: `"No critical, high, or notable news for {normalizedTicker} right now."` and fallback button `"Show {N} routine headline(s)"` (retaining existing `data-testid="stock-news-filtered-empty"` and `data-testid="stock-news-show-low-impact-btn"` so test selectors remain stable).

---

## 4. Ordered File Manifest

Execute strictly in bottom-up dependency order (Schemas -> Analytics -> Server Proxy -> Providers -> Store -> UI -> Tests):

1. **`[MODIFY]` `src/core/schemas/news.ts`**
   - Upgrade `NewsImpactTierSchema` to `z.enum(['critical', 'high', 'notable', 'routine', 'noise'])`.
   - Add `EarningsReleaseTimingSchema`, `LatestSecEarningsFilingSchema`, `TickerEarningsSnapshotSchema`, and exported TypeScript types.
2. **`[MODIFY]` `src/core/analytics/newsScoring.ts`**
   - Add `IMPACT_TIER_SCORE_BANDS`, `isActionableImpactTier`, `syncScoreToImpactTier`, `hasShockHeadlineSignal`, recalibrated `computeImportanceScore`, and 5-tier `scoreToImpactTier`.
   - Enforce post-LLM anti-inflation quota caps (`maxCritical`, `maxHigh`), score-band sync, and `AI Rubric (...)` signal trace enrichment inside `applyLlmCurationPatches`.
   - Add and export pure UTC earnings date helpers: `formatEarningsDateLabel`, `computeDaysUntilEarningsUtc`, `formatEarningsCountdown`, and `projectNextQuarterlyEarningsDate`.
3. **`[MODIFY]` `api/news-shared.mjs`**
   - Extend `resolveNewsRoute` with `'earnings'`.
   - Upgrade `VALID_IMPACT_TIERS` to the 5-tier scale (with `'medium' -> 'notable'` and `'low' -> 'routine'` safety aliases in `normalizeLlmJsonOutput`) and embed the strict event-severity rubric in `buildCurationPrompt`.
   - Add `BELLWETHER_CIK_BY_TICKER`, `SEC_EDGAR_USER_AGENT`, and `extractLatestSecEarningsFromSubmissions` for zero-key official SEC `10-Q` / `10-K` (and ADR `20-F` / `6-K`) extraction + `8-K Item 2.02` quarterly cadence projection.
4. **`[MODIFY]` `api/news.mjs`**
   - Add `GET /api/news/earnings?symbol=<TICKER>` handler with 1-hour in-memory TTL cache, 24-hour SEC `company_tickers.json` fallback cache, in-flight deduplication, `STALE` fallback, and `clearCache()` integration.
5. **`[MODIFY]` `src/core/providers/NewsDataProvider.ts`**
   - Add `getTickerEarnings(ticker: string, options?: NewsQueryOptions): Promise<TickerEarningsSnapshot>`.
6. **`[MODIFY]` `src/core/providers/DeterministicDemoNewsProvider.ts`**
   - Implement deterministic `getTickerEarnings(ticker)` returning realistic SEC `10-Q` / `10-K` links and projected `nextEarningsDate` (`isEstimated: true`).
7. **`[MODIFY]` `src/core/providers/ProxyNewsProvider.ts`**
   - Implement `getTickerEarnings(ticker, options)` combining `/api/news/earnings?symbol=...` with optional Finnhub `/calendar/earnings` confirmed date + `BMO`/`AMC` timing enrichment.
8. **`[MODIFY]` `src/core/providers/ResilientNewsDataProvider.ts`**
   - Implement `getTickerEarnings` failover from primary to demo fallback.
9. **`[MODIFY]` `src/core/providers/CachedNewsDataProvider.ts`**
   - Implement 1-hour (`earningsTtlMs = 3_600_000`) TTL caching and in-flight deduplication for `getTickerEarnings`, wired into `clearCache`.
10. **`[MODIFY]` `src/core/stores/newsStore.ts`**
    - Update `selectStoriesForNewsTab` and `selectTickerNewsForDisplay` for the 5-tier scale (`critical | high | notable` actionable; `routine` opt-in fallback; `noise` always suppressed).
    - Add `DEFAULT_MARKET_NEWS_COLLAPSED_LIMIT` (`10`), `MAX_MARKET_SPOTLIGHT_STORIES` (`3`), and `selectMarketNewsForDisplay`.
    - Add `tickerEarningsBySymbol`, `loadingEarningsBySymbol`, `earningsErrorBySymbol`, and `loadTickerEarnings`.
11. **`[MODIFY]` `src/ui/watchlist/WatchlistSidebar.tsx`**
    - Narrow sidebar to `w-56` (`224px`), compact padding (`p-2.5` / `px-2.5 py-2`), icon-only `+` submit button, and floating `w-64 sm:w-72` autocomplete dropdown.
12. **`[MODIFY]` `src/features/news/NewsStoryInspector.tsx`**
    - Update `getImpactBadgeClass` and `getImpactLabel` for all 5 tiers (`Critical`, `High`, `Notable`, `Routine`, `Noise`) and add `signalTrace` hover tooltip on the inspector tier badge.
13. **`[MODIFY]` `src/features/news/NewsDashboardView.tsx`**
    - Render Top 1–3 `Critical`/`High` Spotlight block (`news-spotlight-section` with 1-line `whyItMatters`) + Compact Single-Line List (`news-compact-list`) + 10-story cap with `Show more` / `Show less` (`news-feed-show-more-btn` / `news-feed-show-less-btn`), plus `signalTrace` hover tooltips on tier badges.
14. **`[NEW]` `src/features/news/StockEarningsStrip.tsx`**
    - Implement the slim side-by-side SEC Latest Report single link & Next Earnings countdown (`Est.` vs `BMO`/`AMC`) strip.
15. **`[MODIFY]` `src/features/news/StockNewsSection.tsx`**
    - Add `signalTrace` hover tooltips on tier badges and update filtered-empty copy for 5-tier actionable vs. routine fallback.
16. **`[MODIFY]` `src/features/chart/DailySessionSplitView.tsx`**
    - Render `<StockEarningsStrip />` directly above `<StockNewsSection />` inside `StockDetailSplitPanel` when `newsStore` is provided and `report.instrumentType === 'stock'` (hidden for `'etf'`).
17. **`[MODIFY]` `src/core/__tests__/news-core.test.ts`**
    - Update 3-tier fixtures to 5-tier values and add Milestone 26 unit tests for 5-tier deterministic calibration, LLM anti-inflation caps & score sync, `selectMarketNewsForDisplay` spotlight partitioning, pure earnings date projection/countdown helpers, and `getTickerEarnings` caching/failover/store flows.
18. **`[MODIFY]` `src/test/news-proxy.test.ts`**
    - Update `/api/news/curate` assertions for 5-tier normalization (`critical | high | notable | routine | noise` + legacy `medium -> notable` alias) and add tests for `GET /api/news/earnings?symbol=NVDA` SEC EDGAR parsing, `10-Q`/`10-K` link extraction, `8-K 2.02` cadence projection, caching, and invalid symbol rejection (`400`).
19. **`[MODIFY]` `src/features/news/__tests__/news-ui.test.tsx`**
    - Update UI fixtures to 5-tier values and add Milestone 26 tests for `WatchlistSidebar` `w-56` compact markup, `NewsDashboardView` Spotlight (`whyItMatters` shown on spotlight, omitted on compact rows) + 10-item `Show more`, tier badge `signalTrace` tooltips, and `StockEarningsStrip` rendering on stocks (`NVDA`, `AAPL`) while remaining hidden on ETFs (`SPY`, `QQQ`).

---

## 5. Verification & Test Matrix

### 5.1 Headless Core Unit Tests (`src/core/__tests__/news-core.test.ts`)
1. **5-Tier Deterministic Scoring Differentiation**:
   - Official `fed_press` FOMC rate action or 3-source macro shock scores `>= 82` (`'critical'`).
   - Single-source earnings beat / FDA approval / M&A catalyst scores `64..81` (`'high'`).
   - Standard single-outlet sector trend / product preview scores `45..63` (`'notable'`).
   - Minor corporate administrative/guidelines update scores `25..44` (`'routine'`).
   - Clickbait listicle (`"3 Stocks to Buy..."`) scores `<= 24` (`'noise'`).
2. **Post-LLM Anti-Inflation Caps & Score-to-Tier Sync**:
   - When a mock LLM response marks 8 out of 10 stories `'critical'`, `applyLlmCurationPatches` caps `'critical'` to `maxCritical` (`2`), demotes excess to `'high'` (capped at `maxHigh = 4`) and `'notable'`, and clamps every story's `importanceScore` into its final tier's band so sorted stories strictly follow `critical > high > notable > routine > noise`.
3. **`selectMarketNewsForDisplay` Spotlight + 10-Item Cap**:
   - With 2 `critical`, 3 `high`, 8 `notable`, 2 `routine`, and 1 `noise` stories:
     - `allEligibleStories` has `13` items (`routine` and `noise` excluded).
     - Collapsed (`isExpanded: false`): `spotlightStories` contains the top `3` (`2 critical + 1 high`), `compactStories` contains the next `7` (`2 high + 5 notable`), `visibleCount === 10`, `hiddenCount === 3`, `canExpand === true`.
     - When a quiet tab has only `4` `notable` stories (`0 critical`, `0 high`): `spotlightStories` is `[]` and `compactStories` has `4` items.
4. **`selectTickerNewsForDisplay` Routine Fallback vs. Permanent Noise Suppression**:
   - When a ticker has `0` actionable stories, `2` `'routine'` stories, and `1` `'noise'` story: `hasLowImpactFallback === true`, `lowImpactStories` contains only the `2` `'routine'` stories (never `'noise'`).
5. **Earnings Date Projection & Countdown Math + Store/Provider Pipeline**:
   - `projectNextQuarterlyEarningsDate('2026-11-18', nowSec)` advances in 91-day increments and avoids Saturday/Sunday.
   - `formatEarningsCountdown` returns `'Today'`, `'Tomorrow'`, and `'in Xd'` deterministically in UTC.
   - `ProxyNewsProvider.getTickerEarnings` uses Finnhub confirmed calendar date + `AMC`/`BMO` (`isNextEarningsEstimated: false`) when Finnhub returns an upcoming row, and falls back to SEC projected date (`isNextEarningsEstimated: true`) otherwise.
   - `CachedNewsDataProvider` deduplicates concurrent `getTickerEarnings` calls and `ResilientNewsDataProvider` fails over cleanly to `DeterministicDemoNewsProvider`.

### 5.2 Server Proxy Tests (`src/test/news-proxy.test.ts`)
1. **`GET /api/news/earnings?symbol=NVDA`**:
   - Resolves `NVDA` via built-in CIK fast-map (`0001045810`), fetches mocked `data.sec.gov/submissions/CIK0001045810.json`, extracts the latest `10-Q` / `10-K` direct `https://www.sec.gov/Archives/edgar/data/1045810/...` URL, computes `nextEarningsDate` from a newer `8-K` Item `2.02` (or `10-Q`), and returns `X-MarketView-Cache: HIT` on repeat call.
   - Rejects path traversal / invalid symbols (`?symbol=../etc`) with HTTP `400`.
2. **5-Tier `/api/news/curate` Normalization**:
   - Accepts `'critical' | 'high' | 'notable' | 'routine' | 'noise'` and gracefully maps legacy `'medium' -> 'notable'` and `'low' -> 'routine'`.

### 5.3 Feature & UI Tests (`src/features/news/__tests__/news-ui.test.tsx`)
1. **Compact `WatchlistSidebar`**:
   - Renders `w-56` container class, preserves `data-shortcut-search="true"` and `"Add ticker (e.g. NVDA, NFLX)..."` placeholder, and uses compact icon-only `aria-label="Add ticker"` button.
2. **`NewsDashboardView` Spotlight vs. Compact Rows & Badge Tooltips**:
   - Renders `data-testid="news-spotlight-section"` with 1-line `whyItMatters` takeaway for top `Critical`/`High` stories, renders `data-testid="news-compact-list"` **without** `whyItMatters` on remaining stories, renders `data-testid="news-feed-show-more-btn"` when `> 10` actionable stories exist, and includes `signalTrace` explanation in tier badge `title` attributes.
3. **`StockEarningsStrip` in `StockDetailSplitPanel`**:
   - Renders `data-testid="stock-earnings-strip"`, single external `10-Q`/`10-K` SEC link (`data-testid="stock-latest-earnings-link"`), next earnings date (`data-testid="stock-next-earnings-date"`), countdown (`data-testid="stock-next-earnings-countdown"`), and `Est.` badge (`data-testid="stock-next-earnings-est-badge"`) for individual stocks (`NVDA`, `AAPL`).
   - Does **NOT** render `data-testid="stock-earnings-strip"` when viewing ETFs (`SPY`, `QQQ`).

### 5.4 Mandatory Sign-Off Commands
```bash
npm run typecheck
npm run test
```
Both commands MUST pass with zero TypeScript errors and zero failing tests across the entire suite (including `architecture-boundaries.test.ts` and `mobile-portability.test.ts`).
