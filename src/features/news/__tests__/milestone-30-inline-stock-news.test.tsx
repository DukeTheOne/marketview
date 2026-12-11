import React, { createElement, isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildMarketNewsBriefsByTab } from '../../../core/analytics/newsScoring';
import type { NewsDataProvider } from '../../../core/providers/NewsDataProvider';
import type {
  NewsStory,
  StorySummaryResult,
  TickerEarningsSnapshot,
} from '../../../core/schemas/news';
import { createNewsStore, type NewsStore } from '../../../core/stores/newsStore';
import { StockNewsSection, type StockNewsSectionProps } from '../StockNewsSection';

function makeStory(
  overrides: Partial<NewsStory> & Pick<NewsStory, 'id'>
): NewsStory {
  const nowSec = 1765000000;
  return {
    title: `Headline for ${overrides.id}`,
    summary: `Detailed non-duplicate background snippet for ${overrides.id} covering revenue and margin trends.`,
    primaryUrl: `https://example.com/news/${overrides.id}`,
    primarySource: 'CNBC',
    sources: [
      {
        sourceName: 'CNBC',
        sourceId: 'cnbc_tech',
        sourceTier: 1,
        title: `Headline for ${overrides.id}`,
        url: `https://example.com/news/${overrides.id}`,
        publishedAt: nowSec - 300,
      },
    ],
    sourceCount: 1,
    publishedAt: nowSec - 300,
    importanceScore: 80,
    impactTier: 'high',
    tone: 'bullish',
    catalyst: 'earnings',
    sectors: ['tech_ai'],
    relatedTickers: ['NVDA'],
    placementScope: 'both',
    isSystemicPromotion: false,
    whyItMatters: `Why it matters for ${overrides.id}.`,
    signalTrace: 'Tier-1 · Earnings',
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

function makeProvider(
  tickerStories: Record<string, NewsStory[]>,
  getStorySummaryImpl?: (story: NewsStory) => Promise<StorySummaryResult>
): NewsDataProvider {
  const nowSec = 1765000000;
  return {
    id: 'm30-inline-news-test-provider',
    getMarketNews: async () => ({
      stories: [],
      briefsByTab: buildMarketNewsBriefsByTab([], {
        nowSec,
        isEstimated: false,
      }),
      fetchedAt: nowSec,
      isEstimated: false,
      providerId: 'm30-inline-news-test-provider',
      curationNotice: null,
    }),
    getTickerNews: async (ticker) => ({
      ticker,
      stories: tickerStories[ticker] ?? [],
      aiBrief: null,
      fetchedAt: nowSec,
      isEstimated: false,
      providerId: 'm30-inline-news-test-provider',
    }),
    getTickerEarnings: async (ticker): Promise<TickerEarningsSnapshot> => ({
      ticker,
      latestFiling: null,
      secSearchUrl: 'https://www.sec.gov/edgar/searchedgar/companysearch',
      nextEarningsDate: null,
      nextEarningsTiming: 'unknown',
      isNextEarningsEstimated: true,
      fetchedAt: nowSec,
      isEstimated: false,
      providerId: 'm30-inline-news-test-provider',
    }),
    getLlmStatus: async () => ({
      serverLlmConfigured: false,
      provider: 'none',
      model: null,
    }),
    generateTickerAiBrief: async () => null,
    getStorySummary:
      getStorySummaryImpl ??
      (async (story) => ({
        storyId: story.id,
        articleSummary: `Resolved full article summary for ${story.id}.`,
        whyItMatters: story.whyItMatters,
        accessStatus: 'full',
        sourceUsed: story.primarySource,
        curationMode: 'deterministic',
        modelLabel: null,
        fetchedAt: nowSec,
      })),
  };
}

function findByTestId(
  node: ReactNode,
  testId: string
): ReactElement<Record<string, unknown>> | null {
  if (!node || typeof node === 'boolean' || typeof node === 'string' || typeof node === 'number') {
    return null;
  }
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findByTestId(child, testId);
      if (found) return found;
    }
    return null;
  }
  if (isValidElement(node)) {
    const props = node.props as Record<string, unknown>;
    if (props['data-testid'] === testId) {
      return node as ReactElement<Record<string, unknown>>;
    }
    if (props.children !== undefined) {
      return findByTestId(props.children as ReactNode, testId);
    }
  }
  return null;
}

function collectText(node: ReactNode): string {
  if (node === null || node === undefined || typeof node === 'boolean') {
    return '';
  }
  if (typeof node === 'string' || typeof node === 'number') {
    return String(node);
  }
  if (Array.isArray(node)) {
    return node.map(collectText).join('');
  }
  if (isValidElement(node)) {
    const props = node.props as Record<string, unknown>;
    return collectText(props.children as ReactNode);
  }
  return '';
}

