# Vertical Slice Specification: Milestone 24 — Market News Window & Stock Info Catalysts (`milestone-24-market-news-and-stock-catalysts`)

## 1. Slice Scope & Architectural Invariants Check

### 1.1 Feature Goal & Two-Surface Product Design
Add a unified, high-signal **Market News & Stock Catalysts** subsystem to MarketView that eliminates headline noise through a **two-stage Hybrid Curation Engine** (always-on deterministic signal engine + optional LLM curator) and surfaces news across two coordinated workspaces:

1. **Surface 1 — Independent Full-Canvas `News` Window (`activeViewMode === 'news'`)**:
   - Mirrors the Milestone 22/23 `Macro` window ergonomics: dedicated **`News`** toggle button in `TopHeaderBar` right next to **`Macro`**, keyboard shortcut **`n`**, and identical zero-friction exit (`n`, `Escape`, clicking any watchlist ticker, clicking any timeframe `1D`–`1Y`, or pressing `i` to return to the chart and open the Stock Info Split Panel).
   - Clicking `Refresh` in `TopHeaderBar` while in `'news'` mode refreshes the market news feed (`newsStore.getState().refreshMarketNews()`).
   - Covers **Market-Wide & Industry / Sector** news with toggleable topic tabs inside the same window:
     - **`Headline`** (`headline`) — The highest-impact market-moving stories overall (macro/Fed shocks, market-wide moves, and systemic industry-moving corporate deals).
     - **`Macro & Policy`** (`macro_policy`) — Central banks (Fed/FOMC), CPI/PCE/Jobs releases, Treasury yields, tariffs, and geopolitics.
     - **`Tech & AI`** (`tech_ai`) — Semiconductors, cloud, AI infrastructure, software, and Big Tech.
     - **`Finance`** (`finance`) — Banks, credit, payments, fintech, M&A, and financial regulation.
     - **`Healthcare`** (`healthcare`) — Pharma, biotech, FDA approvals, medical devices, and insurers.
     - **`Energy`** (`energy`) — Oil & gas, power/grid, renewables, and commodities.
     - **`Consumer & Ind.`** (`consumer_industrial`) — Retail, autos, aerospace, defense, and logistics.
   - **Master-Detail Layout** matching `MacroDashboardView`:
     - Top **`NewsBriefStrip`**: Compact 3-bullet Market Brief + overall market tone badge (`Risk-On`, `Cautious`, `Risk-Off`, `Mixed`) + honest curation/source mode badge (`AI Curated · Gemini`, `AI Curated · OpenAI`, `Deterministic Signal`, or `DEMO · Offline Sample`) + optional Settings button for local BYOK LLM configuration.
     - Left **Ranked Story Feed**: Scannable cards showing Impact Tier (`High` / `Medium`), headline, source + cluster count (`CNBC +2`), relative timestamp, 1-line *"Why it matters"* takeaway, directional tone (`Bullish` / `Bearish` / `Mixed` / `Neutral`), and clickable ticker pills (`NVDA`, `GOOG`) that jump straight to that stock's chart.
     - Right **`NewsStoryInspector`**: Full summary/snippet, *"Why it matters"*, deterministic **Signal Breakdown** (`signalTrace` — e.g., `3-source convergence · Deal/M&A · Sector Mover`), directional tone, sector & catalyst tags, clickable affected tickers, and external links to every outlet in the story cluster.

2. **Surface 2 — Individual Stock Info Split Panel (`StockDetailSplitPanel` lower section)**:
   - Replaces the reserved placeholder (`data-testid="split-panel-lower-reserved"`, *"News & Earnings Reports"*) below the upper session/range metrics with **`StockNewsSection`**.
   - Shows high-signal company-specific catalysts for `activeTicker` (earnings reports, deals/partnerships, guidance updates, product/FDA/regulatory events, analyst moves), badged by catalyst type (`Earnings`, `Deal`, `Guidance`, `Regulatory`, `Sector Mover`).
   - **Dual Placement & Systemic Promotion**:
     - Stories mentioning multiple tickers or moving an entire sector (e.g., an `NVDA` + `GOOG` major AI infrastructure deal) carry `relatedTickers: ['NVDA', 'GOOG']`, `sectors: ['tech_ai']`, and `placementScope: 'both'`.
     - That single story automatically appears in **`NVDA`'s** Info Split Panel, **`GOOG`'s** Info Split Panel (with clickable `GOOG`/`NVDA` co-mentioned pills), AND promoted into the global **`News`** window under `Headline` and `Tech & AI` (badged `Sector Mover`).
     - Routine single-company items stay strictly `placementScope: 'stock_only'` so the global `News` window stays clean and macro/industry-focused.
   - **Cost-Smart Hybrid Enrichment**:
     - Per-ticker news uses the **deterministic signal engine** automatically (instant, zero LLM quota spent while browsing watchlists).
     - Any story already curated in the global `News` window automatically shares/inherits its LLM *"Why it matters"* & tone metadata inside the Stock Split Panel.
     - Includes an optional on-demand **`AI Brief`** button in `StockNewsSection` (visible when server LLM or local BYOK LLM is available) to generate a cached 2-bullet stock-specific synthesis on user click.

3. **Zero-Key Curated Data Sources + Hybrid Intelligence**:
   - **Zero-Key Curated Financial RSS + Yahoo Finance Ticker RSS** via a strict allowlisted `/api/news/*` proxy (mirroring `/api/macro` across `api/news.mjs` + `vercel.json`, `vite.config.ts`, and `scripts/prod-server.mjs`) — zero open-proxy SSRF.
   - **Optional Finnhub News Enrichment**: When the user already configured `finnhubApiKey` in Settings, `ProxyNewsProvider` can merge Finnhub `/news?category=general` and `/company-news` into the same normalization & clustering pipeline.
   - **Two-Stage Signal Funnel**:
     - **Stage 1 (Deterministic Signal Engine in `src/core/analytics/newsScoring.ts`)**: Curated source tiering → clickbait/listicle filtering → cross-source story clustering (token Jaccard + entity overlap within a 6-hour horizon) → catalyst & sector tagging → ticker extraction → systemic promotion rules → composite importance score (`0–100`) + transparent `signalTrace`.
     - **Stage 2 (Optional LLM Curator via `/api/news/curate`)**: Supports **Gemini** (default, free-tier friendly via Google AI Studio) and any **OpenAI-compatible API** (OpenAI, Groq, OpenRouter, DeepSeek, local Ollama). Uses **server env vars first** (`GEMINI_API_KEY` or `OPENAI_API_KEY` + optional `OPENAI_BASE_URL` / `OPENAI_MODEL`, cached server-side for 15 min) with **optional local-only BYOK** fallback in Settings.
   - **Honest Demo Fallback**: `ResilientNewsDataProvider` falls back to `DeterministicDemoNewsProvider` on static hosts (GitHub Pages) or total upstream outage, explicitly badged `DEMO · Offline Sample` (`isEstimated: true`).

