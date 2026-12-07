import { describe, expect, it } from 'vitest';
import {
  applyLlmCurationPatches,
  buildScoredNewsStories,
  CachedNewsDataProvider,
  createNewsStore,
  DeterministicDemoNewsProvider,
  isNoiseHeadline,
  LlmMarketCurationResponseSchema,
  parseNewsFeedXml,
  ProxyNewsProvider,
  RawNewsArticleSchema,
  ResilientNewsDataProvider,
  resetNewsProxyState,
  selectStoriesForNewsTab,
  WorkspaceViewModeSchema,
  type NewsDataProvider,
  type RawNewsArticle,
} from '../index';

const NOW_SEC = 1765000000;

function makeRawArticle(
  overrides: Partial<RawNewsArticle> & Pick<RawNewsArticle, 'id' | 'title'>
): RawNewsArticle {
  return RawNewsArticleSchema.parse({
    summary: 'Market update summary.',
    url: `https://example.com/news/${overrides.id}`,
    sourceName: 'CNBC',
    sourceId: 'cnbc_top',
    sourceTier: 1,
    publishedAt: NOW_SEC - 1200,
    explicitTickers: [],
    feedCategoryHint: 'general',
    ...overrides,
  });
}

describe('Milestone 24 — News Headless Core', () => {
  it('extends WorkspaceViewModeSchema with news', () => {
    expect(WorkspaceViewModeSchema.parse('news')).toBe('news');
  });

  it('parses RSS 2.0 and Atom feeds, strips HTML/CDATA, and rejects javascript:/data: URLs', () => {
    const rssXml = `<?xml version="1.0" encoding="UTF-8"?>
      <rss version="2.0">
        <channel>
          <title>CNBC Markets</title>
          <item>
            <title><![CDATA[Fed Signals <b>Patient</b> Rate Path &amp; Holds Steady]]></title>
            <link>https://www.cnbc.com/2026/12/07/fed-rate-path.html</link>
            <description>&lt;p&gt;Officials emphasized &lt;strong&gt;data dependence&lt;/strong&gt;.&lt;/p&gt;</description>
            <pubDate>Mon, 07 Dec 2026 07:00:00 GMT</pubDate>
          </item>
          <item>
            <title>Malicious Script Link</title>
            <link>javascript:alert(1)</link>
            <description>Should be dropped</description>
            <pubDate>Mon, 07 Dec 2026 07:10:00 GMT</pubDate>
          </item>
          <item>
            <title>Data URI Link</title>
            <link>data:text/html,&lt;script&gt;alert(1)&lt;/script&gt;</link>
            <description>Should be dropped</description>
          </item>
        </channel>
      </rss>`;

    const rssArticles = parseNewsFeedXml(rssXml, {
      sourceId: 'cnbc_markets',
      sourceName: 'CNBC',
      sourceTier: 1,
      feedCategoryHint: 'macro_policy',
      fallbackTimestampSec: NOW_SEC,
    });

    expect(rssArticles).toHaveLength(1);
    expect(rssArticles[0]?.title).toBe('Fed Signals Patient Rate Path & Holds Steady');
    expect(rssArticles[0]?.summary).toBe('Officials emphasized data dependence.');
    expect(rssArticles[0]?.url).toBe('https://www.cnbc.com/2026/12/07/fed-rate-path.html');

    const atomXml = `<?xml version="1.0" encoding="utf-8"?>
      <feed xmlns="http://www.w3.org/2005/Atom">
        <title>Federal Reserve Press</title>
        <entry>
          <title>FOMC Releases December Monetary Policy Statement</title>
          <link rel="alternate" href="https://www.federalreserve.gov/newsevents/pressreleases/monetary20261207a.htm" />
          <id>fed-20261207a</id>
          <updated>2026-12-07T07:30:00Z</updated>
          <summary type="html">&lt;div&gt;Target range maintained at &lt;em&gt;4.25%-4.50%&lt;/em&gt;.&lt;/div&gt;</summary>
        </entry>
      </feed>`;

    const atomArticles = parseNewsFeedXml(atomXml, {
      sourceId: 'fed_press',
      sourceName: 'Federal Reserve',
      sourceTier: 1,
      feedCategoryHint: 'macro_policy',
      fallbackTimestampSec: NOW_SEC,
    });

    expect(atomArticles).toHaveLength(1);
    expect(atomArticles[0]?.title).toBe('FOMC Releases December Monetary Policy Statement');
    expect(atomArticles[0]?.summary).toBe('Target range maintained at 4.25%-4.50%.');
    expect(atomArticles[0]?.url).toBe(
      'https://www.federalreserve.gov/newsevents/pressreleases/monetary20261207a.htm'
    );
  });

  it('suppresses clickbait and listicle headlines via noise penalty', () => {
    const clickbaitTitle = '3 Stocks to Buy Right Now If You Invested $1,000';
    expect(isNoiseHeadline(clickbaitTitle)).toBe(true);

    const stories = buildScoredNewsStories(
      [
        makeRawArticle({
          id: 'noise-1',
          title: clickbaitTitle,
          sourceTier: 2,
          explicitTickers: ['AAPL'],
        }),
        makeRawArticle({
          id: 'real-1',
          title: 'Federal Reserve Holds Rates Steady as Inflation Moderates',
          sourceTier: 1,
          feedCategoryHint: 'macro_policy',
        }),
      ],
      { nowSec: NOW_SEC }
    );

    const noiseStory = stories.find((s) => s.title === clickbaitTitle);
    const realStory = stories.find((s) => s.title.includes('Federal Reserve'));

    expect(noiseStory).toBeDefined();
    expect(realStory).toBeDefined();
    expect(noiseStory!.impactTier).toBe('low');
    expect(noiseStory!.importanceScore).toBeLessThan(20);
    expect(realStory!.importanceScore).toBeGreaterThan(noiseStory!.importanceScore + 40);
  });

  it('collapses same event across 3 outlets into 1 cluster with sourceCount === 3 and higher score', () => {
    const singleSourceArticles = [
      makeRawArticle({
        id: 'fed-single',
        title: 'Federal Reserve Signals Patient Path on Rate Cuts Amid Sticky Inflation',
        sourceName: 'CNBC',
        sourceId: 'cnbc_markets',
        publishedAt: NOW_SEC - 1800,
      }),
    ];

    const threeSourceArticles = [
      ...singleSourceArticles,
      makeRawArticle({
        id: 'fed-2',
        title: 'Fed Officials Signal Patient Rate Cuts Path as Inflation Stays Sticky',
        sourceName: 'MarketWatch',
        sourceId: 'mw_top',
        publishedAt: NOW_SEC - 2100,
      }),
      makeRawArticle({
        id: 'fed-3',
        title: 'Federal Reserve Signals Patient Rate Cuts Path Amid Sticky Services Inflation',
        sourceName: 'WSJ Markets',
        sourceId: 'wsj_markets',
        publishedAt: NOW_SEC - 2400,
      }),
    ];

    const singleStories = buildScoredNewsStories(singleSourceArticles, {
      nowSec: NOW_SEC,
    });
    const clusteredStories = buildScoredNewsStories(threeSourceArticles, {
      nowSec: NOW_SEC,
    });

    expect(clusteredStories).toHaveLength(1);
    expect(clusteredStories[0]?.sourceCount).toBe(3);
    expect(clusteredStories[0]?.sources).toHaveLength(3);
    expect(clusteredStories[0]!.importanceScore).toBeGreaterThan(
      singleStories[0]!.importanceScore
    );
    expect(clusteredStories[0]?.impactTier).toBe('high');
  });

  it('promotes dual-ticker NVDA + GOOG AI deal to placementScope "both" and keeps routine single-stock story "stock_only"', () => {
    const dualDeal = makeRawArticle({
      id: 'nvda-goog-deal',
      title: 'Nvidia and Google Cloud Expand Strategic AI Infrastructure Partnership',
      summary:
        'Multi-year AI data center GPU expansion for enterprise cloud workloads.',
      sourceName: 'CNBC Tech',
      sourceId: 'cnbc_tech',
      sourceTier: 1,
      feedCategoryHint: 'tech_ai',
    });

    const routineSingleStock = makeRawArticle({
      id: 'aapl-routine',
      title: 'Apple Updates App Store Icon Guidelines for Developers',
      summary: 'Minor documentation adjustment for regional app review formatting.',
      sourceName: 'Yahoo Finance',
      sourceId: 'yahoo_ticker',
      sourceTier: 2,
      explicitTickers: ['AAPL'],
      feedCategoryHint: 'ticker',
    });

    const stories = buildScoredNewsStories([dualDeal, routineSingleStock], {
      nowSec: NOW_SEC,
    });

    const dealStory = stories.find((s) => s.title.includes('Nvidia and Google Cloud'));
    const routineStory = stories.find((s) => s.title.includes('Apple Updates'));

    expect(dealStory).toBeDefined();
    expect(dealStory?.placementScope).toBe('both');
    expect(dealStory?.isSystemicPromotion).toBe(true);
    expect(dealStory?.relatedTickers).toEqual(expect.arrayContaining(['NVDA', 'GOOG']));
    expect(dealStory?.sectors).toContain('tech_ai');

    expect(routineStory).toBeDefined();
    expect(routineStory?.placementScope).toBe('stock_only');
    expect(routineStory?.isSystemicPromotion).toBe(false);

    // Headline & Tech & AI include dealStory, exclude routineStory
    const headlineStories = selectStoriesForNewsTab(stories, 'headline');
    const techStories = selectStoriesForNewsTab(stories, 'tech_ai');
    expect(headlineStories.some((s) => s.id === dealStory!.id)).toBe(true);
    expect(techStories.some((s) => s.id === dealStory!.id)).toBe(true);
    expect(headlineStories.some((s) => s.id === routineStory!.id)).toBe(false);
    expect(techStories.some((s) => s.id === routineStory!.id)).toBe(false);

    // Demo provider also reflects dual placement across NVDA and GOOG split panels
    const demo = new DeterministicDemoNewsProvider({ nowSec: () => NOW_SEC });
    return Promise.all([demo.getTickerNews('NVDA'), demo.getTickerNews('GOOG')]).then(
      ([nvdaSnap, googSnap]) => {
        expect(
          nvdaSnap.stories.some(
            (s) => s.placementScope === 'both' && s.relatedTickers.includes('GOOG')
          )
        ).toBe(true);
        expect(
          googSnap.stories.some(
            (s) => s.placementScope === 'both' && s.relatedTickers.includes('NVDA')
          )
        ).toBe(true);
      }
    );
  });

  it('safely applies valid LLM curation patches and rejects malformed payloads without crashing', async () => {
    const baseStories = buildScoredNewsStories(
      [
        makeRawArticle({
          id: 'msft-1',
          title: 'Microsoft Expands Azure Cloud Capacity in Europe',
          summary: 'Enterprise data center rollout accelerates.',
          explicitTickers: ['MSFT'],
          feedCategoryHint: 'ticker',
        }),
      ],
      { nowSec: NOW_SEC }
    );

    const targetId = baseStories[0]!.id;
    const validCuration = LlmMarketCurationResponseSchema.parse({
      provider: 'gemini',
      model: 'gemini-2.5-flash',
      brief: {
        overallTone: 'Risk-On',
        bullets: ['AI cloud capex continues expanding across hyperscalers.'],
      },
      stories: [
        {
          clusterId: targetId,
          impactTier: 'high',
          whyItMatters: 'Signals durable enterprise AI cloud demand supporting MSFT capex cycle.',
          tone: 'bullish',
          promoteToMarketWindow: true,
          sectors: ['tech_ai'],
        },
      ],
    });

    const patched = applyLlmCurationPatches(baseStories, validCuration, NOW_SEC);
    expect(patched.brief.curationMode).toBe('llm_gemini');
    expect(patched.brief.modelLabel).toBe('gemini-2.5-flash');
    expect(patched.stories[0]?.isLlmEnriched).toBe(true);
    expect(patched.stories[0]?.whyItMatters).toContain('durable enterprise AI');
    expect(patched.stories[0]?.placementScope).toBe('both');
    expect(patched.stories[0]?.isSystemicPromotion).toBe(true);

    // Malformed payload rejected by schema
    expect(
      LlmMarketCurationResponseSchema.safeParse({
        provider: 'unknown',
        brief: { overallTone: 'Invalid', bullets: [] },
      }).success
    ).toBe(false);

    // ProxyNewsProvider falls back gracefully to Stage-1 deterministic mode on malformed LLM JSON
    resetNewsProxyState();
    const proxy = new ProxyNewsProvider({
      fetchImpl: async (url) => {
        if (url.startsWith('/api/news/feed')) {
          return {
            ok: true,
            status: 200,
            headers: { get: () => 'application/json' },
            json: async () => ({
              fetchedAt: NOW_SEC,
              articles: [
                makeRawArticle({
                  id: 'fed-ok',
                  title: 'Federal Reserve Releases Policy Minutes',
                  feedCategoryHint: 'macro_policy',
                }),
              ],
            }),
          };
        }
        if (url.startsWith('/api/news/status')) {
          return {
            ok: true,
            status: 200,
            headers: { get: () => 'application/json' },
            json: async () => ({
              serverLlmConfigured: true,
              provider: 'gemini',
              model: 'gemini-2.5-flash',
            }),
          };
        }
        // Malformed /api/news/curate response
        return {
          ok: true,
          status: 200,
          headers: { get: () => 'application/json' },
          json: async () => ({ broken: true }),
        };
      },
    });

    const snap = await proxy.getMarketNews();
    expect(snap.stories).toHaveLength(1);
    expect(snap.brief.curationMode).toBe('deterministic');
    expect(snap.curationNotice).toContain('fallback');
  });

  it('inherits LLM-enriched metadata from marketStories into tickerNewsBySymbol in both load orders', async () => {
    const demo = new DeterministicDemoNewsProvider({ nowSec: () => NOW_SEC });
    const baseMarket = await demo.getMarketNews();
    const dualStory = baseMarket.stories.find(
      (s) => s.relatedTickers.includes('NVDA') && s.relatedTickers.includes('GOOG')
    )!;

    let llmEnabled = false;
    const mockProvider: NewsDataProvider = {
      id: 'mock-inheritance',
      getMarketNews: async () => {
        const snap = await demo.getMarketNews();
        if (!llmEnabled) {
          return snap;
        }
        const curated = applyLlmCurationPatches(
          snap.stories,
          {
            provider: 'gemini',
            model: 'gemini-2.5-flash',
            brief: {
              overallTone: 'Risk-On',
              bullets: ['AI infrastructure partnerships lift semiconductor outlook.'],
            },
            stories: [
              {
                clusterId: dualStory.id,
                impactTier: 'high',
                whyItMatters: 'LLM Takeaway: Joint Blackwell + Cloud deal expands AI moat.',
                tone: 'bullish',
                promoteToMarketWindow: true,
              },
            ],
          },
          NOW_SEC
        );
        return {
          ...snap,
          stories: curated.stories,
          brief: curated.brief,
        };
      },
      getTickerNews: async (ticker) => demo.getTickerNews(ticker),
      getLlmStatus: async () => ({
        serverLlmConfigured: llmEnabled,
        provider: llmEnabled ? 'gemini' : 'none',
        model: llmEnabled ? 'gemini-2.5-flash' : null,
      }),
      generateTickerAiBrief: async (ticker) => ({
        provider: 'gemini',
        model: 'gemini-2.5-flash',
        tone: 'bullish',
        bullets: [`${ticker} AI demand remains elevated.`],
      }),
    };

    const store = createNewsStore(mockProvider);

    // Order A: Load ticker first, then refresh market with LLM enabled
    await store.getState().loadTickerNews('NVDA');
    expect(
      store.getState().tickerNewsBySymbol.NVDA?.stories.some((s) => s.isLlmEnriched)
    ).toBe(false);

    llmEnabled = true;
    await store.getState().refreshMarketNews();

    const nvdaAfterRefresh = store
      .getState()
      .tickerNewsBySymbol.NVDA?.stories.find((s) => s.id === dualStory.id);
    expect(nvdaAfterRefresh?.isLlmEnriched).toBe(true);
    expect(nvdaAfterRefresh?.whyItMatters).toContain('LLM Takeaway');

    // Order B: Load GOOG after marketStories already has LLM enrichment
    await store.getState().loadTickerNews('GOOG');
    const googStory = store
      .getState()
      .tickerNewsBySymbol.GOOG?.stories.find((s) => s.id === dualStory.id);
    expect(googStory?.isLlmEnriched).toBe(true);
    expect(googStory?.whyItMatters).toContain('LLM Takeaway');

    // On-demand stock AI brief
    await store.getState().requestTickerAiBrief('NVDA');
    expect(store.getState().tickerNewsBySymbol.NVDA?.aiBrief?.bullets[0]).toContain(
      'NVDA AI demand'
    );
  });

  it('CachedNewsDataProvider deduplicates concurrent calls and ResilientNewsDataProvider fails over to demo', async () => {
    const demo = new DeterministicDemoNewsProvider({ nowSec: () => NOW_SEC });
    let marketCalls = 0;
    let tickerCalls = 0;

    const slowCountingProvider: NewsDataProvider = {
      id: 'slow-counting',
      getMarketNews: async () => {
        marketCalls += 1;
        await new Promise((r) => setTimeout(r, 15));
        return demo.getMarketNews();
      },
      getTickerNews: async (ticker) => {
        tickerCalls += 1;
        await new Promise((r) => setTimeout(r, 15));
        return demo.getTickerNews(ticker);
      },
      getLlmStatus: () => demo.getLlmStatus(),
      generateTickerAiBrief: () => Promise.resolve(null),
    };

    const cached = new CachedNewsDataProvider(slowCountingProvider, {
      marketTtlMs: 600_000,
      tickerTtlMs: 600_000,
    });

    const [m1, m2] = await Promise.all([
      cached.getMarketNews(),
      cached.getMarketNews(),
    ]);
    expect(marketCalls).toBe(1);
    expect(m1.stories.length).toBe(m2.stories.length);

    // Changing BYOK config uses a distinct cache key
    await cached.getMarketNews({
      byokLlmConfig: {
        enabled: true,
        provider: 'gemini',
        apiKey: 'test-key',
        baseUrl: '',
        model: 'gemini-2.5-flash',
      },
    });
    expect(marketCalls).toBe(2);

    await Promise.all([
      cached.getTickerNews('AAPL'),
      cached.getTickerNews('AAPL'),
    ]);
    expect(tickerCalls).toBe(1);

    // ResilientNewsDataProvider fails over to demo on primary failure
    const failingPrimary: NewsDataProvider = {
      id: 'failing-proxy',
      getMarketNews: async () => {
        throw new Error('503 Upstream Timeout');
      },
      getTickerNews: async () => {
        throw new Error('503 Upstream Timeout');
      },
      getLlmStatus: async () => {
        throw new Error('Offline');
      },
      generateTickerAiBrief: async () => {
        throw new Error('Offline');
      },
    };

    const resilient = new ResilientNewsDataProvider(failingPrimary, demo);
    const fallbackMarket = await resilient.getMarketNews();
    const fallbackTicker = await resilient.getTickerNews('NVDA');

    expect(fallbackMarket.isEstimated).toBe(true);
    expect(fallbackMarket.brief.curationMode).toBe('demo');
    expect(fallbackTicker.isEstimated).toBe(true);
    expect(fallbackTicker.ticker).toBe('NVDA');
  });
});
