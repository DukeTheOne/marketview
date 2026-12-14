import { z } from 'zod';
import {
  applyLlmCurationPatches,
  attachPrefetchedExtracts,
  buildMarketNewsBriefsByTab,
  buildScoredNewsStories,
  selectLlmCurationCandidates,
  selectPrefetchArticleClusters,
} from '../analytics/newsScoring';
import { TickerSymbolSchema } from '../schemas/market';
import {
  BatchArticleExtractItemSchema,
  EarningsReleaseTimingSchema,
  LatestSecEarningsFilingSchema,
  LlmMarketCurationResponseSchema,
  LlmServerStatusSchema,
  LlmTickerBriefResponseSchema,
  MarketNewsSnapshotSchema,
  RawNewsArticleSchema,
  StorySummaryResultSchema,
  TickerEarningsSnapshotSchema,
  TickerNewsSnapshotSchema,
  type ByokLlmConfig,
  type EarningsReleaseTiming,
  type LlmServerStatus,
  type LlmTickerBriefResponse,
  type MarketNewsSnapshot,
  type NewsStory,
  type RawNewsArticle,
  type StorySummaryResult,
  type TickerEarningsSnapshot,
  type TickerNewsSnapshot,
} from '../schemas/news';
import type { NewsDataProvider, NewsQueryOptions } from './NewsDataProvider';

export const NEWS_FEED_TIMEOUT_MS = 25_000;
export const NEWS_LLM_TIMEOUT_MS = 12_000;
export const ARTICLE_BATCH_TIMEOUT_MS = 5_000;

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

const ProxyArticlesBatchResponseSchema = z.object({
  results: z.array(z.unknown()),
  fetchedAt: z.number().int().positive().optional(),
});

const ProxyEarningsResponseSchema = z.object({
  ticker: TickerSymbolSchema.optional(),
  latestFiling: LatestSecEarningsFilingSchema.nullable().optional().default(null),
  secSearchUrl: z
    .string()
    .url()
    .optional()
    .default('https://www.sec.gov/edgar/searchedgar/companysearch'),
  nextEarningsDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional()
    .default(null),
  nextEarningsTiming: EarningsReleaseTimingSchema.optional().default('unknown'),
  isNextEarningsEstimated: z.boolean().optional().default(true),
  fetchedAt: z.number().int().positive().optional(),
});

const FinnhubEarningsCalendarSchema = z.object({
  earningsCalendar: z
    .array(
      z.object({
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        hour: z.string().optional().default(''),
        symbol: z.string().optional().default(''),
      })
    )
    .optional()
    .default([]),
});

function normalizeFinnhubEarningsHour(rawHour: string): EarningsReleaseTiming {
  const normalized = rawHour.trim().toLowerCase();
  if (normalized === 'bmo') return 'bmo';
  if (normalized === 'amc') return 'amc';
  if (normalized === 'dmh') return 'dmh';
  return 'unknown';
}

const FinnhubNewsItemSchema = z.object({
  id: z.union([z.number(), z.string()]).optional(),
  headline: z.string().min(1),
  summary: z.string().optional().default(''),
  url: z.string().url(),
  source: z.string().optional().default('Finnhub'),
  datetime: z.number().int().positive(),
  related: z.string().optional().default(''),
});