function createStatefulHookHarness() {
  const internals = (React as unknown as {
    __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE?: {
      H: unknown;
    };
  }).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
  const oldH = internals?.H;

  const stateSlots: unknown[] = [];
  let hookIndex = 0;

  const render = (props: StockNewsSectionProps): ReactElement => {
    hookIndex = 0;
    if (internals) {
      internals.H = {
        useState: <T,>(initial: T | (() => T)) => {
          const slot = hookIndex++;
          if (!(slot in stateSlots)) {
            stateSlots[slot] =
              typeof initial === 'function'
                ? (initial as () => T)()
                : initial;
          }
          const setState = (next: T | ((prev: T) => T)) => {
            const prev = stateSlots[slot] as T;
            stateSlots[slot] =
              typeof next === 'function'
                ? (next as (p: T) => T)(prev)
                : next;
          };
          return [stateSlots[slot] as T, setState];
        },
        useEffect: () => {},
        useSyncExternalStore: <T,>(
          _sub: (cb: () => void) => () => void,
          getSnapshot: () => T
        ) => getSnapshot(),
        useMemo: <T,>(fn: () => T) => fn(),
        useCallback: <T,>(fn: T) => fn,
        useRef: <T,>(init: T) => ({ current: init }),
      };
    }

    return StockNewsSection(props);
  };

  const restore = () => {
    if (internals) {
      internals.H = oldH;
    }
  };

  return { render, restore };
}

