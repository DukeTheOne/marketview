import { describe, expect, it } from 'vitest';
import {
  applyLlmCurationPatches,
  attachPrefetchedExtracts,
  buildCategoryNewsBrief,
  buildDeterministicMarketImpact,
  buildExtractiveArticleSummary,
  buildMarketNewsBriefsByTab,
  buildScoredNewsStories,
  CachedNewsDataProvider,
  computeDaysUntilEarningsUtc,
  createNewsStore,
  DEFAULT_BRIEF_LOOKBACK_SEC,
  DEFAULT_FEED_MAX_AGE_SEC,
  DEFAULT_MARKET_NEWS_COLLAPSED_LIMIT,
  DEFAULT_TICKER_NEWS_COLLAPSED_LIMIT,
  DeterministicDemoNewsProvider,
  filterMarketStoriesForTabWithinLookback,
  formatEarningsCountdown,
  formatEarningsDateLabel,
  formatQuietCategorySummary,
  hasShockHeadlineSignal,
  IMPACT_TIER_SCORE_BANDS,
  isActionableImpactTier,
  isMetaFillerSentence,
  isNearDuplicateOfHeadline,
  isNoiseHeadline,
  LlmMarketCurationResponseSchema,
  MAX_LLM_CURATION_CANDIDATES,
  MAX_PREFETCH_ARTICLES,
  parseNewsFeedXml,
  projectNextQuarterlyEarningsDate,
  ProxyNewsProvider,
  RawNewsArticleSchema,
  ResilientNewsDataProvider,
  resetNewsProxyState,
  scoreToImpactTier,
  selectBriefForNewsTab,
  selectLlmCurationCandidates,
  selectMarketNewsForDisplay,
  selectPrefetchArticleClusters,
  selectStoriesForNewsTab,
  selectTickerNewsForDisplay,
  syncScoreToImpactTier,
  WorkspaceViewModeSchema,
  type NewsDataProvider,
  type NewsStory,
  type RawNewsArticle,
  type StorySummaryResult,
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
    expect(noiseStory!.impactTier).toBe('noise');
    expect(noiseStory!.importanceScore).toBeLessThanOrEqual(24);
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
    expect(['critical', 'high']).toContain(clusteredStories[0]?.impactTier);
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
      briefs: {
        headline: {
          overallTone: 'Risk-On',
          keyPoints: [
            'Microsoft expands European Azure data center capacity to support enterprise AI demand.',
          ],
          marketImpact:
            'Hyperscaler cloud capex accelerates across enterprise regions, supporting semiconductor and cloud peers.',
        },
        tech_ai: {
          overallTone: 'Risk-On',
          keyPoints: [
            'Microsoft scales European Azure capacity for enterprise AI workloads.',
          ],
          marketImpact:
            'Reinforces multi-quarter cloud infrastructure demand for MSFT and AI hardware suppliers.',
        },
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
    expect(patched.briefsByTab.headline.curationMode).toBe('llm_gemini');
    expect(patched.briefsByTab.headline.modelLabel).toBe('gemini-2.5-flash');
    expect(patched.briefsByTab.tech_ai.curationMode).toBe('llm_gemini');
    expect(patched.briefsByTab.healthcare.isQuiet).toBe(true);
    expect(patched.stories[0]?.isLlmEnriched).toBe(true);
    expect(patched.stories[0]?.whyItMatters).toContain('durable enterprise AI');
    expect(patched.stories[0]?.placementScope).toBe('both');
    expect(patched.stories[0]?.isSystemicPromotion).toBe(true);

    // Malformed payload rejected by schema
    expect(
      LlmMarketCurationResponseSchema.safeParse({
        provider: 'unknown',
        briefs: { headline: { overallTone: 'Invalid', summary: '' } },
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
    expect(snap.briefsByTab.headline.curationMode).toBe('deterministic');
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
            briefs: {
              headline: {
                overallTone: 'Risk-On',
                keyPoints: [
                  'Nvidia and Google Cloud deepen joint Blackwell GPU data center deployment.',
                ],
                marketImpact:
                  'AI infrastructure partnerships lift semiconductor outlook across mega-cap cloud leaders.',
              },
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
          briefsByTab: curated.briefsByTab,
        };
      },
      getTickerNews: async (ticker) => demo.getTickerNews(ticker),
      getTickerEarnings: async (ticker) => demo.getTickerEarnings(ticker),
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
      getStorySummary: (story) => demo.getStorySummary(story),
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
      getTickerEarnings: async (ticker) => demo.getTickerEarnings(ticker),
      getLlmStatus: () => demo.getLlmStatus(),
      generateTickerAiBrief: () => Promise.resolve(null),
      getStorySummary: (story) => demo.getStorySummary(story),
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
      getTickerEarnings: async () => {
        throw new Error('503 Upstream Timeout');
      },
      getLlmStatus: async () => {
        throw new Error('Offline');
      },
      generateTickerAiBrief: async () => {
        throw new Error('Offline');
      },
      getStorySummary: async () => {
        throw new Error('Offline');
      },
    };

    const resilient = new ResilientNewsDataProvider(failingPrimary, demo);
    const fallbackMarket = await resilient.getMarketNews();
    const fallbackTicker = await resilient.getTickerNews('NVDA');

    expect(fallbackMarket.isEstimated).toBe(true);
    expect(fallbackMarket.briefsByTab.headline.curationMode).toBe('demo');
    expect(fallbackTicker.isEstimated).toBe(true);
    expect(fallbackTicker.ticker).toBe('NVDA');
  });
});

function makeNewsStory(
  overrides: Partial<NewsStory> & Pick<NewsStory, 'id' | 'impactTier'>
): NewsStory {
  return {
    title: `Story ${overrides.id}`,
    summary: 'Story summary.',
    primaryUrl: `https://example.com/story/${overrides.id}`,
    primarySource: 'CNBC',
    sources: [
      {
        sourceName: 'CNBC',
        sourceId: 'cnbc_markets',
        sourceTier: 1,
        title: `Story ${overrides.id}`,
        url: `https://example.com/story/${overrides.id}`,
        publishedAt: NOW_SEC - 600,
      },
    ],
    sourceCount: 1,
    publishedAt: NOW_SEC - 600,
    importanceScore:
      overrides.impactTier === 'critical'
        ? 92
        : overrides.impactTier === 'high'
          ? 74
          : overrides.impactTier === 'notable'
            ? 54
            : overrides.impactTier === 'routine'
              ? 34
              : 12,
    tone: 'neutral',
    catalyst: 'market_move',
    sectors: ['tech_ai'],
    relatedTickers: ['NVDA'],
    placementScope: 'both',
    isSystemicPromotion: false,
    whyItMatters: `Why it matters for ${overrides.id}.`,
    signalTrace: 'Tier-1 · Market Move',
    isLlmEnriched: false,
    isEstimated: false,
    articleSummary: null,
    summaryAccessStatus: 'none',
    summarySource: null,
    summaryCurationMode: null,
    summaryModelLabel: null,
    ...overrides,
  };
}

