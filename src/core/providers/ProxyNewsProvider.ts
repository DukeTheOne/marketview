import { z } from 'zod';
import {
  applyLlmCurationPatches,
  buildMarketNewsBrief,
  buildScoredNewsStories,
} from '../analytics/newsScoring';
import { TickerSymbolSchema } from '../schemas/market';
import {
  LlmMarketCurationResponseSchema,
  LlmServerStatusSchema,
  LlmTickerBriefResponseSchema,
  MarketNewsSnapshotSchema,
  RawNewsArticleSchema,
  TickerNewsSnapshotSchema,
  type ByokLlmConfig,
  type LlmServerStatus,
  type LlmTickerBriefResponse,
  type MarketNewsSnapshot,
  type NewsStory,
  type RawNewsArticle,
  type TickerNewsSnapshot,
} from '../schemas/news';
import type { NewsDataProvider, NewsQueryOptions } from './NewsDataProvider';

export const NEWS_FEED_TIMEOUT_MS = 8_000;
export const NEWS_LLM_TIMEOUT_MS = 12_000;

export type ProxyFetchImpl = (
  url: string,
  init?: RequestInit
) => Promise<{
  ok: boolean;
  status: number;
  headers?: { get(name: string): string | null };
  json(): Promise<unknown>;
}>;

export interface ProxyNewsProviderOptions {
  fetchImpl?: ProxyFetchImpl;
  timeoutMs?: number;
  llmTimeoutMs?: number;
  finnhubBaseUrl?: string;
}

const ProxyFeedResponseSchema = z.object({
  articles: z.array(z.unknown()),
  fetchedAt: z.number().int().positive().optional(),
});

const FinnhubNewsItemSchema = z.object({
  id: z.union([z.number(), z.string()]).optional(),
  headline: z.string().min(1),
  summary: z.string().optional().default(''),
  url: z.string().url(),
  source: z.string().optional().default('Finnhub'),
  datetime: z.number().int().positive(),
  related: z.string().optional().default(''),
});

let localNewsProxyDisabled = false;

/**
 * Resets module-level static-host proxy detection state (for unit tests and retries).
 */
export function resetNewsProxyState(): void {
  localNewsProxyDisabled = false;
}

function buildByokHeaders(
  byokLlmConfig?: ByokLlmConfig | null
): Record<string, string> {
  if (!byokLlmConfig?.enabled || !byokLlmConfig.apiKey.trim()) {
    return {};
  }
  const headers: Record<string, string> = {
    'X-MarketView-LLM-Key': byokLlmConfig.apiKey.trim(),
    'X-MarketView-LLM-Provider': byokLlmConfig.provider,
  };
  if (byokLlmConfig.baseUrl.trim()) {
    headers['X-MarketView-LLM-Base-Url'] = byokLlmConfig.baseUrl.trim();
  }
  if (byokLlmConfig.model.trim()) {
    headers['X-MarketView-LLM-Model'] = byokLlmConfig.model.trim();
  }
  return headers;
}

function sanitizeRawArticles(rawItems: readonly unknown[]): RawNewsArticle[] {
  const valid: RawNewsArticle[] = [];
  for (const item of rawItems) {
    const parsed = RawNewsArticleSchema.safeParse(item);
    if (parsed.success) {
      valid.push(parsed.data);
    }
  }
  return valid;
}

