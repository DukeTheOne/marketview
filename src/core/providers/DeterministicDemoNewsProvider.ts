import {
  attachPrefetchedExtracts,
  buildDeterministicMarketImpact,
  buildExtractiveArticleSummary,
  buildMarketNewsBriefsByTab,
  buildScoredNewsStories,
  projectNextQuarterlyEarningsDate,
  selectPrefetchArticleClusters,
} from '../analytics/newsScoring';
import { TickerSymbolSchema } from '../schemas/market';
import {
  LlmServerStatusSchema,
  MarketNewsSnapshotSchema,
  RawNewsArticleSchema,
  StorySummaryResultSchema,
  TickerEarningsSnapshotSchema,
  TickerNewsSnapshotSchema,
  type BatchArticleExtractItem,
  type ByokLlmConfig,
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

const BASE_DEMO_ANCHOR_SEC = 1765000000;

const DEMO_CIK_BY_TICKER: Record<string, number> = {
  AAPL: 320193,
  NVDA: 1045810,
  MSFT: 789019,
  GOOG: 1652044,
  GOOGL: 1652044,
  AMZN: 1018724,
  META: 1326801,
  TSLA: 1318605,
  JPM: 19617,
  LLY: 59478,
};

function hashTickerSeed(ticker: string): number {
  let hash = 2166136261;
  for (let i = 0; i < ticker.length; i += 1) {
    hash ^= ticker.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function formatUtcSecToYmd(unixSec: number): string {
  const d = new Date(unixSec * 1000);
  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function buildDemoMarketArticles(anchorSec: number): RawNewsArticle[] {
  const specs: Array<Omit<RawNewsArticle, 'id'>> = [
    // Macro & Policy (3-source convergence)
    {
      title: 'Federal Reserve Signals Patient Path on Rate Cuts Amid Sticky Services Inflation',
      summary:
        'Fed officials emphasized data dependence ahead of the next FOMC decision as Treasury yields hold steady.',
      url: 'https://www.cnbc.com/demo/fed-signals-patient-rate-cuts',
      sourceName: 'CNBC',
      sourceId: 'cnbc_markets',
      sourceTier: 1,
      publishedAt: anchorSec - 1800,
      explicitTickers: [],
      feedCategoryHint: 'macro_policy',
    },
    {
      title: 'Fed Officials Signal Patient Rate Cuts Path as Services Inflation Stays Sticky',
      summary:
        'Policymakers reiterated patience on monetary policy easing while watching upcoming CPI and payroll data.',
      url: 'https://www.marketwatch.com/demo/fed-patient-rate-cuts',
      sourceName: 'MarketWatch',
      sourceId: 'mw_top',
      sourceTier: 1,
      publishedAt: anchorSec - 2400,
      explicitTickers: [],
      feedCategoryHint: 'macro_policy',
    },
    {
      title: 'Central Bank Signals Patient Rate Cuts Path Amid Sticky Inflation',
      summary:
        'Federal Reserve governors noted progress on goods prices but highlighted persistent shelter and services costs.',
      url: 'https://www.wsj.com/demo/fed-rate-cuts-inflation',
      sourceName: 'WSJ Markets',
      sourceId: 'wsj_markets',
      sourceTier: 1,
      publishedAt: anchorSec - 3000,
      explicitTickers: [],
      feedCategoryHint: 'macro_policy',
    },
    // Canonical Dual-Placed Systemic Tech & AI Deal (NVDA + GOOG)
    {
      title: 'Nvidia and Google Cloud Expand Strategic AI Infrastructure Partnership',
      summary:
        'Nvidia and Alphabet Google Cloud unveiled multi-year Blackwell GPU data center expansion and joint enterprise AI software integration.',
      url: 'https://www.cnbc.com/demo/nvidia-google-cloud-ai-partnership',
      sourceName: 'CNBC Tech',
      sourceId: 'cnbc_tech',
      sourceTier: 1,
      publishedAt: anchorSec - 3600,
      explicitTickers: ['NVDA', 'GOOG'],
      feedCategoryHint: 'tech_ai',
    },
    {
      title: 'Nvidia, Google Cloud Expand Strategic AI Infrastructure Partnership Across Data Centers',
      summary:
        'The expanded NVDA and GOOG alliance accelerates next-generation AI compute clusters for enterprise cloud customers.',
      url: 'https://www.marketwatch.com/demo/nvda-goog-ai-infrastructure',
      sourceName: 'MarketWatch',
      sourceId: 'mw_pulse',
      sourceTier: 1,
      publishedAt: anchorSec - 4200,
      explicitTickers: ['NVDA', 'GOOG'],
      feedCategoryHint: 'tech_ai',
    },
    // Finance
    {
      title: 'JPMorgan and Goldman Sachs Report Stronger Investment Banking and M&A Advisory Pipeline',
      summary:
        'Large US banks cite rebounding corporate debt issuance and dealmaking activity across capital markets.',
      url: 'https://www.cnbc.com/demo/jpmorgan-goldman-ib-pipeline',
      sourceName: 'CNBC Finance',
      sourceId: 'cnbc_finance',
      sourceTier: 1,
      publishedAt: anchorSec - 5400,
      explicitTickers: ['JPM', 'GS'],
      feedCategoryHint: 'finance',
    },
    // Healthcare
    {
      title: 'Eli Lilly Receives FDA Approval Expansion for Metabolic Therapy Supply Capacity',
      summary:
        'Regulators cleared additional US manufacturing lines to address surging GLP-1 clinical demand.',
      url: 'https://www.cnbc.com/demo/eli-lilly-fda-manufacturing-approval',
      sourceName: 'CNBC Health',
      sourceId: 'cnbc_health',
      sourceTier: 1,
      publishedAt: anchorSec - 7200,
      explicitTickers: ['LLY'],
      feedCategoryHint: 'healthcare',
    },
    // Energy
    {
      title: 'US Power Grid Operators Raise Data Center Electricity Demand Forecast as Crude Holds Steady',
      summary:
        'Utilities and natural gas producers prepare multi-gigawatt capacity upgrades alongside OPEC supply discipline.',
      url: 'https://www.cnbc.com/demo/power-grid-data-center-energy',
      sourceName: 'CNBC Energy',
      sourceId: 'cnbc_energy',
      sourceTier: 1,
      publishedAt: anchorSec - 9000,
      explicitTickers: ['NEE', 'XOM'],
      feedCategoryHint: 'energy',
    },
    // Consumer & Industrial
    {
      title: 'Boeing and Caterpillar Lead Industrial Rebound as Freight and Aerospace Orders Stabilize',
      summary:
        'Industrial bellwethers report steadier manufacturing backlogs and resilient commercial delivery schedules.',
      url: 'https://www.wsj.com/demo/boeing-caterpillar-industrial-orders',
      sourceName: 'WSJ Markets',
      sourceId: 'wsj_markets',
      sourceTier: 1,
      publishedAt: anchorSec - 10800,
      explicitTickers: ['BA', 'CAT'],
      feedCategoryHint: 'consumer_industrial',
    },
  ];

  return specs.map((spec, idx) =>
    RawNewsArticleSchema.parse({
      ...spec,
      id: `demo_mkt_${idx + 1}`,
    })
  );
}

function buildDemoTickerOnlyArticles(
  ticker: string,
  anchorSec: number
): RawNewsArticle[] {
  const byTicker: Record<string, Array<Omit<RawNewsArticle, 'id'>>> = {
    AAPL: [
      {
        title: 'Apple Schedules Developer Preview for Next-Generation On-Device Intelligence Tools',
        summary:
          'Software update focuses on localized productivity workflows across Apple Silicon devices.',
        url: 'https://finance.yahoo.com/demo/aapl-developer-preview',
        sourceName: 'Yahoo Finance',
        sourceId: 'yahoo_ticker',
        sourceTier: 2,
        publishedAt: anchorSec - 6200,
        explicitTickers: ['AAPL'],
        feedCategoryHint: 'ticker',
      },
    ],
    MSFT: [
      {
        title: 'Microsoft Updates Enterprise Copilot Seat Licensing for Mid-Market Teams',
        summary:
          'New administrative controls streamline cloud seat provisioning for corporate IT departments.',
        url: 'https://finance.yahoo.com/demo/msft-copilot-licensing',
        sourceName: 'Yahoo Finance',
        sourceId: 'yahoo_ticker',
        sourceTier: 2,
        publishedAt: anchorSec - 6500,
        explicitTickers: ['MSFT'],
        feedCategoryHint: 'ticker',
      },
    ],
    TSLA: [
      {
        title: 'Tesla Details Quarterly Megapack Energy Storage Deployment Milestones',
        summary:
          'Utility-scale battery deliveries expanded at the Lathrop facility during the quarter.',
        url: 'https://finance.yahoo.com/demo/tsla-megapack-deliveries',
        sourceName: 'Yahoo Finance',
        sourceId: 'yahoo_ticker',
        sourceTier: 2,
        publishedAt: anchorSec - 6800,
        explicitTickers: ['TSLA'],
        feedCategoryHint: 'ticker',
      },
    ],
    NVDA: [
      {
        title: 'Nvidia Updates CUDA Developer Toolkit for Inference Latency Optimization',
        summary:
          'Minor software release improves kernel scheduling for quantized transformer workloads.',
        url: 'https://finance.yahoo.com/demo/nvda-cuda-toolkit',
        sourceName: 'Yahoo Finance',
        sourceId: 'yahoo_ticker',
        sourceTier: 2,
        publishedAt: anchorSec - 7400,
        explicitTickers: ['NVDA'],
        feedCategoryHint: 'ticker',
      },
    ],
    GOOG: [
      {
        title: 'Google Cloud Introduces New Workspace Admin Security Controls',
        summary:
          'Enterprise customers gain granular regional data residency policies.',
        url: 'https://finance.yahoo.com/demo/goog-workspace-security',
        sourceName: 'Yahoo Finance',
        sourceId: 'yahoo_ticker',
        sourceTier: 2,
        publishedAt: anchorSec - 7600,
        explicitTickers: ['GOOG'],
        feedCategoryHint: 'ticker',
      },
    ],
    SPY: [
      {
        title: 'S&P 500 Equal-Weight Breadth Improves as Mega-Cap Tech Consolidates',
        summary:
          'Market breadth across financials and industrials supported broad index stability.',
        url: 'https://finance.yahoo.com/demo/spy-breadth-update',
        sourceName: 'Yahoo Finance',
        sourceId: 'yahoo_ticker',
        sourceTier: 2,
        publishedAt: anchorSec - 8000,
        explicitTickers: ['SPY'],
        feedCategoryHint: 'ticker',
      },
    ],
  };

  const specific = byTicker[ticker] ?? [
    {
      title: `${ticker} Publishes Quarterly Investor Presentation and Operational Update`,
      summary: `Management outlined routine capital allocation priorities and operating metrics for ${ticker}.`,
      url: `https://finance.yahoo.com/demo/${ticker.toLowerCase()}-investor-update`,
      sourceName: 'Yahoo Finance',
      sourceId: 'yahoo_ticker',
      sourceTier: 2,
      publishedAt: anchorSec - 7500,
      explicitTickers: [ticker],
      feedCategoryHint: 'ticker',
    },
  ];

  return specific.map((item, idx) =>
    RawNewsArticleSchema.parse({
      ...item,
      id: `demo_tkr_${ticker}_${idx + 1}`,
    })
  );
}

const DEMO_ARTICLE_BODIES_BY_SLUG: Record<string, string> = {
  'fed-signals-patient-rate-cuts':
    'Federal Reserve officials stressed that upcoming rate-cut timing hinges on sustained services disinflation rather than single-month goods swings. Policymakers noted that shelter and non-housing services inflation remained sticky above the central bank’s 2% target during the latest quarter. Benchmark 10-year Treasury yields held near 4.25% as interest-rate futures pared back expectations for an immediate easing move. Market participants now assign higher odds to a gradual two-cut path over the second half of the year.',
  'nvidia-google-cloud-ai-partnership':
    'Nvidia and Google Cloud announced a multi-year infrastructure expansion deploying next-generation Blackwell GPU clusters across enterprise cloud regions in North America and Europe. Under the agreement, Google Cloud will integrate Nvidia NIM inference microservices directly into Vertex AI workflows for Fortune 500 customers. Executives stated that enterprise demand for sovereign AI compute capacity exceeded initial 2026 forecasts by more than 30%. Supply-chain partners including TSMC and high-bandwidth memory vendors are ramping wafer allocations to support the rollout.',
  'jpmorgan-goldman-ib-pipeline':
    'JPMorgan and Goldman Sachs reported a 22% year-over-year pickup in announced corporate M&A mandates and investment-grade debt underwriting during the current quarter. CFO commentary highlighted tighter corporate credit spreads and stabilizing long-end yields as key catalysts unlocking delayed sponsor-backed buyouts. Advisory pipelines across technology, healthcare, and industrial roll-ups have reached their highest backlog since 2021. Analysts expect fee revenue growth to partially offset normalizing net interest income across money-center banks.',
  'eli-lilly-fda-manufacturing-approval':
    'The FDA cleared additional sterile fill-finish production lines for Eli Lilly’s metabolic and GLP-1 therapy portfolio, expanding domestic supply capacity by roughly 35%. Management indicated the new lines will alleviate distribution bottlenecks that previously capped new patient starts in the United States. Prescription volume for incretin therapies rose 41% year-over-year, reinforcing expectations for full-year gross margin expansion. Competing biopharma developers are accelerating oral obesity candidates to defend market share.',
  'power-grid-data-center-energy':
    'Regional US grid operators lifted 10-year electricity load growth forecasts by 2.4 percentage points annually, citing hyperscale AI data center interconnections across Virginia, Texas, and the Midwest. NextEra Energy and regulated utility peers outlined $18 billion in multi-year transmission and baseload generation upgrades to meet peak capacity targets. Meanwhile, Brent crude stabilized near $74 per barrel as OPEC producers maintained voluntary output discipline despite softer industrial fuel demand. Natural gas infrastructure developers pointed to rising gas-fired backup demand for continuous compute loads.',
  'boeing-caterpillar-industrial-orders':
    'Boeing and Caterpillar reported steadier commercial aerospace and heavy-equipment order backlogs as North American freight volumes stabilized after two quarters of destocking. Boeing confirmed monthly narrowbody delivery schedules remain on track alongside improving supplier fuselage quality metrics. Caterpillar highlighted resilient infrastructure and mining equipment demand, with dealer inventories normalizing near historical averages. Industrial margins held firm as steel and freight input costs eased from prior-year peaks.',
};

function getDemoArticleBodyForStory(story: NewsStory): string {
  for (const src of story.sources) {
    for (const [slug, body] of Object.entries(DEMO_ARTICLE_BODIES_BY_SLUG)) {
      if (src.url.includes(slug)) {
        return body;
      }
    }
  }
  const tickersText =
    story.relatedTickers.length > 0
      ? story.relatedTickers.join(' and ')
      : 'sector bellwethers';
  return `${story.summary} Analysts tracking ${tickersText} noted that recent operational updates reinforce near-term revenue visibility across the group. Institutional desks are monitoring margin execution and capital allocation discipline over the coming two quarters. Peer valuation multiples remain sensitive to incoming macro rate signals and sector demand trends.`;
}

/**
 * Zero-network deterministic news generator for offline usage, static hosting, and tests.
 */
export class DeterministicDemoNewsProvider implements NewsDataProvider {
  public readonly id = 'demo-news';
  private readonly nowSecFn: () => number;

  constructor(options: { nowSec?: () => number } = {}) {
    const isTestEnv =
      typeof process !== 'undefined' && process.env?.NODE_ENV === 'test';
    this.nowSecFn =
      options.nowSec ??
      (isTestEnv
        ? () => BASE_DEMO_ANCHOR_SEC
        : () => Math.floor(Date.now() / 1000));
  }

  public async getMarketNews(
    _options?: NewsQueryOptions
  ): Promise<MarketNewsSnapshot> {
    const anchorSec = this.nowSecFn();
    const rawArticles = buildDemoMarketArticles(anchorSec);
    let stories = buildScoredNewsStories(rawArticles, {
      nowSec: anchorSec,
      isEstimated: true,
    });

    const prefetchTargets = selectPrefetchArticleClusters(stories, anchorSec);
    if (prefetchTargets.length > 0) {
      const extracts: BatchArticleExtractItem[] = prefetchTargets.map((target) => {
        const matchingStory = stories.find((s) => s.id === target.clusterId);
        const body = matchingStory ? getDemoArticleBodyForStory(matchingStory) : '';
        return {
          clusterId: target.clusterId,
          extractedText: body,
          extractedSentences: [],
          sourceUsed: matchingStory?.primarySource ?? null,
          accessStatus: 'full',
        };
      });
      stories = attachPrefetchedExtracts(stories, extracts, {
        isEstimated: true,
      }).stories;
    }

    const briefsByTab = buildMarketNewsBriefsByTab(stories, {
      nowSec: anchorSec,
      isEstimated: true,
    });

    return MarketNewsSnapshotSchema.parse({
      stories,
      briefsByTab,
      fetchedAt: anchorSec,
      isEstimated: true,
      providerId: this.id,
      curationNotice: null,
    });
  }

  public async getTickerNews(
    rawTicker: string,
    _options?: NewsQueryOptions
  ): Promise<TickerNewsSnapshot> {
    const ticker = TickerSymbolSchema.parse(rawTicker);
    const anchorSec = this.nowSecFn();

    const marketMatches = buildDemoMarketArticles(anchorSec).filter((a) =>
      a.explicitTickers.includes(ticker)
    );
    const tickerSpecific = buildDemoTickerOnlyArticles(ticker, anchorSec);
    const stories = buildScoredNewsStories(
      [...marketMatches, ...tickerSpecific],
      {
        nowSec: anchorSec,
        isEstimated: true,
      }
    );

    return TickerNewsSnapshotSchema.parse({
      ticker,
      stories,
      aiBrief: null,
      fetchedAt: anchorSec,
      isEstimated: true,
      providerId: this.id,
    });
  }

  public async getTickerEarnings(
    rawTicker: string,
    _options?: NewsQueryOptions
  ): Promise<TickerEarningsSnapshot> {
    const ticker = TickerSymbolSchema.parse(rawTicker);
    const anchorSec = this.nowSecFn();
    const seed = hashTickerSeed(ticker);

    const filingDaysAgo = 35 + (seed % 21); // 35..55 days prior
    const filingDate = formatUtcSecToYmd(anchorSec - filingDaysAgo * 86_400);
    const reportDate = formatUtcSecToYmd(
      anchorSec - (filingDaysAgo + 18) * 86_400
    );
    const form = seed % 4 === 0 ? '10-K' : '10-Q';

    const cikNum = DEMO_CIK_BY_TICKER[ticker] ?? 1_000_000 + (seed % 900_000);
    const cik10 = String(cikNum).padStart(10, '0');
    const seq = String(100 + (seed % 900)).padStart(3, '0');
    const accessionYear =
      anchorSec > BASE_DEMO_ANCHOR_SEC + 60 * 86_400
        ? String(new Date(anchorSec * 1000).getUTCFullYear())
            .slice(-2)
            .padStart(2, '0')
        : '26';
    const accessionNoHyphens = `${cik10}${accessionYear}000${seq}`;
    const slug = ticker.toLowerCase().replace(/[^a-z0-9]/g, '') || 'corp';
    const compactDate = filingDate.replace(/-/g, '');
    const url = `https://www.sec.gov/Archives/edgar/data/${cikNum}/${accessionNoHyphens}/${slug}-${compactDate}.htm`;
    const secSearchUrl = `https://www.sec.gov/edgar/browse/?CIK=${cik10}`;
    const nextEarningsDate =
      projectNextQuarterlyEarningsDate(filingDate, anchorSec) ??
      formatUtcSecToYmd(anchorSec + (36 + (seed % 21)) * 86_400);

    return TickerEarningsSnapshotSchema.parse({
      ticker,
      latestFiling: {
        form,
        filingDate,
        reportDate,
        url,
      },
      secSearchUrl,
      nextEarningsDate,
      nextEarningsTiming: 'unknown',
      isNextEarningsEstimated: true,
      fetchedAt: anchorSec,
      isEstimated: true,
      providerId: this.id,
    });
  }

  public async getLlmStatus(): Promise<LlmServerStatus> {
    return LlmServerStatusSchema.parse({
      serverLlmConfigured: false,
      provider: 'none',
      model: null,
    });
  }

  public async generateTickerAiBrief(
    _ticker: string,
    _stories: readonly NewsStory[],
    _byokLlmConfig?: ByokLlmConfig | null
  ): Promise<LlmTickerBriefResponse | null> {
    return null;
  }

  public async getStorySummary(
    story: NewsStory,
    _options?: NewsQueryOptions
  ): Promise<StorySummaryResult> {
    const body = getDemoArticleBodyForStory(story);
    const articleSummary = buildExtractiveArticleSummary({
      title: story.title,
      extractedText: body,
      rssSummary: story.summary,
      clusterSourceTitles: story.sources.map((s) => s.title),
      relatedTickers: story.relatedTickers,
    });
    const whyItMatters = buildDeterministicMarketImpact({
      title: story.title,
      summary: story.summary,
      extractedText: body,
      catalyst: story.catalyst,
      sectors: story.sectors,
      relatedTickers: story.relatedTickers,
      tone: story.tone,
      placementScope: story.placementScope,
    });

    return StorySummaryResultSchema.parse({
      storyId: story.id,
      articleSummary,
      whyItMatters,
      accessStatus: 'full',
      sourceUsed: story.primarySource,
      curationMode: 'demo',
      modelLabel: null,
      fetchedAt: this.nowSecFn(),
    });
  }
}
