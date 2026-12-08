# Milestone 28 — Full-Article Story Summaries & High-Signal Category Briefs

> **Status**: Ready for Execution  
> **Scope**: Upgrades the Market News Window (`NewsBriefStrip` + `NewsStoryInspector`) so users can absorb both per-category developments and individual news stories in **3–5 high-signal lines** without clicking out to external articles:
> 1. **Hybrid Full-Article Extraction & Summarization**: Prefetches full article bodies for up to **6** top critical/lead 24h stories during the single blocking Market News load (feeding both Category Briefs and instant critical story summaries), and fetches + summarizes all other stories **on-demand** when clicked in `NewsStoryInspector` (with 30-min server + client TTL caching, non-paywall source priority, and graceful paywall fallback).
> 2. **High-Signal Category Briefs (Zero Meta-Filler)**: Replaces the generic narrative paragraph (e.g., *"Macro & Policy coverage over the last 24 hours skews bullish across 4 catalysts..."*) with **2–3 concrete cross-story factual bullets** plus a dedicated **`Market Impact:`** takeaway line, powered by LLM synthesis when configured and genuine fact-extracting deterministic synthesis (never template filler) when offline/no-LLM.
> 3. **Full-Article Story Inspector**: Keeps the highlighted top **`Market Impact`** callout (upgraded from generic `Why It Matters`) and replaces the short/duplicate `Story Snippet` with a **3–5 sentence `Article Summary` prose paragraph** covering what the full article actually reports, with non-duplicate filtering, inline loading shimmer on first click, and explicit paywall preview attribution when every outlet in the cluster blocks server fetch.
> 4. **Out of Scope**: `StockNewsSection` and `StockEarningsStrip` (chart Split Panel) remain unchanged in this slice.

---

## 1. Slice Scope & Architectural Invariants Check

### Goals
1. **SSRF-Safe Server Article Extraction (`api/news-shared.mjs` & `api/news.mjs`)**:
   - Add two allowlisted routes under `/api/news/*`:
     - `POST /api/news/articles` — batch-extracts clean main-body text for up to **6** story clusters in parallel during `getMarketNews()` (hard **2.5s–3.0s** per-URL timeout, capped 250 KB HTML read, 30-min URL cache including negative paywall caching).
     - `POST /api/news/story-summary` — on-demand single-story extraction + 3–5 sentence `Article Summary` + concrete `Market Impact` generation (uses server/BYOK LLM when configured, or deterministic extractive summarizer directly on the extracted article body when no LLM is available; 30-min server cache).
   - **Non-Paywall Cluster Source Priority**: For any multi-outlet cluster, prioritize server-readable financial outlets (`federalreserve.gov` -> `cnbc.com` -> `finance.yahoo.com` / `news.yahoo.com` -> wire/other allowlisted hosts -> `marketwatch.com` / `wsj.com`) and stop at the first source yielding clean article body text.
   - **Strict SSRF Defense**: Enforce an explicit HTTPS publisher hostname allowlist (`ALLOWED_ARTICLE_HOST_SUFFIXES`), reject IP literals, `localhost`, private networks, non-HTTPS protocols, embedded credentials, and validate redirect targets (`redirect: 'manual'` with max 3 validated hops).
2. **Single Blocking Prefetch for Critical & Lead Stories**:
   - Inside `ProxyNewsProvider.getMarketNews()`, immediately after Stage-1 scoring (`buildScoredNewsStories`), select up to **6** stories (`MAX_PREFETCH_ARTICLES = 6`): all 24h `critical` stories first, then the #1 ranked 24h story of each populated category tab not yet covered.
   - Fetch their clean article bodies via `POST /api/news/articles`, attach deterministic extractive summaries + access status right away, pass truncated `extractedExcerpt` (~1,000 chars per prefetched story) into `POST /api/news/curate`, and merge LLM `articleSummary`, `whyItMatters`, and structured per-tab `briefs` before returning `MarketNewsSnapshot`.
   - Result: Category Briefs and critical story summaries render already enriched on first paint without requiring a second visual redraw.
3. **High-Signal Category Briefs (`CategoryNewsBrief`)**:
   - Structure every populated 24h category brief as:
     - `keyPoints`: **2–3** (up to 4) concise factual bullets covering concrete developments, actors, and numbers across related stories in that category.
     - `marketImpact`: **1** crisp 1–2 sentence takeaway explaining the net impact on rates, sectors, or bellwether stocks.
   - **Zero Meta-Filler Rule**: Strictly ban meta-openers such as *"Macro & Policy coverage over the last 24 hours skews bullish across 4 catalysts..."* in both LLM prompts and deterministic synthesis. Enforce with an explicit `isMetaFillerSentence()` guard.
   - **Quiet-Day Preserved**: Categories with `0` actionable stories in the last 24h continue rendering `overallTone: 'Quiet'`, `isQuiet: true`, `keyPoints: []`, `marketImpact: null`, and `summary: "Quiet day in <Category> — no major catalysts in the last 24h."`.
4. **Upgraded `NewsStoryInspector` (Market Impact + 3–5 Sentence Article Summary)**:
   - Highlighted top callout labeled **`Market Impact`** (replacing `Why It Matters`) displaying concrete event-to-market transmission rather than Mad-Libs outlet-count prose.
   - **`Article Summary`** section (replacing `Story Snippet`) displaying a **3–5 sentence prose paragraph** summarizing the full article, with:
     - Instant display for prefetched critical/lead stories and cached stories.
     - Automatic on-demand `newsStore.loadStorySummary(storyId)` trigger on click for non-prefetched stories, showing a clean inline loading skeleton while fetching.
     - Outlet provenance pill (`via CNBC`) and explicit `Preview only (paywalled)` badge when `summaryAccessStatus === 'paywalled_fallback'`.
     - Strict headline-deduplication filter so `Article Summary` never merely repeats `story.title`.

### Architectural Invariants Check
- [x] **Strict Headless Core (`src/core/`)**: Zero imports from `src/ui/**`, `src/features/**`, `react`, `react-dom`, `lightweight-charts`, or browser DOM globals (`window`, `document`, `localStorage`, `HTMLElement`). **CRITICAL**: Do NOT use `window` or `document` even as standalone local variable or parameter identifiers in `src/core/**` (enforced by `src/core/__tests__/architecture-boundaries.test.ts`).
- [x] **Market & News Data Adapter Pattern**: Zero direct `fetch()` calls in `src/ui/**` or `src/features/**`. All market feeds, batch article extraction, LLM curation, and on-demand story summaries flow strictly through `NewsDataProvider` (`ProxyNewsProvider` -> `ResilientNewsDataProvider` -> `CachedNewsDataProvider`).
- [x] **Zod Boundary Validation**: All new/updated schemas (`ArticleAccessStatusSchema`, `StorySummaryResultSchema`, `ArticleExtractResultSchema`, updated `NewsStorySchema`, `CategoryNewsBriefSchema`, `LlmCategoryBriefPatchSchema`, `LlmCuratedStoryPatchSchema`) are defined in `src/core/schemas/news.ts` and parsed at provider boundaries.
- [x] **Logical Chart Coordinates (`ChartOverlayPlugin`)**: Untouched — no chart annotations or pixel coordinates are modified.
- [x] **Storage Repository**: Article summaries, extraction caches, and category briefs remain ephemeral runtime/session state and are never persisted to `IndexedDBStorageRepository` or Cloud Sync.

