import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pathToFileURL } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import {
  buildExtractiveArticleSummary,
  buildSafeTickerMentionRegex,
  escapeRegExpLiteral,
} from '../core/analytics/newsScoring';

const ROOT_DIR = path.resolve(process.cwd());

interface NewsApiModule {
  ALLOWED_ARTICLE_HOST_SUFFIXES: readonly string[];
  ALLOWED_NEWS_FEEDS: ReadonlyArray<{
    id: string;
    name: string;
    tier: 1 | 2;
    categoryHint: string;
    url: string;
  }>;
  ALLOWED_NEWS_FEED_IDS: Set<string>;
  ALLOWED_NEWS_FEED_URLS: Set<string>;
  FEED_CACHE_CONTROL_HEADER: string;
  TICKER_SYMBOL_REGEX: RegExp;
  escapeRegExpLiteral: (value: string) => string;
  buildSafeTickerMentionRegex: (rawTicker: string) => RegExp | null;
  touchBoundedCache: <K, V>(map: Map<K, V> | null | undefined, key: K) => V | undefined;
  setBoundedCache: <K, V>(
    map: Map<K, V> | null | undefined,
    key: K,
    value: V,
    maxEntries: number,
    isExpiredFn?: (value: V) => boolean
  ) => void;
  validateArticleFetchUrl: (rawUrl: string) => string | null;
  getArticleSourcePriority: (rawUrl: string) => number;
  extractArticleContentFromHtml: (
    html: string,
    options?: { status?: number }
  ) => {
    extractedText: string;
    extractedSentences: string[];
    accessStatus: 'full' | 'partial' | 'paywalled_fallback';
  };
  fetchAndExtractClusterArticle: (
    cluster: {
      clusterId: string;
      title?: string;
      sources: Array<{ sourceName: string; url: string; title?: string }>;
    },
    fetchImpl: typeof fetch,
    articleExtractCache?: Map<string, { result: unknown; timestamp: number }>,
    articleExtractInFlight?: Map<string, Promise<unknown>>,
    options?: { ttlMs?: number; timeoutMs?: number; maxCacheEntries?: number }
  ) => Promise<{
    clusterId: string;
    extractedText: string;
    extractedSentences: string[];
    sourceUsed: string | null;
    accessStatus: 'full' | 'partial' | 'paywalled_fallback';
  }>;
  createNewsProxyHandler: (options?: {
    fetchImpl?: typeof fetch;
    feedTtlMs?: number;
    tickerTtlMs?: number;
    curateTtlMs?: number;
    maxCacheEntries?:
      | number
      | {
          ticker?: number;
          earnings?: number;
          curate?: number;
          articleExtract?: number;
          storySummary?: number;
        };
    env?: Record<string, string | undefined>;
  }) => ((
    req: {
      method?: string;
      url?: string;
      headers?: Record<string, string> | Headers;
      query?: Record<string, string | string[] | undefined>;
      body?: unknown;
    },
    res: undefined,
    fetchImpl?: typeof fetch,
    callOptions?: { env?: Record<string, string | undefined> }
  ) => Promise<Response>) & { clearCache: () => void };
  parseNewsRssXml: (
    xmlText: string,
    options: {
      sourceId: string;
      sourceName: string;
      sourceTier?: 1 | 2;
      feedCategoryHint?: string;
      explicitTickers?: string[];
      fallbackNowSec?: number;
    }
  ) => Array<{
    id: string;
    title: string;
    summary: string;
    url: string;
    sourceName: string;
    sourceId: string;
    sourceTier: 1 | 2;
    publishedAt: number;
    explicitTickers: string[];
    feedCategoryHint: string;
  }>;
  default: (
    req: {
      method?: string;
      url?: string;
      headers?: Record<string, string> | Headers;
      query?: Record<string, string | string[] | undefined>;
      body?: unknown;
    },
    res: undefined,
    fetchImpl?: typeof fetch,
    options?: { env?: Record<string, string | undefined> }
  ) => Promise<Response>;
}

interface ProdServerModule {
  ALLOWED_NEWS_FEEDS: ReadonlyArray<{ id: string; url: string }>;
  TICKER_SYMBOL_REGEX: RegExp;
  escapeRegExpLiteral: (value: string) => string;
  buildSafeTickerMentionRegex: (rawTicker: string) => RegExp | null;
  isNewsProxyRequest: (rawUrl: string) => boolean;
  createMarketViewServer: (options?: {
    distDir?: string;
    port?: number;
    fetchImpl?: typeof fetch;
    newsFeedTtlMs?: number;
    newsTickerTtlMs?: number;
    newsCurateTtlMs?: number;
    env?: Record<string, string | undefined>;
  }) => http.Server & { clearCache: () => void };
}

async function importNewsApi(): Promise<NewsApiModule> {
  const moduleUrl = pathToFileURL(path.join(ROOT_DIR, 'api/news.mjs')).href;
  return (await import(moduleUrl)) as NewsApiModule;
}

async function importProdServer(): Promise<ProdServerModule> {
  const moduleUrl = pathToFileURL(
    path.join(ROOT_DIR, 'scripts/prod-server.mjs')
  ).href;
  return (await import(moduleUrl)) as ProdServerModule;
}

async function dispatchServerRequest(
  server: http.Server,
  reqOptions: {
    method?: string;
    url: string;
    headers?: Record<string, string>;
    body?: string;
  }
): Promise<{
  statusCode: number;
  headers: Record<string, string>;
  body: string;
}> {
  return new Promise((resolve, reject) => {
    const bodyText = reqOptions.body;
    const reqStream = new Readable({
      read() {
        if (bodyText !== undefined) {
          this.push(Buffer.from(bodyText, 'utf-8'));
        }
        this.push(null);
      },
    });
    const req = Object.assign(reqStream, {
      method: reqOptions.method ?? 'GET',
      url: reqOptions.url,
      headers: reqOptions.headers ?? {},
    }) as unknown as http.IncomingMessage;

    const headers: Record<string, string> = {};
    let statusCode = 200;
    const chunks: Buffer[] = [];

    const res = {
      writeHead(code: number, hdrs?: Record<string, string>) {
        statusCode = code;
        if (hdrs) {
          for (const [k, v] of Object.entries(hdrs)) {
            headers[k.toLowerCase()] = String(v);
          }
        }
        return this;
      },
      setHeader(name: string, value: string) {
        headers[name.toLowerCase()] = String(value);
      },
      end(chunk?: string | Buffer) {
        if (chunk !== undefined) {
          chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
        }
        resolve({
          statusCode,
          headers,
          body: Buffer.concat(chunks).toString('utf-8'),
        });
      },
    } as unknown as http.ServerResponse;

    try {
      server.emit('request', req, res);
    } catch (err) {
      reject(err);
    }
  });
}