describe('Milestone 30 (TWK-005): StockNewsSection Inline Summary Accordion', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('expands summary panel on headline click, calls loadStorySummary(id), enforces single-open accordion, collapses on re-click, and resets on ticker switch', async () => {
    const storyA = makeStory({
      id: 'nvda-1',
      importanceScore: 92,
      articleSummary: null,
    });
    const storyB = makeStory({
      id: 'nvda-2',
      importanceScore: 84,
      articleSummary: null,
    });
    const aaplStory = makeStory({
      id: 'aapl-1',
      relatedTickers: ['AAPL'],
      importanceScore: 88,
      articleSummary: 'Apple services growth accelerated in Q4.',
      summaryAccessStatus: 'full',
      summarySource: 'Reuters',
    });

    const getStorySummarySpy = vi.fn(
      async (story: NewsStory): Promise<StorySummaryResult> => ({
        storyId: story.id,
        articleSummary: `Full extracted summary for ${story.id}.`,
        whyItMatters: story.whyItMatters,
        accessStatus: 'full',
        sourceUsed: story.primarySource,
        curationMode: 'deterministic',
        modelLabel: null,
        fetchedAt: 1765000000,
      })
    );

    const store: NewsStore = createNewsStore(
      makeProvider(
        {
          NVDA: [storyA, storyB],
          AAPL: [aaplStory],
        },
        getStorySummarySpy
      )
    );
    await store.getState().loadTickerNews('NVDA');
    await store.getState().loadTickerNews('AAPL');

    const loadStorySummarySpy = vi.spyOn(store.getState(), 'loadStorySummary');
    const harness = createStatefulHookHarness();

    try {
      // Initial render: all collapsed, external link present in metadata footer
      let tree = harness.render({ ticker: 'NVDA', newsStore: store });
      expect(findByTestId(tree, 'stock-news-summary-panel-nvda-1')).toBeNull();
      expect(findByTestId(tree, 'stock-news-summary-panel-nvda-2')).toBeNull();
      const collapsedExtLink = findByTestId(
        tree,
        'stock-news-external-link-nvda-1'
      );
      expect(collapsedExtLink).not.toBeNull();
      expect(collapsedExtLink?.props.target).toBe('_blank');
      expect(collapsedExtLink?.props.rel).toBe('noopener noreferrer');

      // 1. Click story 1 headline toggle -> expands panel 1 and calls loadStorySummary('nvda-1')
      const toggle1 = findByTestId(tree, 'stock-news-toggle-nvda-1');
      expect(toggle1).not.toBeNull();
      expect(toggle1?.props['aria-expanded']).toBe(false);
      (toggle1!.props.onClick as () => void)();

      expect(loadStorySummarySpy).toHaveBeenCalledTimes(1);
      expect(loadStorySummarySpy).toHaveBeenCalledWith('nvda-1');
      await new Promise((r) => setTimeout(r, 10));

      tree = harness.render({ ticker: 'NVDA', newsStore: store });
      expect(findByTestId(tree, 'stock-news-toggle-nvda-1')?.props['aria-expanded']).toBe(true);
      expect(findByTestId(tree, 'stock-news-summary-panel-nvda-1')).not.toBeNull();
      expect(findByTestId(tree, 'stock-news-summary-panel-nvda-2')).toBeNull();
      expect(
        collectText(findByTestId(tree, 'stock-news-summary-text'))
      ).toContain('Full extracted summary for nvda-1.');

      // 2. Click story 2 headline toggle -> collapses story 1 and expands story 2 (single-open invariant)
      const toggle2 = findByTestId(tree, 'stock-news-toggle-nvda-2');
      (toggle2!.props.onClick as () => void)();
      expect(loadStorySummarySpy).toHaveBeenCalledWith('nvda-2');
      await new Promise((r) => setTimeout(r, 10));

      tree = harness.render({ ticker: 'NVDA', newsStore: store });
      expect(findByTestId(tree, 'stock-news-summary-panel-nvda-1')).toBeNull();
      expect(findByTestId(tree, 'stock-news-toggle-nvda-1')?.props['aria-expanded']).toBe(false);
      expect(findByTestId(tree, 'stock-news-summary-panel-nvda-2')).not.toBeNull();
      expect(findByTestId(tree, 'stock-news-toggle-nvda-2')?.props['aria-expanded']).toBe(true);

      // 3. Click story 2 again -> collapses story 2
      (findByTestId(tree, 'stock-news-toggle-nvda-2')!.props.onClick as () => void)();
      tree = harness.render({ ticker: 'NVDA', newsStore: store });
      expect(findByTestId(tree, 'stock-news-summary-panel-nvda-2')).toBeNull();

      // Re-open story 1, then switch ticker prop to AAPL -> auto-closes previously expanded story
      (findByTestId(tree, 'stock-news-toggle-nvda-1')!.props.onClick as () => void)();
      tree = harness.render({ ticker: 'NVDA', newsStore: store });
      expect(findByTestId(tree, 'stock-news-summary-panel-nvda-1')).not.toBeNull();

      // 4. Switch ticker prop -> AAPL stories start collapsed (previously expanded NVDA story is closed)
      tree = harness.render({ ticker: 'AAPL', newsStore: store });
      expect(findByTestId(tree, 'stock-news-summary-panel-nvda-1')).toBeNull();
      expect(findByTestId(tree, 'stock-news-summary-panel-aapl-1')).toBeNull();
      expect(findByTestId(tree, 'stock-news-toggle-aapl-1')?.props['aria-expanded']).toBe(false);
    } finally {
      harness.restore();
    }
  });

  it('renders loading skeleton, resolved summary, paywall badge, non-duplicate fallback + error Retry (force: true), and Read source link without direct fetch()', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);

    let resolvePendingSummary: ((value: StorySummaryResult) => void) | null = null;
    let shouldFail = true;

    const paywalledStory = makeStory({
      id: 'nvda-paywall',
      importanceScore: 95,
      articleSummary:
        'Paywalled preview excerpt detailing GPU capacity commitments across hyperscalers.',
      summaryAccessStatus: 'paywalled_fallback',
      summarySource: 'WSJ',
    });

    const retryStory = makeStory({
      id: 'nvda-retry',
      title: 'Nvidia Expands Inference Software Stack',
      summary:
        'Management highlighted 40% sequential growth in enterprise inference software deployments.',
      importanceScore: 85,
      articleSummary: null,
      summaryAccessStatus: 'none',
    });

    const slowStory = makeStory({
      id: 'nvda-slow',
      importanceScore: 75,
      articleSummary: null,
      summaryAccessStatus: 'none',
    });

    const getStorySummaryMock = vi.fn(
      async (story: NewsStory): Promise<StorySummaryResult> => {
        if (story.id === 'nvda-retry') {
          if (shouldFail) {
            throw new Error('Upstream 504');
          }
          return {
            storyId: story.id,
            articleSummary: 'Recovered full summary after retry.',
            whyItMatters: story.whyItMatters,
            accessStatus: 'full',
            sourceUsed: 'CNBC',
            curationMode: 'deterministic',
            modelLabel: null,
            fetchedAt: 1765000000,
          };
        }
        if (story.id === 'nvda-slow') {
          return await new Promise<StorySummaryResult>((resolve) => {
            resolvePendingSummary = resolve;
          });
        }
        return {
          storyId: story.id,
          articleSummary: story.articleSummary ?? 'Default summary',
          whyItMatters: story.whyItMatters,
          accessStatus: 'full',
          sourceUsed: story.primarySource,
          curationMode: 'deterministic',
          modelLabel: null,
          fetchedAt: 1765000000,
        };
      }
    );

    const store = createNewsStore(
      makeProvider(
        { NVDA: [paywalledStory, retryStory, slowStory] },
        getStorySummaryMock
      )
    );
    await store.getState().loadTickerNews('NVDA');

    // Static collapsed markup retains external link target="_blank"
    const collapsedMarkup = renderToStaticMarkup(
      createElement(StockNewsSection, { ticker: 'NVDA', newsStore: store })
    );
    expect(collapsedMarkup).toContain('data-testid="stock-news-external-link-nvda-paywall"');
    expect(collapsedMarkup).toContain('target="_blank"');

    const loadStorySummarySpy = vi.spyOn(store.getState(), 'loadStorySummary');
    const harness = createStatefulHookHarness();

    try {
      // A. Paywalled story -> renders Preview only (paywalled) badge, via WSJ, articleSummary, and Read source ↗
      let tree = harness.render({ ticker: 'NVDA', newsStore: store });
      (findByTestId(tree, 'stock-news-toggle-nvda-paywall')!.props.onClick as () => void)();
      tree = harness.render({ ticker: 'NVDA', newsStore: store });

      const paywallPanel = findByTestId(
        tree,
        'stock-news-summary-panel-nvda-paywall'
      );
      expect(paywallPanel).not.toBeNull();
      const paywallText = collectText(paywallPanel);
      expect(paywallText).toContain('via WSJ');
      expect(paywallText).toContain('Preview only (paywalled)');
      expect(
        collectText(findByTestId(tree, 'stock-news-summary-text'))
      ).toContain('Paywalled preview excerpt');

      const readSourceLink = findByTestId(
        tree,
        'stock-news-read-source-nvda-paywall'
      );
      expect(readSourceLink).not.toBeNull();
      expect(readSourceLink?.props.target).toBe('_blank');
      expect(readSourceLink?.props.rel).toBe('noopener noreferrer');
      expect(collectText(readSourceLink)).toContain('Read source ↗');

      // B. Slow story -> renders loading skeleton while in-flight, then resolves to articleSummary
      (findByTestId(tree, 'stock-news-toggle-nvda-slow')!.props.onClick as () => void)();
      tree = harness.render({ ticker: 'NVDA', newsStore: store });
      const loadingEl = findByTestId(tree, 'stock-news-summary-loading');
      expect(loadingEl).not.toBeNull();
      expect(collectText(loadingEl)).toContain('Reading article...');

      resolvePendingSummary!({
        storyId: 'nvda-slow',
        articleSummary: 'Loaded full article text once resolved.',
        whyItMatters: slowStory.whyItMatters,
        accessStatus: 'partial',
        sourceUsed: 'Bloomberg',
        curationMode: 'deterministic',
        modelLabel: null,
        fetchedAt: 1765000000,
      });
      await new Promise((r) => setTimeout(r, 10));

      tree = harness.render({ ticker: 'NVDA', newsStore: store });
      expect(findByTestId(tree, 'stock-news-summary-loading')).toBeNull();
      expect(
        collectText(findByTestId(tree, 'stock-news-summary-text'))
      ).toContain('Loaded full article text once resolved.');
      expect(
        collectText(findByTestId(tree, 'stock-news-summary-panel-nvda-slow'))
      ).toContain('Partial excerpt');

      // C. Error + non-duplicate fallback + Retry button calling loadStorySummary(id, { force: true })
      (findByTestId(tree, 'stock-news-toggle-nvda-retry')!.props.onClick as () => void)();
      await new Promise((r) => setTimeout(r, 10));

      tree = harness.render({ ticker: 'NVDA', newsStore: store });
      const retryPanel = findByTestId(
        tree,
        'stock-news-summary-panel-nvda-retry'
      );
      expect(collectText(retryPanel)).toContain(
        'Management highlighted 40% sequential growth'
      );
      expect(collectText(retryPanel)).toContain('Upstream 504');

      const retryBtn = findByTestId(tree, 'stock-news-summary-retry-nvda-retry');
      expect(retryBtn).not.toBeNull();

      shouldFail = false;
      (retryBtn!.props.onClick as () => void)();
      expect(loadStorySummarySpy).toHaveBeenLastCalledWith('nvda-retry', {
        force: true,
      });
      await new Promise((r) => setTimeout(r, 10));

      tree = harness.render({ ticker: 'NVDA', newsStore: store });
      expect(
        collectText(findByTestId(tree, 'stock-news-summary-text'))
      ).toContain('Recovered full summary after retry.');

      // Zero direct fetch() calls from StockNewsSection
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      harness.restore();
    }
  });
});