describe('Milestone 25 — News List-to-Detail & Impact Filtering Core', () => {
  it('selectStoriesForNewsTab filters out routine and noise stories on headline and all sector tabs', () => {
    const stories: NewsStory[] = [
      makeNewsStory({
        id: 'tech-high',
        impactTier: 'high',
        importanceScore: 78,
        sectors: ['tech_ai'],
      }),
      makeNewsStory({
        id: 'tech-notable',
        impactTier: 'notable',
        importanceScore: 55,
        sectors: ['tech_ai'],
      }),
      makeNewsStory({
        id: 'tech-routine',
        impactTier: 'routine',
        importanceScore: 30,
        sectors: ['tech_ai'],
      }),
      makeNewsStory({
        id: 'tech-noise',
        impactTier: 'noise',
        importanceScore: 10,
        sectors: ['tech_ai'],
      }),
      makeNewsStory({
        id: 'macro-critical',
        impactTier: 'critical',
        importanceScore: 92,
        sectors: ['macro_policy'],
      }),
      makeNewsStory({
        id: 'macro-routine',
        impactTier: 'routine',
        importanceScore: 28,
        sectors: ['macro_policy'],
      }),
    ];

    const headline = selectStoriesForNewsTab(stories, 'headline');
    const tech = selectStoriesForNewsTab(stories, 'tech_ai');
    const macro = selectStoriesForNewsTab(stories, 'macro_policy');

    expect(headline.every((s) => isActionableImpactTier(s.impactTier))).toBe(
      true
    );
    expect(headline.map((s) => s.id)).toEqual([
      'macro-critical',
      'tech-high',
      'tech-notable',
    ]);

    expect(tech.map((s) => s.id)).toEqual(['tech-high', 'tech-notable']);
    expect(macro.map((s) => s.id)).toEqual(['macro-critical']);
  });

  it('createNewsStore defaults to list view (selectedStoryId === null) and manages detail navigation lifecycle', async () => {
    const demo = new DeterministicDemoNewsProvider({ nowSec: () => NOW_SEC });
    let includeTargetStory = true;

    const provider: NewsDataProvider = {
      id: 'nav-test-provider',
      getMarketNews: async () => {
        const snap = await demo.getMarketNews();
        if (includeTargetStory) {
          return snap;
        }
        return {
          ...snap,
          stories: snap.stories.filter(
            (s) => !s.sectors.includes('macro_policy')
          ),
        };
      },
      getTickerNews: (ticker) => demo.getTickerNews(ticker),
      getTickerEarnings: (ticker) => demo.getTickerEarnings(ticker),
      getLlmStatus: () => demo.getLlmStatus(),
      generateTickerAiBrief: () => Promise.resolve(null),
      getStorySummary: (story) => demo.getStorySummary(story),
    };

    const store = createNewsStore(provider);
    await store.getState().loadMarketNews();

    // Lands on list view
    expect(store.getState().selectedStoryId).toBeNull();

    const macroStory = selectStoriesForNewsTab(
      store.getState().marketStories,
      'headline'
    ).find((s) => s.sectors.includes('macro_policy'))!;
    expect(macroStory).toBeDefined();

    // Selecting a story and switching tabs resets selectedStoryId to null
    store.getState().setSelectedStoryId(macroStory.id);
    expect(store.getState().selectedStoryId).toBe(macroStory.id);
    store.getState().setSelectedTab('tech_ai');
    expect(store.getState().selectedStoryId).toBeNull();

    // Refreshing while reading an existing story preserves selectedStoryId if still present
    store.getState().setSelectedTab('headline');
    store.getState().setSelectedStoryId(macroStory.id);
    await store.getState().refreshMarketNews();
    expect(store.getState().selectedStoryId).toBe(macroStory.id);

    // Refreshing resets selectedStoryId to null if story disappears from active tab
    includeTargetStory = false;
    await store.getState().refreshMarketNews();
    expect(store.getState().selectedStoryId).toBeNull();
  });

  it('selectTickerNewsForDisplay enforces top-3 cap, expansion, routine fallback, and permanent noise suppression', () => {
    expect(DEFAULT_TICKER_NEWS_COLLAPSED_LIMIT).toBe(3);

    const mixedStories: NewsStory[] = [
      makeNewsStory({ id: 'hm-1', impactTier: 'notable', importanceScore: 52 }),
      makeNewsStory({ id: 'hm-2', impactTier: 'critical', importanceScore: 92 }),
      makeNewsStory({ id: 'routine-1', impactTier: 'routine', importanceScore: 34 }),
      makeNewsStory({ id: 'hm-3', impactTier: 'high', importanceScore: 76 }),
      makeNewsStory({ id: 'hm-4', impactTier: 'high', importanceScore: 68 }),
      makeNewsStory({ id: 'noise-1', impactTier: 'noise', importanceScore: 12 }),
      makeNewsStory({ id: 'hm-5', impactTier: 'notable', importanceScore: 58 }),
    ];

    const collapsed = selectTickerNewsForDisplay(mixedStories);
    expect(collapsed.visibleStories.map((s) => s.id)).toEqual([
      'hm-2',
      'hm-3',
      'hm-4',
    ]);
    expect(collapsed.highMediumStories).toHaveLength(5);
    expect(collapsed.lowImpactStories).toHaveLength(1);
    expect(collapsed.activePoolCount).toBe(5);
    expect(collapsed.hiddenCount).toBe(2);
    expect(collapsed.canExpand).toBe(true);
    expect(collapsed.hasLowImpactFallback).toBe(false);
    expect(collapsed.isShowingLowImpactFallback).toBe(false);

    const expanded = selectTickerNewsForDisplay(mixedStories, {
      isExpanded: true,
    });
    expect(expanded.visibleStories.map((s) => s.id)).toEqual([
      'hm-2',
      'hm-3',
      'hm-4',
      'hm-5',
      'hm-1',
    ]);
    expect(expanded.hiddenCount).toBe(0);
    expect(
      expanded.visibleStories.every((s) => isActionableImpactTier(s.impactTier))
    ).toBe(true);

    // 0 Actionable + 3 Routine + 1 Noise -> Noise never appears even in fallback
    const onlyRoutineAndNoise: NewsStory[] = [
      makeNewsStory({ id: 'r1', impactTier: 'routine', importanceScore: 38 }),
      makeNewsStory({ id: 'r2', impactTier: 'routine', importanceScore: 32 }),
      makeNewsStory({ id: 'n1', impactTier: 'noise', importanceScore: 18 }),
      makeNewsStory({ id: 'r3', impactTier: 'routine', importanceScore: 28 }),
      makeNewsStory({ id: 'r4', impactTier: 'routine', importanceScore: 25 }),
    ];

    const routineDefault = selectTickerNewsForDisplay(onlyRoutineAndNoise);
    expect(routineDefault.visibleStories).toHaveLength(0);
    expect(routineDefault.hasLowImpactFallback).toBe(true);
    expect(routineDefault.lowImpactStories.map((s) => s.id)).toEqual([
      'r1',
      'r2',
      'r3',
      'r4',
    ]);
    expect(routineDefault.isShowingLowImpactFallback).toBe(false);

    const routineFallbackCollapsed = selectTickerNewsForDisplay(
      onlyRoutineAndNoise,
      {
        includeLowImpactFallback: true,
      }
    );
    expect(routineFallbackCollapsed.visibleStories.map((s) => s.id)).toEqual([
      'r1',
      'r2',
      'r3',
    ]);
    expect(routineFallbackCollapsed.isShowingLowImpactFallback).toBe(true);
    expect(routineFallbackCollapsed.canExpand).toBe(true);
    expect(routineFallbackCollapsed.hiddenCount).toBe(1);

    const routineFallbackExpanded = selectTickerNewsForDisplay(
      onlyRoutineAndNoise,
      {
        includeLowImpactFallback: true,
        isExpanded: true,
      }
    );
    expect(routineFallbackExpanded.visibleStories).toHaveLength(4);
    expect(routineFallbackExpanded.hiddenCount).toBe(0);

    // 0 total stories
    const empty = selectTickerNewsForDisplay([]);
    expect(empty.visibleStories).toHaveLength(0);
    expect(empty.hasLowImpactFallback).toBe(false);
    expect(empty.canExpand).toBe(false);
  });
});