function buildSampleRssXml(title: string, linkUrl: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>Sample Financial Feed</title>
    <item>
      <title><![CDATA[${title} &amp; Markets]]></title>
      <link>${linkUrl}</link>
      <description>&lt;p&gt;Key &lt;strong&gt;catalyst&lt;/strong&gt; update.&lt;/p&gt;</description>
      <pubDate>Mon, 07 Dec 2026 12:00:00 GMT</pubDate>
    </item>
  </channel>
</rss>`;
}

describe('Milestone 24: News & LLM Curation Proxy Security, Caching & Runtimes', () => {
  it('syncs allowlist across api/news.mjs and prod-server.mjs and configures vercel.json + vite.config.ts', async () => {
    const newsApi = await importNewsApi();
    const prodServer = await importProdServer();

    expect(newsApi.ALLOWED_NEWS_FEEDS).toHaveLength(12);
    expect(prodServer.ALLOWED_NEWS_FEEDS).toHaveLength(12);
    expect(newsApi.TICKER_SYMBOL_REGEX.source).toBe(
      prodServer.TICKER_SYMBOL_REGEX.source
    );

    const vercelRaw = await fs.readFile(
      path.join(ROOT_DIR, 'vercel.json'),
      'utf-8'
    );
    const vercelConfig = JSON.parse(vercelRaw) as {
      rewrites: Array<{ source: string; destination: string }>;
    };
    expect(vercelConfig.rewrites).toEqual(
      expect.arrayContaining([
        {
          source: '/api/news/(.*)',
          destination: '/api/news.mjs?path=$1',
        },
      ])
    );

    const viteRaw = await fs.readFile(
      path.join(ROOT_DIR, 'vite.config.ts'),
      'utf-8'
    );
    expect(viteRaw).toContain('marketNewsApiPlugin');
    expect(viteRaw).toContain("from './api/news.mjs'");
  });

  it('rejects unknown /api/news/* routes and malformed ticker symbols with HTTP 400 without calling fetch', async () => {
    const { createNewsProxyHandler } = await importNewsApi();
    const handler = createNewsProxyHandler({ env: {} });
    const fetchSpy = vi.fn<typeof fetch>();

    const invalidRouteReqs = [
      { url: '/api/news/unknown' },
      { url: '/api/news/../secret' },
      { url: '/api/news.mjs?path=../etc/passwd' },
      { url: '/api/news/' },
    ];

    for (const req of invalidRouteReqs) {
      const res = await handler(req, undefined, fetchSpy);
      expect(res.status).toBe(400);
      const body = (await res.json()) as { error: string };
      expect(body.error).toBe('Unsupported news proxy route');
    }

    const invalidTickerReqs = [
      { url: '/api/news/ticker?symbol=../etc/passwd' },
      { url: '/api/news/ticker?symbol=..' },
      { url: '/api/news/ticker?symbol=http://evil.com' },
      { url: '/api/news/ticker?symbol=TOOLONG123456' },
      { url: '/api/news/ticker?symbol=' },
      { url: '/api/news/ticker' },
      { url: '/api/news.mjs?path=ticker&symbol=AAPL/../../secret' },
    ];

    for (const req of invalidTickerReqs) {
      const res = await handler(req, undefined, fetchSpy);
      expect(res.status).toBe(400);
      const body = (await res.json()) as { error: string };
      expect(body.error).toBe('Invalid ticker symbol');
    }

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('parses RSS 2.0 + Atom XML, strips HTML, and rejects javascript:/data: XSS URLs', async () => {
    const { parseNewsRssXml } = await importNewsApi();

    const atomXml = `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <entry>
    <title>Fed Holds Rates &amp; Signals Patience</title>
    <link rel="alternate" href="https://www.federalreserve.gov/newsevents/pressreleases/monetary20261207a.htm" />
    <summary type="html">&lt;div&gt;Policy &lt;b&gt;statement&lt;/b&gt; released.&lt;/div&gt;</summary>
    <updated>2026-12-07T14:00:00Z</updated>
  </entry>
  <entry>
    <title>Malicious XSS Entry</title>
    <link rel="alternate" href="javascript:alert(1)" />
    <summary>Should be dropped</summary>
    <updated>2026-12-07T14:05:00Z</updated>
  </entry>
  <entry>
    <title>Data URL Entry</title>
    <link rel="alternate" href="data:text/html,&lt;script&gt;alert(1)&lt;/script&gt;" />
    <summary>Should also be dropped</summary>
    <updated>2026-12-07T14:10:00Z</updated>
  </entry>
</feed>`;

    const parsed = parseNewsRssXml(atomXml, {
      sourceId: 'fed_press',
      sourceName: 'Federal Reserve',
      sourceTier: 1,
      feedCategoryHint: 'macro_policy',
      fallbackNowSec: 1796600000,
    });

    expect(parsed).toHaveLength(1);
    expect(parsed[0]).toMatchObject({
      title: 'Fed Holds Rates & Signals Patience',
      summary: 'Policy statement released.',
      url: 'https://www.federalreserve.gov/newsevents/pressreleases/monetary20261207a.htm',
      sourceId: 'fed_press',
      sourceName: 'Federal Reserve',
      sourceTier: 1,
      feedCategoryHint: 'macro_policy',
      publishedAt: Math.floor(Date.parse('2026-12-07T14:00:00Z') / 1000),
    });
  });

  it('fetches only allowlisted RSS feeds, tolerates partial feed failures, caches MISS -> HIT -> STALE', async () => {
    const {
      ALLOWED_NEWS_FEED_URLS,
      FEED_CACHE_CONTROL_HEADER,
      createNewsProxyHandler,
    } = await importNewsApi();

    let nowMs = 2_000_000;
    const nowSpy = vi.spyOn(Date, 'now').mockImplementation(() => nowMs);

    try {
      const fetchMock = vi.fn<typeof fetch>(async (input) => {
        const url = String(input);
        expect(ALLOWED_NEWS_FEED_URLS.has(url)).toBe(true);

        if (nowMs >= 2_002_000) {
          return new Response('Upstream outage', { status: 503 });
        }

        if (url.includes('wsj') || url.includes('RSSMarketsMain')) {
          return new Response('WSJ transient error', { status: 502 });
        }

        return new Response(
          buildSampleRssXml(
            `Headline from ${new URL(url).hostname}`,
            `https://example.com/story?src=${encodeURIComponent(url)}`
          ),
          { status: 200, headers: { 'content-type': 'application/xml' } }
        );
      });

      const handler = createNewsProxyHandler({
        feedTtlMs: 1_000,
        env: {},
      });

      // 1st call -> MISS
      const missRes = await handler({ url: '/api/news/feed' }, undefined, fetchMock);
      expect(missRes.status).toBe(200);
      expect(missRes.headers.get('X-MarketView-Cache')).toBe('MISS');
      expect(missRes.headers.get('Cache-Control')).toBe(
        FEED_CACHE_CONTROL_HEADER
      );
      const missBody = (await missRes.json()) as {
        articles: unknown[];
        succeededFeeds: string[];
        failedFeeds: string[];
        fetchedAt: number;
      };
      expect(missBody.succeededFeeds.length).toBe(11);
      expect(missBody.failedFeeds).toEqual(['wsj_markets']);
      expect(missBody.articles.length).toBe(11);
      expect(fetchMock).toHaveBeenCalledTimes(12);

      // 2nd call within TTL -> HIT
      nowMs += 500;
      const hitRes = await handler({ url: '/api/news/feed' }, undefined, fetchMock);
      expect(hitRes.status).toBe(200);
      expect(hitRes.headers.get('X-MarketView-Cache')).toBe('HIT');
      expect(fetchMock).toHaveBeenCalledTimes(12);

      // 3rd call after TTL expiry when all feeds fail -> STALE
      nowMs += 2_000;
      const staleRes = await handler(
        { url: '/api/news/feed' },
        undefined,
        fetchMock
      );
      expect(staleRes.status).toBe(200);
      expect(staleRes.headers.get('X-MarketView-Cache')).toBe('STALE');
      const staleBody = (await staleRes.json()) as { articles: unknown[] };
      expect(staleBody.articles.length).toBe(11);
      expect(fetchMock).toHaveBeenCalledTimes(24);
    } finally {
      nowSpy.mockRestore();
    }
  });

  it('proxies /api/news/ticker for valid symbols with HIT/MISS/STALE caching', async () => {
    const { FEED_CACHE_CONTROL_HEADER, createNewsProxyHandler } =
      await importNewsApi();

    let nowMs = 5_000_000;
    const nowSpy = vi.spyOn(Date, 'now').mockImplementation(() => nowMs);

    try {
      const fetchMock = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(
          new Response(
            buildSampleRssXml(
              'Berkshire Expands Stake',
              'https://finance.yahoo.com/news/brk-b-1.html'
            ),
            { status: 200, headers: { 'content-type': 'application/rss+xml' } }
          )
        )
        .mockResolvedValueOnce(new Response('Error', { status: 503 }));

      const handler = createNewsProxyHandler({ tickerTtlMs: 1_000, env: {} });

      const missRes = await handler(
        { url: '/api/news/ticker?symbol=brk.b' },
        undefined,
        fetchMock
      );
      expect(missRes.status).toBe(200);
      expect(missRes.headers.get('X-MarketView-Cache')).toBe('MISS');
      expect(missRes.headers.get('Cache-Control')).toBe(
        FEED_CACHE_CONTROL_HEADER
      );
      expect(fetchMock).toHaveBeenCalledWith(
        'https://feeds.finance.yahoo.com/rss/2.0/headline?s=BRK.B&region=US&lang=en-US',
        expect.anything()
      );
      const missJson = (await missRes.json()) as {
        ticker: string;
        articles: Array<{ explicitTickers: string[] }>;
      };
      expect(missJson.ticker).toBe('BRK.B');
      expect(missJson.articles[0]?.explicitTickers).toEqual(['BRK.B']);

      nowMs += 400;
      const hitRes = await handler(
        { url: '/api/news/ticker?symbol=BRK.B' },
        undefined,
        fetchMock
      );
      expect(hitRes.status).toBe(200);
      expect(hitRes.headers.get('X-MarketView-Cache')).toBe('HIT');
      expect(fetchMock).toHaveBeenCalledTimes(1);

      nowMs += 1_000;
      const staleRes = await handler(
        { url: '/api/news/ticker?symbol=BRK.B' },
        undefined,
        fetchMock
      );
      expect(staleRes.status).toBe(200);
      expect(staleRes.headers.get('X-MarketView-Cache')).toBe('STALE');
      expect(fetchMock).toHaveBeenCalledTimes(2);
    } finally {
      nowSpy.mockRestore();
    }
  });

  it('/api/news/status reports configuration honestly and never leaks API keys', async () => {
    const { createNewsProxyHandler } = await importNewsApi();

    const unconfiguredHandler = createNewsProxyHandler({ env: {} });
    const resNone = await unconfiguredHandler(
      { url: '/api/news/status' },
      undefined
    );
    expect(resNone.status).toBe(200);
    expect(resNone.headers.get('Cache-Control')).toBe('no-store');
    expect(await resNone.json()).toEqual({
      serverLlmConfigured: false,
      provider: 'none',
      model: null,
    });

    const geminiSecret = 'AIzaSySUPER_SECRET_GEMINI_KEY_12345';
    const geminiHandler = createNewsProxyHandler({
      env: { GEMINI_API_KEY: geminiSecret, GEMINI_MODEL: 'gemini-2.5-flash' },
    });
    const resGemini = await geminiHandler({ url: '/api/news/status' }, undefined);
    const geminiText = await resGemini.text();
    expect(geminiText).not.toContain(geminiSecret);
    expect(geminiText).not.toContain('AIzaSy');
    expect(JSON.parse(geminiText)).toEqual({
      serverLlmConfigured: true,
      provider: 'gemini',
      model: 'gemini-2.5-flash',
    });

    const openaiSecret = 'sk-proj-SUPER_SECRET_OPENAI_KEY_99999';
    const openaiHandler = createNewsProxyHandler({
      env: { OPENAI_API_KEY: openaiSecret, OPENAI_MODEL: 'gpt-4o-mini' },
    });
    const resOpenai = await openaiHandler({ url: '/api/news/status' }, undefined);
    const openaiText = await resOpenai.text();
    expect(openaiText).not.toContain(openaiSecret);
    expect(openaiText).not.toContain('sk-proj');
    expect(JSON.parse(openaiText)).toEqual({
      serverLlmConfigured: true,
      provider: 'openai_compatible',
      model: 'gpt-4o-mini',
    });
  });

  it('/api/news/curate returns { configured: false } when unconfigured and enforces 128 KB body cap', async () => {
    const { createNewsProxyHandler } = await importNewsApi();
    const handler = createNewsProxyHandler({ env: {} });
    const fetchSpy = vi.fn<typeof fetch>();

    const unconfiguredRes = await handler(
      {
        method: 'POST',
        url: '/api/news/curate',
        body: {
          mode: 'market',
          candidates: [{ clusterId: 'c1', title: 'Fed steady on rates' }],
        },
      },
      undefined,
      fetchSpy
    );
    expect(unconfiguredRes.status).toBe(200);
    expect(await unconfiguredRes.json()).toEqual({ configured: false });
    expect(fetchSpy).not.toHaveBeenCalled();

    const oversizedPayload = JSON.stringify({
      mode: 'market',
      candidates: [{ clusterId: 'c1', title: 'X'.repeat(140_000) }],
    });
    const oversizedRes = await handler(
      {
        method: 'POST',
        url: '/api/news/curate',
        body: oversizedPayload,
      },
      undefined,
      fetchSpy
    );
    expect(oversizedRes.status).toBe(413);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('/api/news/curate caches Gemini & OpenAI-compatible server responses for 15 min', async () => {
    const { createNewsProxyHandler } = await importNewsApi();

    let nowMs = 10_000_000;
    const nowSpy = vi.spyOn(Date, 'now').mockImplementation(() => nowMs);

    try {
      const geminiFetch = vi.fn<typeof fetch>(async () =>
        new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        briefs: {
                          headline: {
                            overallTone: 'Risk-On',
                            summary:
                              'AI capex accelerates across hyperscalers and enterprise cloud providers.',
                          },
                          tech_ai: {
                            overallTone: 'Risk-On',
                            summary:
                              'Semiconductor and cloud partnerships continue driving Tech & AI leadership.',
                          },
                        },
                        stories: [
                          {
                            clusterId: 'c-nvda-goog',
                            impactTier: 'high',
                            whyItMatters:
                              'Signals sustained enterprise AI accelerator demand.',
                            tone: 'bullish',
                            promoteToMarketWindow: true,
                            sectors: ['tech_ai'],
                            relatedTickers: ['NVDA', 'GOOG'],
                          },
                        ],
                      }),
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        )
      );

      const geminiHandler = createNewsProxyHandler({
        curateTtlMs: 900_000,
        env: { GEMINI_API_KEY: 'test-gemini-key' },
      });

      const reqBody = {
        mode: 'market',
        candidates: [
          {
            clusterId: 'c-nvda-goog',
            title: 'Nvidia and Google Cloud expand AI infrastructure deal',
          },
        ],
      };

      const res1 = await geminiHandler(
        { method: 'POST', url: '/api/news/curate', body: reqBody },
        undefined,
        geminiFetch
      );
      expect(res1.status).toBe(200);
      expect(res1.headers.get('X-MarketView-Cache')).toBe('MISS');
      const json1 = (await res1.json()) as {
        provider: string;
        model: string;
        briefs: {
          headline?: { overallTone: string; summary: string };
          tech_ai?: { overallTone: string; summary: string };
        };
        stories: Array<{ clusterId: string; promoteToMarketWindow: boolean }>;
      };
      expect(json1.provider).toBe('gemini');
      expect(json1.briefs.headline?.overallTone).toBe('Risk-On');
      expect(json1.briefs.tech_ai?.overallTone).toBe('Risk-On');
      expect(json1.stories[0]?.promoteToMarketWindow).toBe(true);
      expect(geminiFetch).toHaveBeenCalledTimes(1);

      // 10 minutes later (< 15 min TTL) -> HIT
      nowMs += 600_000;
      const res2 = await geminiHandler(
        { method: 'POST', url: '/api/news/curate', body: reqBody },
        undefined,
        geminiFetch
      );
      expect(res2.status).toBe(200);
      expect(res2.headers.get('X-MarketView-Cache')).toBe('HIT');
      expect(geminiFetch).toHaveBeenCalledTimes(1);

      // After 15 min TTL expires -> MISS
      nowMs += 305_000;
      const res3 = await geminiHandler(
        { method: 'POST', url: '/api/news/curate', body: reqBody },
        undefined,
        geminiFetch
      );
      expect(res3.status).toBe(200);
      expect(res3.headers.get('X-MarketView-Cache')).toBe('MISS');
      expect(geminiFetch).toHaveBeenCalledTimes(2);

      // OpenAI-compatible server env key caching (MISS -> HIT)
      const openaiFetch = vi.fn<typeof fetch>(async () =>
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    briefs: {
                      headline: {
                        overallTone: 'Mixed',
                        summary: 'Tech leads market gains while energy lags on softer crude.',
                      },
                    },
                    stories: [
                      {
                        clusterId: 'c-nvda-goog',
                        impactTier: 'high',
                        whyItMatters: 'Broadens cloud GPU partnership.',
                        tone: 'bullish',
                        promoteToMarketWindow: true,
                      },
                    ],
                  }),
                },
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        )
      );

      const openaiHandler = createNewsProxyHandler({
        curateTtlMs: 900_000,
        env: {
          OPENAI_API_KEY: 'test-openai-key',
          OPENAI_BASE_URL: 'https://api.groq.com/openai/v1/',
          OPENAI_MODEL: 'llama-3.3-70b-versatile',
        },
      });

      const oa1 = await openaiHandler(
        { method: 'POST', url: '/api/news/curate', body: reqBody },
        undefined,
        openaiFetch
      );
      expect(oa1.status).toBe(200);
      expect(oa1.headers.get('X-MarketView-Cache')).toBe('MISS');
      expect(openaiFetch).toHaveBeenCalledWith(
        'https://api.groq.com/openai/v1/chat/completions',
        expect.anything()
      );
      const oaJson = (await oa1.json()) as { provider: string; model: string };
      expect(oaJson.provider).toBe('openai_compatible');
      expect(oaJson.model).toBe('llama-3.3-70b-versatile');

      const oa2 = await openaiHandler(
        { method: 'POST', url: '/api/news/curate', body: reqBody },
        undefined,
        openaiFetch
      );
      expect(oa2.status).toBe(200);
      expect(oa2.headers.get('X-MarketView-Cache')).toBe('HIT');
      expect(openaiFetch).toHaveBeenCalledTimes(1);
    } finally {
      nowSpy.mockRestore();
    }
  });

  it('/api/news/curate BYOK headers set Cache-Control: no-store, bypass shared cache, and validate baseUrl', async () => {
    const { createNewsProxyHandler } = await importNewsApi();

    const serverFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      briefs: {
                        headline: {
                          overallTone: 'Cautious',
                          summary: 'Server key response summarizing cautious macro tone.',
                        },
                      },
                      stories: [],
                    }),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200 }
      )
    );

    const byokFetch = vi.fn<typeof fetch>(async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  tone: 'bullish',
                  bullets: ['BYOK local Ollama synthesis for NVDA.'],
                }),
              },
            },
          ],
        }),
        { status: 200 }
      )
    );

    const handler = createNewsProxyHandler({
      env: { GEMINI_API_KEY: 'server-gemini-secret' },
    });

    // Reject insecure non-localhost HTTP baseUrl
    const badBaseUrls = [
      'http://evil.example.com/v1',
      'http://169.254.169.254/latest',
      'ftp://files.example.com/v1',
      'https://user:pass@api.openai.com/v1',
    ];
    for (const badUrl of badBaseUrls) {
      const badRes = await handler(
        {
          method: 'POST',
          url: '/api/news/curate',
          headers: {
            'x-marketview-llm-key': 'byok-user-secret',
            'x-marketview-llm-provider': 'openai_compatible',
            'x-marketview-llm-base-url': badUrl,
          },
          body: {
            mode: 'ticker',
            ticker: 'NVDA',
            candidates: [{ clusterId: 'c1', title: 'NVDA beats estimates' }],
          },
        },
        undefined,
        byokFetch
      );
      expect(badRes.status).toBe(400);
      expect(badRes.headers.get('Cache-Control')).toBe('no-store');
    }
    expect(byokFetch).not.toHaveBeenCalled();

    // Allow http://localhost for local Ollama and bypass shared server cache with no-store
    const ollamaReq = {
      method: 'POST',
      url: '/api/news/curate',
      headers: {
        'x-marketview-llm-key': 'ollama',
        'x-marketview-llm-provider': 'openai_compatible',
        'x-marketview-llm-base-url': 'http://localhost:11434/v1/',
        'x-marketview-llm-model': 'llama3.2',
      },
      body: {
        mode: 'ticker',
        ticker: 'NVDA',
        candidates: [{ clusterId: 'c1', title: 'NVDA beats estimates' }],
      },
    };

    const byokRes1 = await handler(ollamaReq, undefined, byokFetch);
    expect(byokRes1.status).toBe(200);
    expect(byokRes1.headers.get('Cache-Control')).toBe('no-store');
    expect(byokRes1.headers.get('X-MarketView-Cache')).toBe('BYPASS');
    expect(byokFetch).toHaveBeenCalledWith(
      'http://localhost:11434/v1/chat/completions',
      expect.anything()
    );

    // Calling again with BYOK must NOT hit shared cache
    const byokRes2 = await handler(ollamaReq, undefined, byokFetch);
    expect(byokRes2.status).toBe(200);
    expect(byokRes2.headers.get('Cache-Control')).toBe('no-store');
    expect(byokRes2.headers.get('X-MarketView-Cache')).toBe('BYPASS');
    expect(byokFetch).toHaveBeenCalledTimes(2);

    // Subsequent server-key request uses server key independently (no BYOK contamination)
    const serverRes = await handler(
      {
        method: 'POST',
        url: '/api/news/curate',
        body: {
          mode: 'market',
          candidates: [{ clusterId: 'c1', title: 'Macro update' }],
        },
      },
      undefined,
      serverFetch
    );
    expect(serverRes.status).toBe(200);
    const serverJson = (await serverRes.json()) as { provider: string };
    expect(serverJson.provider).toBe('gemini');
  });

  it('scripts/prod-server.mjs handles /api/news/feed, /ticker, /status, and POST /curate end-to-end', async () => {
    const { createMarketViewServer, isNewsProxyRequest } =
      await importProdServer();
    expect(isNewsProxyRequest('/api/news/feed')).toBe(true);
    expect(isNewsProxyRequest('/api/news/ticker?symbol=NVDA')).toBe(true);
    expect(isNewsProxyRequest('/api/newsletter')).toBe(false);

    const tempDistDir = await fs.mkdtemp(
      path.join(os.tmpdir(), 'marketview-news-dist-')
    );
    await fs.writeFile(
      path.join(tempDistDir, 'index.html'),
      '<!doctype html><html><body>MarketView</body></html>',
      'utf-8'
    );

    try {
      const fetchMock = vi.fn<typeof fetch>(async (input) => {
        const url = String(input);
        if (url.includes('feeds.finance.yahoo.com/rss/2.0/headline')) {
          return new Response(
            buildSampleRssXml(
              'NVDA Unveils Next-Gen GPU',
              'https://finance.yahoo.com/news/nvda-gpu.html'
            ),
            { status: 200 }
          );
        }
        return new Response(
          buildSampleRssXml(
            'Market News Story',
            `https://example.com/${encodeURIComponent(url)}`
          ),
          { status: 200 }
        );
      });

      const server = createMarketViewServer({
        distDir: tempDistDir,
        port: 0,
        fetchImpl: fetchMock,
        env: {},
      });

      const statusRes = await dispatchServerRequest(server, {
        url: '/api/news/status',
      });
      expect(statusRes.statusCode).toBe(200);
      expect(JSON.parse(statusRes.body)).toEqual({
        serverLlmConfigured: false,
        provider: 'none',
        model: null,
      });

      const badTickerRes = await dispatchServerRequest(server, {
        url: '/api/news/ticker?symbol=../bad',
      });
      expect(badTickerRes.statusCode).toBe(400);

      const tickerRes1 = await dispatchServerRequest(server, {
        url: '/api/news/ticker?symbol=NVDA',
      });
      expect(tickerRes1.statusCode).toBe(200);
      expect(tickerRes1.headers['x-marketview-cache']).toBe('MISS');

      const tickerRes2 = await dispatchServerRequest(server, {
        url: '/api/news/ticker?symbol=NVDA',
      });
      expect(tickerRes2.statusCode).toBe(200);
      expect(tickerRes2.headers['x-marketview-cache']).toBe('HIT');

      const curateRes = await dispatchServerRequest(server, {
        method: 'POST',
        url: '/api/news/curate',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          mode: 'market',
          candidates: [{ clusterId: 'c1', title: 'Fed Update' }],
        }),
      });
      expect(curateRes.statusCode).toBe(200);
      expect(JSON.parse(curateRes.body)).toEqual({ configured: false });
    } finally {
      await fs.rm(tempDistDir, { recursive: true, force: true });
    }
  });

  it('normalizes 5-tier impactTier values and legacy medium/low aliases on /api/news/curate', async () => {
    const { createNewsProxyHandler } = await importNewsApi();

    const geminiFetch = vi.fn<typeof fetch>(async () =>
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      briefs: {
                        headline: {
                          overallTone: 'Mixed',
                          summary: '5-tier rubric normalization verified across catalysts.',
                        },
                      },
                      stories: [
                        {
                          clusterId: 'c1',
                          impactTier: 'critical',
                          whyItMatters: 'Systemic FOMC policy shock.',
                          tone: 'mixed',
                          promoteToMarketWindow: true,
                        },
                        {
                          clusterId: 'c2',
                          impactTier: 'medium',
                          whyItMatters: 'Legacy medium mapped to notable.',
                          tone: 'neutral',
                          promoteToMarketWindow: false,
                        },
                        {
                          clusterId: 'c3',
                          impactTier: 'low',
                          whyItMatters: 'Legacy low mapped to routine.',
                          tone: 'neutral',
                          promoteToMarketWindow: false,
                        },
                      ],
                    }),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )
    );

    const handler = createNewsProxyHandler({
      env: { GEMINI_API_KEY: 'test-key' },
    });

    const res = await handler(
      {
        method: 'POST',
        url: '/api/news/curate',
        body: {
          mode: 'market',
          candidates: [
            { clusterId: 'c1', title: 'FOMC Rate Decision' },
            { clusterId: 'c2', title: 'Sector Trend' },
            { clusterId: 'c3', title: 'Routine PR' },
          ],
        },
      },
      undefined,
      geminiFetch
    );

    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      stories: Array<{ clusterId: string; impactTier: string }>;
    };
    expect(json.stories.map((s) => [s.clusterId, s.impactTier])).toEqual([
      ['c1', 'critical'],
      ['c2', 'notable'],
      ['c3', 'routine'],
    ]);
  });

  it('/api/news/earnings resolves SEC EDGAR 10-Q/10-K filings, projects next earnings from 8-K 2.02, caches, and rejects invalid symbols', async () => {
    const { createNewsProxyHandler } = await importNewsApi();

    const nowSpy = vi
      .spyOn(Date, 'now')
      .mockReturnValue(Date.UTC(2026, 11, 8, 12, 0, 0));

    try {
      const fetchSpy = vi.fn<typeof fetch>(async (input) => {
        const url = String(input);
        if (url === 'https://data.sec.gov/submissions/CIK0001045810.json') {
          return new Response(
            JSON.stringify({
              filings: {
                recent: {
                  form: ['8-K', '10-Q', '10-K'],
                  filingDate: ['2026-11-25', '2026-11-20', '2026-02-26'],
                  reportDate: ['2026-11-25', '2026-10-25', '2026-01-25'],
                  accessionNumber: [
                    '0001045810-26-000210',
                    '0001045810-26-000199',
                    '0001045810-26-000010',
                  ],
                  primaryDocument: [
                    'nvda-8k.htm',
                    'nvda-20261025.htm',
                    'nvda-20260125.htm',
                  ],
                  items: [['2.02', '9.01'], [], []],
                },
              },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          );
        }
        if (url === 'https://www.sec.gov/files/company_tickers.json') {
          return new Response(
            JSON.stringify({
              0: { cik_str: 1819994, ticker: 'RKLB', title: 'Rocket Lab USA' },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          );
        }
        if (url === 'https://data.sec.gov/submissions/CIK0001819994.json') {
          return new Response(
            JSON.stringify({
              filings: {
                recent: {
                  form: ['10-Q'],
                  filingDate: ['2026-11-12'],
                  reportDate: ['2026-09-30'],
                  accessionNumber: ['0001819994-26-000044'],
                  primaryDocument: ['rklb-20260930.htm'],
                  items: [[]],
                },
              },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          );
        }
        return new Response('Not Found', { status: 404 });
      });

      const handler = createNewsProxyHandler();

      // Reject path traversal / invalid symbol
      const badRes = await handler(
        { url: '/api/news/earnings?symbol=../etc' },
        undefined,
        fetchSpy
      );
      expect(badRes.status).toBe(400);
      expect(fetchSpy).not.toHaveBeenCalled();

      // Fast-map bellwether NVDA -> MISS then HIT
      const nvdaRes1 = await handler(
        { url: '/api/news/earnings?symbol=nvda' },
        undefined,
        fetchSpy
      );
      expect(nvdaRes1.status).toBe(200);
      expect(nvdaRes1.headers.get('X-MarketView-Cache')).toBe('MISS');
      const nvdaJson = (await nvdaRes1.json()) as {
        ticker: string;
        latestFiling: { form: string; filingDate: string; url: string };
        nextEarningsDate: string;
        isNextEarningsEstimated: boolean;
      };
      expect(nvdaJson.ticker).toBe('NVDA');
      expect(nvdaJson.latestFiling.form).toBe('10-Q');
      expect(nvdaJson.latestFiling.filingDate).toBe('2026-11-20');
      expect(nvdaJson.latestFiling.url).toBe(
        'https://www.sec.gov/Archives/edgar/data/1045810/000104581026000199/nvda-20261025.htm'
      );
      // 2026-11-25 (8-K Item 2.02) + 91d = 2027-02-24
      expect(nvdaJson.nextEarningsDate).toBe('2027-02-24');
      expect(nvdaJson.isNextEarningsEstimated).toBe(true);
      expect(fetchSpy).toHaveBeenCalledTimes(1);

      const nvdaRes2 = await handler(
        { url: '/api/news/earnings?symbol=NVDA' },
        undefined,
        fetchSpy
      );
      expect(nvdaRes2.status).toBe(200);
      expect(nvdaRes2.headers.get('X-MarketView-Cache')).toBe('HIT');
      expect(fetchSpy).toHaveBeenCalledTimes(1);

      // Non-bellwether ticker uses company_tickers.json fallback
      const rklbRes = await handler(
        { url: '/api/news/earnings?symbol=RKLB' },
        undefined,
        fetchSpy
      );
      expect(rklbRes.status).toBe(200);
      const rklbJson = (await rklbRes.json()) as {
        latestFiling: { form: string; url: string };
      };
      expect(rklbJson.latestFiling.form).toBe('10-Q');
      expect(rklbJson.latestFiling.url).toContain('/1819994/');

      // Unmapped ticker degrades gracefully with 200
      const unknownRes = await handler(
        { url: '/api/news/earnings?symbol=ZZZZZZ' },
        undefined,
        fetchSpy
      );
      expect(unknownRes.status).toBe(200);
      const unknownJson = (await unknownRes.json()) as {
        latestFiling: null;
        nextEarningsDate: null;
      };
      expect(unknownJson.latestFiling).toBeNull();
      expect(unknownJson.nextEarningsDate).toBeNull();
    } finally {
      nowSpy.mockRestore();
    }
  });

  it('Milestone 27: /api/news/curate forwards activeTabs24h & isWithin24h, normalizes batched briefs, and supports legacy brief fallback', async () => {
    const { createNewsProxyHandler } = await importNewsApi();

    const capturedPrompts: string[] = [];
    const geminiFetch = vi.fn<typeof fetch>(async (_input, init) => {
      const bodyObj = JSON.parse(String(init?.body ?? '{}')) as {
        contents?: Array<{ parts?: Array<{ text?: string }> }>;
      };
      capturedPrompts.push(bodyObj.contents?.[0]?.parts?.[0]?.text ?? '');

      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      briefs: {
                        headline: {
                          overallTone: 'Risk-On',
                          summary:
                            'Broad markets rally across tech and healthcare catalysts over the last 24 hours.',
                        },
                        tech_ai: {
                          overallTone: 'Risk-On',
                          summary:
                            'Tech & AI gains traction as GPU infrastructure spending expands.',
                        },
                        healthcare: {
                          overallTone: 'InvalidToneValue',
                          summary:
                            'Healthcare sentiment holds steady following regulatory clearance.',
                        },
                        invalid_unknown_tab: {
                          overallTone: 'Risk-On',
                          summary: 'Should be dropped by validator.',
                        },
                      },
                      stories: [],
                    }),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    });

    const handler = createNewsProxyHandler({
      curateTtlMs: 900_000,
      env: { GEMINI_API_KEY: 'test-gemini-key' },
    });

    const baseCandidates = [
      {
        clusterId: 'c1',
        title: 'Nvidia Expands AI Capacity',
        sectors: ['tech_ai'],
        isWithin24h: true,
      },
      {
        clusterId: 'c2',
        title: 'Eli Lilly Clears FDA Milestone',
        sectors: ['healthcare'],
        isWithin24h: false,
      },
    ];

    const res1 = await handler(
      {
        method: 'POST',
        url: '/api/news/curate',
        body: {
          mode: 'market',
          activeTabs24h: ['headline', 'tech_ai', 'bogus_tab'],
          candidates: baseCandidates,
        },
      },
      undefined,
      geminiFetch
    );

    expect(res1.status).toBe(200);
    expect(res1.headers.get('X-MarketView-Cache')).toBe('MISS');
    const json1 = (await res1.json()) as {
      briefs: Record<string, { overallTone: string; summary: string }>;
    };

    // Prompt forwarded activeTabs24h (sanitized) and isWithin24h flags
    expect(capturedPrompts[0]).toContain('["headline","tech_ai"]');
    expect(capturedPrompts[0]).toContain('"isWithin24h":true');
    expect(capturedPrompts[0]).toContain('"isWithin24h":false');

    // Valid tabs normalized; invalid tab key dropped; invalid tone sanitized to Mixed
    expect(json1.briefs.headline?.overallTone).toBe('Risk-On');
    expect(json1.briefs.tech_ai?.overallTone).toBe('Risk-On');
    expect(json1.briefs.healthcare?.overallTone).toBe('Mixed');
    expect(json1.briefs.invalid_unknown_tab).toBeUndefined();

    // Distinct activeTabs24h uses a separate cache key (MISS instead of HIT)
    const resDifferentTabs = await handler(
      {
        method: 'POST',
        url: '/api/news/curate',
        body: {
          mode: 'market',
          activeTabs24h: ['headline', 'tech_ai', 'healthcare'],
          candidates: baseCandidates,
        },
      },
      undefined,
      geminiFetch
    );
    expect(resDifferentTabs.status).toBe(200);
    expect(resDifferentTabs.headers.get('X-MarketView-Cache')).toBe('MISS');
    expect(geminiFetch).toHaveBeenCalledTimes(2);

    // Same activeTabs24h hits cache
    const resCached = await handler(
      {
        method: 'POST',
        url: '/api/news/curate',
        body: {
          mode: 'market',
          activeTabs24h: ['headline', 'tech_ai', 'healthcare'],
          candidates: baseCandidates,
        },
      },
      undefined,
      geminiFetch
    );
    expect(resCached.headers.get('X-MarketView-Cache')).toBe('HIT');
    expect(geminiFetch).toHaveBeenCalledTimes(2);

    // Graceful legacy compatibility: OpenAI-compatible returning { brief: { overallTone, bullets } }
    const legacyFetch = vi.fn<typeof fetch>(async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  brief: {
                    overallTone: 'Cautious',
                    bullets: [
                      'Fed patience weighs on rate-sensitive growth stocks.',
                      'Energy holds steady ahead of inventory data.',
                    ],
                  },
                  stories: [],
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )
    );

    const legacyHandler = createNewsProxyHandler({
      env: { OPENAI_API_KEY: 'test-openai-key' },
    });
    const legacyRes = await legacyHandler(
      {
        method: 'POST',
        url: '/api/news/curate',
        body: {
          mode: 'market',
          activeTabs24h: ['headline'],
          candidates: baseCandidates,
        },
      },
      undefined,
      legacyFetch
    );
    expect(legacyRes.status).toBe(200);
    const legacyJson = (await legacyRes.json()) as {
      briefs: {
        headline?: {
          overallTone: string;
          keyPoints: string[];
          marketImpact: string;
        };
      };
    };
    expect(legacyJson.briefs.headline).toEqual({
      overallTone: 'Cautious',
      keyPoints: [
        'Fed patience weighs on rate-sensitive growth stocks.',
        'Energy holds steady ahead of inventory data.',
      ],
      marketImpact: 'Energy holds steady ahead of inventory data.',
    });
  });

  it('Milestone 28: validates SSRF article allowlist, rejects redirects to disallowed hosts, and prioritizes non-paywall outlets', async () => {
    const {
      ALLOWED_ARTICLE_HOST_SUFFIXES,
      validateArticleFetchUrl,
      getArticleSourcePriority,
      extractArticleContentFromHtml,
      fetchAndExtractClusterArticle,
    } = await importNewsApi();

    expect(ALLOWED_ARTICLE_HOST_SUFFIXES).toContain('cnbc.com');
    expect(ALLOWED_ARTICLE_HOST_SUFFIXES).toContain('federalreserve.gov');

    // Allowlisted HTTPS financial hosts
    expect(
      validateArticleFetchUrl('https://www.cnbc.com/2026/12/08/fed-rates.html')
    ).toBe('https://www.cnbc.com/2026/12/08/fed-rates.html');
    expect(
      validateArticleFetchUrl(
        'https://www.federalreserve.gov/newsevents/pressreleases/monetary20261208a.htm'
      )
    ).toBeTruthy();

    // Reject insecure schemes, IPs, localhost, credentials, and unknown domains
    expect(validateArticleFetchUrl('http://www.cnbc.com/article.html')).toBeNull();
    expect(validateArticleFetchUrl('http://127.0.0.1:8080/secret')).toBeNull();
    expect(validateArticleFetchUrl('https://169.254.169.254/latest/meta-data')).toBeNull();
    expect(validateArticleFetchUrl('https://localhost/admin')).toBeNull();
    expect(validateArticleFetchUrl('https://evil.com/phish')).toBeNull();
    expect(validateArticleFetchUrl('https://user:pass@www.cnbc.com/a.html')).toBeNull();

    // Non-paywall priority ordering
    expect(
      getArticleSourcePriority('https://www.federalreserve.gov/release.htm')
    ).toBeLessThan(getArticleSourcePriority('https://www.cnbc.com/story.html'));
    expect(
      getArticleSourcePriority('https://www.cnbc.com/story.html')
    ).toBeLessThan(getArticleSourcePriority('https://www.wsj.com/articles/story'));
    expect(
      getArticleSourcePriority('https://finance.yahoo.com/news/story.html')
    ).toBeLessThan(getArticleSourcePriority('https://www.marketwatch.com/story'));

    // Redirect to disallowed host is blocked
    const redirectFetch = vi.fn<typeof fetch>(async () =>
      new Response(null, {
        status: 302,
        headers: { location: 'https://evil.com/steal-ssrf' },
      })
    );
    const cache = new Map();
    const inFlight = new Map();
    const blockedRedirect = await fetchAndExtractClusterArticle(
      {
        clusterId: 'c-redir',
        sources: [
          {
            sourceName: 'CNBC',
            url: 'https://www.cnbc.com/redirect-test.html',
          },
        ],
      },
      redirectFetch,
      cache,
      inFlight
    );
    expect(blockedRedirect.accessStatus).toBe('paywalled_fallback');
    expect(redirectFetch).toHaveBeenCalledTimes(1);

    // JSON-LD extraction + CNBC tried before WSJ (stops on first full hit)
    const longJsonLdBody =
      'Federal Reserve officials maintained the benchmark target range at 4.25% to 4.50% on Tuesday morning following a two-day policy meeting in Washington. Policymakers cited persistent shelter inflation and resilient labor market payroll additions of 210,000 jobs during the latest reporting period. Treasury yields on the 10-year note held steady at 4.28% following the statement release as bond traders digested updated economic projections. Investors recalibrated rate-cut probabilities for the upcoming March and May policy meetings while the dollar index firmed against major peers.';
    const jsonLdHtml = `<html><head><script type="application/ld+json">${JSON.stringify({
      '@type': 'NewsArticle',
      articleBody: longJsonLdBody,
    })}</script></head><body><p>Short fallback</p></body></html>`;

    const jsonLdExtracted = extractArticleContentFromHtml(jsonLdHtml);
    expect(jsonLdExtracted.accessStatus).toBe('full');
    expect(jsonLdExtracted.extractedSentences.length).toBeGreaterThanOrEqual(3);
    expect(jsonLdExtracted.extractedText).toContain('4.25% to 4.50%');

    // Semantic <article><p> extraction & paywall detection
    const articleHtml = `<html><body><nav><p>Navigation item to ignore completely here</p></nav><article><p>Nvidia announced a $14 billion Blackwell GPU expansion with Google Cloud across North America and European enterprise regions.</p><p>Sign up for our newsletter for breaking tech alerts right now.</p><p>TSMC confirmed 3nm packaging capacity will expand by 35% during the second half of 2026 to satisfy hyperscaler server rack orders.</p><p>Enterprise AI inference demand lifted full-year cloud infrastructure guidance by 180 bps as sovereign compute contracts accelerated across key verticals.</p><p>Analysts noted that high-bandwidth memory allocations remain tightly balanced through early next year.</p></article></body></html>`;
    const semanticExtracted = extractArticleContentFromHtml(articleHtml);
    expect(semanticExtracted.accessStatus).toBe('full');
    expect(semanticExtracted.extractedText).toContain('$14 billion');
    expect(semanticExtracted.extractedText).not.toContain('Sign up for our newsletter');

    const paywallHtml = `<html><body><p>Subscribe to read the full article. Already a subscriber? Sign in to read the full article.</p></body></html>`;
    expect(extractArticleContentFromHtml(paywallHtml).accessStatus).toBe(
      'paywalled_fallback'
    );
    expect(extractArticleContentFromHtml('', { status: 403 }).accessStatus).toBe(
      'paywalled_fallback'
    );

    // Multi-outlet cluster tries CNBC first and skips WSJ when CNBC returns full
    const priorityFetch = vi.fn<typeof fetch>(async (input) => {
      const u = String(input);
      expect(u).toContain('cnbc.com');
      return new Response(articleHtml, { status: 200 });
    });
    const priorityResult = await fetchAndExtractClusterArticle(
      {
        clusterId: 'c-priority',
        sources: [
          { sourceName: 'WSJ', url: 'https://www.wsj.com/articles/paywalled' },
          { sourceName: 'CNBC', url: 'https://www.cnbc.com/articles/open' },
        ],
      },
      priorityFetch,
      cache,
      inFlight
    );
    expect(priorityResult.accessStatus).toBe('full');
    expect(priorityResult.sourceUsed).toBe('CNBC');
    expect(priorityFetch).toHaveBeenCalledTimes(1);

    // Second call uses articleExtractCache without calling fetch again
    const cachedPriority = await fetchAndExtractClusterArticle(
      {
        clusterId: 'c-priority',
        sources: [{ sourceName: 'CNBC', url: 'https://www.cnbc.com/articles/open' }],
      },
      priorityFetch,
      cache,
      inFlight
    );
    expect(cachedPriority.accessStatus).toBe('full');
    expect(priorityFetch).toHaveBeenCalledTimes(1);
  });

  it('Milestone 28: /api/news/articles batch-extracts <=6 clusters and rejects >6 or malformed payloads', async () => {
    const { createNewsProxyHandler } = await importNewsApi();
    const handler = createNewsProxyHandler();

    const longBody =
      'JPMorgan reported a 22% increase in quarterly advisory fees across North America as sponsor-backed buyouts and strategic mergers rebounded sharply. Corporate debt underwriting also accelerated as investment-grade credit spreads narrowed to 85 bps over comparable Treasuries. Management expects M&A deal closings and equity capital markets issuance to strengthen further into early 2027 across technology, healthcare, and industrial sectors. Fee revenue growth should help offset normalizing net interest income across money-center banks.';
    const fetchSpy = vi.fn<typeof fetch>(async () =>
      new Response(
        `<html><body><article><p>${longBody}</p></article></body></html>`,
        { status: 200 }
      )
    );

    // Reject >6 clusters
    const tooManyRes = await handler(
      {
        method: 'POST',
        url: '/api/news/articles',
        body: {
          clusters: Array.from({ length: 7 }, (_, i) => ({
            clusterId: `c-${i}`,
            sources: [],
          })),
        },
      },
      undefined,
      fetchSpy
    );
    expect(tooManyRes.status).toBe(400);
    expect(fetchSpy).not.toHaveBeenCalled();

    // Valid batch of 2 clusters
    const okRes = await handler(
      {
        method: 'POST',
        url: '/api/news/articles',
        body: {
          clusters: [
            {
              clusterId: 'c-1',
              title: 'JPMorgan Advisory Fees Rise',
              sources: [
                {
                  sourceName: 'CNBC',
                  url: 'https://www.cnbc.com/2026/12/08/jpm-fees.html',
                },
              ],
            },
            {
              clusterId: 'c-2',
              title: 'Blocked Evil Domain',
              sources: [
                {
                  sourceName: 'Evil',
                  url: 'https://evil.com/article',
                },
              ],
            },
          ],
        },
      },
      undefined,
      fetchSpy
    );
    expect(okRes.status).toBe(200);
    const okJson = (await okRes.json()) as {
      results: Array<{
        clusterId: string;
        accessStatus: string;
        sourceUsed: string | null;
        extractedText: string;
      }>;
    };
    expect(okJson.results).toHaveLength(2);
    expect(okJson.results[0]?.accessStatus).toBe('full');
    expect(okJson.results[0]?.sourceUsed).toBe('CNBC');
    expect(okJson.results[0]?.extractedText).toContain('22% increase');
    expect(okJson.results[1]?.accessStatus).toBe('paywalled_fallback');
    expect(okJson.results[1]?.sourceUsed).toBeNull();
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('Milestone 28: /api/news/story-summary runs deterministic fallback, LLM + BYOK modes, and caches non-BYOK results', async () => {
    const { createNewsProxyHandler } = await importNewsApi();

    const articleHtml = `<html><body><article>
      <p>Eli Lilly secured FDA clearance for two additional sterile manufacturing lines at its Indiana biopharma campus following a multi-year inspection cycle.</p>
      <p>The facility expansion boosts domestic GLP-1 production capacity by 35% beginning in Q1 2027 and eases prior pharmacy supply bottlenecks.</p>
      <p>Prescription volume jumped 41% year-over-year across metabolic indications, lifting full-year gross margin guidance by 90 bps above prior consensus estimates.</p>
      <p>Management reiterated capital expenditure plans to support oral incretin trials across North America and Europe.</p>
    </article></body></html>`;

    // 1. No LLM configured -> deterministic extractive 3-5 sentence summary + cache HIT
    const detFetch = vi.fn<typeof fetch>(async () => new Response(articleHtml, { status: 200 }));
    const detHandler = createNewsProxyHandler({ env: {} });

    const detReq = {
      method: 'POST',
      url: '/api/news/story-summary',
      body: {
        storyId: 'lly-fda-1',
        title: 'Eli Lilly Gets FDA Manufacturing Approval',
        primarySource: 'CNBC',
        catalyst: 'regulatory',
        sectors: ['healthcare'],
        relatedTickers: ['LLY'],
        sources: [
          {
            sourceName: 'CNBC',
            url: 'https://www.cnbc.com/2026/12/08/lly-fda.html',
            title: 'Eli Lilly Gets FDA Manufacturing Approval',
          },
        ],
        rssSummary: 'Regulators cleared new US supply lines.',
      },
    };

    const detRes1 = await detHandler(detReq, undefined, detFetch);
    expect(detRes1.status).toBe(200);
    expect(detRes1.headers.get('X-MarketView-Cache')).toBe('MISS');
    const detJson1 = (await detRes1.json()) as {
      curationMode: string;
      accessStatus: string;
      sourceUsed: string;
      articleSummary: string;
      whyItMatters: string;
    };
    expect(detJson1.curationMode).toBe('deterministic');
    expect(detJson1.accessStatus).toBe('full');
    expect(detJson1.sourceUsed).toBe('CNBC');
    expect(detJson1.articleSummary).toContain('35%');
    expect(detJson1.whyItMatters).toContain('LLY');

    const detRes2 = await detHandler(detReq, undefined, detFetch);
    expect(detRes2.status).toBe(200);
    expect(detRes2.headers.get('X-MarketView-Cache')).toBe('HIT');
    expect(detFetch).toHaveBeenCalledTimes(1);

    // 2. Server Gemini LLM + BYOK bypass
    const llmFetch = vi.fn<typeof fetch>(async (input) => {
      const u = String(input);
      if (u.includes('cnbc.com')) {
        return new Response(articleHtml, { status: 200 });
      }
      if (u.includes('generativelanguage.googleapis.com')) {
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        articleSummary:
                          'Eli Lilly received FDA authorization to open two sterile fill-finish lines in Indiana. The facility expansion increases US GLP-1 output by 35% starting in Q1 2027. Management raised gross margin guidance by 90 bps after 41% prescription growth.',
                        whyItMatters:
                          'Alleviates supply bottlenecks for LLY and supports healthcare biopharma margin expansion.',
                      }),
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      // OpenAI-compatible BYOK
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  articleSummary:
                    'BYOK synthesis: Eli Lilly expanded Indiana GLP-1 capacity by 35% following FDA clearance. Strong 41% prescription demand supports 90 bps margin expansion.',
                  whyItMatters: 'BYOK Market Impact for LLY.',
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    });

    const llmHandler = createNewsProxyHandler({
      env: { GEMINI_API_KEY: 'server-gemini-secret' },
    });

    const serverRes = await llmHandler(detReq, undefined, llmFetch);
    expect(serverRes.status).toBe(200);
    const serverJson = (await serverRes.json()) as {
      curationMode: string;
      modelLabel: string;
      articleSummary: string;
    };
    expect(serverJson.curationMode).toBe('llm_gemini');
    expect(serverJson.modelLabel).toBe('gemini-2.5-flash');
    expect(serverJson.articleSummary).toContain('two sterile fill-finish lines');

    const byokRes = await llmHandler(
      {
        ...detReq,
        headers: {
          'x-marketview-llm-key': 'byok-secret',
          'x-marketview-llm-provider': 'openai_compatible',
          'x-marketview-llm-base-url': 'https://api.openai.com/v1',
          'x-marketview-llm-model': 'gpt-4o-mini',
        },
      },
      undefined,
      llmFetch
    );
    expect(byokRes.status).toBe(200);
    expect(byokRes.headers.get('Cache-Control')).toBe('no-store');
    expect(byokRes.headers.get('X-MarketView-Cache')).toBe('BYPASS');
    const byokJson = (await byokRes.json()) as {
      curationMode: string;
      articleSummary: string;
    };
    expect(byokJson.curationMode).toBe('llm_openai_compatible');
    expect(byokJson.articleSummary).toContain('BYOK synthesis');
  });

  it('Milestone 28: /api/news/curate forwards extractedExcerpt and normalizes keyPoints + marketImpact + articleSummary', async () => {
    const { createNewsProxyHandler } = await importNewsApi();

    let capturedPrompt = '';
    const geminiFetch = vi.fn<typeof fetch>(async (_input, init) => {
      const bodyObj = JSON.parse(String(init?.body ?? '{}')) as {
        contents?: Array<{ parts?: Array<{ text?: string }> }>;
      };
      capturedPrompt = bodyObj.contents?.[0]?.parts?.[0]?.text ?? '';

      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      briefs: {
                        headline: {
                          overallTone: 'Risk-On',
                          keyPoints: [
                            'Nvidia expanded Blackwell rack shipments by 30% with Google Cloud.',
                            '10-year Treasury yields steadied near 4.25% ahead of CPI data.',
                          ],
                          marketImpact:
                            'Constructive AI capex momentum offsets steady Treasury yields across mega-cap tech.',
                        },
                      },
                      stories: [
                        {
                          clusterId: 'c-nvda',
                          impactTier: 'critical',
                          whyItMatters:
                            'Accelerates hyperscaler GPU capex cycle for NVDA and GOOG.',
                          articleSummary:
                            'Nvidia and Google Cloud agreed to deploy Blackwell clusters across North American and European regions. Enterprise inference capacity demand topped 2026 forecasts by 30%. TSMC and memory vendors are scaling wafer allocations.',
                          tone: 'bullish',
                          promoteToMarketWindow: true,
                        },
                      ],
                    }),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200 }
      );
    });

    const handler = createNewsProxyHandler({
      env: { GEMINI_API_KEY: 'test-key' },
    });
    const res = await handler(
      {
        method: 'POST',
        url: '/api/news/curate',
        body: {
          mode: 'market',
          activeTabs24h: ['headline', 'tech_ai'],
          candidates: [
            {
              clusterId: 'c-nvda',
              title: 'Nvidia & Google Cloud Expand AI Deal',
              extractedExcerpt:
                'Full extracted article body stating 30% higher Blackwell capacity across enterprise regions.',
              isWithin24h: true,
            },
          ],
        },
      },
      undefined,
      geminiFetch
    );

    expect(res.status).toBe(200);
    expect(capturedPrompt).toContain('extractedExcerpt');
    expect(capturedPrompt).toContain('30% higher Blackwell capacity');
    const json = (await res.json()) as {
      briefs: {
        headline?: { keyPoints: string[]; marketImpact: string };
      };
      stories: Array<{ clusterId: string; articleSummary?: string }>;
    };
    expect(json.briefs.headline?.keyPoints).toHaveLength(2);
    expect(json.briefs.headline?.marketImpact).toContain('Treasury yields');
    expect(json.stories[0]?.articleSummary).toContain('Blackwell clusters');
  });

  it('AUD-002: guards decodeXmlEntities out-of-range code points, safely escapes ticker regexes, and validates story-summary relatedTickers', async () => {
    const {
      parseNewsRssXml,
      createNewsProxyHandler,
      buildSafeTickerMentionRegex: serverBuildSafeRegex,
      escapeRegExpLiteral: serverEscapeRegExp,
    } = await importNewsApi();

    // 1. Out-of-range numeric XML entities must not throw RangeError
    const xmlWithInvalidEntities = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <item>
      <title>Markets steady &#x110000; amid &#9999999; rate watch &#x2019; update</title>
      <link>https://www.reuters.com/markets/test-xml-entities</link>
      <description>Out-of-range entities &#x110000; and &#9999999; remain harmless.</description>
      <pubDate>Mon, 08 Dec 2026 12:00:00 GMT</pubDate>
    </item>
  </channel>
</rss>`;

    const parsed = parseNewsRssXml(xmlWithInvalidEntities, {
      sourceId: 'reuters-markets',
      sourceName: 'Reuters',
      sourceTier: 1,
      feedCategoryHint: 'headline',
    });
    expect(parsed).toHaveLength(1);
    expect(parsed[0]?.title).toContain('&#x110000;');
    expect(parsed[0]?.title).toContain('&#9999999;');
    expect(parsed[0]?.title).toContain('’');

    // 2. Safe ticker mention regex matches index/dotted symbols & never throws on regex metacharacters
    expect(escapeRegExpLiteral('^VIX(1)+[2]')).toBe('\\^VIX\\(1\\)\\+\\[2\\]');
    expect(serverEscapeRegExp('^VIX(1)+[2]')).toBe('\\^VIX\\(1\\)\\+\\[2\\]');

    const vixRegex = buildSafeTickerMentionRegex('^VIX');
    expect(vixRegex).not.toBeNull();
    expect(vixRegex?.test('Stocks fell as ^VIX jumped 12%.')).toBe(true);
    expect(vixRegex?.test('^VIX surged at the open.')).toBe(true);
    expect(serverBuildSafeRegex('^VIX')?.test('Stocks fell as ^VIX jumped 12%.')).toBe(true);

    const brkRegex = buildSafeTickerMentionRegex('BRK.B');
    expect(brkRegex?.test('Analysts noted BRK.B gained 2.1% today.')).toBe(true);
    expect(brkRegex?.test('Analysts noted BRKXB gained 2.1% today.')).toBe(false);

    expect(() => buildSafeTickerMentionRegex('NVDA(')).not.toThrow();
    expect(() => buildSafeTickerMentionRegex('[BAD')).not.toThrow();
    expect(buildSafeTickerMentionRegex('   ')).toBeNull();

    expect(() =>
      buildExtractiveArticleSummary({
        title: 'Volatility spike',
        extractedSentences: [
          'Stocks fell as ^VIX jumped 12% during afternoon trading.',
          'Equity desks hedged exposure across mega-cap tech.',
          'Treasury yields held steady near 4.20% into the close.',
        ],
        relatedTickers: ['NVDA(', '[BAD', '^VIX'],
      })
    ).not.toThrow();

    // 3. POST /api/news/story-summary sanitizes malformed relatedTickers and returns 200 clean output
    const handler = createNewsProxyHandler({ env: {} });
    const mockFetch = vi.fn<typeof fetch>(async () =>
      new Response(
        '<html><body><article><p>Stocks fell as ^VIX jumped 12% on macro volatility concerns.</p><p>Options desks reported heavier hedging demand across index products.</p><p>Bond yields finished little changed after the afternoon auction.</p></article></body></html>',
        { status: 200 }
      )
    );

    const res = await handler(
      {
        method: 'POST',
        url: '/api/news/story-summary',
        body: {
          storyId: 'aud-002-vix-story',
          title: 'Volatility Rises Across Equities',
          primarySource: 'CNBC',
          catalyst: 'macro',
          sectors: ['macro_policy'],
          relatedTickers: ['NVDA(', '[BAD', '^VIX', ' ^vix '],
          sources: [
            {
              sourceName: 'CNBC',
              url: 'https://www.cnbc.com/2026/12/08/vix-jump.html',
              title: 'Volatility Rises Across Equities',
            },
          ],
          rssSummary: 'Stocks fell as ^VIX jumped 12%.',
        },
      },
      undefined,
      mockFetch
    );

    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      curationMode: string;
      articleSummary: string;
      whyItMatters: string;
    };
    expect(json.curationMode).toBe('deterministic');
    expect(json.articleSummary).toContain('^VIX');
    expect(json.articleSummary).not.toContain('NVDA(');
    expect(json.articleSummary).not.toContain('[BAD');
    expect(json.whyItMatters).toContain('^VIX');
    expect(json.whyItMatters).not.toContain('NVDA(');
    expect(json.whyItMatters).not.toContain('[BAD');
  });

  it('AUD-012: bounds tickerCache, earningsCache, curateCache, storySummaryCache, and articleExtractCache with LRU + expired eviction', async () => {
    const {
      createNewsProxyHandler,
      fetchAndExtractClusterArticle,
      setBoundedCache,
      touchBoundedCache,
    } = await importNewsApi();

    // 1. Direct helper behavior: purges expired entries before LRU eviction and updates recency on touch
    const directMap = new Map<string, { val: string; expired: boolean }>();
    setBoundedCache(
      directMap,
      'k1',
      { val: 'v1', expired: true },
      2,
      (entry) => entry.expired
    );
    setBoundedCache(
      directMap,
      'k2',
      { val: 'v2', expired: false },
      2,
      (entry) => entry.expired
    );
    // Inserting k3 should purge expired k1 first, preserving fresh k2
    setBoundedCache(
      directMap,
      'k3',
      { val: 'v3', expired: false },
      2,
      (entry) => entry.expired
    );
    expect([...directMap.keys()]).toEqual(['k2', 'k3']);

    // Touch k2 so k3 becomes LRU, then insert k4 -> k3 evicted, k2 & k4 kept
    expect(touchBoundedCache(directMap, 'k2')).toEqual({ val: 'v2', expired: false });
    setBoundedCache(
      directMap,
      'k4',
      { val: 'v4', expired: false },
      2,
      (entry) => entry.expired
    );
    expect([...directMap.keys()]).toEqual(['k2', 'k4']);

    // 2. Bound articleExtractCache inside fetchAndExtractClusterArticle
    const extractCache = new Map<string, { result: unknown; timestamp: number }>();
    const extractInFlight = new Map<string, Promise<unknown>>();
    const articleFetchMock = vi.fn<typeof fetch>(async (input) =>
      new Response(
        `<html><body><article><p>Article body for ${String(input)} with enough financial detail to extract cleanly.</p></article></body></html>`,
        { status: 200 }
      )
    );
    const makeArticleCluster = (n: number) => ({
      clusterId: `art-${n}`,
      sources: [
        {
          sourceName: 'CNBC',
          url: `https://www.cnbc.com/2026/12/08/story-${n}.html`,
        },
      ],
    });

    await fetchAndExtractClusterArticle(
      makeArticleCluster(1),
      articleFetchMock,
      extractCache,
      extractInFlight,
      { maxCacheEntries: 2 }
    );
    await fetchAndExtractClusterArticle(
      makeArticleCluster(2),
      articleFetchMock,
      extractCache,
      extractInFlight,
      { maxCacheEntries: 2 }
    );
    // Fresh HIT on story-1 touches it (story-2 becomes oldest)
    await fetchAndExtractClusterArticle(
      makeArticleCluster(1),
      articleFetchMock,
      extractCache,
      extractInFlight,
      { maxCacheEntries: 2 }
    );
    expect(articleFetchMock).toHaveBeenCalledTimes(2);

    // Adding story-3 evicts story-2 while keeping story-1 & story-3
    await fetchAndExtractClusterArticle(
      makeArticleCluster(3),
      articleFetchMock,
      extractCache,
      extractInFlight,
      { maxCacheEntries: 2 }
    );
    expect(extractCache.size).toBe(2);
    expect(articleFetchMock).toHaveBeenCalledTimes(3);

    // story-1 and story-3 remain HITs
    await fetchAndExtractClusterArticle(
      makeArticleCluster(1),
      articleFetchMock,
      extractCache,
      extractInFlight,
      { maxCacheEntries: 2 }
    );
    await fetchAndExtractClusterArticle(
      makeArticleCluster(3),
      articleFetchMock,
      extractCache,
      extractInFlight,
      { maxCacheEntries: 2 }
    );
    expect(articleFetchMock).toHaveBeenCalledTimes(3);

    // story-2 was evicted -> triggers new fetch
    await fetchAndExtractClusterArticle(
      makeArticleCluster(2),
      articleFetchMock,
      extractCache,
      extractInFlight,
      { maxCacheEntries: 2 }
    );
    expect(articleFetchMock).toHaveBeenCalledTimes(4);

    // 3. Bound tickerCache, earningsCache, curateCache, and storySummaryCache in createNewsProxyHandler
    const handler = createNewsProxyHandler({
      maxCacheEntries: 2,
      env: { GEMINI_API_KEY: 'test-gemini-key' },
    });

    const multiFetch = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      if (url.includes('feeds.finance.yahoo.com')) {
        return new Response(
          buildSampleRssXml('Ticker update', 'https://finance.yahoo.com/news/test.html'),
          { status: 200, headers: { 'content-type': 'application/rss+xml' } }
        );
      }
      if (url.includes('data.sec.gov/submissions')) {
        return new Response(
          JSON.stringify({
            filings: {
              recent: {
                form: ['10-Q'],
                filingDate: ['2026-11-01'],
                reportDate: ['2026-09-30'],
                accessionNumber: ['0000320193-26-000101'],
                primaryDocument: ['aapl-20260930.htm'],
                items: [''],
              },
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (url.includes('generativelanguage.googleapis.com')) {
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        briefs: {
                          headline: {
                            overallTone: 'Risk-On',
                            summary: 'AI demand remains resilient across mega-cap tech.',
                          },
                        },
                        stories: [],
                      }),
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      return new Response('Not found', { status: 404 });
    });

    // 3a. tickerCache (max 2)
    expect((await handler({ url: '/api/news/ticker?symbol=AAPL' }, undefined, multiFetch)).headers.get('X-MarketView-Cache')).toBe('MISS');
    expect((await handler({ url: '/api/news/ticker?symbol=MSFT' }, undefined, multiFetch)).headers.get('X-MarketView-Cache')).toBe('MISS');
    expect((await handler({ url: '/api/news/ticker?symbol=AAPL' }, undefined, multiFetch)).headers.get('X-MarketView-Cache')).toBe('HIT');
    expect((await handler({ url: '/api/news/ticker?symbol=NVDA' }, undefined, multiFetch)).headers.get('X-MarketView-Cache')).toBe('MISS');
    expect((await handler({ url: '/api/news/ticker?symbol=AAPL' }, undefined, multiFetch)).headers.get('X-MarketView-Cache')).toBe('HIT');
    expect((await handler({ url: '/api/news/ticker?symbol=NVDA' }, undefined, multiFetch)).headers.get('X-MarketView-Cache')).toBe('HIT');
    expect((await handler({ url: '/api/news/ticker?symbol=MSFT' }, undefined, multiFetch)).headers.get('X-MarketView-Cache')).toBe('MISS');

    // 3b. earningsCache (max 2)
    expect((await handler({ url: '/api/news/earnings?symbol=AAPL' }, undefined, multiFetch)).headers.get('X-MarketView-Cache')).toBe('MISS');
    expect((await handler({ url: '/api/news/earnings?symbol=MSFT' }, undefined, multiFetch)).headers.get('X-MarketView-Cache')).toBe('MISS');
    expect((await handler({ url: '/api/news/earnings?symbol=AAPL' }, undefined, multiFetch)).headers.get('X-MarketView-Cache')).toBe('HIT');
    expect((await handler({ url: '/api/news/earnings?symbol=NVDA' }, undefined, multiFetch)).headers.get('X-MarketView-Cache')).toBe('MISS');
    expect((await handler({ url: '/api/news/earnings?symbol=AAPL' }, undefined, multiFetch)).headers.get('X-MarketView-Cache')).toBe('HIT');
    expect((await handler({ url: '/api/news/earnings?symbol=NVDA' }, undefined, multiFetch)).headers.get('X-MarketView-Cache')).toBe('HIT');
    expect((await handler({ url: '/api/news/earnings?symbol=MSFT' }, undefined, multiFetch)).headers.get('X-MarketView-Cache')).toBe('MISS');

    // 3c. curateCache (max 2)
    const makeCurateReq = (id: string) => ({
      method: 'POST',
      url: '/api/news/curate',
      body: { mode: 'market', candidates: [{ clusterId: id, title: `Story ${id}` }] },
    });
    expect((await handler(makeCurateReq('c1'), undefined, multiFetch)).headers.get('X-MarketView-Cache')).toBe('MISS');
    expect((await handler(makeCurateReq('c2'), undefined, multiFetch)).headers.get('X-MarketView-Cache')).toBe('MISS');
    expect((await handler(makeCurateReq('c1'), undefined, multiFetch)).headers.get('X-MarketView-Cache')).toBe('HIT');
    expect((await handler(makeCurateReq('c3'), undefined, multiFetch)).headers.get('X-MarketView-Cache')).toBe('MISS');
    expect((await handler(makeCurateReq('c1'), undefined, multiFetch)).headers.get('X-MarketView-Cache')).toBe('HIT');
    expect((await handler(makeCurateReq('c3'), undefined, multiFetch)).headers.get('X-MarketView-Cache')).toBe('HIT');
    expect((await handler(makeCurateReq('c2'), undefined, multiFetch)).headers.get('X-MarketView-Cache')).toBe('MISS');

    // 3d. storySummaryCache (max 2)
    const makeSummaryReq = (storyId: string) => ({
      method: 'POST',
      url: '/api/news/story-summary',
      body: {
        storyId,
        title: `Headline ${storyId}`,
        rssSummary: `Summary details for ${storyId}.`,
        sources: [],
      },
    });
    expect((await handler(makeSummaryReq('s1'), undefined, multiFetch)).headers.get('X-MarketView-Cache')).toBe('MISS');
    expect((await handler(makeSummaryReq('s2'), undefined, multiFetch)).headers.get('X-MarketView-Cache')).toBe('MISS');
    expect((await handler(makeSummaryReq('s1'), undefined, multiFetch)).headers.get('X-MarketView-Cache')).toBe('HIT');
    expect((await handler(makeSummaryReq('s3'), undefined, multiFetch)).headers.get('X-MarketView-Cache')).toBe('MISS');
    expect((await handler(makeSummaryReq('s1'), undefined, multiFetch)).headers.get('X-MarketView-Cache')).toBe('HIT');
    expect((await handler(makeSummaryReq('s3'), undefined, multiFetch)).headers.get('X-MarketView-Cache')).toBe('HIT');
    expect((await handler(makeSummaryReq('s2'), undefined, multiFetch)).headers.get('X-MarketView-Cache')).toBe('MISS');
  });
});
