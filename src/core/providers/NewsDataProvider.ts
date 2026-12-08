import type {
  ByokLlmConfig,
  LlmServerStatus,
  LlmTickerBriefResponse,
  MarketNewsSnapshot,
  NewsStory,
  StorySummaryResult,
  TickerEarningsSnapshot,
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
  getStorySummary(
    story: NewsStory,
    options?: NewsQueryOptions
  ): Promise<StorySummaryResult>;
}