4. **Lazy Loading, Ephemeral Cache & Zero Cloud Sync Footprint**:
   - News is **never fetched at app startup**.
   - Market news lazy-loads only upon entering `activeViewMode === 'news'`; ticker news lazy-loads only when `isSplitPanelOpen === true` for the active ticker.
   - All news items, clusters, briefs, and UI selection state are **ephemeral in-memory** (10-minute provider TTL + manual refresh) and **excluded** from `IndexedDB`, `UserPreferencesSchema`, `WorkspaceBackupSchema`, and Firebase Cloud Sync (zero impact on the 150 KB cloud vault or dirty guard).
   - Optional **BYOK LLM API keys** are persisted strictly in a **browser-local-only** storage helper in `src/ui/` (never inside `src/core/`, never uploaded to Firebase Cloud Sync, never cached in shared server memory, and never echoed in API responses).

---

### 1.2 Architectural Invariants Check
- [x] **Zero DOM/UI imports in `src/core/`**: All news schemas (`src/core/schemas/news.ts`), RSS/Atom XML parser (`src/core/analytics/newsXmlParser.ts`), deterministic clustering/scoring/promotion engine (`src/core/analytics/newsScoring.ts`), providers (`src/core/providers/*News*.ts`), and headless store (`src/core/stores/newsStore.ts`) use only `zod`, `zustand/vanilla`, and injected `fetchImpl` — zero `react`, `react-dom`, `lightweight-charts`, or browser DOM globals.
  - **Guard for `architecture-boundaries.test.ts`**: Never name any variable, parameter, or property `window`, `document`, `localStorage`, or `HTMLElement` inside `src/core/**` (use `horizonSec`, `xmlText`, `viewMode`, etc.).
- [x] **All external data flows through headless provider ports**: UI components in `src/features/news/`, `src/features/chart/`, and `src/ui/` MUST NEVER call `fetch()` directly. All market news, ticker news, and LLM curation requests flow through `NewsDataProvider` wrapped by `ResilientNewsDataProvider` and `CachedNewsDataProvider`, with every inbound/outbound entity validated via Zod schemas in `src/core/schemas/news.ts`.
- [x] **Logical chart coordinates & overlay contracts untouched**: `ChartAnnotationSchema`, `ChartOverlayPlugin`, and `OverlayCanvas` are unmodified. All news timestamps are stored as Unix seconds UTC (`publishedAt`, `fetchedAt`).
- [x] **StorageRepository & Cloud Sync isolation**: Zero schema changes to `StorageRepository`, `UserPreferencesSchema`, or `WorkspaceBackupSchema`. BYOK LLM settings remain strictly local-only in the web UI adapter (`src/ui/news/localLlmSettings.ts`).

---

## 2. Headless Core Contracts (`src/core/`)

### 2.1 Workspace View Mode Extension (`src/core/schemas/market.ts`)
Extend `WorkspaceViewModeSchema` with `'news'`:

```typescript
/**
 * Workspace view mode:
 * - 'historical': Full-width multi-day candlestick/price chart (1W, 1M, 3M, 6M, 1Y)
 * - 'daily_1d': Dedicated Latest Trading Day chart view
 * - 'macro': Full-canvas Macro Economy & Info Hub view (replaces stock chart)
 * - 'news': Full-canvas Market News & Industry Catalysts view (replaces stock chart)
 */
export const WorkspaceViewModeSchema = z.enum([
  'historical',
  'daily_1d',
  'macro',
  'news',
]);
export type WorkspaceViewMode = z.infer<typeof WorkspaceViewModeSchema>;
```

---

### 2.2 News Domain Schemas & Taxonomy (`src/core/schemas/news.ts`) — `[NEW]`