---

## 2. Headless Core & Proxy Contracts (`src/core/` & `api/`)

### 2.1 Zod Schemas (`src/core/schemas/news.ts`)

Note: MarketView uses `zod@^3.24.2` with `strict: true` and `noUncheckedIndexedAccess: true`.

#### A. Article Access & On-Demand Summary Schemas
Add the following schemas and exported types to `src/core/schemas/news.ts`:

```ts
export const ArticleAccessStatusSchema = z.enum([
  'none',
  'full',
  'partial',
  'paywalled_fallback',
]);
export type ArticleAccessStatus = z.infer<typeof ArticleAccessStatusSchema>;

export const StorySummaryResultSchema = z.object({
  storyId: z.string().min(1),
  /** Cohesive 3-5 sentence prose summary covering the full article */
  articleSummary: z.string().min(1),
  /** Concrete 1-2 sentence Market Impact takeaway */
  whyItMatters: z.string().min(1),
  accessStatus: z.enum(['full', 'partial', 'paywalled_fallback']),
  /** Outlet whose article body was extracted (e.g. 'CNBC'), or null when fallback-only */
  sourceUsed: z.string().nullable().default(null),
  curationMode: NewsCurationModeSchema,
  modelLabel: z.string().nullable().default(null),
  fetchedAt: z.number().int().positive(),
});
export type StorySummaryResult = z.infer<typeof StorySummaryResultSchema>;

export const BatchArticleExtractItemSchema = z.object({
  clusterId: z.string().min(1),
  extractedText: z.string().default(''),
  extractedSentences: z.array(z.string().min(1)).default([]),
  sourceUsed: z.string().nullable().default(null),
  accessStatus: z.enum(['full', 'partial', 'paywalled_fallback']),
});
export type BatchArticleExtractItem = z.infer<
  typeof BatchArticleExtractItemSchema
>;
```

#### B. Updated `NewsStorySchema`
Extend `NewsStorySchema` with defaulted full-article summary fields (100% backwards-compatible with existing fixtures):

```ts
export const NewsStorySchema = z.object({
  // ...existing fields unchanged...
  /** Full-article 3-5 sentence prose summary (prefetched for critical/lead stories, or loaded on click) */
  articleSummary: z.string().nullable().default(null),
  /** Extraction state of articleSummary */
  summaryAccessStatus: ArticleAccessStatusSchema.default('none'),
  /** Outlet name whose body was extracted for articleSummary (e.g. 'CNBC') */
  summarySource: z.string().nullable().default(null),
  /** Curation mode that produced articleSummary */
  summaryCurationMode: NewsCurationModeSchema.nullable().default(null),
  /** Optional model label that produced articleSummary */
  summaryModelLabel: z.string().nullable().default(null),
});
```

#### C. Upgraded `CategoryNewsBriefSchema`
Extend `CategoryNewsBriefSchema` to carry structured high-signal bullets + explicit Market Impact line alongside `summary`:

```ts
export const CategoryNewsBriefSchema = z.object({
  tabId: NewsTabIdSchema,
  overallTone: NewsBriefToneSchema,
  /** 2-3 (max 4) concrete cross-story factual bullets; empty array when isQuiet=true */
  keyPoints: z.array(z.string().min(1)).max(4).default([]),
  /** Distinct 1-2 sentence net Market Impact takeaway; null when isQuiet=true */
  marketImpact: z.string().nullable().default(null),
  /** Quiet-day copy or joined text summary for accessibility/compatibility */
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
```

#### D. Updated Stage-2 LLM Patch Schemas
Update `LlmCuratedStoryPatchSchema` and `LlmCategoryBriefPatchSchema`:

```ts
export const LlmCuratedStoryPatchSchema = z.object({
  clusterId: z.string().min(1),
  impactTier: NewsImpactTierSchema,
  whyItMatters: z.string().min(1).max(320),
  /** Optional 3-5 sentence prose summary populated when extractedExcerpt was supplied */
  articleSummary: z.string().min(1).max(950).optional(),
  tone: NewsToneSchema,
  promoteToMarketWindow: z.boolean().default(false),
  sectors: z.array(NewsSectorSchema).min(1).optional(),
  relatedTickers: z.array(TickerSymbolSchema).optional(),
});
export type LlmCuratedStoryPatch = z.infer<typeof LlmCuratedStoryPatchSchema>;

export const LlmCategoryBriefPatchSchema = z.object({
  overallTone: z.enum(['Risk-On', 'Cautious', 'Risk-Off', 'Mixed']),
  keyPoints: z.array(z.string().min(1).max(260)).min(1).max(4),
  marketImpact: z.string().min(1).max(320),
});
export type LlmCategoryBriefPatch = z.infer<typeof LlmCategoryBriefPatchSchema>;
```

---

### 2.2 Pure Core Analytics, Extractive Summarization & Brief Synthesis (`src/core/analytics/newsScoring.ts`)

Add the following constants and pure functions (strictly zero-DOM, no `window`/`document` identifiers):

#### A. Constants & Prefetch Cluster Selection
```ts
export const MAX_PREFETCH_ARTICLES = 6;
export const MAX_EXTRACTED_EXCERPT_CHARS = 1_100;

export interface PrefetchArticleClusterTarget {
  clusterId: string;
  title: string;
  sources: Array<{
    sourceName: string;
    sourceId: string;
    url: string;
    title: string;
  }>;
}

/**
 * Selects up to MAX_PREFETCH_ARTICLES (6) 24h market-eligible stories for full-article prefetch:
 * 1. All 24h 'critical' stories ranked by importanceScore desc, publishedAt desc.
 * 2. The #1 ranked 24h story of each populated sector tab not yet represented.
 * 3. Remaining slots (if any) filled by top 24h 'high' stories globally.
 */
export function selectPrefetchArticleClusters(
  stories: readonly NewsStory[],
  nowSec: number,
  options?: { maxArticles?: number; lookbackSec?: number }
): PrefetchArticleClusterTarget[]
```

