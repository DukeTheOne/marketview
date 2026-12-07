import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pathToFileURL } from 'node:url';
import { describe, expect, it, vi } from 'vitest';

const ROOT_DIR = path.resolve(process.cwd());

interface NewsApiModule {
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
  createNewsProxyHandler: (options?: {
    fetchImpl?: typeof fetch;
    feedTtlMs?: number;
    tickerTtlMs?: number;
    curateTtlMs?: number;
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

  it('/api/news/curate returns { configured: false } when unconfigured and enforces 64 KB body cap', async () => {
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
      candidates: [{ clusterId: 'c1', title: 'X'.repeat(70_000) }],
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
                        brief: {
                          overallTone: 'Risk-On',
                          bullets: ['AI capex accelerates across hyperscalers.'],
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
        brief: { overallTone: string };
        stories: Array<{ clusterId: string; promoteToMarketWindow: boolean }>;
      };
      expect(json1.provider).toBe('gemini');
      expect(json1.brief.overallTone).toBe('Risk-On');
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
                    brief: {
                      overallTone: 'Mixed',
                      bullets: ['Tech leads while energy lags.'],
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
                      brief: {
                        overallTone: 'Cautious',
                        bullets: ['Server key response'],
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
});