```typescript
import { z } from 'zod';
import { TickerSymbolSchema } from './market';

/**
 * Industry & market topic tabs in the independent News Window.
 * 'headline' is the default top-priority view aggregating the most important
 * stories across all sectors and systemic corporate catalysts.
 */
export const NewsTabIdSchema = z.enum([
  'headline',
  'macro_policy',
  'tech_ai',
  'finance',
  'healthcare',
  'energy',
  'consumer_industrial',
]);
export type NewsTabId = z.infer<typeof NewsTabIdSchema>;

export const NewsSectorSchema = z.enum([
  'macro_policy',
  'tech_ai',
  'finance',
  'healthcare',
  'energy',
  'consumer_industrial',
]);
export type NewsSector = z.infer<typeof NewsSectorSchema>;

export const NewsCatalystTypeSchema = z.enum([
  'central_bank',
  'macro_release',
  'geopolitics',
  'market_move',
  'earnings',
  'deal_ma',
  'guidance',
  'regulatory',
  'product_launch',
  'analyst_action',
  'sector_trend',
]);
export type NewsCatalystType = z.infer<typeof NewsCatalystTypeSchema>;

export const NewsImpactTierSchema = z.enum(['high', 'medium', 'low']);
export type NewsImpactTier = z.infer<typeof NewsImpactTierSchema>;

export const NewsToneSchema = z.enum([
  'bullish',
  'bearish',
  'mixed',
  'neutral',
]);
export type NewsTone = z.infer<typeof NewsToneSchema>;

export const NewsPlacementScopeSchema = z.enum([
  'market_only',
  'stock_only',
  'both',
]);
export type NewsPlacementScope = z.infer<typeof NewsPlacementScopeSchema>;

export const NewsSourceTierSchema = z.union([z.literal(1), z.literal(2)]);
export type NewsSourceTier = z.infer<typeof NewsSourceTierSchema>;

export const NewsCurationModeSchema = z.enum([
  'llm_gemini',
  'llm_openai_compatible',
  'deterministic',
  'demo',
]);
export type NewsCurationMode = z.infer<typeof NewsCurationModeSchema>;

export const LlmProviderKindSchema = z.enum(['gemini', 'openai_compatible']);
export type LlmProviderKind = z.infer<typeof LlmProviderKindSchema>;

/**
 * Raw normalized article emitted by server RSS/Yahoo/Finnhub proxies
 * BEFORE cross-source clustering and importance scoring.
 */
export const RawNewsArticleSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  summary: z.string().default(''),
  url: z.string().url(),
  sourceName: z.string().min(1),
  sourceId: z.string().min(1),
  sourceTier: NewsSourceTierSchema.default(2),
  /** Unix timestamp in seconds UTC */
  publishedAt: z.number().int().positive(),
  /** Optional explicit tickers supplied by upstream (e.g. Yahoo ticker RSS or Finnhub) */
  explicitTickers: z.array(TickerSymbolSchema).default([]),
  /** Optional upstream feed hint ('macro_policy' | 'markets' | 'tech_ai' | 'ticker' | etc.) */
  feedCategoryHint: z.string().default('general'),
});
export type RawNewsArticle = z.infer<typeof RawNewsArticleSchema>;

/**
 * Supporting outlet link inside a deduplicated story cluster.
 */
export const NewsClusterSourceSchema = z.object({
  sourceName: z.string().min(1),
  sourceId: z.string().min(1),
  sourceTier: NewsSourceTierSchema,
  title: z.string().min(1),
  url: z.string().url(),
  publishedAt: z.number().int().positive(),
});
export type NewsClusterSource = z.infer<typeof NewsClusterSourceSchema>;

/**
 * Deduplicated, scored, and optionally LLM-enriched news story cluster.
 * Single canonical model powering both the News Window and Stock Info Split Panel.
 */
export const NewsStorySchema = z.object({
  /** Stable deterministic cluster fingerprint (normalized canonical headline hash) */
  id: z.string().min(1),
  title: z.string().min(1),
  summary: z.string().default(''),
  primaryUrl: z.string().url(),
  primarySource: z.string().min(1),
  /** All distinct outlets reporting this same story */
  sources: z.array(NewsClusterSourceSchema).min(1),
  sourceCount: z.number().int().positive(),
  /** Most recent publication timestamp in the cluster (Unix seconds UTC) */
  publishedAt: z.number().int().positive(),
  /** Composite importance score 0..100 */
  importanceScore: z.number().min(0).max(100),
  impactTier: NewsImpactTierSchema,
  tone: NewsToneSchema,
  catalyst: NewsCatalystTypeSchema,
  sectors: z.array(NewsSectorSchema).min(1),
  relatedTickers: z.array(TickerSymbolSchema).default([]),
  /**
   * Controls dual placement across surfaces:
   * - 'market_only': Appears in News Window only
   * - 'stock_only': Appears in Stock Info Split Panel only
   * - 'both': Appears in BOTH News Window (promoted as Sector/Market Mover) AND each relatedTicker's Split Panel
   */
  placementScope: NewsPlacementScopeSchema,
  /** True when a company story was promoted to the News Window due to industry/market-wide impact */
  isSystemicPromotion: z.boolean().default(false),
  /** Concise 1-line market takeaway (LLM-generated when available, deterministic synthesis otherwise) */
  whyItMatters: z.string().min(1),
  /** Transparent rule/signal explanation (e.g. "3-source convergence · Deal/M&A · Mega-cap AI") */
  signalTrace: z.string().min(1),
  /** True when enriched by Stage-2 LLM curator */
  isLlmEnriched: z.boolean().default(false),
  /** True when served by DeterministicDemoNewsProvider */
  isEstimated: z.boolean().default(false),
});
export type NewsStory = z.infer<typeof NewsStorySchema>;

/**
 * Top-of-window Market Brief strip (analogous to MacroPulseSummary).
 */
export const MarketNewsBriefSchema = z.object({
  overallTone: z.enum(['Risk-On', 'Cautious', 'Risk-Off', 'Mixed']),
  bullets: z.array(z.string().min(1)).min(1).max(4),
  curationMode: NewsCurationModeSchema,
  modelLabel: z.string().nullable().default(null),
  updatedAt: z.number().int().positive(),
});
export type MarketNewsBrief = z.infer<typeof MarketNewsBriefSchema>;

/**
 * Full market-wide news feed snapshot returned by NewsDataProvider.getMarketNews().
 */
export const MarketNewsSnapshotSchema = z.object({
  stories: z.array(NewsStorySchema),
  brief: MarketNewsBriefSchema,
  fetchedAt: z.number().int().positive(),
  isEstimated: z.boolean().default(false),
  providerId: z.string().min(1),
  /** Optional non-fatal notice (e.g., LLM fell back to deterministic mode) */
  curationNotice: z.string().nullable().default(null),
});
export type MarketNewsSnapshot = z.infer<typeof MarketNewsSnapshotSchema>;

/**
 * Per-ticker news snapshot for StockDetailSplitPanel.
 */
export const TickerNewsSnapshotSchema = z.object({
  ticker: TickerSymbolSchema,
  stories: z.array(NewsStorySchema),
  /** Optional on-demand 2-bullet stock AI brief */
  aiBrief: z
    .object({
      bullets: z.array(z.string().min(1)).min(1).max(3),
      tone: NewsToneSchema,
      modelLabel: z.string().nullable().default(null),
      updatedAt: z.number().int().positive(),
    })
    .nullable()
    .default(null),
  fetchedAt: z.number().int().positive(),
  isEstimated: z.boolean().default(false),
  providerId: z.string().min(1),
});
export type TickerNewsSnapshot = z.infer<typeof TickerNewsSnapshotSchema>;

/**
 * Strict Zod contract for Stage-2 LLM JSON responses from /api/news/curate.
 */
export const LlmCuratedStoryPatchSchema = z.object({
  clusterId: z.string().min(1),
  impactTier: NewsImpactTierSchema,
  whyItMatters: z.string().min(1).max(240),
  tone: NewsToneSchema,
  promoteToMarketWindow: z.boolean().default(false),
  sectors: z.array(NewsSectorSchema).min(1).optional(),
  relatedTickers: z.array(TickerSymbolSchema).optional(),
});
export type LlmCuratedStoryPatch = z.infer<typeof LlmCuratedStoryPatchSchema>;

export const LlmMarketCurationResponseSchema = z.object({
  provider: LlmProviderKindSchema,
  model: z.string().min(1),
  brief: z.object({
    overallTone: z.enum(['Risk-On', 'Cautious', 'Risk-Off', 'Mixed']),
    bullets: z.array(z.string().min(1).max(220)).min(1).max(4),
  }),
  stories: z.array(LlmCuratedStoryPatchSchema),
});
export type LlmMarketCurationResponse = z.infer<
  typeof LlmMarketCurationResponseSchema
>;

export const LlmTickerBriefResponseSchema = z.object({
  provider: LlmProviderKindSchema,
  model: z.string().min(1),
  tone: NewsToneSchema,
  bullets: z.array(z.string().min(1).max(220)).min(1).max(3),
});
export type LlmTickerBriefResponse = z.infer<
  typeof LlmTickerBriefResponseSchema
>;

export const LlmServerStatusSchema = z.object({
  serverLlmConfigured: z.boolean(),
  provider: z.enum(['gemini', 'openai_compatible', 'none']),
  model: z.string().nullable(),
});
export type LlmServerStatus = z.infer<typeof LlmServerStatusSchema>;

/**
 * Ephemeral runtime-only BYOK LLM override passed into curation requests.
 * NEVER stored in UserPreferencesSchema or Cloud Sync.
 */
export const ByokLlmConfigSchema = z.object({
  enabled: z.boolean().default(false),
  provider: LlmProviderKindSchema.default('gemini'),
  apiKey: z.string().default(''),
  /** Required only for openai_compatible custom endpoints (defaults to https://api.openai.com/v1) */
  baseUrl: z.string().default(''),
  /** Optional model override (e.g. gemini-2.5-flash, gpt-4o-mini, llama-3.3-70b-versatile) */
  model: z.string().default(''),
});
export type ByokLlmConfig = z.infer<typeof ByokLlmConfigSchema>;

export const NEWS_TAB_CATALOG: ReadonlyArray<{
  id: NewsTabId;
  label: string;
  description: string;
}> = [
  {
    id: 'headline',
    label: 'Headline',
    description: 'Highest-impact market-wide, macro, and systemic industry news',
  },
  {
    id: 'macro_policy',
    label: 'Macro & Policy',
    description: 'Federal Reserve, inflation, jobs, Treasury yields, tariffs & geopolitics',
  },
  {
    id: 'tech_ai',
    label: 'Tech & AI',
    description: 'Semiconductors, AI infrastructure, cloud, software & mega-cap tech',
  },
  {
    id: 'finance',
    label: 'Finance',
    description: 'Banks, credit markets, fintech, M&A & financial regulation',
  },
  {
    id: 'healthcare',
    label: 'Healthcare',
    description: 'Pharma, biotech, FDA catalysts & medical devices',
  },
  {
    id: 'energy',
    label: 'Energy',
    description: 'Oil & gas, power grid, renewables & commodities',
  },
  {
    id: 'consumer_industrial',
    label: 'Consumer & Ind.',
    description: 'Retail, autos, aerospace, defense & industrials',
  },
];
```