#### B. Headline-Duplication & Meta-Filler Guards
```ts
/**
 * Returns true if a candidate sentence is effectively a duplicate or trivial echo of the headline
 * (normalized substring match OR canonical token Jaccard >= 0.72 OR >= 85% of sentence tokens inside headline).
 */
export function isNearDuplicateOfHeadline(sentence: string, title: string): boolean

/**
 * Returns true if a sentence starts with banned generic meta-commentary such as:
 * - "Macro & Policy coverage over the last 24 hours skews..."
 * - "Broad market coverage over the last 24 hours..."
 * - "Over the last/past 24 hours, coverage..."
 * - "Today's coverage leans..."
 */
export function isMetaFillerSentence(sentence: string): boolean
```

#### C. Deterministic 3–5 Sentence Extractive Article Summarizer
```ts
/**
 * Builds a clean 3-5 sentence prose paragraph from extracted article sentences (or multi-outlet RSS fallback):
 * 1. Splits text into normalized sentences (filtering boilerplate like "Sign up for...", "Read more:", "Subscribe", "Watch now", cookie banners, and author bylines).
 * 2. Filters out sentences where isNearDuplicateOfHeadline(sentence, title) === true.
 * 3. Scores remaining sentences by:
 *    - Lead position bonus (first 4 non-duplicate sentences carry core inverted-pyramid facts)
 *    - Quantitative/factual density (percentages, dollar figures, basis points, dates, guidance numbers)
 *    - Entity/ticker density (mentions of relatedTickers or bellwether companies)
 *    - Action/decision verbs (announced, reported, cut, raised, approved, forecast, fell, surged, warned)
 * 4. Greedily picks 3-5 non-redundant sentences (rejecting candidates with >0.60 token Jaccard against already chosen sentences), then re-orders them in original article order so prose reads coherently.
 * 5. When extracted text is empty/paywalled, synthesizes a concise multi-outlet digest from non-duplicate RSS descriptions + distinct cluster outlet angles (explicitly avoiding echoing the headline verbatim).
 */
export function buildExtractiveArticleSummary(params: {
  title: string;
  extractedSentences?: readonly string[];
  extractedText?: string;
  rssSummary?: string;
  clusterSourceTitles?: readonly string[];
  relatedTickers?: readonly TickerSymbol[];
  targetMinSentences?: number; // default 3
  targetMaxSentences?: number; // default 5
}): string
```

#### D. Upgraded Concrete `Market Impact` (`buildDeterministicMarketImpact`)
Replace the old Mad-Libs `buildDeterministicWhyItMatters()` (`"Systemic X catalyst involving Y, corroborated across N outlets..."`) with concrete, catalyst-grounded market transmission text:
- Inputs: `{ title, summary, extractedText?, catalyst, sectors, relatedTickers, tone, placementScope }`.
- Behavior:
  - Extracts any concrete quantitative anchor or decision phrase from `extractedText`/`summary`/`title` when present (e.g., `"25 bps"`, `"$10 billion"`, `"Q4 revenue"`, `"tariffs"`, `"FDA approval"`).
  - Maps `(catalyst, tone, sectors, relatedTickers)` to a concrete transmission channel rather than meta-counting outlets:
    - `central_bank` / `macro_release`: rate-cut/hike repricing, 2Y/10Y Treasury yields, USD, and duration-sensitive equity multiples.
    - `geopolitics`: tariff/supply-chain cost pass-through, cross-border revenue exposure, and energy/commodity risk premia.
    - `earnings` / `guidance`: direct earnings revision & peer valuation read-through for `<tickers>` and `<sector>`.
    - `deal_ma` / `product_launch`: capex/capacity cycle, competitive share shift, and ecosystem read-through for `<tickers>`.
    - `regulatory`: approval/compliance overhang or revenue unlock for `<tickers>` and `<sector>` peers.
  - Never includes boilerplate phrases like `"reported by a primary financial outlet"` or `"corroborated across N outlets"` (corroboration already lives in `Signal Breakdown` and the `N outlets` badge).

#### E. High-Signal Deterministic Category Brief Synthesis (`buildCategoryNewsBrief`)
Completely replace `synthesizeNarrativeSummary()` (deleting the `"coverage over the last 24 hours skews..."` template forever):
- **Quiet Tab (`storyCount24h === 0`)**:
  - `overallTone: 'Quiet'`, `isQuiet: true`, `keyPoints: []`, `marketImpact: null`, `summary: formatQuietCategorySummary(tabId)`, `storyCount24h: 0`.
