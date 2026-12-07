import { TickerSymbolSchema } from '../schemas/market';
import {
  MarketNewsSnapshotSchema,
  TickerNewsSnapshotSchema,
  type ByokLlmConfig,
  type LlmServerStatus,
  type LlmTickerBriefResponse,
  type MarketNewsSnapshot,
  type NewsStory,
  type TickerNewsSnapshot,
} from '../schemas/news';
import type { NewsDataProvider, NewsQueryOptions } from './NewsDataProvider';

export interface CachedNewsProviderOptions {
  /** Market news cache TTL in milliseconds (default: 600_000 = 10 min) */
  marketTtlMs?: number;
  /** Per-ticker news cache TTL in milliseconds (default: 600_000 = 10 min) */
  tickerTtlMs?: number;
  now?: () => number;
}

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

function buildOptionsCacheKey(options?: NewsQueryOptions): string {
  if (!options) {
    return 'default';
  }
  const byok = options.byokLlmConfig;
  const byokPart =
    byok?.enabled && byok.apiKey.trim()
      ? `byok:${byok.provider}:${byok.model}:${byok.baseUrl}`
      : 'no-byok';
  const fhPart = options.finnhubApiKey?.trim() ? 'fh:1' : 'fh:0';
  const skipPart = options.skipLlm ? 'skip:1' : 'skip:0';
  return `${byokPart}|${fhPart}|${skipPart}`;
}

/**
 * Decorator around NewsDataProvider providing:
 * 1. 10-minute (default) in-memory TTL caching for market and ticker news
 * 2. Concurrent in-flight request deduplication
 * 3. Separate cache keys when BYOK LLM toggle or Finnhub key changes
 * 4. Zod validation at provider boundary and manual clearCache(scope?)
 */
export class CachedNewsDataProvider implements NewsDataProvider {
  public readonly id: string;
  private readonly inner: NewsDataProvider;
  private readonly marketTtlMs: number;
  private readonly tickerTtlMs: number;
  private readonly now: () => number;

  private readonly marketCache = new Map<string, CacheEntry<MarketNewsSnapshot>>();
  private readonly inFlightMarket = new Map<string, Promise<MarketNewsSnapshot>>();

  private readonly tickerCache = new Map<string, CacheEntry<TickerNewsSnapshot>>();
  private readonly inFlightTicker = new Map<string, Promise<TickerNewsSnapshot>>();

  constructor(
    inner: NewsDataProvider,
    options: CachedNewsProviderOptions = {}
  ) {
    this.inner = inner;
    this.id = `cached:${inner.id}`;
    this.marketTtlMs = options.marketTtlMs ?? 600_000;
    this.tickerTtlMs = options.tickerTtlMs ?? 600_000;
    this.now = options.now ?? (() => Date.now());
  }

  public async getMarketNews(
    options?: NewsQueryOptions
  ): Promise<MarketNewsSnapshot> {
    const key = buildOptionsCacheKey(options);
    const existing = this.marketCache.get(key);
    const currentTime = this.now();

    if (existing && currentTime < existing.expiresAt) {
      return existing.value;
    }

    const activePromise = this.inFlightMarket.get(key);
    if (activePromise) {
      return activePromise;
    }

    const promise = this.inner
      .getMarketNews(options)
      .then((snapshot) => {
        const validated = MarketNewsSnapshotSchema.parse(snapshot);
        this.marketCache.set(key, {
          value: validated,
          expiresAt: this.now() + this.marketTtlMs,
        });
        return validated;
      })
      .finally(() => {
        this.inFlightMarket.delete(key);
      });

    this.inFlightMarket.set(key, promise);
    return promise;
  }

  public async getTickerNews(
    rawTicker: string,
    options?: NewsQueryOptions
  ): Promise<TickerNewsSnapshot> {
    const ticker = TickerSymbolSchema.parse(rawTicker);
    const key = `${ticker}|${buildOptionsCacheKey(options)}`;
    const existing = this.tickerCache.get(key);
    const currentTime = this.now();

    if (existing && currentTime < existing.expiresAt) {
      return existing.value;
    }

    const activePromise = this.inFlightTicker.get(key);
    if (activePromise) {
      return activePromise;
    }

    const promise = this.inner
      .getTickerNews(ticker, options)
      .then((snapshot) => {
        const validated = TickerNewsSnapshotSchema.parse(snapshot);
        this.tickerCache.set(key, {
          value: validated,
          expiresAt: this.now() + this.tickerTtlMs,
        });
        return validated;
      })
      .finally(() => {
        this.inFlightTicker.delete(key);
      });

    this.inFlightTicker.set(key, promise);
    return promise;
  }

  public async getLlmStatus(): Promise<LlmServerStatus> {
    return this.inner.getLlmStatus();
  }

  public async generateTickerAiBrief(
    rawTicker: string,
    stories: readonly NewsStory[],
    byokLlmConfig?: ByokLlmConfig | null
  ): Promise<LlmTickerBriefResponse | null> {
    return this.inner.generateTickerAiBrief(rawTicker, stories, byokLlmConfig);
  }

  public clearCache(scope?: 'market' | 'ticker' | string): void {
    if (!scope) {
      this.marketCache.clear();
      this.tickerCache.clear();
      return;
    }
    if (scope === 'market') {
      this.marketCache.clear();
      return;
    }
    if (scope === 'ticker') {
      this.tickerCache.clear();
      return;
    }
    const upper = scope.trim().toUpperCase();
    for (const key of this.tickerCache.keys()) {
      if (key.startsWith(`${upper}|`)) {
        this.tickerCache.delete(key);
      }
    }
  }
}