---

### 2.3 Deterministic Signal Engine (`src/core/analytics/newsScoring.ts`) — `[NEW]`

Pure, zero-DOM deterministic pipeline that transforms `RawNewsArticle[]` into ranked, deduplicated `NewsStory[]` and a fallback `MarketNewsBrief`:

1. **Clickbait / Noise Suppression (`isNoiseHeadline`)**:
   - Filters or heavily penalizes (`-45` pts) known retail-fluff/listicle patterns (`/\b\d+\s+(stocks?|etfs?)\s+to\s+(buy|sell|avoid|own)\b/i`, `/\bif you invested \$/i`, `/\bmillionaire[- ]maker\b/i`, `/\bbetter buy\b/i`, `/\bmotley fool\b/i`, `/\bprediction:\b/i`, `/\bshould you buy\b/i`).
2. **Entity & Ticker Extraction (`extractMentionedTickers`)**:
   - Combines `article.explicitTickers` with cashtag/exchange regex (`$NVDA`, `(NASDAQ: NVDA)`, `(NYSE: JPM)`) and a curated **Bellwether Company → Ticker map** (~60 major market-moving companies such as `Nvidia -> NVDA`, `Alphabet|Google -> GOOG`, `Apple -> AAPL`, `Microsoft -> MSFT`, `Amazon -> AMZN`, `Meta -> META`, `Tesla -> TSLA`, `TSMC -> TSM`, `Eli Lilly -> LLY`, `JPMorgan -> JPM`, `Exxon -> XOM`, etc.).
3. **Cross-Source Story Clustering (`clusterRawArticles`)**:
   - Normalizes titles (lowercase, strip punctuation/stopwords, stem simple plurals) and computes token Jaccard similarity + shared ticker/entity boost for articles within a `6 * 3600` sec (`21_600` sec) horizon.
   - Merges articles with similarity `>= 0.42` (or `>= 0.28` when sharing `>= 1` ticker and same catalyst) into a single cluster, choosing the highest-tier / earliest authoritative headline as primary and collecting all distinct `sources[]`.
   - Generates a stable deterministic `id` from sorted canonical tokens + UTC day bucket so the same story receives the same `id` across market and ticker feeds (enabling seamless LLM enrichment inheritance!).
4. **Catalyst, Sector & Tone Classification**:
   - Rule-based keyword dictionaries classify `catalyst`, `sectors[]`, and deterministic `tone` (`bullish` / `bearish` / `mixed` / `neutral`).
5. **Composite Importance Scoring (`0–100`)**:
   - Base source tier weight: Tier 1 (`+22`), Tier 2 (`+12`).
   - **Cross-source convergence bonus** (strongest objective signal): `2 sources (+22)`, `3 sources (+34)`, `4+ sources (+42)`.
   - Catalyst weight: `central_bank / macro_release / geopolitics (+24)`, `deal_ma / regulatory (+20)`, `earnings / guidance (+16)`, `market_move / sector_trend (+12)`, `product_launch / analyst_action (+8)`.
   - Bellwether / multi-company impact bonus: `>= 2` bellwether tickers (`+14`), `1` bellwether ticker (`+6`).
   - Recency decay: `< 3h (+10)`, `< 12h (+6)`, `< 24h (+2)`, `> 48h (-12)`.
   - Impact tier thresholds: `>= 68` → `'high'`, `42..67` → `'medium'`, `< 42` → `'low'` (filtered out of `Headline` tab).
