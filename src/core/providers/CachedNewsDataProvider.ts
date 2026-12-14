import { TickerSymbolSchema } from '../schemas/market';
import {
  MarketNewsSnapshotSchema,
  StorySummaryResultSchema,
  TickerEarningsSnapshotSchema,
  TickerNewsSnapshotSchema,
  type ByokLlmConfig,
  type LlmServerStatus,
  type LlmTickerBriefResponse,
  type MarketNewsSnapshot,
  type NewsStory,
  type StorySummaryResult,
  type TickerEarningsSnapshot,
  type TickerNewsSnapshot,
} from '../schemas/news';
import type { NewsDataProvider, NewsQueryOptions } from './NewsDataProvider';

export interface CachedNewsProviderOptions {
  /** Market news cache TTL in milliseconds (default: 600_000 = 10 min) */
  marketTtlMs?: number;
  /** Per-ticker news cache TTL in milliseconds (default: 600_000 = 10 min) */
  tickerTtlMs?: number;
  /** Per-ticker SEC earnings cache TTL in milliseconds (default: 3_600_000 = 1 hr) */
  earningsTtlMs?: number;
  /** On-demand story summary cache TTL in milliseconds (default: 1_800_000 = 30 min) */
  storySummaryTtlMs?: number;
  /** Optional shorter TTL in milliseconds for `isEstimated: true` fallback snapshots */
  fallbackTtlMs?: number;
  now?: () => number;
}

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

function hashCredentialFingerprint(secret: string | undefined): string {
  const trimmed = secret?.trim() ?? '';
  if (!trimmed) return '0';
  let hash = 2166136261;
  for (let i = 0; i < trimmed.length; i += 1) {
    hash ^= trimmed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16);
}

