import {
  buildMarketNewsBrief,
  buildScoredNewsStories,
} from '../analytics/newsScoring';
import { TickerSymbolSchema } from '../schemas/market';
import {
  LlmServerStatusSchema,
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

const BASE_DEMO_ANCHOR_SEC = 1765000000;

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

/**
 * Zero-network deterministic news generator for offline usage, static hosting, and tests.
 */
export class DeterministicDemoNewsProvider implements NewsDataProvider {
  public readonly id = 'demo-news';
  private readonly nowSecFn: () => number;

  constructor(options: { nowSec?: () => number } = {}) {
    this.nowSecFn = options.nowSec ?? (() => BASE_DEMO_ANCHOR_SEC);
  }

  public async getMarketNews(
    _options?: NewsQueryOptions
  ): Promise<MarketNewsSnapshot> {
    const anchorSec = this.nowSecFn();
    const rawArticles = buildDemoMarketArticles(anchorSec);
    const stories = buildScoredNewsStories(rawArticles, {
      nowSec: anchorSec,
      isEstimated: true,
    });
    const brief = buildMarketNewsBrief(stories, {
      nowSec: anchorSec,
      isEstimated: true,
    });

    return MarketNewsSnapshotSchema.parse({
      stories,
      brief,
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
}