function formatUtcDateYmd(unixSec: number): string {
  const date = new Date(unixSec * 1000);
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Live NewsDataProvider adapter talking to allowlisted `/api/news/*` proxies,
 * optional Finnhub supplementary feeds, and optional Stage-2 LLM curation.
 */
export class ProxyNewsProvider implements NewsDataProvider {
  public readonly id = 'proxy-news';
  private readonly fetchImpl: ProxyFetchImpl;
  private readonly timeoutMs: number;
  private readonly llmTimeoutMs: number;
  private readonly finnhubBaseUrl: string;
  private cachedServerLlmStatus: LlmServerStatus | null = null;

  constructor(options: ProxyNewsProviderOptions = {}) {
    this.fetchImpl =
      options.fetchImpl ??
      ((url: string, init?: RequestInit) => globalThis.fetch(url, init));
    this.timeoutMs = options.timeoutMs ?? NEWS_FEED_TIMEOUT_MS;
    this.llmTimeoutMs = options.llmTimeoutMs ?? NEWS_LLM_TIMEOUT_MS;
    this.finnhubBaseUrl = options.finnhubBaseUrl ?? 'https://finnhub.io/api/v1';
  }

  private async fetchJsonWithTimeout(
    url: string,
    init: RequestInit | undefined,
    timeoutMs: number
  ): Promise<{ ok: boolean; status: number; json: unknown }> {
    if (localNewsProxyDisabled && url.startsWith('/api/news/')) {
      throw new Error('News proxy (/api/news) is unavailable on this static host.');
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await this.fetchImpl(url, {
        ...init,
        signal: controller.signal,
      });
      const contentType = (
        response.headers?.get?.('content-type') ?? ''
      ).toLowerCase();

      if (
        url.startsWith('/api/news/') &&
        (response.status === 404 || contentType.includes('text/html'))
      ) {
        localNewsProxyDisabled = true;
        throw new Error(
          `News proxy unavailable (HTTP ${response.status})`
        );
      }

      if (!response.ok) {
        throw new Error(`News request failed with HTTP ${response.status}`);
      }

      const json = await response.json();
      return { ok: response.ok, status: response.status, json };
    } finally {
      clearTimeout(timer);
    }
  }

  private async fetchFinnhubArticles(
    scope: 'market' | 'ticker',
    finnhubApiKey: string,
    ticker?: string
  ): Promise<RawNewsArticle[]> {
    const trimmedKey = finnhubApiKey.trim();
    if (!trimmedKey) {
      return [];
    }

    const nowSec = Math.floor(Date.now() / 1000);
    const url =
      scope === 'market'
        ? `${this.finnhubBaseUrl}/news?category=general&token=${encodeURIComponent(trimmedKey)}`
        : `${this.finnhubBaseUrl}/company-news?symbol=${encodeURIComponent(ticker ?? '')}&from=${formatUtcDateYmd(nowSec - 7 * 86_400)}&to=${formatUtcDateYmd(nowSec)}&token=${encodeURIComponent(trimmedKey)}`;

    try {
      const { json } = await this.fetchJsonWithTimeout(url, undefined, this.timeoutMs);
      if (!Array.isArray(json)) {
        return [];
      }

      const articles: RawNewsArticle[] = [];
      for (let i = 0; i < Math.min(json.length, 30); i += 1) {
        const parsed = FinnhubNewsItemSchema.safeParse(json[i]);
        if (!parsed.success) {
          continue;
        }
        const item = parsed.data;
        const explicitTickers =
          scope === 'ticker' && ticker
            ? [ticker]
            : item.related
                .split(',')
                .map((s) => s.trim().toUpperCase())
                .filter((s) => /^[A-Z0-9.\-^]{1,12}$/.test(s));

        const rawArticle = RawNewsArticleSchema.safeParse({
          id: `finnhub_${item.id ?? i}_${item.datetime}`,
          title: item.headline,
          summary: item.summary.slice(0, 400),
          url: item.url,
          sourceName: item.source || 'Finnhub',
          sourceId: `finnhub_${(item.source || 'wire').toLowerCase().replace(/[^a-z0-9]+/g, '_')}`,
          sourceTier: 2,
          publishedAt: item.datetime,
          explicitTickers,
          feedCategoryHint: scope === 'ticker' ? 'ticker' : 'general',
        });
        if (rawArticle.success) {
          articles.push(rawArticle.data);
        }
      }
      return articles;
    } catch {
      return [];
    }
  }

  public async getLlmStatus(): Promise<LlmServerStatus> {
    try {
      const { json } = await this.fetchJsonWithTimeout(
        '/api/news/status',
        undefined,
        this.timeoutMs
      );
      const parsed = LlmServerStatusSchema.parse(json);
      this.cachedServerLlmStatus = parsed;
      return parsed;
    } catch {
      return LlmServerStatusSchema.parse({
        serverLlmConfigured: false,
        provider: 'none',
        model: null,
      });
    }
  }

  public async getMarketNews(
    options: NewsQueryOptions = {}
  ): Promise<MarketNewsSnapshot> {
    const feedPromise = this.fetchJsonWithTimeout(
      '/api/news/feed?scope=market',
      undefined,
      this.timeoutMs
    );
    const finnhubPromise = options.finnhubApiKey
      ? this.fetchFinnhubArticles('market', options.finnhubApiKey)
      : Promise.resolve<RawNewsArticle[]>([]);

    const [feedResult, finnhubArticles] = await Promise.all([
      feedPromise,
      finnhubPromise,
    ]);

    const feedPayload = ProxyFeedResponseSchema.parse(feedResult.json);
    const baseArticles = sanitizeRawArticles(feedPayload.articles);
    const nowSec = Math.floor(Date.now() / 1000);
    const fetchedAt = feedPayload.fetchedAt ?? nowSec;

    let stories = buildScoredNewsStories([...baseArticles, ...finnhubArticles], {
      nowSec,
      isEstimated: false,
    });
    let brief = buildMarketNewsBrief(stories, {
      nowSec,
      isEstimated: false,
    });
    let curationNotice: string | null = null;

    const hasByok = Boolean(
      options.byokLlmConfig?.enabled && options.byokLlmConfig.apiKey.trim()
    );

    if (!options.skipLlm && stories.length > 0) {
      let shouldCurate = hasByok;
      if (!shouldCurate) {
        const status =
          this.cachedServerLlmStatus ?? (await this.getLlmStatus());
        shouldCurate = status.serverLlmConfigured;
      }

      if (shouldCurate) {
        try {
          const candidates = stories.slice(0, 25).map((s) => ({
            clusterId: s.id,
            title: s.title,
            summary: s.summary.slice(0, 240),
            primarySource: s.primarySource,
            sourceCount: s.sourceCount,
            catalyst: s.catalyst,
            sectors: s.sectors,
            relatedTickers: s.relatedTickers,
            importanceScore: s.importanceScore,
            publishedAt: s.publishedAt,
          }));

          const { json } = await this.fetchJsonWithTimeout(
            '/api/news/curate',
            {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                ...buildByokHeaders(options.byokLlmConfig),
              },
              body: JSON.stringify({
                mode: 'market',
                candidates,
              }),
            },
            this.llmTimeoutMs
          );

          const isUnconfigured =
            typeof json === 'object' &&
            json !== null &&
            'configured' in json &&
            (json as { configured?: unknown }).configured === false;

          if (!isUnconfigured) {
            const parsedCuration = LlmMarketCurationResponseSchema.parse(json);
            const merged = applyLlmCurationPatches(
              stories,
              parsedCuration,
              nowSec
            );
            stories = merged.stories;
            brief = merged.brief;
          }
        } catch (err) {
          const message = err instanceof Error ? err.message : 'LLM unavailable';
          curationNotice = `AI curation fallback to deterministic ranking (${message}).`;
        }
      }
    }

    return MarketNewsSnapshotSchema.parse({
      stories,
      brief,
      fetchedAt,
      isEstimated: false,
      providerId: this.id,
      curationNotice,
    });
  }

  public async getTickerNews(
    rawTicker: string,
    options: NewsQueryOptions = {}
  ): Promise<TickerNewsSnapshot> {
    const ticker = TickerSymbolSchema.parse(rawTicker);
    const feedPromise = this.fetchJsonWithTimeout(
      `/api/news/ticker?symbol=${encodeURIComponent(ticker)}`,
      undefined,
      this.timeoutMs
    );
    const finnhubPromise = options.finnhubApiKey
      ? this.fetchFinnhubArticles('ticker', options.finnhubApiKey, ticker)
      : Promise.resolve<RawNewsArticle[]>([]);

    const [feedResult, finnhubArticles] = await Promise.all([
      feedPromise,
      finnhubPromise,
    ]);

    const feedPayload = ProxyFeedResponseSchema.parse(feedResult.json);
    const baseArticles = sanitizeRawArticles(feedPayload.articles);
    const nowSec = Math.floor(Date.now() / 1000);
    const fetchedAt = feedPayload.fetchedAt ?? nowSec;

    const stories = buildScoredNewsStories(
      [...baseArticles, ...finnhubArticles],
      {
        nowSec,
        isEstimated: false,
      }
    );

    return TickerNewsSnapshotSchema.parse({
      ticker,
      stories,
      aiBrief: null,
      fetchedAt,
      isEstimated: false,
      providerId: this.id,
    });
  }

  public async generateTickerAiBrief(
    rawTicker: string,
    stories: readonly NewsStory[],
    byokLlmConfig?: ByokLlmConfig | null
  ): Promise<LlmTickerBriefResponse | null> {
    const ticker = TickerSymbolSchema.parse(rawTicker);
    if (stories.length === 0) {
      return null;
    }

    try {
      const candidates = stories.slice(0, 12).map((s) => ({
        clusterId: s.id,
        title: s.title,
        summary: s.summary.slice(0, 240),
        primarySource: s.primarySource,
        catalyst: s.catalyst,
        tone: s.tone,
        publishedAt: s.publishedAt,
      }));

      const { json } = await this.fetchJsonWithTimeout(
        '/api/news/curate',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...buildByokHeaders(byokLlmConfig),
          },
          body: JSON.stringify({
            mode: 'ticker',
            ticker,
            candidates,
          }),
        },
        this.llmTimeoutMs
      );

      if (
        typeof json === 'object' &&
        json !== null &&
        'configured' in json &&
        (json as { configured?: unknown }).configured === false
      ) {
        return null;
      }

      return LlmTickerBriefResponseSchema.parse(json);
    } catch {
      return null;
    }
  }
}
