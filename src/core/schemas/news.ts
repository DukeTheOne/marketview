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