6. **Systemic Dual-Placement Rule (`determinePlacementScope`)**:
   - Stories with `macro_policy` sector or `central_bank` / `macro_release` / `geopolitics` / `market_move` catalysts and no specific company focus → `'market_only'`.
   - Company stories (having `relatedTickers.length > 0`) promote to **`'both'`** (`isSystemicPromotion = true`) when ANY of the following holds:
     1. Multi-outlet convergence (`sourceCount >= 2`) AND high-impact catalyst (`deal_ma`, `earnings`, `guidance`, `regulatory`).
     2. Involves **2+ bellwether tickers** (e.g., `NVDA` + `GOOG` AI deal) with a strategic/sector catalyst.
     3. Composite `importanceScore >= 72` with sector-wide keywords (`industry`, `sector`, `supply chain`, `AI`, `chips`, `antitrust`, `FDA`, `tariff`, `OPEC`, etc.).
     4. Stage-2 LLM explicitly sets `promoteToMarketWindow: true`.
   - Otherwise, company stories remain **`'stock_only'`** (shown cleanly in that ticker's `StockDetailSplitPanel`, not cluttering the global `News` window).
7. **Deterministic `whyItMatters` & `signalTrace` Synthesis**:
   - Produces concise, honest deterministic explanations when LLM is off (e.g., `whyItMatters: "Major Tech & AI deal involving NVDA and GOOG covered by 3 outlets; potential sector-wide read-through."`, `signalTrace: "3-source convergence · Deal/M&A · Bellwether pair (NVDA, GOOG)"`).
8. **Stage-2 Patch Merger (`applyLlmCurationPatches`)**:
   - Pure function that merges validated `LlmMarketCurationResponse` patches onto Stage-1 `NewsStory[]`, updating `impactTier`, `whyItMatters`, `tone`, `isLlmEnriched = true`, and upgrading `placementScope` to `'both'` when `promoteToMarketWindow === true` and `relatedTickers.length > 0`.
   - Drops stories downgraded to `'low'` from the `Headline` tab while preserving them in deterministic order if needed.

---

### 2.4 RSS/Atom XML Parser (`src/core/analytics/newsXmlParser.ts`) — `[NEW]`
Pure TypeScript lightweight RSS 2.0 & Atom XML parser (zero DOM `DOMParser`, zero npm dependencies) usable identically in `src/core/`, Node (`api/news.mjs`, `vite.config.ts`, `scripts/prod-server.mjs`), and Vitest:
- Extracts `<item>` (RSS) and `<entry>` (Atom) blocks.
- Decodes XML entities (`&amp;`, `&lt;`, `&gt;`, `&quot;`, `&#39;`, numeric entities) and strips CDATA/HTML tags safely into plain text `title` and `summary` (capped to 400 chars).
- Validates URLs strictly to `http:` / `https:` schemes only (rejects `javascript:` / `data:` XSS payloads).
- Parses RFC-2822 and ISO-8601 dates to Unix seconds UTC.

---

### 2.5 News Data Provider Port & Adapters (`src/core/providers/`)

#### `NewsDataProvider.ts` — `[NEW]`
```typescript
import type {
  ByokLlmConfig,
  LlmServerStatus,
  LlmTickerBriefResponse,
  MarketNewsSnapshot,
  NewsStory,
  TickerNewsSnapshot,
} from '../schemas/news';

export interface NewsQueryOptions {
  /** Optional Finnhub key from user preferences for supplementary news */
  finnhubApiKey?: string;
  /** Optional runtime-only local BYOK LLM config */
  byokLlmConfig?: ByokLlmConfig | null;
  /** Skip Stage-2 LLM curation (force deterministic only) */
  skipLlm?: boolean;
}

export interface NewsDataProvider {
  readonly id: string;
  getMarketNews(options?: NewsQueryOptions): Promise<MarketNewsSnapshot>;
  getTickerNews(
    ticker: string,
    options?: NewsQueryOptions
  ): Promise<TickerNewsSnapshot>;
  getLlmStatus(): Promise<LlmServerStatus>;
  generateTickerAiBrief(
    ticker: string,
    stories: readonly NewsStory[],
    byokLlmConfig?: ByokLlmConfig | null
  ): Promise<LlmTickerBriefResponse | null>;
}
```

#### Concrete Provider Stack (`src/core/providers/`):
1. **`ProxyNewsProvider.ts`** — `[NEW]`:
   - Calls `/api/news/feed?scope=market` and `/api/news/ticker?symbol=<TICKER>` via injected `fetchImpl`.
   - Optionally merges Finnhub `/news?category=general` or `/company-news?symbol=<TICKER>` when `options.finnhubApiKey` is present.
   - Runs Stage-1 deterministic clustering & scoring (`buildScoredNewsStories`) in the headless core.
   - If server LLM is configured OR `options.byokLlmConfig?.enabled && options.byokLlmConfig.apiKey`, posts the top 25 Stage-1 clusters to `POST /api/news/curate` (12s timeout; validates response with `LlmMarketCurationResponseSchema`) and merges via `applyLlmCurationPatches`. On any LLM error/timeout/429, cleanly preserves Stage-1 results with `curationNotice`.
2. **`DeterministicDemoNewsProvider.ts`** — `[NEW]`:
   - Zero-network deterministic news generator for offline usage, GitHub Pages static hosting, and Vitest.
   - Includes realistic stories across all 6 sectors PLUS a canonical **dual-placed story** (e.g., `"Nvidia and Google Cloud Expand Strategic AI Infrastructure Partnership"` with `relatedTickers: ['NVDA', 'GOOG']`, `sectors: ['tech_ai']`, `placementScope: 'both'`, `isSystemicPromotion: true`) and stock-only earnings/catalyst items for common watchlist symbols (`AAPL`, `NVDA`, `GOOG`, `MSFT`, `TSLA`, `SPY`, etc.), all flagged `isEstimated: true`.
3. **`ResilientNewsDataProvider.ts`** — `[NEW]`:
   - Wraps primary (`ProxyNewsProvider`) with fallback (`DeterministicDemoNewsProvider`) on network/proxy failures.
4. **`CachedNewsDataProvider.ts`** — `[NEW]`:
   - TTL cache (`marketTtlMs = 600_000` [10 min], `tickerTtlMs = 600_000` [10 min]) + in-flight request deduplication + `clearCache(scope?)`.
   - Never caches failed responses; separates cache keys cleanly when BYOK LLM toggle changes.

---

### 2.6 Headless News Store (`src/core/stores/newsStore.ts`) — `[NEW]`

```typescript
import type { StoreApi } from 'zustand/vanilla';
import type { NewsDataProvider, NewsQueryOptions } from '../providers/NewsDataProvider';
import type {
  ByokLlmConfig,
  LlmServerStatus,
  MarketNewsBrief,
  NewsStory,
  NewsTabId,
  TickerNewsSnapshot,
} from '../schemas/news';

export interface NewsState {
  // Global Market News Window state
  marketStories: NewsStory[];
  marketBrief: MarketNewsBrief | null;
  selectedTab: NewsTabId;
  selectedStoryId: string | null;
  isLoadingMarket: boolean;
  hasLoadedMarketOnce: boolean;
  marketFetchedAt: number | null;
  marketError: string | null;
  curationNotice: string | null;
  isMarketEstimated: boolean;
  providerId: string;

  // Individual Stock Info Split Panel news state (keyed by uppercase ticker)
  tickerNewsBySymbol: Record<string, TickerNewsSnapshot>;
  loadingTickerBySymbol: Record<string, boolean>;
  loadingTickerBriefBySymbol: Record<string, boolean>;
  tickerErrorBySymbol: Record<string, string | null>;

  // LLM Runtime Status (ephemeral, never synced)
  serverLlmStatus: LlmServerStatus;
  byokLlmConfig: ByokLlmConfig;

  // Actions
  loadMarketNews: (options?: { force?: boolean; finnhubApiKey?: string }) => Promise<void>;
  refreshMarketNews: (finnhubApiKey?: string) => Promise<void>;
  loadTickerNews: (
    ticker: string,
    options?: { force?: boolean; finnhubApiKey?: string }
  ) => Promise<void>;
  requestTickerAiBrief: (ticker: string) => Promise<void>;
  checkLlmStatus: () => Promise<void>;
  setByokLlmConfig: (config: ByokLlmConfig) => void;
  setSelectedTab: (tab: NewsTabId) => void;
  setSelectedStoryId: (id: string | null) => void;
  setProvider: (provider: NewsDataProvider) => void;
}

export type NewsStore = StoreApi<NewsState>;
```

**Key Store Behaviors**:
- **Cross-Surface Sync & Dual Placement Merger**:
  - When `loadTickerNews(ticker)` completes, it also merges any `marketStories` where `story.relatedTickers.includes(ticker)` and `story.placementScope === 'both'`, deduplicating by cluster `id` (or high title similarity) and **preferring the LLM-enriched version** from `marketStories` when present!
  - Conversely, when `loadMarketNews()` refreshes and enriches a promoted story with LLM metadata, any already-loaded `tickerNewsBySymbol[t]` containing that story automatically inherits the enriched `whyItMatters`, `tone`, and `isLlmEnriched` badge.
- **Tab Filtering Selector (`selectStoriesForNewsTab`)**:
  - `'headline'`: Stories where `placementScope !== 'stock_only'` AND (`impactTier === 'high'` OR top-ranked `'medium'` up to 15 items), sorted by `importanceScore` desc then `publishedAt` desc.
  - Sector tabs (`'macro_policy'`, `'tech_ai'`, `'finance'`, `'healthcare'`, `'energy'`, `'consumer_industrial'`): Stories where `placementScope !== 'stock_only'` AND `sectors.includes(tab)`, sorted by `importanceScore` desc then `publishedAt` desc.
  - Switching tabs automatically selects the first story in that tab if the currently selected story is not in the filtered list.

---

### 2.7 Server Proxy Contract (`/api/news/*`)

Implemented consistently across **all 3 runtimes** (`api/news.mjs` + `vercel.json`, `vite.config.ts`, `scripts/prod-server.mjs`), sharing pure allowlist & XML parsing logic:

1. **Allowlisted Curated RSS Feed Registry (No Open Proxy / SSRF)**:
   - `fed_press` (Tier 1, `macro_policy`): `https://www.federalreserve.gov/feeds/press_all.xml`
   - `cnbc_top` (Tier 1, `headline`): `https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=100003114`
   - `cnbc_markets` (Tier 1, `macro_policy`): `https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=15839135`
   - `cnbc_economy` (Tier 1, `macro_policy`): `https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=20910258`
   - `cnbc_tech` (Tier 1, `tech_ai`): `https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=19854910`
   - `cnbc_health` (Tier 1, `healthcare`): `https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=10000108`
   - `cnbc_energy` (Tier 1, `energy`): `https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=19836768`
   - `cnbc_finance` (Tier 1, `finance`): `https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=10000664`
   - `mw_top` (Tier 1, `headline`): `https://feeds.content.dowjones.io/public/rss/mw_topstories`
   - `mw_pulse` (Tier 1, `macro_policy`): `https://feeds.content.dowjones.io/public/rss/mw_marketpulse`
   - `wsj_markets` (Tier 1, `headline`): `https://feeds.content.dowjones.io/public/rss/RSSMarketsMain`
   - `yahoo_top` (Tier 2, `headline`): `https://finance.yahoo.com/news/rssindex`
   - Per-ticker endpoint only fetches: `https://feeds.finance.yahoo.com/rss/2.0/headline?s=<VALIDATED_SYMBOL>&region=US&lang=en-US`

2. **Endpoints**:
   - `GET /api/news/feed` → Parallel fetch of allowlisted RSS feeds (`Promise.allSettled`, 6s per-feed timeout), parses to `RawNewsArticle[]`, returns `{ articles, fetchedAt, succeededFeeds, failedFeeds }` with `Cache-Control: s-maxage=600, stale-while-revalidate=1800`.
   - `GET /api/news/ticker?symbol=<TICKER>` → Strictly validates `symbol` against `/^[A-Z0-9.\-^]{1,12}$/`, fetches Yahoo Finance ticker RSS, returns `{ ticker, articles, fetchedAt }` with `Cache-Control: s-maxage=600, stale-while-revalidate=1800`.
   - `GET /api/news/status` → Inspects `process.env.GEMINI_API_KEY` and `process.env.OPENAI_API_KEY` (never returns secrets) and responds with `LlmServerStatus`.
   - `POST /api/news/curate` → Accepts `{ mode: 'market' | 'ticker', ticker?, candidates: [...] }` (body capped at 64 KB).
     - Resolution order:
       1. If `X-MarketView-LLM-Key` BYOK header is sent, use BYOK provider (`X-MarketView-LLM-Provider`, optional `X-MarketView-LLM-Base-Url`, `X-MarketView-LLM-Model`), bypass shared server cache (`Cache-Control: no-store`), and validate `baseUrl` scheme (`https://` or `http://localhost` / `http://127.0.0.1` for local Ollama).
       2. Else if `process.env.GEMINI_API_KEY` is set, call Gemini REST API (`gemini-2.5-flash` default, `responseMimeType: "application/json"`), caching the curated result in server memory for 15 min (`900_000` ms) keyed by sorted candidate cluster IDs.
       3. Else if `process.env.OPENAI_API_KEY` is set, call `${OPENAI_BASE_URL || 'https://api.openai.com/v1'}/chat/completions` (`response_format: { type: "json_object" }`), cached 15 min.
       4. Else return HTTP `200` `{ configured: false }` so client seamlessly uses Stage-1 Deterministic mode with zero error noise.

---

## 3. UI & Workspace Integration Layer (`src/features/` & `src/ui/`)

### 3.1 Component Hierarchy
```text
App.tsx
├── TopHeaderBar.tsx
│   ├── [Macro] button (shortcut 'm')
│   └── [News] button (shortcut 'n', data-testid="toggle-news-view-btn") [NEW]
├── WatchlistSidebar.tsx (remains visible; clicking ticker exits 'news' → chart)
├── Main Canvas:
│   ├── activeViewMode === 'news' → NewsDashboardView.tsx [NEW]
│   │   ├── NewsBriefStrip.tsx [NEW] (3-bullet digest, market tone, curation badge, AI Config trigger)
│   │   ├── NewsAiSettingsModal.tsx [NEW] (optional local-only BYOK Gemini / OpenAI-compatible popover)
│   │   ├── Topic Toggle Bar (Headline | Macro & Policy | Tech & AI | Finance | Healthcare | Energy | Consumer & Ind.)
│   │   ├── Left Pane: Ranked Story Feed (cards with Impact badge, +N sources, Why It Matters, Tone, clickable ticker pills)
│   │   └── Right Pane: NewsStoryInspector.tsx [NEW] (summary, Why It Matters, Signal Trace, clustered outlet links, clickable tickers)
│   ├── activeViewMode === 'macro' → InfoHubView.tsx
│   ├── activeViewMode === 'daily_1d' → DailySessionSplitView.tsx
│   └── activeViewMode === 'historical' → ChartContainer.tsx
└── StockDetailSplitPanel (when isSplitPanelOpen && activeViewMode !== 'macro' && activeViewMode !== 'news')
    ├── Upper Half: Existing metrics, ranges, horizon returns, pulse (unchanged)
    └── Lower Half: StockNewsSection.tsx [NEW] (replaces split-panel-lower-reserved)
        ├── Header ("News & Catalysts", catalyst count, optional "AI Brief" button + Refresh)
        ├── Optional on-demand Stock AI Brief card (2-3 concise bullets)
        └── Ranked Ticker Story List (Catalyst badge, Sector Mover badge if promoted, clickable co-tickers, Why It Matters, external link)
```

### 3.2 Navigation, Shortcuts & Interaction Contracts
- **`TopHeaderBar.tsx`**:
  - Adds `onToggleNewsView?: () => void` and `onExitNewsToChart?: () => void`.
  - Renders **`News`** button (`Newspaper` icon from `lucide-react`) immediately next to **`Macro`** (`Landmark` icon), highlighted in active slate/sky styling when `activeViewMode === 'news'`.
  - `isLoading` reflects `isLoadingMarketNews` when `activeViewMode === 'news'`.
  - `onRefresh` calls `newsStore.getState().refreshMarketNews(savedPreferences.finnhubApiKey)` when `activeViewMode === 'news'`.
- **`useWorkspaceShortcuts.ts`**:
  - Adds `onToggleNewsView?: () => void` and `onExitNewsView?: () => void`.
  - Pressing **`n`** toggles `activeViewMode === 'news'`.
  - Pressing **`Escape`** exits `'news'` back to `lastChartViewMode`.
  - Pressing **`s`** or **`t`** (chart annotation tools) is safely no-op while in `'news'` mode (same as `'macro'`).
  - Update `KeyboardShortcutsPopover.tsx` to document `n` → `Toggle Market News`.
- **Clickable Ticker Pills (`onSelectTickerFromNews`)**:
  - Clicking any ticker chip (e.g. `NVDA` or `GOOG`) in `NewsDashboardView` switches `activeTicker` to that symbol, updates `preferencesStore.activeTicker`, and returns cleanly to `lastChartViewMode`.
  - Clicking a co-mentioned ticker chip (e.g. `GOOG`) inside `StockNewsSection` switches `activeTicker` to `GOOG` while keeping the Stock Info Split Panel open so the user immediately sees `GOOG`'s chart + metrics + news!
- **Local-Only BYOK Storage (`src/ui/news/localLlmSettings.ts`)**:
  - Reads/writes `ByokLlmConfig` strictly to a dedicated browser-only key (`marketview_local_llm_config_v1`) wrapped in `try/catch` and validated with `ByokLlmConfigSchema`.
  - Displays an explicit notice in `NewsAiSettingsModal`: *"Stored locally in this browser only — never uploaded to Cloud Sync."*

---

## 4. Ordered File Manifest

Execute strictly in dependency order (zero-dependency schemas → pure analytics → providers → store → server proxies → UI → tests):

### Phase 1: Headless Core (`src/core/`)
1. `[MODIFY]` `src/core/schemas/market.ts` — Add `'news'` to `WorkspaceViewModeSchema`.
2. `[NEW]` `src/core/schemas/news.ts` — All Zod schemas, inferred types, and `NEWS_TAB_CATALOG`.
3. `[NEW]` `src/core/analytics/newsXmlParser.ts` — Pure zero-DOM RSS 2.0 / Atom XML parser & safe URL validator.
4. `[NEW]` `src/core/analytics/newsScoring.ts` — Noise filter, bellwether entity/ticker extractor, cross-source story clusterer, catalyst/sector classifier, composite scorer, systemic dual-placement promoter, deterministic brief synthesizer, and Stage-2 LLM patch merger.
5. `[NEW]` `src/core/providers/NewsDataProvider.ts` — Headless `NewsDataProvider` port interface.
6. `[NEW]` `src/core/providers/DeterministicDemoNewsProvider.ts` — Offline/static-host demo news provider (including canonical dual-placed `NVDA`+`GOOG` AI deal).
7. `[NEW]` `src/core/providers/ProxyNewsProvider.ts` — Live `/api/news/*` + optional Finnhub + optional Stage-2 LLM curation adapter.
8. `[NEW]` `src/core/providers/ResilientNewsDataProvider.ts` — Live-to-demo resilient failover decorator.
9. `[NEW]` `src/core/providers/CachedNewsDataProvider.ts` — 10-minute TTL + in-flight deduplication decorator.
10. `[NEW]` `src/core/stores/newsStore.ts` — Headless Zustand store (`createNewsStore`) + `selectStoriesForNewsTab` + cross-surface LLM enrichment inheritance.
11. `[MODIFY]` `src/core/index.ts` — Barrel exports for all new news schemas, analytics, providers, and store.

### Phase 2: Server Proxy Layer (All 3 Runtimes)
12. `[NEW]` `api/news-shared.mjs` — Shared allowlisted RSS catalog, lightweight XML parser, symbol validator, Gemini & OpenAI-compatible prompt/callers, and in-memory TTL cache helpers (shared cleanly by `api/news.mjs`, `vite.config.ts`, and `scripts/prod-server.mjs`).
13. `[NEW]` `api/news.mjs` — Vercel serverless handler for `/api/news/feed`, `/api/news/ticker`, `/api/news/status`, and `/api/news/curate`.
14. `[MODIFY]` `vercel.json` — Add rewrite `/api/news/(.*)` → `/api/news.mjs?path=$1`.
15. `[MODIFY]` `vite.config.ts` — Register `marketNewsApiPlugin()` dev/preview middleware delegating to `api/news.mjs`.
16. `[MODIFY]` `scripts/prod-server.mjs` — Wire `/api/news/*` routes into standalone production HTTP server.

### Phase 3: Web UI & Workspace Wiring (`src/features/`, `src/ui/`, `src/App.tsx`)
17. `[NEW]` `src/ui/news/localLlmSettings.ts` — Browser-local-only BYOK LLM persistence helper (isolated from Cloud Sync).
18. `[NEW]` `src/features/news/NewsAiSettingsModal.tsx` — Compact popover/modal for viewing server LLM status or configuring optional local-only BYOK Gemini / OpenAI-compatible credentials.
19. `[NEW]` `src/features/news/NewsBriefStrip.tsx` — Top-of-window Market Brief digest strip + tone badge + curation mode badge.
20. `[NEW]` `src/features/news/NewsStoryInspector.tsx` — Right-hand Story Detail Inspector (summary, Why It Matters, Signal Trace, clustered source links, clickable tickers).
21. `[NEW]` `src/features/news/NewsDashboardView.tsx` — Full-canvas independent News Window (Master-Detail layout + `Headline` & 6 industry/sector toggle tabs).
22. `[NEW]` `src/features/news/StockNewsSection.tsx` — Individual stock news & catalysts feed + optional on-demand `AI Brief` button for the Stock Info Split Panel.
23. `[MODIFY]` `src/features/chart/DailySessionSplitView.tsx` — Accept optional `newsStore`, `finnhubApiKey`, and `onSelectTicker` props on `StockDetailSplitPanel`; render `StockNewsSection` in the lower half when `newsStore` is provided (preserving backward compatibility for existing split-panel unit tests when `newsStore` is omitted).
24. `[MODIFY]` `src/ui/layout/TopHeaderBar.tsx` — Add `News` toggle button next to `Macro`.
25. `[MODIFY]` `src/ui/shortcuts/KeyboardShortcutsPopover.tsx` — Document `n` shortcut for Market News.
26. `[MODIFY]` `src/features/workspace/useWorkspaceShortcuts.ts` — Wire `n` toggle and `Escape` exit for `'news'` mode.
27. `[MODIFY]` `src/App.tsx` — Instantiate `newsStore` (with `CachedNewsDataProvider` → `ResilientNewsDataProvider` → `ProxyNewsProvider` / `DeterministicDemoNewsProvider`), wire lazy loading on `'news'` entry and `isSplitPanelOpen`, handle `News` button/shortcut/refresh/ticker-jump callbacks, and pass `newsStore` into `StockDetailSplitPanel`.

### Phase 4: Automated Verification Tests
28. `[NEW]` `src/core/__tests__/news-core.test.ts` — Headless schemas, XML parser, noise filter, clustering, systemic promotion, LLM patch merging, caching/resilience, and `newsStore` cross-surface inheritance tests.
29. `[NEW]` `src/test/news-proxy.test.ts` — Proxy route validation, SSRF/invalid-symbol rejection, RSS parsing, server LLM cache & BYOK `no-store` isolation tests.
30. `[NEW]` `src/features/news/__tests__/news-ui.test.tsx` — SSR/static render and interaction tests for `NewsDashboardView`, `StockNewsSection`, and `TopHeaderBar` `News` button.

---

## 5. Verification & Test Matrix

All of the following checks MUST pass before sign-off:

| Check | Command / Test File | Verified Behaviors |
|---|---|---|
| TypeScript Strict Check | `npm run typecheck` (`tsc --noEmit`) | Zero errors under `strict: true` and `noUncheckedIndexedAccess: true`. |
| Architecture Boundaries | `src/core/__tests__/architecture-boundaries.test.ts` | Zero React/DOM/`window`/`document`/`localStorage` references inside `src/core/**` (including all new `news*.ts` files). |
| Cloud Sync & Vault Isolation | `src/core/__tests__/firebase-sync-and-gc.test.ts` & `workspace-export.test.ts` | `WorkspaceBackupSchema`, `UserPreferencesSchema`, and cloud sync hashes remain 100% unaffected by news state and local BYOK LLM keys. |
| News Core & Signal Engine | `src/core/__tests__/news-core.test.ts` | 1. RSS 2.0 + Atom parsing strips HTML & rejects `javascript:` URLs.<br>2. Clickbait/listicle headlines are suppressed.<br>3. Same event across 3 outlets collapses into 1 cluster with `sourceCount === 3` and higher `importanceScore`.<br>4. Dual-placement test: `NVDA` + `GOOG` AI deal gets `placementScope: 'both'`, appears in `Headline`, `Tech & AI`, `NVDA` split panel, and `GOOG` split panel.<br>5. Routine single-stock headline stays `placementScope: 'stock_only'` (absent from `Headline` / sector tabs).<br>6. `applyLlmCurationPatches` safely merges valid LLM JSON and rejects malformed payloads without crashing.<br>7. Cross-surface inheritance: LLM-curated story from `marketStories` enriches matching story in `tickerNewsBySymbol`.<br>8. `CachedNewsDataProvider` deduplicates concurrent calls and `ResilientNewsDataProvider` fails over to `DeterministicDemoNewsProvider` (`isEstimated: true`). |
| News Proxy Security & Cache | `src/test/news-proxy.test.ts` | 1. Rejects unknown `/api/news/*` routes and malformed ticker symbols (`../`, `http://`, >12 chars) with HTTP 400.<br>2. Caches `/api/news/feed` and `/api/news/ticker` with `X-MarketView-Cache: HIT/MISS` and serves `STALE` on transient upstream errors.<br>3. `/api/news/status` never leaks `GEMINI_API_KEY` or `OPENAI_API_KEY`.<br>4. `/api/news/curate` returns `{ configured: false }` when no key is present; sets `Cache-Control: no-store` and bypasses shared cache when BYOK header is used; rejects non-HTTPS custom `baseUrl` (except localhost/127.0.0.1). |
| Full Test Suite & Prod Build | `npm run test` & `npm run build` | All existing 20+ test suites and new Milestone 24 suites pass with zero regressions; Vite production bundle builds cleanly. |