- **Populated Tab (`storyCount24h > 0`)**:
  - **`keyPoints` (2–3 concrete bullets, up to 3 when >=3 stories, 1–2 when 1–2 stories)**:
    - Selects the top 2–3 distinct 24h stories in the tab (preferring stories with extracted `articleSummary`, then distinct catalyst/entity diversity so two stories on the exact same sub-topic don't repeat).
    - For each selected story, extracts the highest-signal concrete factual sentence from `story.articleSummary` or non-duplicate `story.summary` — or synthesizes a compact factual statement anchored on the story's concrete event + entities (never copying `"Title (Source)"`, and strictly passing `!isMetaFillerSentence(point)`).
    - Keeps each bullet crisp (`<= 220` chars).
  - **`marketImpact` (1 crisp 1–2 sentence line, `<= 280` chars)**:
    - Synthesizes the net cross-story market implication across the tab's 24h stories: directional skew (`bullish` / `bearish` / `mixed` / `cautious`), key affected tickers (up to 4) or asset classes (Treasury yields, crude/power, mega-cap AI, bank dealmaking, GLP-1/biotech), and dominant transmission mechanism (e.g., *"Rate-cut patience keeps pressure on Treasury yields and long-duration growth multiples, while energy and tariff headlines add near-term inflation sensitivity."*).
    - Strictly passes `!isMetaFillerSentence(marketImpact)`.
  - **`summary`**: Set to `[...keyPoints, `Market Impact: ${marketImpact}`].join(' ')` for clean text fallback/compatibility.

#### F. Applying Prefetched Extracts & Stage-2 LLM Patches
Add helper `attachPrefetchedExtracts(stories, extracts, options)` and update `selectLlmCurationCandidates` + `applyLlmCurationPatches`:
- `attachPrefetchedExtracts`:
  - Matches `BatchArticleExtractItem[]` by `clusterId`.
  - Runs `buildExtractiveArticleSummary()` on extracted sentences/text (or RSS fallback) to populate `articleSummary`, `summaryAccessStatus`, `summarySource`, `summaryCurationMode: isEstimated ? 'demo' : 'deterministic'`, and upgrades `whyItMatters` via `buildDeterministicMarketImpact()` using the extracted body text.
  - Also retains an in-memory map `extractedTextByClusterId: Map<string, string>` (capped to `MAX_EXTRACTED_EXCERPT_CHARS = 1_100` chars per cluster) to feed into `selectLlmCurationCandidates()`.
- `selectLlmCurationCandidates(stories, nowSec, options?)`:
  - Accepts optional `extractedExcerptById?: ReadonlyMap<string, string>`.
  - Attaches `extractedExcerpt` (up to `1_100` chars) ONLY on the ≤6 prefetched clusters so total request size stays compact (`~15–22 KB`, well under the raised `CURATE_MAX_BODY_BYTES = 128 KB` limit).
- `applyLlmCurationPatches(stories, curation, updatedAtSec?)`:
  - On each patched story:
    - Applies `whyItMatters` (rejecting meta-filler if any).
    - If `patch.articleSummary` is present and valid (and not a near-duplicate of `story.title`), sets `articleSummary: patch.articleSummary`, `summaryCurationMode: llmCurationMode`, `summaryModelLabel: curation.model` (preserving `summaryAccessStatus` and `summarySource` from extraction!).
  - On each populated 24h tab brief:
    - Filters `llmPatch.keyPoints` through `!isMetaFillerSentence(p)`. If at least 1 valid keyPoint and non-meta `llmPatch.marketImpact` remain, constructs `CategoryNewsBrief` with `keyPoints`, `marketImpact`, and joined `summary`, tagged with `llmCurationMode` & `curation.model`.
    - Otherwise falls back cleanly to `buildCategoryNewsBrief(sortedStories, tab.id, ...)` for that tab.

---

### 2.3 Server Proxy, Article Extractor & LLM Prompts (`api/news-shared.mjs` & `api/news.mjs`)

#### A. Route Resolution (`api/news-shared.mjs` -> `resolveNewsRoute`)
Extend allowed subroutes from 5 to 7:
- Existing: `feed`, `ticker`, `status`, `curate`, `earnings`
- New:
  - `articles` (`POST /api/news/articles`) — batch extract up to 6 story clusters
  - `story-summary` (`POST /api/news/story-summary`) — on-demand single-story extract + 3–5 sentence summary + Market Impact

#### B. SSRF-Safe Publisher Hostname Allowlist & Non-Paywall Priority (`api/news-shared.mjs`)
```js
export const ARTICLE_FETCH_TIMEOUT_MS = 2_800;
export const ARTICLE_MAX_HTML_BYTES = 262_144; // 256 KB read cap
export const ARTICLE_EXTRACT_TTL_MS = 1_800_000; // 30 minutes (positive & negative paywall cache)
export const STORY_SUMMARY_TTL_MS = 1_800_000; // 30 minutes
export const CURATE_MAX_BODY_BYTES = 128 * 1024; // 128 KB (accommodates <=6 extracted excerpts)

export const ALLOWED_ARTICLE_HOST_SUFFIXES = Object.freeze([
  'federalreserve.gov',
  'sec.gov',
  'cnbc.com',
  'yahoo.com',
  'marketwatch.com',
  'wsj.com',
  'reuters.com',
  'bloomberg.com',
  'barrons.com',
  'ft.com',
  'apnews.com',
  'investors.com',
  'benzinga.com',
  'seekingalpha.com',
  'foxbusiness.com',
  'investing.com',
  'businesswire.com',
  'prnewswire.com',
  'globenewswire.com',
  'morningstar.com',
  'thestreet.com',
  'zacks.com',
  'tipranks.com',
]);
```
- `validateArticleFetchUrl(rawUrl)`:
  - Requires `https:` protocol only, no username/password, no IPv4/IPv6 literals, no `localhost` / `.local` / `.internal`.
  - Requires `hostname === suffix || hostname.endsWith('.' + suffix)` for an entry in `ALLOWED_ARTICLE_HOST_SUFFIXES`.
- `getArticleSourcePriority(url)` (lower number = tried first):
  - `1`: `federalreserve.gov`, `sec.gov`, `businesswire.com`, `prnewswire.com`, `globenewswire.com` (official/wire, never paywalled)
  - `2`: `cnbc.com`, `apnews.com`, `foxbusiness.com` (reliably readable server-side)
  - `3`: `finance.yahoo.com`, `news.yahoo.com`, `yahoo.com`, `benzinga.com`, `morningstar.com`, `zacks.com`, `tipranks.com`, `thestreet.com`
  - `4`: other allowlisted hosts
  - `5`: `marketwatch.com`, `wsj.com`, `barrons.com`, `ft.com`, `bloomberg.com`, `seekingalpha.com` (frequently paywalled / bot-gated; tried only if higher-priority cluster sources are absent or fail)
- Safe redirect handling: fetch with `redirect: 'manual'` and follow up to 3 `301/302/303/307/308` hops ONLY when the resolved `Location` URL also passes `validateArticleFetchUrl()`.

#### C. Pure Zero-DOM HTML Article Body Extractor (`extractArticleContentFromHtml` in `api/news-shared.mjs`)
1. Detect paywall/bot-block signals (HTTP 401/403/429, DataDome/Cloudflare/PerimeterX/CAPTCHA markers, or `"Subscribe to read"`, `"Already a subscriber?"`, `"Sign in to read the full article"` when extracted body < 350 chars).
2. Extract clean text via layered strategy:
   - **Layer 1 (JSON-LD `NewsArticle` / `Article`)**: Parse `<script type="application/ld+json">` for `articleBody` when >= 250 chars (CNBC, Yahoo, and many financial sites embed clean full `articleBody` in JSON-LD!).
   - **Layer 2 (Semantic `<article>` / `<main>` `<p>` extraction)**: Strip `<script>`, `<style>`, `<nav>`, `<header>`, `<footer>`, `<aside>`, `<form>`, `<figure>`, `<figcaption>`, `<noscript>`, `<svg>`, then extract `<p>` blocks (preferring inside `<article>` or `<main>` when present), decode entities, collapse whitespace, and drop boilerplate paragraphs (<= 40 chars, newsletter signups, cookie prompts, `"Read more:"`, `"Watch live"`, copyright notices, photo credits).
   - **Layer 3 (`meta[name="description"]` / `og:description`)**: Fallback only if Layers 1–2 yield < 200 chars -> marks `accessStatus: 'partial'` (or `'paywalled_fallback'` if paywall marker detected).
3. Classify `accessStatus`:
   - `'full'`: clean body >= 450 chars and >= 3 clean non-boilerplate sentences.
   - `'partial'`: clean body 180–449 chars (e.g. teaser / opening lead only).
   - `'paywalled_fallback'`: < 180 chars or blocked/paywalled across all attempted cluster URLs.
4. Cap returned `extractedText` to `2_400` chars and `extractedSentences` to top `14` clean sentences.

#### D. Upgraded LLM Prompts (`api/news-shared.mjs`)
1. **`mode: 'market'` (`buildCurationPrompt`)**:
   - Accepts up to 36 candidates; prefetched critical/lead candidates carry `extractedExcerpt` (<= 1,100 chars of clean article body).
   - Strict JSON output shape:
     ```json
     {
       "briefs": {
         "headline": {
           "overallTone": "Risk-On|Cautious|Risk-Off|Mixed",
           "keyPoints": [
             "Concrete cross-story fact #1 with actors/numbers...",
             "Concrete cross-story fact #2..."
           ],
           "marketImpact": "1-2 sentence net impact on rates, sectors, or key tickers."
         }
       },
       "stories": [
         {
           "clusterId": "...",
           "impactTier": "critical|high|notable|routine|noise",
           "whyItMatters": "1-2 sentence concrete Market Impact...",
           "articleSummary": "3-5 sentence full-article prose summary (REQUIRED when extractedExcerpt is present)...",
           "tone": "bullish|bearish|mixed|neutral",
           "promoteToMarketWindow": false,
           "sectors": ["..."],
           "relatedTickers": ["..."]
         }
       ]
     }
     ```
   - Explicit negative constraints in prompt:
     - **NEVER** start any `keyPoints` item or `marketImpact` with meta-filler such as *"Macro & Policy coverage over the last 24 hours skews bullish across 4 catalysts..."*, *"Broad market coverage over the last 24 hours..."*, or *"Today's news leans..."*. Lead immediately with what actually happened, concrete figures/decisions, and market impact.
     - Synthesize across related stories within each tab; never copy headlines verbatim.
     - For every candidate that includes `extractedExcerpt`, generate `articleSummary`: **3–5 crisp sentences** (320–850 chars) covering what the whole article reports (facts, numbers, decisions, context) so the reader does not need to open the link; never repeat the headline as sentence 1.
     - For `whyItMatters` (displayed as **Market Impact**): state the concrete market/sector/ticker transmission channel (rates, margins, valuation, peers), never generic outlet-count boilerplate.
2. **New `mode: 'story'` (`invokeStorySummaryLlm` in `api/news-shared.mjs`)**:
   - Used by `POST /api/news/story-summary` when server or BYOK LLM is configured.
   - Input: `{ title, primarySource, catalyst, sectors, relatedTickers, extractedText, rssSummary, clusterTitles, accessStatus }`.
   - Returns exact JSON: `{"articleSummary":"3-5 sentences...","whyItMatters":"1-2 sentences..."}`.
   - Prompt explicitly instructs: summarize what the whole article actually said in 3–5 concrete sentences (facts, numbers, rationale, outlook) so the user doesn't need to click out; do NOT echo the headline verbatim; do NOT invent facts not present in the provided text; if `accessStatus === 'paywalled_fallback'`, synthesize concisely from the available multi-outlet headlines/descriptions without hallucinating details.
3. **Graceful Legacy Compatibility (`normalizeLlmJsonOutput`)**:
   - If a custom OpenAI-compatible model returns legacy `briefs[tabId].summary` (string) without `keyPoints`/`marketImpact`, split cleanly into sentences (dropping any meta-filler opener) so `keyPoints` and `marketImpact` still validate cleanly.

#### E. Server Handlers & Caching (`api/news.mjs`)
- Add `articleExtractCache` (Map<normalizedUrl, { result, timestamp }>, 30-min TTL) + `articleExtractInFlight` deduplication.
- Add `storySummaryCache` (Map<cacheKey, { payload, timestamp }>, 30-min TTL, bypassed for BYOK headers) + `storySummaryInFlight` deduplication.
- `handleArticles(req, res, fetchImpl)`:
  - `POST /api/news/articles` with `{ clusters: Array<{ clusterId, title, sources }> }` (capped at 6 clusters, <= 64 KB body).
  - Runs `Promise.allSettled` across clusters; for each cluster, sorts valid allowlisted URLs by `getArticleSourcePriority()`, tries up to 2 sources sequentially until `accessStatus === 'full'` (stopping early on first full hit), returns `{ results: BatchArticleExtractItem[], fetchedAt }`.
- `handleStorySummary(req, res, fetchImpl, env)`:
  - `POST /api/news/story-summary` with `{ storyId, title, primarySource, catalyst, sectors, relatedTickers, sources, rssSummary }` + optional BYOK headers (`X-MarketView-LLM-*`).
  - Step 1: Extract best available article text across `sources` (reusing `articleExtractCache`!).
  - Step 2: If BYOK or server LLM is configured, call `invokeStorySummaryLlm(...)` with `LLM_FETCH_TIMEOUT_MS` (falling back seamlessly to deterministic extractive digest on LLM error/timeout).
  - Step 3: If no LLM is configured (or LLM fell back), build deterministic 3–5 sentence prose summary from extracted sentences (filtering boilerplate and headline echoes) + deterministic concrete `whyItMatters`.
  - Returns validated `StorySummaryResult` JSON (`Cache-Control: no-store` for BYOK; `s-maxage=900` or `no-store` for server cache).

---

### 2.4 News Providers & Headless Store (`src/core/providers/` & `src/core/stores/newsStore.ts`)

#### A. `NewsDataProvider` Interface (`src/core/providers/NewsDataProvider.ts`)
Add method:
```ts
export interface NewsDataProvider {
  // ...existing methods...
  getStorySummary(
    story: NewsStory,
    options?: NewsQueryOptions
  ): Promise<StorySummaryResult>;
}
```

#### B. Provider Implementations
1. **`ProxyNewsProvider` (`src/core/providers/ProxyNewsProvider.ts`)**:
   - In `getMarketNews(options)`:
     1. Fetch `/api/news/feed?scope=market` (+ optional Finnhub) and run `buildScoredNewsStories()`.
     2. Compute `prefetchTargets = selectPrefetchArticleClusters(stories, fetchedAt)` (up to 6 critical/lead stories).
     3. Call `POST /api/news/articles` with `{ clusters: prefetchTargets }` (bounded `ARTICLE_BATCH_TIMEOUT_MS = 5_000`; non-fatal `try/catch` so RSS + curation still succeed if extraction fails).
     4. Call `attachPrefetchedExtracts(stories, extractItems, { isEstimated: false })` -> returns `{ stories, extractedExcerptById }`.
     5. Build upgraded Stage-1 `briefsByTab = buildMarketNewsBriefsByTab(stories, { nowSec: fetchedAt, isEstimated: false })`.
     6. If LLM curation is enabled (`!options.skipLlm`), call `selectLlmCurationCandidates(stories, fetchedAt, { extractedExcerptById })` -> `POST /api/news/curate` -> `applyLlmCurationPatches(stories, parsedCuration, fetchedAt)`.
     7. Return `MarketNewsSnapshotSchema.parse(...)`.
   - Implement `getStorySummary(story, options)`:
     - Sends `POST /api/news/story-summary` with `{ storyId: story.id, title: story.title, primarySource: story.primarySource, catalyst: story.catalyst, sectors: story.sectors, relatedTickers: story.relatedTickers, sources: story.sources, rssSummary: story.summary }` and `buildByokHeaders(options?.byokLlmConfig)`.
     - Parses and returns `StorySummaryResultSchema.parse(json)`.
2. **`CachedNewsDataProvider` (`src/core/providers/CachedNewsDataProvider.ts`)**:
   - Add `storySummaryCache` (default `storySummaryTtlMs = 1_800_000` = 30 min) and `inFlightStorySummary` deduplication keyed by `${story.id}|${buildOptionsCacheKey(options)}`.
   - Validate via `StorySummaryResultSchema.parse()`.
   - Clear `storySummaryCache` on `clearCache()` or `clearCache('market')` (so toggling BYOK/Refresh gets fresh summaries).
3. **`ResilientNewsDataProvider` (`src/core/providers/ResilientNewsDataProvider.ts`)**:
   - Implement `getStorySummary(story, options)` delegating to `primary.getStorySummary()` with automatic fallback to `fallback.getStorySummary()`.
4. **`DeterministicDemoNewsProvider` (`src/core/providers/DeterministicDemoNewsProvider.ts`)**:
   - Supply rich 3–5 sentence demo article bodies for demo market stories (pre-populating `articleSummary` for critical/lead demo stories in `getMarketNews()`, and returning a rich 3–5 sentence `StorySummaryResult` with `accessStatus: 'full'` and `curationMode: 'demo'` in `getStorySummary()`).

#### C. Headless Store (`src/core/stores/newsStore.ts`)
Extend `NewsState`:
```ts
// On-demand full-article summary state (keyed by story.id)
loadingStorySummaryById: Record<string, boolean>;
storySummaryErrorById: Record<string, string | null>;

// Action
loadStorySummary: (
  storyId: string,
  options?: { force?: boolean }
) => Promise<void>;
```
Behavior of `loadStorySummary(storyId, options)`:
1. Looks up `story` in `get().marketStories` by `storyId`; returns early if not found.
2. If `!options?.force && story.articleSummary && story.summaryAccessStatus !== 'none'`, returns immediately (already hydrated via prefetch or earlier click).
3. Deduplicates concurrent in-flight promises via `activeStorySummaryPromises` Map keyed by `storyId`.
4. Sets `loadingStorySummaryById[storyId] = true`, `storySummaryErrorById[storyId] = null`.
5. Calls `currentProvider.getStorySummary(story, { byokLlmConfig: get().byokLlmConfig })`.
6. Patches the matching story in `marketStories` with:
   - `articleSummary: result.articleSummary`
   - `whyItMatters: result.whyItMatters`
   - `summaryAccessStatus: result.accessStatus`
   - `summarySource: result.sourceUsed`
   - `summaryCurationMode: result.curationMode`
   - `summaryModelLabel: result.modelLabel`
   - `isLlmEnriched: story.isLlmEnriched || result.curationMode === 'llm_gemini' || result.curationMode === 'llm_openai_compatible'`
7. On failure, sets `storySummaryErrorById[storyId] = err.message` and clears `loadingStorySummaryById[storyId] = false`.

---

## 3. UI Layer (`src/features/news/`)

### 3.1 Component Tree & Data Flow
```text
NewsDashboardView
├── Top Toolbar (Title, DEMO badge, 7 Topic Tabs, Sync time, Refresh, Chart)
├── NewsBriefStrip
│   ├── Header Left: "<Tab Label> · Today's Brief" | Tone badge | Curation badge | Model label
│   ├── Header Right: Story count pill ("N stories · 24h") | Optional curationNotice | AI Config button
│   └── Body:
│       ├── Quiet state (brief.isQuiet): italic quiet-day message (data-testid="news-brief-summary")
│       └── Active state:
│           ├── 2–3 concrete cross-story bullet takeaways (data-testid="news-brief-keypoints")
│           └── Highlighted Market Impact strip (data-testid="news-brief-market-impact")
├── Unified Single-Line Ranked Story Feed (data-testid="news-unified-list")
└── Story Detail View (when activeStory !== null)
    └── NewsStoryInspector
        ├── Top Badges + Headline & Meta
        ├── Market Impact Callout (data-testid="inspector-why-it-matters")
        ├── Article Summary Section (data-testid="inspector-article-summary")
        │   ├── Header: "Article Summary" | Source pill ("via CNBC") | Paywall pill (when paywalled_fallback)
        │   ├── Loading Skeleton (data-testid="inspector-summary-loading") while on-demand fetch runs
        │   ├── 3–5 Sentence Prose Paragraph (data-testid="inspector-article-summary-text")
        │   └── Error + Retry button (data-testid="inspector-summary-retry-btn") on failure
        ├── Signal Breakdown (signalTrace + sector chips)
        ├── Related Tickers (Jump to Chart)
        └── Coverage Cluster (External outlet links)
```

### 3.2 `NewsBriefStrip.tsx` Updates
- Props interface stays unchanged (`brief: CategoryNewsBrief | null`, `tabLabel`, `isEstimated`, `curationNotice`, `hasByokEnabled`, `onOpenAiSettings`).
- Body rendering:
  - If `brief.isQuiet || brief.keyPoints.length === 0`: render `<p data-testid="news-brief-summary" className="mt-2 text-xs italic leading-relaxed text-slate-400">{brief.summary}</p>`.
  - Otherwise render:
    - `<ul data-testid="news-brief-keypoints" className="mt-2 space-y-1.5">` with compact `text-xs leading-relaxed text-slate-200` items (each prefixed with a crisp `bg-sky-400/80` dot).
    - If `brief.marketImpact`: render a distinct subtle divider/callout strip `<div data-testid="news-brief-market-impact" className="mt-2 rounded-lg border border-sky-500/20 bg-sky-500/5 px-2.5 py-1.5 text-xs leading-relaxed text-slate-100"><span className="mr-1.5 font-mono text-[10px] font-bold uppercase tracking-wider text-sky-300">Market Impact</span><span>{brief.marketImpact}</span></div>`.

### 3.3 `NewsStoryInspector.tsx` Updates
```ts
export interface NewsStoryInspectorProps {
  story: NewsStory | null;
  onSelectTicker: (ticker: string) => void;
  isLoadingSummary?: boolean;
  summaryError?: string | null;
  onRetrySummary?: () => void;
}
```
- Rename the highlighted top callout heading from **`Why It Matters`** to **`Market Impact`** (keeping `data-testid="inspector-why-it-matters"` for backwards-compatible test targeting).
- Replace the old `Story Snippet` block with **`Article Summary`** (`data-testid="inspector-article-summary"`):
  - Header row shows `"Article Summary"` plus:
    - If `story.summarySource`: muted monospace pill `via {story.summarySource}` (`data-testid="inspector-summary-source"`).
    - If `story.summaryAccessStatus === 'paywalled_fallback'`: amber-tinted pill `Preview only (paywalled)` (`data-testid="inspector-summary-paywall-badge"`).
    - If `story.summaryAccessStatus === 'partial'`: subtle slate pill `Partial excerpt`.
  - Body states:
    1. `isLoadingSummary && !story.articleSummary`: renders `data-testid="inspector-summary-loading"` with subtle 4-line pulse skeleton + `"Reading full article and generating summary..."`.
    2. `story.articleSummary`: renders `<p data-testid="inspector-article-summary-text" className="text-xs leading-relaxed text-slate-200">{story.articleSummary}</p>`.
    3. Fallback (when `summaryError` occurred and no `articleSummary`): shows non-duplicate `story.summary` (if different from `story.title`) plus a compact error notice and `"Retry summary"` button (`data-testid="inspector-summary-retry-btn"`).

### 3.4 `NewsDashboardView.tsx` Updates
- Subscribe to `loadingStorySummaryById` and `storySummaryErrorById` from `newsStore`.
- Add `useEffect` when `activeStory` changes:
  - If `activeStory && activeStory.summaryAccessStatus === 'none' && !loadingStorySummaryById[activeStory.id] && !storySummaryErrorById[activeStory.id]`: call `void newsStore.getState().loadStorySummary(activeStory.id)`.
- Pass `isLoadingSummary={Boolean(loadingStorySummaryById[activeStory.id])}`, `summaryError={storySummaryErrorById[activeStory.id] ?? null}`, and `onRetrySummary={() => void newsStore.getState().loadStorySummary(activeStory.id, { force: true })}` into `<NewsStoryInspector />`.
- Update the initial loading state label to `"Fetching market news, critical articles, and daily briefs..."`.

---

## 4. Ordered File Manifest

Execute strictly in dependency order from zero-dependency schemas up to UI and tests:

1. **[MODIFY]** `src/core/schemas/news.ts`
   - Add `ArticleAccessStatusSchema`, `StorySummaryResultSchema`, `BatchArticleExtractItemSchema`.
   - Extend `NewsStorySchema` (`articleSummary`, `summaryAccessStatus`, `summarySource`, `summaryCurationMode`, `summaryModelLabel`).
   - Extend `CategoryNewsBriefSchema` (`keyPoints`, `marketImpact`, `summary`).
   - Update `LlmCuratedStoryPatchSchema` (`articleSummary?`, `whyItMatters` max 320) and `LlmCategoryBriefPatchSchema` (`keyPoints`, `marketImpact`).
2. **[MODIFY]** `src/core/analytics/newsScoring.ts`
   - Export `MAX_PREFETCH_ARTICLES`, `MAX_EXTRACTED_EXCERPT_CHARS`, `selectPrefetchArticleClusters`, `isNearDuplicateOfHeadline`, `isMetaFillerSentence`, `buildExtractiveArticleSummary`, `buildDeterministicMarketImpact`, and `attachPrefetchedExtracts`.
   - Replace `buildDeterministicWhyItMatters` and `synthesizeNarrativeSummary` with concrete, zero-meta-filler market impact & cross-story factual brief synthesis (`keyPoints` + `marketImpact`).
   - Update `selectLlmCurationCandidates` (optional `extractedExcerptById`) and `applyLlmCurationPatches` (merge `articleSummary`, `keyPoints`, `marketImpact`, rejecting meta-filler).
3. **[MODIFY]** `api/news-shared.mjs`
   - Add `articles` and `story-summary` to `resolveNewsRoute()`.
   - Add `ALLOWED_ARTICLE_HOST_SUFFIXES`, `validateArticleFetchUrl()`, `getArticleSourcePriority()`, `extractArticleContentFromHtml()`, `fetchAndExtractClusterArticle()`, `buildDeterministicStorySummaryServer()`, and `invokeStorySummaryLlm()`.
   - Raise `CURATE_MAX_BODY_BYTES` to `128 * 1024`.
   - Upgrade `buildCurationPrompt()` (`mode: 'market'`) to pass `extractedExcerpt`, request `keyPoints` + `marketImpact` + `articleSummary`, and strictly forbid meta-filler openers.
   - Update `normalizeLlmJsonOutput()` to validate `keyPoints`, `marketImpact`, and `articleSummary` (with graceful legacy `summary` fallback).
4. **[MODIFY]** `api/news.mjs`
   - Add 30-min `articleExtractCache` / `storySummaryCache` (with in-flight deduplication and negative paywall caching).
   - Implement `handleArticles()` (`POST /api/news/articles`) and `handleStorySummary()` (`POST /api/news/story-summary`) and wire them in the main route dispatcher.
   - Export `ALLOWED_ARTICLE_HOST_SUFFIXES`, `validateArticleFetchUrl`, `getArticleSourcePriority`, `extractArticleContentFromHtml` for unit testing.
5. **[MODIFY]** `src/core/providers/NewsDataProvider.ts`
   - Add `getStorySummary(story: NewsStory, options?: NewsQueryOptions): Promise<StorySummaryResult>` to `NewsDataProvider`.
6. **[MODIFY]** `src/core/providers/ProxyNewsProvider.ts`
   - Prefetch ≤6 critical/lead articles via `POST /api/news/articles` during `getMarketNews()`, attach extracted summaries/excerpts, and feed excerpts into Stage-2 `/api/news/curate`.
   - Implement `getStorySummary()` calling `POST /api/news/story-summary` with optional BYOK headers and `StorySummaryResultSchema.parse()`.
7. **[MODIFY]** `src/core/providers/CachedNewsDataProvider.ts`
   - Implement `getStorySummary()` with 30-min TTL caching, in-flight deduplication, Zod boundary validation, and cache clearing on `clearCache()` / `clearCache('market')`.
8. **[MODIFY]** `src/core/providers/ResilientNewsDataProvider.ts`
   - Implement `getStorySummary()` delegating to primary with automatic fallback to demo provider.
9. **[MODIFY]** `src/core/providers/DeterministicDemoNewsProvider.ts`
   - Add realistic multi-sentence demo article bodies, pre-hydrate critical/lead stories in `getMarketNews()`, and implement `getStorySummary()`.
10. **[MODIFY]** `src/core/stores/newsStore.ts`
    - Add `loadingStorySummaryById`, `storySummaryErrorById`, and `loadStorySummary(storyId, options?)` with in-flight deduplication and state patching.
11. **[MODIFY]** `src/features/news/NewsBriefStrip.tsx`
    - Render `keyPoints` bullet list + highlighted **`Market Impact`** strip when active, and italic quiet-day message when `isQuiet === true`.
12. **[MODIFY]** `src/features/news/NewsStoryInspector.tsx`
    - Relabel top callout to **`Market Impact`**.
    - Replace `Story Snippet` with **`Article Summary`** (3–5 sentence prose paragraph, source provenance pill, paywall preview pill, inline loading skeleton, and retry button on error).
13. **[MODIFY]** `src/features/news/NewsDashboardView.tsx`
    - Trigger `loadStorySummary(activeStory.id)` on opening a non-prefetched story and pass loading/error/retry props to `NewsStoryInspector`.
14. **[MODIFY]** `src/core/__tests__/news-core.test.ts`
    - Add comprehensive unit tests for prefetch selection, headline-deduplication, meta-filler rejection, 3–5 sentence extractive summarization, concrete `Market Impact`, high-signal `keyPoints` + `marketImpact` category briefs, LLM patch merging, and `newsStore.loadStorySummary()` caching/deduplication.
15. **[MODIFY]** `src/test/news-proxy.test.ts`
    - Add proxy tests for SSRF allowlist & redirect rejection, non-paywall source priority, HTML JSON-LD + `<article><p>` extraction, paywall detection, `POST /api/news/articles`, `POST /api/news/story-summary` (LLM + deterministic fallback + BYOK), and upgraded `/api/news/curate` response normalization.
16. **[MODIFY]** `src/features/news/__tests__/news-ui.test.tsx`
    - Update and expand UI tests for `NewsBriefStrip` (`keyPoints` + `Market Impact` + zero meta-filler + quiet-day), `NewsStoryInspector` (`Market Impact` + `Article Summary` + paywall badge + loading skeleton + retry), and `NewsDashboardView` auto-triggering on-demand `loadStorySummary` only for non-prefetched stories.

---

## 5. Verification & Test Matrix

### Required Automated Checks
- **Typecheck**: `npm run typecheck` (`tsc --noEmit`) — zero errors under `strict: true` and `noUncheckedIndexedAccess: true`.
- **Full Unit & Integration Test Suite**: `npm run test` (`vitest run`) — all tests passing, explicitly verifying `src/core/__tests__/architecture-boundaries.test.ts` (zero DOM/UI imports and zero `window`/`document` identifiers in `src/core/**`).
- **Production Build Check**: `npm run build` — clean Vite + TypeScript bundle.

### Required Vitest Test Cases
1. **`src/core/__tests__/news-core.test.ts`**:
   - **Zero Meta-Filler Guarantee**: `buildMarketNewsBriefsByTab` produces populated `keyPoints` (2–3 concrete items) and a non-empty `marketImpact` for every populated 24h tab; asserts `!isMetaFillerSentence(pt)` on every bullet and `marketImpact`, and specifically asserts none match `/coverage over the last 24 hours/i`.
   - **Quiet-Day Invariant**: A category with 0 stories in the last 24h (even with 25h–47h stories) returns `isQuiet: true`, `overallTone: 'Quiet'`, `keyPoints: []`, `marketImpact: null`, and `"Quiet day in <Category> — no major catalysts in the last 24h."`.
   - **Prefetch Selection Cap**: `selectPrefetchArticleClusters` caps output at 6, prioritizes all 24h `critical` stories first, then guarantees the #1 24h story of each populated sector tab.
   - **Extractive Summarizer & Anti-Headline-Copy**: `buildExtractiveArticleSummary` strips headline-echo sentences (`isNearDuplicateOfHeadline`), drops newsletter/cookie boilerplate, prioritizes factual/numeric sentences, and returns a coherent 3–5 sentence prose paragraph.
   - **LLM Curation Merge**: `applyLlmCurationPatches` applies `articleSummary` onto prefetched stories, merges `keyPoints` + `marketImpact` onto populated 24h briefs, rejects meta-filler LLM outputs by falling back cleanly, and enforces quiet-day state on 0-story tabs.
   - **Store On-Demand Summary & Caching**: `newsStore.loadStorySummary(id)` skips network calls when `summaryAccessStatus !== 'none'`, deduplicates concurrent calls for the same `storyId`, patches `articleSummary` / `whyItMatters` / `summaryAccessStatus` into `marketStories`, and caches results in `CachedNewsDataProvider` (clearing on `clearCache('market')`).
2. **`src/test/news-proxy.test.ts`**:
   - **SSRF Protection**: `validateArticleFetchUrl` accepts allowlisted HTTPS financial hosts (`https://www.cnbc.com/...`, `https://www.federalreserve.gov/...`) and rejects `http://`, `http://127.0.0.1`, `https://169.254.169.254`, `https://evil.com`, embedded credentials, and redirects to disallowed hosts.
   - **Non-Paywall Priority & Extraction**: `fetchAndExtractClusterArticle` tries `cnbc.com` / `federalreserve.gov` before `wsj.com` / `marketwatch.com`, extracts JSON-LD `articleBody` and semantic `<article><p>` text cleanly, detects paywall pages (`accessStatus: 'paywalled_fallback'`), and caches extraction outcomes.
   - **`POST /api/news/articles`**: Batch-extracts up to 6 clusters in parallel and rejects >6 or malformed payloads cleanly.
   - **`POST /api/news/story-summary`**: Extracts article text, invokes LLM (server or BYOK) when configured, falls back to deterministic 3–5 sentence extractive summary when no LLM is configured or LLM fails, and caches non-BYOK responses.
   - **`POST /api/news/curate`**: Accepts `extractedExcerpt` on prefetched candidates, validates `keyPoints`, `marketImpact`, and `articleSummary`, and gracefully upgrades legacy `briefs[tab].summary` responses.
3. **`src/features/news/__tests__/news-ui.test.tsx`**:
   - **`NewsBriefStrip`**: Renders `data-testid="news-brief-keypoints"` bullets and `data-testid="news-brief-market-impact"` strip on populated tabs, never renders `"coverage over the last 24 hours"` filler, and renders italic quiet-day message on empty 24h tabs.
   - **`NewsStoryInspector`**: Renders **`Market Impact`** callout and **`Article Summary`** 3–5 sentence prose paragraph (`data-testid="inspector-article-summary-text"`), shows `via <Source>` provenance pill, shows `Preview only (paywalled)` badge when `summaryAccessStatus === 'paywalled_fallback'`, shows loading skeleton while fetching, and wires the Retry button on error.
   - **`NewsDashboardView` On-Demand Trigger**: Clicking a prefetched critical story renders `Article Summary` immediately without calling `getStorySummary`; clicking a non-prefetched story automatically calls `getStorySummary` once and renders the returned 3–5 sentence prose summary.