function buildOptionsCacheKey(options: NewsQueryOptions = {}): string {
  const byok = options.byokLlmConfig;
  const trimmedByokKey = byok?.apiKey?.trim() ?? '';
  const byokKeyHash = hashCredentialFingerprint(trimmedByokKey);
  const byokPart =
    byok?.enabled && trimmedByokKey
      ? `byok:${byok.provider}:${byok.model}:${byok.baseUrl}:${byokKeyHash}`
      : 'no-byok';
  const fhHash = hashCredentialFingerprint(options.finnhubApiKey);
  const fhPart = `fh:${fhHash}`;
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
  private readonly earningsTtlMs: number;
  private readonly storySummaryTtlMs: number;
  private readonly fallbackTtlMs: number | null;
  private readonly now: () => number;

  private readonly marketCache = new Map<string, CacheEntry<MarketNewsSnapshot>>();
  private readonly inFlightMarket = new Map<string, Promise<MarketNewsSnapshot>>();

  private readonly tickerCache = new Map<string, CacheEntry<TickerNewsSnapshot>>();
  private readonly inFlightTicker = new Map<string, Promise<TickerNewsSnapshot>>();

  private readonly earningsCache = new Map<string, CacheEntry<TickerEarningsSnapshot>>();
  private readonly inFlightEarnings = new Map<string, Promise<TickerEarningsSnapshot>>();

  private readonly storySummaryCache = new Map<string, CacheEntry<StorySummaryResult>>();
  private readonly inFlightStorySummary = new Map<string, Promise<StorySummaryResult>>();

  constructor(
    inner: NewsDataProvider,
    options: CachedNewsProviderOptions = {}
  ) {
    this.inner = inner;
    this.id = `cached:${inner.id}`;
    this.marketTtlMs = options.marketTtlMs ?? 600_000;
    this.tickerTtlMs = options.tickerTtlMs ?? 600_000;
    this.earningsTtlMs = options.earningsTtlMs ?? 3_600_000;
    this.storySummaryTtlMs = options.storySummaryTtlMs ?? 1_800_000;
    this.fallbackTtlMs = options.fallbackTtlMs ?? null;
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
        const ttl =
          validated.isEstimated && this.fallbackTtlMs !== null
            ? this.fallbackTtlMs
            : this.marketTtlMs;
        this.marketCache.set(key, {
          value: validated,
          expiresAt: this.now() + ttl,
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
        const ttl =
          validated.isEstimated && this.fallbackTtlMs !== null
            ? this.fallbackTtlMs
            : this.tickerTtlMs;
        this.tickerCache.set(key, {
          value: validated,
          expiresAt: this.now() + ttl,
        });
        return validated;
      })
      .finally(() => {
        this.inFlightTicker.delete(key);
      });

    this.inFlightTicker.set(key, promise);
    return promise;
  }

  public async getTickerEarnings(
    rawTicker: string,
    options?: NewsQueryOptions
  ): Promise<TickerEarningsSnapshot> {
    const ticker = TickerSymbolSchema.parse(rawTicker);
    const fhHash = hashCredentialFingerprint(options?.finnhubApiKey);
    const key = `${ticker}|fh:${fhHash}`;
    const existing = this.earningsCache.get(key);
    const currentTime = this.now();

    if (existing && currentTime < existing.expiresAt) {
      return existing.value;
    }

    const activePromise = this.inFlightEarnings.get(key);
    if (activePromise) {
      return activePromise;
    }

    const promise = this.inner
      .getTickerEarnings(ticker, options)
      .then((snapshot) => {
        const validated = TickerEarningsSnapshotSchema.parse(snapshot);
        const ttl =
          validated.isEstimated && this.fallbackTtlMs !== null
            ? this.fallbackTtlMs
            : this.earningsTtlMs;
        this.earningsCache.set(key, {
          value: validated,
          expiresAt: this.now() + ttl,
        });
        return validated;
      })
      .finally(() => {
        this.inFlightEarnings.delete(key);
      });

    this.inFlightEarnings.set(key, promise);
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

  public async getStorySummary(
    story: NewsStory,
    options?: NewsQueryOptions
  ): Promise<StorySummaryResult> {
    const key = `${story.id}|${buildOptionsCacheKey(options)}`;
    const existing = this.storySummaryCache.get(key);
    const currentTime = this.now();

    if (existing && currentTime < existing.expiresAt) {
      return existing.value;
    }

    const activePromise = this.inFlightStorySummary.get(key);
    if (activePromise) {
      return activePromise;
    }

    const promise = this.inner
      .getStorySummary(story, options)
      .then((result) => {
        const validated = StorySummaryResultSchema.parse(result);
        this.storySummaryCache.set(key, {
          value: validated,
          expiresAt: this.now() + this.storySummaryTtlMs,
        });
        return validated;
      })
      .finally(() => {
        this.inFlightStorySummary.delete(key);
      });

    this.inFlightStorySummary.set(key, promise);
    return promise;
  }

  public clearCache(
    scope?: 'all' | 'market' | 'ticker' | 'earnings' | 'summaries' | string
  ): void {
    if (!scope || scope === 'all') {
      this.marketCache.clear();
      this.tickerCache.clear();
      this.earningsCache.clear();
      this.storySummaryCache.clear();
      return;
    }
    if (scope === 'market') {
      this.marketCache.clear();
      this.storySummaryCache.clear();
      return;
    }
    if (scope === 'ticker') {
      this.tickerCache.clear();
      return;
    }
    if (scope === 'earnings') {
      this.earningsCache.clear();
      return;
    }
    if (scope === 'summaries') {
      this.storySummaryCache.clear();
      return;
    }
    const upper = scope.trim().toUpperCase();
    for (const key of this.tickerCache.keys()) {
      if (key.startsWith(`${upper}|`)) {
        this.tickerCache.delete(key);
      }
    }
    for (const key of this.earningsCache.keys()) {
      if (key.startsWith(`${upper}|`)) {
        this.earningsCache.delete(key);
      }
    }
  }
}