describe('Milestone 26 — 5-Tier Calibration, Spotlight Hierarchy & SEC Earnings Core', () => {
  it('calibrates deterministic Stage-1 scores across all 5 impact tiers', () => {
    expect(hasShockHeadlineSignal('FOMC announces 25 bps rate cut')).toBe(true);
    expect(hasShockHeadlineSignal('Apple announces $10 billion buyback')).toBe(
      true
    );

    const stories = buildScoredNewsStories(
      [
        makeRawArticle({
          id: 'crit-fed',
          title: 'FOMC Announces 25 Basis Point Rate Cut Amid Cooling Inflation',
          sourceName: 'Federal Reserve',
          sourceId: 'fed_press',
          sourceTier: 1,
          feedCategoryHint: 'macro_policy',
        }),
        makeRawArticle({
          id: 'high-beat',
          title: 'Nvidia Beats Estimates on Strong Data Center Demand',
          sourceName: 'CNBC',
          sourceId: 'cnbc_tech',
          sourceTier: 1,
          explicitTickers: ['NVDA'],
          feedCategoryHint: 'tech_ai',
        }),
        makeRawArticle({
          id: 'notable-preview',
          title: 'Apple Schedules Developer Preview for Next-Gen Workspace Tools',
          sourceName: 'CNBC',
          sourceId: 'cnbc_tech',
          sourceTier: 1,
          explicitTickers: ['AAPL'],
          feedCategoryHint: 'tech_ai',
        }),
        makeRawArticle({
          id: 'routine-guide',
          title: 'Apple Updates App Store Icon Guidelines for Developers',
          summary: 'Minor administrative documentation update.',
          sourceName: 'Yahoo Finance',
          sourceId: 'yahoo_ticker',
          sourceTier: 2,
          explicitTickers: ['AAPL'],
          feedCategoryHint: 'ticker',
        }),
        makeRawArticle({
          id: 'noise-listicle',
          title: '3 Stocks to Buy Right Now If You Invested $1,000',
          sourceName: 'Yahoo Finance',
          sourceId: 'yahoo_ticker',
          sourceTier: 2,
          explicitTickers: ['AAPL'],
        }),
      ],
      { nowSec: NOW_SEC }
    );

    const byTitle = (sub: string) => stories.find((s) => s.title.includes(sub))!;
    const crit = byTitle('FOMC Announces');
    const high = byTitle('Nvidia Beats Estimates');
    const notable = byTitle('Developer Preview');
    const routine = byTitle('Icon Guidelines');
    const noise = byTitle('3 Stocks to Buy');

    expect(crit.impactTier).toBe('critical');
    expect(crit.importanceScore).toBeGreaterThanOrEqual(82);
    expect(crit.signalTrace).toContain('High-magnitude shock');

    expect(high.impactTier).toBe('high');
    expect(high.importanceScore).toBeGreaterThanOrEqual(64);
    expect(high.importanceScore).toBeLessThanOrEqual(81);

    expect(notable.impactTier).toBe('notable');
    expect(notable.importanceScore).toBeGreaterThanOrEqual(45);
    expect(notable.importanceScore).toBeLessThanOrEqual(63);

    expect(routine.impactTier).toBe('routine');
    expect(routine.importanceScore).toBeGreaterThanOrEqual(25);
    expect(routine.importanceScore).toBeLessThanOrEqual(44);
    expect(routine.signalTrace).toContain('Routine update');

    expect(noise.impactTier).toBe('noise');
    expect(noise.importanceScore).toBeLessThanOrEqual(24);
  });

  it('enforces post-LLM anti-inflation caps and score-band sync in applyLlmCurationPatches', () => {
    const baseStories: NewsStory[] = Array.from({ length: 10 }, (_, idx) =>
      makeNewsStory({
        id: `s-${idx}`,
        title:
          idx === 9
            ? '5 Stocks to Buy Before Earnings'
            : `Market Catalyst Headline ${idx}`,
        impactTier: idx === 9 ? 'noise' : 'notable',
        importanceScore: idx === 9 ? 12 : 63 - idx * 2,
      })
    );

    const inflatedCuration = LlmMarketCurationResponseSchema.parse({
      provider: 'gemini',
      model: 'gemini-2.5-flash',
      briefs: {
        headline: {
          overallTone: 'Mixed',
          keyPoints: [
            'Multiple sector catalysts test valuation discipline across mega-cap equities.',
          ],
          marketImpact:
            'Strict tier caps keep rate-sensitive positioning balanced across growth and defensives.',
        },
      },
      stories: baseStories.slice(0, 8).map((s) => ({
        clusterId: s.id,
        impactTier: 'critical',
        whyItMatters: `Takeaway for ${s.id}.`,
        tone: 'bullish',
        promoteToMarketWindow: true,
      })),
    });

    // Also include an attempt to promote clickbait story s-9 to critical
    inflatedCuration.stories.push({
      clusterId: 's-9',
      impactTier: 'critical',
      whyItMatters: 'Noise clickbait should never reach critical.',
      tone: 'bullish',
      promoteToMarketWindow: false,
    });

    const patched = applyLlmCurationPatches(baseStories, inflatedCuration, NOW_SEC);
    const criticalStories = patched.stories.filter(
      (s) => s.impactTier === 'critical'
    );
    const highStories = patched.stories.filter((s) => s.impactTier === 'high');
    const noiseStory = patched.stories.find((s) => s.id === 's-9')!;

    // maxCritical = max(2, ceil(10 * 0.15)) = 2; maxHigh = max(4, ceil(10 * 0.30)) = 4
    expect(criticalStories).toHaveLength(2);
    expect(highStories).toHaveLength(4);
    expect(noiseStory.impactTier).toBe('routine');

    // Every story's importanceScore is synced inside its final tier's band
    for (const story of patched.stories) {
      const band = IMPACT_TIER_SCORE_BANDS[story.impactTier];
      expect(story.importanceScore).toBeGreaterThanOrEqual(band.min);
      expect(story.importanceScore).toBeLessThanOrEqual(band.max);
      expect(scoreToImpactTier(story.importanceScore)).toBe(story.impactTier);
      if (story.isLlmEnriched) {
        expect(story.signalTrace).toMatch(/^AI Rubric \(/);
      }
    }

    // Sorted strictly descending by score (critical > high > notable > routine)
    for (let i = 1; i < patched.stories.length; i += 1) {
      expect(patched.stories[i - 1]!.importanceScore).toBeGreaterThanOrEqual(
        patched.stories[i]!.importanceScore
      );
    }

    expect(syncScoreToImpactTier(50, 'critical')).toBeGreaterThanOrEqual(82);
  });

  it('selectMarketNewsForDisplay returns a unified ranked list with 10-item collapsed cap and no spotlight/compact split', () => {
    expect(DEFAULT_MARKET_NEWS_COLLAPSED_LIMIT).toBe(10);

    const stories: NewsStory[] = [
      makeNewsStory({ id: 'c1', impactTier: 'critical', importanceScore: 95 }),
      makeNewsStory({ id: 'c2', impactTier: 'critical', importanceScore: 89 }),
      makeNewsStory({ id: 'h1', impactTier: 'high', importanceScore: 79 }),
      makeNewsStory({ id: 'h2', impactTier: 'high', importanceScore: 74 }),
      makeNewsStory({ id: 'h3', impactTier: 'high', importanceScore: 68 }),
      ...Array.from({ length: 8 }, (_, idx) =>
        makeNewsStory({
          id: `n${idx + 1}`,
          impactTier: 'notable',
          importanceScore: 60 - idx,
        })
      ),
      makeNewsStory({ id: 'r1', impactTier: 'routine', importanceScore: 34 }),
      makeNewsStory({ id: 'r2', impactTier: 'routine', importanceScore: 30 }),
      makeNewsStory({ id: 'z1', impactTier: 'noise', importanceScore: 10 }),
    ];

    const collapsed = selectMarketNewsForDisplay(stories, 'headline');
    expect(collapsed.allEligibleStories).toHaveLength(13);
    expect(collapsed.visibleStories.map((s) => s.id)).toEqual([
      'c1',
      'c2',
      'h1',
      'h2',
      'h3',
      'n1',
      'n2',
      'n3',
      'n4',
      'n5',
    ]);
    expect(collapsed.visibleCount).toBe(10);
    expect(collapsed.hiddenCount).toBe(3);
    expect(collapsed.canExpand).toBe(true);
    expect('spotlightStories' in collapsed).toBe(false);
    expect('compactStories' in collapsed).toBe(false);

    const expanded = selectMarketNewsForDisplay(stories, 'headline', {
      isExpanded: true,
    });
    expect(expanded.visibleStories).toHaveLength(13);
    expect(expanded.visibleCount).toBe(13);
    expect(expanded.hiddenCount).toBe(0);

    // Quiet tab with only Notable stories returns uniform visibleStories
    const quietStories = [
      makeNewsStory({ id: 'q1', impactTier: 'notable', importanceScore: 60 }),
      makeNewsStory({ id: 'q2', impactTier: 'notable', importanceScore: 56 }),
      makeNewsStory({ id: 'q3', impactTier: 'notable', importanceScore: 52 }),
      makeNewsStory({ id: 'q4', impactTier: 'notable', importanceScore: 48 }),
    ];
    const quietDisplay = selectMarketNewsForDisplay(quietStories, 'headline');
    expect(quietDisplay.visibleStories.map((s) => s.id)).toEqual([
      'q1',
      'q2',
      'q3',
      'q4',
    ]);
    expect(quietDisplay.canExpand).toBe(false);
  });

  it('computes deterministic UTC earnings dates, projections, and provider/store flows', async () => {
    expect(formatEarningsDateLabel('2027-02-24')).toBe('Feb 24, 2027');

    const dec8Sec = Math.floor(Date.UTC(2026, 11, 8, 12, 0, 0) / 1000);
    expect(computeDaysUntilEarningsUtc('2026-12-08', dec8Sec)).toBe(0);
    expect(formatEarningsCountdown('2026-12-08', dec8Sec)).toBe('Today');
    expect(formatEarningsCountdown('2026-12-09', dec8Sec)).toBe('Tomorrow');
    expect(formatEarningsCountdown('2027-01-22', dec8Sec)).toBe('in 45d');
    expect(formatEarningsCountdown('2026-12-01', dec8Sec)).toBeNull();

    // 2026-11-18 + 91d = 2027-02-17 (Wednesday)
    expect(projectNextQuarterlyEarningsDate('2026-11-18', dec8Sec)).toBe(
      '2027-02-17'
    );
    // 2026-11-21 + 91d = 2027-02-20 (Saturday) -> snapped +3d to Tuesday 2027-02-23
    expect(projectNextQuarterlyEarningsDate('2026-11-21', dec8Sec)).toBe(
      '2027-02-23'
    );

    resetNewsProxyState();
    const proxy = new ProxyNewsProvider({
      fetchImpl: async (url) => {
        if (url.startsWith('/api/news/earnings')) {
          return {
            ok: true,
            status: 200,
            headers: { get: () => 'application/json' },
            json: async () => ({
              ticker: 'NVDA',
              latestFiling: {
                form: '10-Q',
                filingDate: '2026-11-20',
                reportDate: '2026-10-25',
                url: 'https://www.sec.gov/Archives/edgar/data/1045810/000104581026000123/nvda-20261025.htm',
              },
              secSearchUrl: 'https://www.sec.gov/edgar/browse/?CIK=0001045810',
              nextEarningsDate: '2027-02-19',
              nextEarningsTiming: 'unknown',
              isNextEarningsEstimated: true,
              fetchedAt: NOW_SEC,
            }),
          };
        }
        // Finnhub /calendar/earnings mock returning confirmed AMC date
        return {
          ok: true,
          status: 200,
          headers: { get: () => 'application/json' },
          json: async () => ({
            earningsCalendar: [
              { date: '2099-02-24', hour: 'amc', symbol: 'NVDA' },
            ],
          }),
        };
      },
    });

    const secEstimated = await proxy.getTickerEarnings('NVDA');
    expect(secEstimated.isNextEarningsEstimated).toBe(true);
    expect(secEstimated.nextEarningsDate).toBe('2027-02-19');
    expect(secEstimated.latestFiling?.form).toBe('10-Q');

    const finnhubConfirmed = await proxy.getTickerEarnings('NVDA', {
      finnhubApiKey: 'fh-key',
    });
    expect(finnhubConfirmed.isNextEarningsEstimated).toBe(false);
    expect(finnhubConfirmed.nextEarningsDate).toBe('2099-02-24');
    expect(finnhubConfirmed.nextEarningsTiming).toBe('amc');

    // Cached + Resilient + Store pipeline
    const demo = new DeterministicDemoNewsProvider({ nowSec: () => NOW_SEC });
    let earningsCalls = 0;
    const countingProvider: NewsDataProvider = {
      id: 'counting-earnings',
      getMarketNews: () => demo.getMarketNews(),
      getTickerNews: (t) => demo.getTickerNews(t),
      getTickerEarnings: async (t) => {
        earningsCalls += 1;
        await new Promise((r) => setTimeout(r, 10));
        return demo.getTickerEarnings(t);
      },
      getLlmStatus: () => demo.getLlmStatus(),
      generateTickerAiBrief: () => Promise.resolve(null),
      getStorySummary: (story) => demo.getStorySummary(story),
    };

    const cached = new CachedNewsDataProvider(countingProvider);
    const [e1, e2] = await Promise.all([
      cached.getTickerEarnings('AAPL'),
      cached.getTickerEarnings('AAPL'),
    ]);
    expect(earningsCalls).toBe(1);
    expect(e1.latestFiling?.url).toContain('sec.gov/Archives/edgar/data/');
    expect(e2.nextEarningsDate).toBeTruthy();

    cached.clearCache('earnings');
    await cached.getTickerEarnings('AAPL');
    expect(earningsCalls).toBe(2);

    const failingPrimary: NewsDataProvider = {
      id: 'failing-earnings',
      getMarketNews: async () => {
        throw new Error('offline');
      },
      getTickerNews: async () => {
        throw new Error('offline');
      },
      getTickerEarnings: async () => {
        throw new Error('offline');
      },
      getLlmStatus: async () => {
        throw new Error('offline');
      },
      generateTickerAiBrief: async () => {
        throw new Error('offline');
      },
      getStorySummary: async () => {
        throw new Error('offline');
      },
    };
    const resilient = new ResilientNewsDataProvider(failingPrimary, demo);
    const failoverEarnings = await resilient.getTickerEarnings('MSFT');
    expect(failoverEarnings.isEstimated).toBe(true);
    expect(failoverEarnings.ticker).toBe('MSFT');

    const store = createNewsStore(resilient);
    await store.getState().loadTickerEarnings('NVDA');
    expect(store.getState().tickerEarningsBySymbol.NVDA?.ticker).toBe('NVDA');
    expect(store.getState().loadingEarningsBySymbol.NVDA).toBe(false);
  });
});

describe('Milestone 27 — Per-Category 24h Daily Briefs & Unified 48h Feed Core', () => {
  it('buildMarketNewsBriefsByTab produces distinct per-category narratives and never copies verbatim headlines', () => {
    const stories: NewsStory[] = [
      makeNewsStory({
        id: 'tech-24h',
        title: 'Nvidia Unveils Next-Gen Rubin Data Center Architecture',
        primarySource: 'CNBC',
        impactTier: 'high',
        importanceScore: 80,
        tone: 'bullish',
        catalyst: 'product_launch',
        sectors: ['tech_ai'],
        relatedTickers: ['NVDA', 'TSM'],
        sourceCount: 3,
        publishedAt: NOW_SEC - 3600,
      }),
      makeNewsStory({
        id: 'health-24h',
        title: 'Eli Lilly Gains FDA Breakthrough Designation for Obesity Candidate',
        primarySource: 'MarketWatch',
        impactTier: 'high',
        importanceScore: 76,
        tone: 'bullish',
        catalyst: 'regulatory',
        sectors: ['healthcare'],
        relatedTickers: ['LLY'],
        sourceCount: 2,
        publishedAt: NOW_SEC - 5400,
      }),
      makeNewsStory({
        id: 'macro-24h',
        title: 'Federal Reserve Minutes Highlight Cautious Rate Path',
        primarySource: 'WSJ Markets',
        impactTier: 'critical',
        importanceScore: 90,
        tone: 'bearish',
        catalyst: 'central_bank',
        sectors: ['macro_policy'],
        relatedTickers: [],
        sourceCount: 2,
        publishedAt: NOW_SEC - 1800,
      }),
    ];

    const briefsByTab = buildMarketNewsBriefsByTab(stories, {
      nowSec: NOW_SEC,
      isEstimated: false,
    });

    expect(briefsByTab.headline.isQuiet).toBe(false);
    expect(briefsByTab.headline.storyCount24h).toBe(3);
    expect(briefsByTab.tech_ai.isQuiet).toBe(false);
    expect(briefsByTab.tech_ai.storyCount24h).toBe(1);
    expect(briefsByTab.healthcare.isQuiet).toBe(false);
    expect(briefsByTab.healthcare.storyCount24h).toBe(1);

    // Distinct narratives per tab
    expect(briefsByTab.headline.summary).not.toBe(briefsByTab.tech_ai.summary);
    expect(briefsByTab.tech_ai.summary).not.toBe(briefsByTab.healthcare.summary);
    expect(briefsByTab.tech_ai.summary).toContain('NVDA');
    expect(briefsByTab.healthcare.summary).toContain('LLY');

    // Never copies verbatim headlines or "title (primarySource)"
    for (const story of stories) {
      for (const brief of Object.values(briefsByTab)) {
        expect(brief.summary).not.toContain(story.title);
        expect(brief.summary).not.toContain(
          `${story.title} (${story.primarySource})`
        );
      }
    }

    // Quiet tabs with zero 24h stories
    expect(briefsByTab.energy.isQuiet).toBe(true);
    expect(briefsByTab.energy.overallTone).toBe('Quiet');
    expect(briefsByTab.energy.storyCount24h).toBe(0);
    expect(briefsByTab.energy.summary).toBe(
      formatQuietCategorySummary('energy')
    );
  });

  it('enforces strict 24h lookback on briefs while keeping 25h-47h stories eligible for the 48h feed', () => {
    expect(DEFAULT_BRIEF_LOOKBACK_SEC).toBe(86_400);
    expect(DEFAULT_FEED_MAX_AGE_SEC).toBe(172_800);

    const stories: NewsStory[] = [
      makeNewsStory({
        id: 'tech-23h',
        title: 'Broadcom Expands AI Networking Silicon Supply',
        impactTier: 'high',
        importanceScore: 78,
        sectors: ['tech_ai'],
        relatedTickers: ['AVGO'],
        publishedAt: NOW_SEC - 23 * 3600,
      }),
      makeNewsStory({
        id: 'health-25h',
        title: 'Pfizer Reports Quarterly Oncology Trial Update',
        impactTier: 'high',
        importanceScore: 75,
        sectors: ['healthcare'],
        relatedTickers: ['PFE'],
        publishedAt: NOW_SEC - 25 * 3600,
      }),
      makeNewsStory({
        id: 'health-47h59m',
        title: 'UnitedHealth Reaffirms Full-Year Care Margin Outlook',
        impactTier: 'notable',
        importanceScore: 55,
        sectors: ['healthcare'],
        relatedTickers: ['UNH'],
        publishedAt: NOW_SEC - (48 * 3600 - 60),
      }),
      makeNewsStory({
        id: 'health-48h01m',
        title: 'Merck Announces Routine Manufacturing Site Upgrade',
        impactTier: 'high',
        importanceScore: 74,
        sectors: ['healthcare'],
        relatedTickers: ['MRK'],
        publishedAt: NOW_SEC - (48 * 3600 + 60),
      }),
    ];

    // 24h lookback helper
    expect(
      filterMarketStoriesForTabWithinLookback(stories, 'tech_ai', NOW_SEC).map(
        (s) => s.id
      )
    ).toEqual(['tech-23h']);
    expect(
      filterMarketStoriesForTabWithinLookback(stories, 'healthcare', NOW_SEC)
    ).toEqual([]);

    // Healthcare has only 25h and 47h59m stories -> brief is Quiet
    const healthBrief = buildCategoryNewsBrief(stories, 'healthcare', {
      nowSec: NOW_SEC,
    });
    expect(healthBrief.isQuiet).toBe(true);
    expect(healthBrief.overallTone).toBe('Quiet');
    expect(healthBrief.storyCount24h).toBe(0);
    expect(healthBrief.summary).toBe(
      'Quiet day in Healthcare — no major catalysts in the last 24h.'
    );

    // Tech & AI has a 23h story -> included in 24h brief
    const techBrief = buildCategoryNewsBrief(stories, 'tech_ai', {
      nowSec: NOW_SEC,
    });
    expect(techBrief.isQuiet).toBe(false);
    expect(techBrief.storyCount24h).toBe(1);

    // 48h feed filter: keeps 25h and 47h59m, excludes 48h01m
    const healthFeed48h = selectStoriesForNewsTab(stories, 'healthcare', {
      nowSec: NOW_SEC,
    });
    expect(healthFeed48h.map((s) => s.id)).toEqual([
      'health-25h',
      'health-47h59m',
    ]);
  });

  it('selectLlmCurationCandidates guarantees sector balance, sets isWithin24h, excludes >48h stories, and computes activeTabs24h', () => {
    expect(MAX_LLM_CURATION_CANDIDATES).toBe(36);

    // Create 34 high-scoring Tech & AI stories (which would starve Healthcare out of a naive top-25)
    const techFlood: NewsStory[] = Array.from({ length: 34 }, (_, idx) =>
      makeNewsStory({
        id: `tech-flood-${idx + 1}`,
        impactTier: 'high',
        importanceScore: 81 - idx * 0.2,
        sectors: ['tech_ai'],
        publishedAt: NOW_SEC - 1800 - idx * 60,
      })
    );
    const lowRankedHealth24h = makeNewsStory({
      id: 'health-low-24h',
      impactTier: 'notable',
      importanceScore: 46,
      sectors: ['healthcare'],
      relatedTickers: ['LLY'],
      publishedAt: NOW_SEC - 3600,
    });
    const energy30h = makeNewsStory({
      id: 'energy-30h',
      impactTier: 'notable',
      importanceScore: 48,
      sectors: ['energy'],
      relatedTickers: ['XOM'],
      publishedAt: NOW_SEC - 30 * 3600,
    });
    const stale50h = makeNewsStory({
      id: 'stale-50h',
      impactTier: 'critical',
      importanceScore: 99,
      sectors: ['finance'],
      publishedAt: NOW_SEC - 50 * 3600,
    });

    const selection = selectLlmCurationCandidates(
      [...techFlood, lowRankedHealth24h, energy30h, stale50h],
      NOW_SEC
    );

    expect(selection.candidates.length).toBeLessThanOrEqual(36);
    const ids = new Set(selection.candidates.map((c) => c.clusterId));
    expect(ids.has('health-low-24h')).toBe(true);
    expect(ids.has('energy-30h')).toBe(true);
    expect(ids.has('stale-50h')).toBe(false);

    const healthCandidate = selection.candidates.find(
      (c) => c.clusterId === 'health-low-24h'
    );
    const energyCandidate = selection.candidates.find(
      (c) => c.clusterId === 'energy-30h'
    );
    expect(healthCandidate?.isWithin24h).toBe(true);
    expect(energyCandidate?.isWithin24h).toBe(false);

    // activeTabs24h includes headline, tech_ai, healthcare, NOT energy (30h) or finance (>48h)
    expect(selection.activeTabs24h).toEqual([
      'headline',
      'tech_ai',
      'healthcare',
    ]);
  });

  it('applyLlmCurationPatches applies batched LLM briefs, enforces quiet state on 0-story 24h tabs, and falls back deterministically for omitted tabs', () => {
    const stories: NewsStory[] = [
      makeNewsStory({
        id: 'tech-1',
        impactTier: 'high',
        importanceScore: 76,
        sectors: ['tech_ai'],
        relatedTickers: ['NVDA'],
        publishedAt: NOW_SEC - 1200,
      }),
      makeNewsStory({
        id: 'fin-1',
        impactTier: 'high',
        importanceScore: 72,
        sectors: ['finance'],
        relatedTickers: ['JPM'],
        publishedAt: NOW_SEC - 2400,
      }),
      makeNewsStory({
        id: 'health-30h',
        impactTier: 'notable',
        importanceScore: 55,
        sectors: ['healthcare'],
        relatedTickers: ['LLY'],
        publishedAt: NOW_SEC - 30 * 3600,
      }),
    ];

    const curation = LlmMarketCurationResponseSchema.parse({
      provider: 'gemini',
      model: 'gemini-2.5-flash',
      briefs: {
        headline: {
          overallTone: 'Risk-On',
          keyPoints: [
            'Semiconductor leaders extend gains on hyperscaler AI accelerator orders.',
          ],
          marketImpact:
            'Broad markets advance on semiconductor leadership and resilient bank capital markets momentum.',
        },
        tech_ai: {
          overallTone: 'Risk-On',
          keyPoints: [
            'NVDA data center demand stays elevated across cloud buyers.',
          ],
          marketImpact:
            'Tech & AI sentiment stays constructive behind sustained NVDA data center accelerator demand.',
        },
        // Intentionally omit 'finance' (populated 24h tab) to verify deterministic fallback
        // Intentionally hallucinate 'healthcare' (0 stories within 24h) to verify strict 24h quiet override
        healthcare: {
          overallTone: 'Risk-On',
          keyPoints: ['Hallucinated healthcare bullet that must be suppressed.'],
          marketImpact: 'Hallucinated healthcare impact that must be suppressed.',
        },
      },
      stories: [],
    });

    const patched = applyLlmCurationPatches(stories, curation, NOW_SEC);

    // Populated LLM-curated tabs
    expect(patched.briefsByTab.headline.curationMode).toBe('llm_gemini');
    expect(patched.briefsByTab.headline.summary).toContain('semiconductor leadership');
    expect(patched.briefsByTab.tech_ai.curationMode).toBe('llm_gemini');
    expect(patched.briefsByTab.tech_ai.storyCount24h).toBe(1);

    // Populated tab omitted by LLM -> falls back to deterministic narrative
    expect(patched.briefsByTab.finance.isQuiet).toBe(false);
    expect(patched.briefsByTab.finance.storyCount24h).toBe(1);
    expect(patched.briefsByTab.finance.curationMode).toBe('deterministic');
    expect(patched.briefsByTab.finance.summary).toContain('JPM');

    // Empty 24h tab (only 30h story) -> LLM hallucination ignored, quiet brief enforced
    expect(patched.briefsByTab.healthcare.isQuiet).toBe(true);
    expect(patched.briefsByTab.healthcare.overallTone).toBe('Quiet');
    expect(patched.briefsByTab.healthcare.storyCount24h).toBe(0);
    expect(patched.briefsByTab.healthcare.summary).toBe(
      'Quiet day in Healthcare — no major catalysts in the last 24h.'
    );

    // selectBriefForNewsTab helper
    expect(selectBriefForNewsTab(patched.briefsByTab, 'healthcare')?.isQuiet).toBe(
      true
    );
    expect(selectBriefForNewsTab(null, 'headline')).toBeNull();
  });
});

describe('Milestone 28 — Full-Article Summaries & High-Signal Category Briefs Core', () => {
  it('enforces zero meta-filler on buildMarketNewsBriefsByTab and preserves quiet-day invariant for 25h-47h tabs', () => {
    const stories: NewsStory[] = [
      makeNewsStory({
        id: 'macro-1',
        title: 'Federal Reserve Holds Rates at 4.25% Pending Services Disinflation',
        summary:
          'Officials flagged sticky shelter prices while 10-year Treasury yields steadied near 4.25%.',
        impactTier: 'critical',
        importanceScore: 92,
        tone: 'cautious' as never,
        catalyst: 'central_bank',
        sectors: ['macro_policy'],
        relatedTickers: [],
        publishedAt: NOW_SEC - 1200,
      }),
      makeNewsStory({
        id: 'tech-1',
        title: 'Nvidia Expands Blackwell GPU Production With TSMC',
        summary:
          'Nvidia increased 2026 CoWoS wafer orders by 30% at TSMC to meet hyperscaler AI rack demand.',
        impactTier: 'high',
        importanceScore: 80,
        tone: 'bullish',
        catalyst: 'product_launch',
        sectors: ['tech_ai'],
        relatedTickers: ['NVDA', 'TSM'],
        publishedAt: NOW_SEC - 2400,
      }),
      makeNewsStory({
        id: 'fin-1',
        title: 'JPMorgan Reports 22% Rebound in Advisory Backlog',
        summary:
          'Investment-grade debt underwriting and M&A deal pipelines reached multi-year highs.',
        impactTier: 'high',
        importanceScore: 76,
        tone: 'bullish',
        catalyst: 'earnings',
        sectors: ['finance'],
        relatedTickers: ['JPM'],
        publishedAt: NOW_SEC - 3600,
      }),
      makeNewsStory({
        id: 'energy-30h',
        title: 'Crude Holds Near $74 Ahead of OPEC Review',
        summary: 'Energy traders weighed industrial demand against supply quotas.',
        impactTier: 'high',
        importanceScore: 72,
        tone: 'neutral',
        catalyst: 'sector_trend',
        sectors: ['energy'],
        relatedTickers: ['XOM'],
        publishedAt: NOW_SEC - 30 * 3600,
      }),
    ].map((s) => ({ ...s, tone: s.tone === ('cautious' as never) ? 'mixed' : s.tone }));

    const briefsByTab = buildMarketNewsBriefsByTab(stories, {
      nowSec: NOW_SEC,
      isEstimated: false,
    });

    // Headline brief has 3 concrete keyPoints + non-empty marketImpact + zero meta-filler
    expect(briefsByTab.headline.isQuiet).toBe(false);
    expect(briefsByTab.headline.keyPoints).toHaveLength(3);
    expect(briefsByTab.headline.marketImpact).toBeTruthy();
    for (const pt of briefsByTab.headline.keyPoints) {
      expect(isMetaFillerSentence(pt)).toBe(false);
      expect(pt).not.toMatch(/coverage over the last 24 hours/i);
    }
    expect(isMetaFillerSentence(briefsByTab.headline.marketImpact!)).toBe(false);
    expect(briefsByTab.headline.marketImpact!).not.toMatch(
      /coverage over the last 24 hours/i
    );

    // Every populated 24h tab passes zero meta-filler
    for (const tabId of ['macro_policy', 'tech_ai', 'finance'] as const) {
      const brief = briefsByTab[tabId];
      expect(brief.isQuiet).toBe(false);
      expect(brief.keyPoints.length).toBeGreaterThanOrEqual(1);
      expect(brief.marketImpact).toBeTruthy();
      for (const pt of brief.keyPoints) {
        expect(isMetaFillerSentence(pt)).toBe(false);
        expect(pt).not.toMatch(/coverage over the last 24 hours/i);
      }
      expect(isMetaFillerSentence(brief.marketImpact!)).toBe(false);
    }

    // Energy has only a 30h story -> strict 24h quiet invariant
    expect(briefsByTab.energy.isQuiet).toBe(true);
    expect(briefsByTab.energy.overallTone).toBe('Quiet');
    expect(briefsByTab.energy.keyPoints).toEqual([]);
    expect(briefsByTab.energy.marketImpact).toBeNull();
    expect(briefsByTab.energy.summary).toBe(
      'Quiet day in Energy — no major catalysts in the last 24h.'
    );
  });

  it('selectPrefetchArticleClusters caps at 6, prioritizes 24h critical stories, then covers populated sector leads', () => {
    expect(MAX_PREFETCH_ARTICLES).toBe(6);

    const stories: NewsStory[] = [
      makeNewsStory({
        id: 'crit-macro',
        impactTier: 'critical',
        importanceScore: 95,
        sectors: ['macro_policy'],
        publishedAt: NOW_SEC - 1000,
      }),
      makeNewsStory({
        id: 'crit-tech',
        impactTier: 'critical',
        importanceScore: 91,
        sectors: ['tech_ai'],
        publishedAt: NOW_SEC - 1200,
      }),
      makeNewsStory({
        id: 'high-tech-extra',
        impactTier: 'high',
        importanceScore: 81,
        sectors: ['tech_ai'],
        publishedAt: NOW_SEC - 1400,
      }),
      makeNewsStory({
        id: 'high-fin',
        impactTier: 'high',
        importanceScore: 75,
        sectors: ['finance'],
        publishedAt: NOW_SEC - 1600,
      }),
      makeNewsStory({
        id: 'notable-health',
        impactTier: 'notable',
        importanceScore: 58,
        sectors: ['healthcare'],
        publishedAt: NOW_SEC - 1800,
      }),
      makeNewsStory({
        id: 'high-energy',
        impactTier: 'high',
        importanceScore: 73,
        sectors: ['energy'],
        publishedAt: NOW_SEC - 2000,
      }),
      makeNewsStory({
        id: 'high-consumer',
        impactTier: 'high',
        importanceScore: 70,
        sectors: ['consumer_industrial'],
        publishedAt: NOW_SEC - 2200,
      }),
      makeNewsStory({
        id: 'stale-crit-30h',
        impactTier: 'critical',
        importanceScore: 99,
        sectors: ['finance'],
        publishedAt: NOW_SEC - 30 * 3600,
      }),
    ];

    const targets = selectPrefetchArticleClusters(stories, NOW_SEC);
    expect(targets).toHaveLength(6);
    // Critical 24h stories come first, then #1 24h story of each remaining populated sector
    expect(targets.slice(0, 2).map((t) => t.clusterId)).toEqual([
      'crit-macro',
      'crit-tech',
    ]);
    const ids = new Set(targets.map((t) => t.clusterId));
    expect(ids.has('high-fin')).toBe(true);
    expect(ids.has('notable-health')).toBe(true);
    expect(ids.has('high-energy')).toBe(true);
    expect(ids.has('high-consumer')).toBe(true);
    expect(ids.has('stale-crit-30h')).toBe(false);
  });

  it('buildExtractiveArticleSummary filters headline duplicates and boilerplate, scores facts, and outputs 3-5 sentences', () => {
    const title = 'Nvidia Unveils Next-Gen Rubin Data Center Architecture';
    expect(isNearDuplicateOfHeadline(title, title)).toBe(true);
    expect(
      isNearDuplicateOfHeadline(
        'Nvidia unveils next-gen Rubin data center architecture.',
        title
      )
    ).toBe(true);
    expect(
      isNearDuplicateOfHeadline(
        'Sign up for CNBC Investing Club newsletters today.',
        title
      )
    ).toBe(false);

    const extractedSentences = [
      'Nvidia Unveils Next-Gen Rubin Data Center Architecture.',
      'Sign up for our daily markets newsletter for breaking alerts.',
      'Nvidia CEO Jensen Huang announced that Rubin GPUs will ship in Q3 2026 with 2.5x inference throughput.',
      'Hyperscalers including MSFT and GOOG committed over $14 billion in initial cluster deployments.',
      'Read more: Top 5 AI stocks to watch this week.',
      'TSMC will manufacture the custom HBM4 interposer using 3nm process nodes across Taiwan facilities.',
      'Management raised full-year data center gross margin guidance by 120 bps to 75.4%.',
    ];

    const summary = buildExtractiveArticleSummary({
      title,
      extractedSentences,
      relatedTickers: ['NVDA', 'MSFT', 'GOOG', 'TSM'],
    });

    const sentenceCount = summary
      .split(/(?<=[.!?])\s+/)
      .filter((s) => s.trim().length > 0).length;
    expect(sentenceCount).toBeGreaterThanOrEqual(3);
    expect(sentenceCount).toBeLessThanOrEqual(5);
    expect(summary).not.toContain('Sign up for our daily');
    expect(summary).not.toContain('Read more:');
    expect(summary).not.toMatch(/^Nvidia Unveils Next-Gen Rubin Data Center Architecture\./);
    expect(summary).toContain('$14 billion');
    expect(summary).toContain('120 bps');

    // Concrete Market Impact contains zero outlet-counting boilerplate
    const impact = buildDeterministicMarketImpact({
      title,
      extractedText: extractedSentences.join(' '),
      catalyst: 'product_launch',
      sectors: ['tech_ai'],
      relatedTickers: ['NVDA', 'TSM'],
      tone: 'bullish',
      placementScope: 'both',
    });
    expect(impact).not.toMatch(/corroborated across/i);
    expect(impact).not.toMatch(/primary financial outlet/i);
    expect(impact).toContain('NVDA');
  });

  it('applyLlmCurationPatches merges articleSummary, validates keyPoints + marketImpact, and rejects meta-filler LLM outputs', () => {
    const baseStories = [
      makeNewsStory({
        id: 'story-prefetched',
        title: 'Federal Reserve Signals Patient Rate Path',
        impactTier: 'critical',
        importanceScore: 90,
        sectors: ['macro_policy'],
        relatedTickers: [],
        articleSummary: 'Initial deterministic extractive summary sentence one. Sentence two with 4.25% yield context. Sentence three on shelter inflation.',
        summaryAccessStatus: 'full',
        summarySource: 'CNBC',
        summaryCurationMode: 'deterministic',
        publishedAt: NOW_SEC - 1000,
      }),
      makeNewsStory({
        id: 'story-tech',
        title: 'Nvidia Expands Cloud GPU Supply',
        impactTier: 'high',
        importanceScore: 76,
        sectors: ['tech_ai'],
        relatedTickers: ['NVDA'],
        publishedAt: NOW_SEC - 2000,
      }),
    ];

    const attached = attachPrefetchedExtracts(
      baseStories,
      [
        {
          clusterId: 'story-tech',
          extractedText:
            'Nvidia raised Q4 GPU supply by 25% for cloud hyperscalers. TSMC expanded packaging lines in Taiwan. Enterprise AI demand drove $12 billion in new orders.',
          extractedSentences: [],
          sourceUsed: 'CNBC',
          accessStatus: 'full',
        },
      ],
      { isEstimated: false }
    );
    expect(attached.extractedExcerptById.get('story-tech')).toContain('25%');

    const curation = LlmMarketCurationResponseSchema.parse({
      provider: 'gemini',
      model: 'gemini-2.5-flash',
      briefs: {
        headline: {
          overallTone: 'Mixed',
          keyPoints: [
            'Fed policymakers kept policy rates on hold at 4.25%-4.50% pending services disinflation.',
            'Nvidia boosted Q4 GPU shipments by 25% alongside $12 billion in hyperscaler commitments.',
          ],
          marketImpact:
            'Rate patience anchors 10-year Treasury yields while AI compute capex supports semiconductor leadership.',
        },
        // Meta-filler LLM output on tech_ai must be rejected and fall back to deterministic high-signal brief
        tech_ai: {
          overallTone: 'Risk-On',
          keyPoints: [
            'Tech & AI coverage over the last 24 hours skews bullish across 1 catalyst.',
          ],
          marketImpact:
            'Tech & AI coverage over the last 24 hours reflects positive sentiment.',
        },
      },
      stories: [
        {
          clusterId: 'story-prefetched',
          impactTier: 'critical',
          whyItMatters:
            'Higher-for-longer policy expectations lift 2Y Treasury yields and test long-duration equity multiples.',
          articleSummary:
            'Federal Reserve governors held the target range steady while highlighting persistent shelter costs. Officials emphasized that two-sided inflation risks warrant patience before cutting rates. Treasury yields steadied near 4.25% following the remarks.',
          tone: 'mixed',
          promoteToMarketWindow: false,
        },
      ],
    });

    const patched = applyLlmCurationPatches(attached.stories, curation, NOW_SEC);
    const patchedPrefetched = patched.stories.find(
      (s) => s.id === 'story-prefetched'
    )!;
    expect(patchedPrefetched.articleSummary).toContain(
      'Federal Reserve governors held the target range steady'
    );
    expect(patchedPrefetched.summaryCurationMode).toBe('llm_gemini');
    expect(patchedPrefetched.summaryModelLabel).toBe('gemini-2.5-flash');
    expect(patchedPrefetched.summaryAccessStatus).toBe('full');
    expect(patchedPrefetched.summarySource).toBe('CNBC');

    // Headline uses valid LLM brief
    expect(patched.briefsByTab.headline.curationMode).toBe('llm_gemini');
    expect(patched.briefsByTab.headline.keyPoints).toHaveLength(2);
    expect(patched.briefsByTab.headline.marketImpact).toContain('Treasury yields');

    // tech_ai rejected meta-filler LLM output and fell back to deterministic
    expect(patched.briefsByTab.tech_ai.curationMode).toBe('deterministic');
    expect(patched.briefsByTab.tech_ai.keyPoints[0]).not.toMatch(
      /coverage over the last 24 hours/i
    );
    expect(patched.briefsByTab.energy.isQuiet).toBe(true);
  });

  it('newsStore.loadStorySummary skips prefetched stories, deduplicates concurrent clicks, and CachedNewsDataProvider caches/clears summaries', async () => {
    const demo = new DeterministicDemoNewsProvider({ nowSec: () => NOW_SEC });
    const prefetchedStory = makeNewsStory({
      id: 'already-prefetched',
      title: 'Prefetched Critical Story',
      articleSummary: 'Already hydrated summary sentence one. Sentence two. Sentence three.',
      summaryAccessStatus: 'full',
      summarySource: 'CNBC',
      summaryCurationMode: 'deterministic',
      impactTier: 'critical',
      importanceScore: 95,
    });
    const lazyStory = makeNewsStory({
      id: 'lazy-story',
      title: 'Non-Prefetched Notable Story',
      impactTier: 'notable',
      importanceScore: 56,
      summaryAccessStatus: 'none',
      articleSummary: null,
    });

    let summaryCalls = 0;
    const countingProvider: NewsDataProvider = {
      id: 'counting-summary-provider',
      getMarketNews: async () => ({
        stories: [prefetchedStory, lazyStory],
        briefsByTab: buildMarketNewsBriefsByTab([prefetchedStory, lazyStory], {
          nowSec: NOW_SEC,
          isEstimated: false,
        }),
        fetchedAt: NOW_SEC,
        isEstimated: false,
        providerId: 'counting-summary-provider',
        curationNotice: null,
      }),
      getTickerNews: (t) => demo.getTickerNews(t),
      getTickerEarnings: (t) => demo.getTickerEarnings(t),
      getLlmStatus: () => demo.getLlmStatus(),
      generateTickerAiBrief: () => Promise.resolve(null),
      getStorySummary: async (story): Promise<StorySummaryResult> => {
        summaryCalls += 1;
        await new Promise((r) => setTimeout(r, 15));
        return {
          storyId: story.id,
          articleSummary:
            'Extracted full article paragraph one with $5 billion figure. Paragraph two detailing margin outlook. Paragraph three on peer competition.',
          whyItMatters:
            'Direct earnings and margin read-through for NVDA and semiconductor supply chain.',
          accessStatus: 'full',
          sourceUsed: 'CNBC',
          curationMode: 'deterministic',
          modelLabel: null,
          fetchedAt: NOW_SEC,
        };
      },
    };

    const cached = new CachedNewsDataProvider(countingProvider, {
      storySummaryTtlMs: 1_800_000,
    });
    const store = createNewsStore(cached);
    await store.getState().loadMarketNews();

    // 1. Prefetched story skips getStorySummary completely
    await store.getState().loadStorySummary('already-prefetched');
    expect(summaryCalls).toBe(0);

    // 2. Concurrent calls for lazyStory deduplicate into a single provider call
    await Promise.all([
      store.getState().loadStorySummary('lazy-story'),
      store.getState().loadStorySummary('lazy-story'),
    ]);
    expect(summaryCalls).toBe(1);

    const hydrated = store
      .getState()
      .marketStories.find((s) => s.id === 'lazy-story')!;
    expect(hydrated.articleSummary).toContain('$5 billion figure');
    expect(hydrated.summaryAccessStatus).toBe('full');
    expect(hydrated.summarySource).toBe('CNBC');
    expect(store.getState().loadingStorySummaryById['lazy-story']).toBe(false);

    // 3. CachedNewsDataProvider hits cache on direct force call, then clears on clearCache('market')
    await store.getState().loadStorySummary('lazy-story', { force: true });
    expect(summaryCalls).toBe(1);

    cached.clearCache('market');
    await store.getState().loadStorySummary('lazy-story', { force: true });
    expect(summaryCalls).toBe(2);
  });
});

describe('Milestone 29 — AUD-013 & AUD-014 Hardening', () => {
  it('AUD-013: DeterministicDemoNewsProvider uses runtime Date.now() outside test env and computes fresh market/earnings dates for explicit nowSec', async () => {
    const dec8Sec = Math.floor(Date.parse('2026-12-08T12:00:00Z') / 1000);
    const demo = new DeterministicDemoNewsProvider({
      nowSec: () => dec8Sec,
    });

    const market = await demo.getMarketNews();
    expect(market.fetchedAt).toBe(dec8Sec);
    expect(market.stories.length).toBeGreaterThan(0);
    for (const story of market.stories) {
      expect(dec8Sec - story.publishedAt).toBeLessThanOrEqual(48 * 3600);
      expect(dec8Sec - story.publishedAt).toBeGreaterThanOrEqual(0);
    }

    const earnings = await demo.getTickerEarnings('NVDA');
    expect(earnings.fetchedAt).toBe(dec8Sec);
    expect(earnings.nextEarningsDate).not.toBeNull();
    expect(earnings.nextEarningsDate! > '2026-12-08').toBe(true);

    // Byte-identical accession number at BASE_DEMO_ANCHOR_SEC vs updated year in 2027
    const baseDemo = new DeterministicDemoNewsProvider({
      nowSec: () => NOW_SEC,
    });
    const baseEarnings = await baseDemo.getTickerEarnings('NVDA');
    expect(baseEarnings.latestFiling?.url).toContain('/000104581026000');

    const sec2027 = Math.floor(Date.parse('2027-06-15T12:00:00Z') / 1000);
    const demo2027 = new DeterministicDemoNewsProvider({
      nowSec: () => sec2027,
    });
    const earnings2027 = await demo2027.getTickerEarnings('NVDA');
    expect(earnings2027.latestFiling?.url).toContain('/000104581027000');
    expect(earnings2027.nextEarningsDate! > '2027-06-15').toBe(true);

    // Outside NODE_ENV === 'test', omitting options.nowSec tracks runtime Date.now()
    const prevNodeEnv = process.env.NODE_ENV;
    try {
      process.env.NODE_ENV = 'production';
      const runtimeBefore = Math.floor(Date.now() / 1000);
      const liveDemo = new DeterministicDemoNewsProvider();
      const liveMarket = await liveDemo.getMarketNews();
      const runtimeAfter = Math.floor(Date.now() / 1000);
      expect(liveMarket.fetchedAt).toBeGreaterThanOrEqual(runtimeBefore);
      expect(liveMarket.fetchedAt).toBeLessThanOrEqual(runtimeAfter);
      expect(liveMarket.fetchedAt).not.toBe(NOW_SEC);
    } finally {
      process.env.NODE_ENV = prevNodeEnv;
    }
  });

  it('AUD-014: CachedNewsDataProvider hashes rotated BYOK/Finnhub keys, normalizes undefined/{}, and supports clearCache("all"|"summaries")', async () => {
    const demo = new DeterministicDemoNewsProvider({ nowSec: () => NOW_SEC });
    let marketCalls = 0;
    let earningsCalls = 0;
    let summaryCalls = 0;

    const countingProvider: NewsDataProvider = {
      id: 'counting-cred-rotation',
      getMarketNews: async () => {
        marketCalls += 1;
        return demo.getMarketNews();
      },
      getTickerNews: (ticker) => demo.getTickerNews(ticker),
      getTickerEarnings: async (ticker) => {
        earningsCalls += 1;
        return demo.getTickerEarnings(ticker);
      },
      getLlmStatus: () => demo.getLlmStatus(),
      generateTickerAiBrief: () => Promise.resolve(null),
      getStorySummary: async (story) => {
        summaryCalls += 1;
        return demo.getStorySummary(story);
      },
    };

    const cached = new CachedNewsDataProvider(countingProvider);

    // undefined and {} normalize to the same cache key
    await cached.getMarketNews();
    await cached.getMarketNews({});
    expect(marketCalls).toBe(1);

    // Rotating byokLlmConfig.apiKey with identical provider/model/baseUrl triggers a fresh fetch
    await cached.getMarketNews({
      byokLlmConfig: {
        enabled: true,
        provider: 'gemini',
        apiKey: 'secret-key-one',
        baseUrl: '',
        model: 'gemini-2.5-flash',
      },
    });
    expect(marketCalls).toBe(2);

    await cached.getMarketNews({
      byokLlmConfig: {
        enabled: true,
        provider: 'gemini',
        apiKey: 'secret-key-two',
        baseUrl: '',
        model: 'gemini-2.5-flash',
      },
    });
    expect(marketCalls).toBe(3);

    // Rotating finnhubApiKey triggers fresh market & earnings fetches
    await cached.getMarketNews({ finnhubApiKey: 'fh-alpha' });
    await cached.getMarketNews({ finnhubApiKey: 'fh-beta' });
    expect(marketCalls).toBe(5);

    await cached.getTickerEarnings('NVDA', { finnhubApiKey: 'fh-alpha' });
    await cached.getTickerEarnings('NVDA', { finnhubApiKey: 'fh-beta' });
    expect(earningsCalls).toBe(2);

    // clearCache('summaries') clears only storySummaryCache
    const sampleStory = makeNewsStory({
      id: 'summary-clear-test',
      impactTier: 'notable',
    });
    await cached.getStorySummary(sampleStory);
    await cached.getStorySummary(sampleStory);
    expect(summaryCalls).toBe(1);

    cached.clearCache('summaries');
    await cached.getStorySummary(sampleStory);
    expect(summaryCalls).toBe(2);
    // Market cache was untouched by clearCache('summaries')
    await cached.getMarketNews({});
    expect(marketCalls).toBe(5);

    // clearCache('all') clears all caches
    cached.clearCache('all');
    await cached.getMarketNews({});
    await cached.getTickerEarnings('NVDA', { finnhubApiKey: 'fh-alpha' });
    await cached.getStorySummary(sampleStory);
    expect(marketCalls).toBe(6);
    expect(earningsCalls).toBe(3);
    expect(summaryCalls).toBe(3);
  });

  it('AUD-014: newsStore.loadStorySummary enriches stock_only stories in tickerNewsBySymbol and setByokLlmConfig clears all caches', async () => {
    const demo = new DeterministicDemoNewsProvider({ nowSec: () => NOW_SEC });
    const stockOnlyStory = makeNewsStory({
      id: 'stock-only-aapl-1',
      title: 'Apple Announces New Silicon Packaging Facility',
      impactTier: 'notable',
      placementScope: 'stock_only',
      relatedTickers: ['AAPL'],
      articleSummary: null,
      summaryAccessStatus: 'none',
    });
    const sharedStory = makeNewsStory({
      id: 'shared-nvda-1',
      title: 'Nvidia Expands Data Center Roadmap',
      impactTier: 'high',
      placementScope: 'both',
      relatedTickers: ['NVDA'],
      articleSummary: null,
      summaryAccessStatus: 'none',
    });

    let tickerCalls = 0;
    let summaryCalls = 0;

    const innerProvider: NewsDataProvider = {
      id: 'ticker-summary-store-test',
      getMarketNews: async () => ({
        stories: [sharedStory],
        briefsByTab: buildMarketNewsBriefsByTab([sharedStory], {
          nowSec: NOW_SEC,
          isEstimated: false,
        }),
        fetchedAt: NOW_SEC,
        isEstimated: false,
        providerId: 'ticker-summary-store-test',
        curationNotice: null,
      }),
      getTickerNews: async (ticker) => {
        tickerCalls += 1;
        return {
          ticker,
          stories: ticker === 'AAPL' ? [stockOnlyStory] : [sharedStory],
          aiBrief: null,
          fetchedAt: NOW_SEC,
          isEstimated: false,
          providerId: 'ticker-summary-store-test',
        };
      },
      getTickerEarnings: (t) => demo.getTickerEarnings(t),
      getLlmStatus: () => demo.getLlmStatus(),
      generateTickerAiBrief: () => Promise.resolve(null),
      getStorySummary: async (story): Promise<StorySummaryResult> => {
        summaryCalls += 1;
        return {
          storyId: story.id,
          articleSummary: `Full summary for ${story.id}. Second sentence. Third sentence.`,
          whyItMatters: `Impact for ${story.id}.`,
          accessStatus: 'full',
          sourceUsed: 'Yahoo Finance',
          curationMode: 'llm_gemini',
          modelLabel: 'gemini-2.5-flash',
          fetchedAt: NOW_SEC,
        };
      },
    };

    const cached = new CachedNewsDataProvider(innerProvider);
    const store = createNewsStore(cached);

    await store.getState().loadMarketNews();
    await store.getState().loadTickerNews('AAPL');
    await store.getState().loadTickerNews('NVDA');
    expect(tickerCalls).toBe(2);

    // Enrich stock_only story not present in marketStories
    await store.getState().loadStorySummary(stockOnlyStory.id);
    expect(summaryCalls).toBe(1);
    const enrichedStockOnly = store
      .getState()
      .tickerNewsBySymbol.AAPL?.stories.find((s) => s.id === stockOnlyStory.id);
    expect(enrichedStockOnly?.articleSummary).toContain(
      `Full summary for ${stockOnlyStory.id}`
    );
    expect(enrichedStockOnly?.summaryAccessStatus).toBe('full');
    expect(enrichedStockOnly?.summarySource).toBe('Yahoo Finance');
    expect(enrichedStockOnly?.isLlmEnriched).toBe(true);
    expect(store.getState().loadingStorySummaryById[stockOnlyStory.id]).toBe(false);

    // Enrich shared story present in both marketStories and tickerNewsBySymbol
    await store.getState().loadStorySummary(sharedStory.id);
    expect(summaryCalls).toBe(2);
    const enrichedMarket = store
      .getState()
      .marketStories.find((s) => s.id === sharedStory.id);
    const enrichedNvda = store
      .getState()
      .tickerNewsBySymbol.NVDA?.stories.find((s) => s.id === sharedStory.id);
    expect(enrichedMarket?.articleSummary).toContain(
      `Full summary for ${sharedStory.id}`
    );
    expect(enrichedNvda?.articleSummary).toContain(
      `Full summary for ${sharedStory.id}`
    );

    // setByokLlmConfig clears all provider caches (including ticker cache)
    store.getState().setByokLlmConfig({
      enabled: true,
      provider: 'gemini',
      apiKey: 'new-byok-key',
      baseUrl: '',
      model: 'gemini-2.5-flash',
    });
    await store.getState().loadTickerNews('AAPL', { force: true });
    expect(tickerCalls).toBe(3);

    // Non-forced cached lookup after clearing cache under old options also misses
    await cached.getTickerNews('AAPL');
    expect(tickerCalls).toBe(4);
  });

  it('DeterministicDemoNewsProvider emits non-404 landing URLs, preserves story summaries, and CachedNewsDataProvider/newsStore recover from fallback demo via fallbackTtlMs', async () => {
    const demo = new DeterministicDemoNewsProvider({ nowSec: () => NOW_SEC });
    const demoMarket = await demo.getMarketNews();
    const demoTicker = await demo.getTickerNews('NVDA');

    for (const story of [...demoMarket.stories, ...demoTicker.stories]) {
      expect(story.primaryUrl).not.toContain('/demo/');
      for (const src of story.sources) {
        expect(src.url).not.toContain('/demo/');
      }
    }

    const aiDeal = demoMarket.stories.find((s) =>
      s.title.toLowerCase().includes('ai infrastructure partnership')
    );
    expect(aiDeal).toBeDefined();
    const aiSummary = await demo.getStorySummary(aiDeal!);
    expect(aiSummary.articleSummary).toContain('Blackwell');

    // Optional /api/news/status or /api/news/articles 404/HTML must NOT disable /api/news/feed
    resetNewsProxyState();
    const proxy = new ProxyNewsProvider({
      fetchImpl: async (url) => {
        if (url.startsWith('/api/news/status') || url.startsWith('/api/news/articles')) {
          return {
            ok: false,
            status: 404,
            headers: { get: () => 'text/html' },
            json: async () => ({}),
          };
        }
        return {
          ok: true,
          status: 200,
          headers: { get: () => 'application/json' },
          json: async () => ({
            fetchedAt: NOW_SEC,
            articles: [
              makeRawArticle({
                id: 'live-1',
                title: 'Federal Reserve Holds Benchmark Rate Steady',
                url: 'https://www.cnbc.com/2026/12/14/fed-holds-rate.html',
                feedCategoryHint: 'macro_policy',
              }),
            ],
          }),
        };
      },
    });
    const liveFromOptional404 = await proxy.getMarketNews();
    expect(liveFromOptional404.isEstimated).toBe(false);
    expect(liveFromOptional404.stories[0]?.primaryUrl).toBe(
      'https://www.cnbc.com/2026/12/14/fed-holds-rate.html'
    );

    // CachedNewsDataProvider uses fallbackTtlMs for demo fallback and newsStore recovers automatically
    let currentTime = 1_000_000;
    let serveLive = false;
    let marketCalls = 0;
    const liveSnap = await proxy.getMarketNews();
    const inner: NewsDataProvider = {
      id: 'proxy-news+demo-news',
      getMarketNews: async () => {
        marketCalls += 1;
        return serveLive ? liveSnap : demo.getMarketNews();
      },
      getTickerNews: async (ticker) => demo.getTickerNews(ticker),
      getTickerEarnings: async (ticker) => demo.getTickerEarnings(ticker),
      getLlmStatus: async () => demo.getLlmStatus(),
      generateTickerAiBrief: async () => null,
      getStorySummary: async (story) => demo.getStorySummary(story),
    };
    const cached = new CachedNewsDataProvider(inner, {
      marketTtlMs: 600_000,
      tickerTtlMs: 600_000,
      fallbackTtlMs: 60_000,
      now: () => currentTime,
    });
    const store = createNewsStore(cached);

    await store.getState().loadMarketNews();
    expect(marketCalls).toBe(1);
    expect(store.getState().isMarketEstimated).toBe(true);

    // Within fallbackTtlMs, cached demo is returned without calling upstream again
    currentTime += 30_000;
    await store.getState().loadMarketNews();
    expect(marketCalls).toBe(1);

    // After fallbackTtlMs expires and upstream recovers, loadMarketNews() automatically upgrades to live
    serveLive = true;
    currentTime += 31_000;
    await store.getState().loadMarketNews();
    expect(marketCalls).toBe(2);
    expect(store.getState().isMarketEstimated).toBe(false);
    expect(store.getState().marketStories[0]?.primaryUrl).toBe(
      'https://www.cnbc.com/2026/12/14/fed-holds-rate.html'
    );
  });
});