function isCoreNewsProxyRoute(url: string): boolean {
  return (
    url.startsWith('/api/news/feed') ||
    url.startsWith('/api/news/ticker') ||
    url.startsWith('/api/news/earnings')
  );
}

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
    if (localNewsProxyDisabled && isCoreNewsProxyRoute(url)) {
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
        if (isCoreNewsProxyRoute(url)) {
          localNewsProxyDisabled = true;
        }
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
      nowSec: fetchedAt,
      isEstimated: false,
    });

    // Prefetch clean article bodies for up to 6 critical/lead 24h stories (non-fatal)
    let extractedExcerptById = new Map<string, string>();
    const prefetchTargets = selectPrefetchArticleClusters(stories, fetchedAt);
    if (prefetchTargets.length > 0) {
      try {
        const { json: articlesJson } = await this.fetchJsonWithTimeout(
          '/api/news/articles',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ clusters: prefetchTargets }),
          },
          ARTICLE_BATCH_TIMEOUT_MS
        );
        const parsedBatch = ProxyArticlesBatchResponseSchema.safeParse(articlesJson);
        if (parsedBatch.success) {
          const validExtracts = parsedBatch.data.results
            .map((item) => BatchArticleExtractItemSchema.safeParse(item))
            .filter((res) => res.success)
            .map((res) => res.data);
          if (validExtracts.length > 0) {
            const attached = attachPrefetchedExtracts(stories, validExtracts, {
              isEstimated: false,
            });
            stories = attached.stories;
            extractedExcerptById = attached.extractedExcerptById;
          }
        }
      } catch {
        // Non-fatal: RSS + Stage-1/Stage-2 curation continue even if batch extraction fails
      }
    }

    let briefsByTab = buildMarketNewsBriefsByTab(stories, {
      nowSec: fetchedAt,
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
          const { candidates, activeTabs24h } = selectLlmCurationCandidates(
            stories,
            fetchedAt,
            { extractedExcerptById }
          );

          if (candidates.length > 0) {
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
                  activeTabs24h,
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
                fetchedAt
              );
              stories = merged.stories;
              briefsByTab = merged.briefsByTab;
            }
          }
        } catch (err) {
          const message = err instanceof Error ? err.message : 'LLM unavailable';
          curationNotice = `AI curation fallback to deterministic ranking (${message}).`;
        }
      }
    }

    return MarketNewsSnapshotSchema.parse({
      stories,
      briefsByTab,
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

  private async fetchFinnhubNextEarnings(
    ticker: string,
    finnhubApiKey: string,
    todayYmd: string,
    plus150DaysYmd: string
  ): Promise<{ date: string; timing: EarningsReleaseTiming } | null> {
    const trimmedKey = finnhubApiKey.trim();
    if (!trimmedKey) {
      return null;
    }

    const url = `${this.finnhubBaseUrl}/calendar/earnings?from=${todayYmd}&to=${plus150DaysYmd}&symbol=${encodeURIComponent(ticker)}&token=${encodeURIComponent(trimmedKey)}`;
    try {
      const { json } = await this.fetchJsonWithTimeout(
        url,
        undefined,
        this.timeoutMs
      );
      const parsed = FinnhubEarningsCalendarSchema.safeParse(json);
      if (!parsed.success) {
        return null;
      }
      const upcoming = parsed.data.earningsCalendar
        .filter((row) => {
          if (row.date < todayYmd) return false;
          if (row.symbol && row.symbol.trim().toUpperCase() !== ticker) {
            return false;
          }
          return true;
        })
        .sort((a, b) => a.date.localeCompare(b.date));

      const earliest = upcoming[0];
      if (!earliest) {
        return null;
      }

      return {
        date: earliest.date,
        timing: normalizeFinnhubEarningsHour(earliest.hour),
      };
    } catch {
      return null;
    }
  }

  public async getTickerEarnings(
    rawTicker: string,
    options: NewsQueryOptions = {}
  ): Promise<TickerEarningsSnapshot> {
    const ticker = TickerSymbolSchema.parse(rawTicker);
    const nowSec = Math.floor(Date.now() / 1000);
    const todayYmd = formatUtcDateYmd(nowSec);
    const plus150DaysYmd = formatUtcDateYmd(nowSec + 150 * 86_400);

    const secPromise = this.fetchJsonWithTimeout(
      `/api/news/earnings?symbol=${encodeURIComponent(ticker)}`,
      undefined,
      this.timeoutMs
    );
    const finnhubPromise = options.finnhubApiKey?.trim()
      ? this.fetchFinnhubNextEarnings(
          ticker,
          options.finnhubApiKey,
          todayYmd,
          plus150DaysYmd
        )
      : Promise.resolve(null);

    const [secResult, finnhubNext] = await Promise.all([
      secPromise,
      finnhubPromise,
    ]);

    const secPayload = ProxyEarningsResponseSchema.parse(secResult.json);
    const fetchedAt = secPayload.fetchedAt ?? nowSec;

    return TickerEarningsSnapshotSchema.parse({
      ticker,
      latestFiling: secPayload.latestFiling,
      secSearchUrl: secPayload.secSearchUrl,
      nextEarningsDate: finnhubNext
        ? finnhubNext.date
        : secPayload.nextEarningsDate,
      nextEarningsTiming: finnhubNext
        ? finnhubNext.timing
        : secPayload.nextEarningsTiming,
      isNextEarningsEstimated: finnhubNext
        ? false
        : secPayload.isNextEarningsEstimated,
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

  public async getStorySummary(
    story: NewsStory,
    options: NewsQueryOptions = {}
  ): Promise<StorySummaryResult> {
    const { json } = await this.fetchJsonWithTimeout(
      '/api/news/story-summary',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...buildByokHeaders(options.byokLlmConfig),
        },
        body: JSON.stringify({
          storyId: story.id,
          title: story.title,
          primarySource: story.primarySource,
          catalyst: story.catalyst,
          sectors: story.sectors,
          relatedTickers: story.relatedTickers,
          sources: story.sources,
          rssSummary: story.summary,
        }),
      },
      this.llmTimeoutMs
    );

    return StorySummaryResultSchema.parse(json);
  }
}
