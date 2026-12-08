import { TickerSymbolSchema } from '../schemas/market';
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
import type { NewsDataProvider, NewsQueryOptions } from './NewsDataProvider';

/**
 * Decorator wrapping a primary NewsDataProvider (e.g. ProxyNewsProvider) with
 * automatic fallback to DeterministicDemoNewsProvider on proxy/network failure.
 */
export class ResilientNewsDataProvider implements NewsDataProvider {
  public readonly id: string;
  private readonly primary: NewsDataProvider;
  private readonly fallback: NewsDataProvider;

  constructor(primary: NewsDataProvider, fallback: NewsDataProvider) {
    this.primary = primary;
    this.fallback = fallback;
    this.id = `${primary.id}+${fallback.id}`;
  }

  public async getMarketNews(
    options?: NewsQueryOptions
  ): Promise<MarketNewsSnapshot> {
    try {
      return await this.primary.getMarketNews(options);
    } catch {
      return this.fallback.getMarketNews(options);
    }
  }

  public async getTickerNews(
    rawTicker: string,
    options?: NewsQueryOptions
  ): Promise<TickerNewsSnapshot> {
    const ticker = TickerSymbolSchema.parse(rawTicker);
    try {
      return await this.primary.getTickerNews(ticker, options);
    } catch {
      return this.fallback.getTickerNews(ticker, options);
    }
  }

  public async getTickerEarnings(
    rawTicker: string,
    options?: NewsQueryOptions
  ): Promise<TickerEarningsSnapshot> {
    const ticker = TickerSymbolSchema.parse(rawTicker);
    try {
      return await this.primary.getTickerEarnings(ticker, options);
    } catch {
      return this.fallback.getTickerEarnings(ticker, options);
    }
  }

  public async getLlmStatus(): Promise<LlmServerStatus> {
    try {
      return await this.primary.getLlmStatus();
    } catch {
      return this.fallback.getLlmStatus();
    }
  }

  public async generateTickerAiBrief(
    rawTicker: string,
    stories: readonly NewsStory[],
    byokLlmConfig?: ByokLlmConfig | null
  ): Promise<LlmTickerBriefResponse | null> {
    const ticker = TickerSymbolSchema.parse(rawTicker);
    try {
      return await this.primary.generateTickerAiBrief(
        ticker,
        stories,
        byokLlmConfig
      );
    } catch {
      return this.fallback.generateTickerAiBrief(
        ticker,
        stories,
        byokLlmConfig
      );
    }
  }

  public async getStorySummary(
    story: NewsStory,
    options?: NewsQueryOptions
  ): Promise<StorySummaryResult> {
    try {
      return await this.primary.getStorySummary(story, options);
    } catch {
      return this.fallback.getStorySummary(story, options);
    }
  }
}
